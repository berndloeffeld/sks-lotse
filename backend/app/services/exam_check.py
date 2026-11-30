"""The Lotsen-Check of a whole submitted exam (ADR-0072).

One paid run checks every answer of the exam and stores a suggestion per question; the learner then
reviews only the answers the Lotse didn't find "richtig" or wasn't sure of, and takes the rest over
in one confirmed step. Grades stay the learner's: nothing here sets `outcome`.

The request only claims the run and reserves its price; the LLM calls happen in a background task
with its own session, so no request waits for 30 of them (ADR-0003). A run cut off by a restart is
noticed on the next read (`expire_if_stale`) and refunded in full.
"""

import logging
import math
import time
from collections.abc import Sequence
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from datetime import datetime, timedelta

from fastapi import HTTPException
from sqlalchemy import or_, update
from sqlalchemy.orm import Session, sessionmaker

from app.core.config import settings
from app.core.timeutil import as_utc
from app.models.exam_attempt import ExamAttempt, ExamAttemptQuestion
from app.models.lotse_check_log import LotseCheckLog
from app.models.user import User
from app.schemas.question import QuestionRead
from app.services import lotse_check, token_wallet
from app.services import pricing as pricing_service
from app.services.grader import GradedAnswer, GradingUnavailable, TopicEntry, grade_answer, topic_entries

logger = logging.getLogger(__name__)

# A run that has been "running" this long was cut off (deploy, restart): 30 answers take a few
# minutes at most even with retries.
STALE_AFTER = timedelta(minutes=10)
# The grader's process-wide slot cap fails fast instead of queueing; two at a time leave the other
# slots to single checks, and a busy slot is retried below.
MAX_PARALLEL_CALLS = 2
RETRIES = 3
RETRY_DELAY_SECONDS = 2.0

STATUS_RUNNING = "running"
STATUS_DONE = "done"
STATUS_FAILED = "failed"


@dataclass(frozen=True)
class CheckItem:
    """What the run needs for one answer, taken from the catalog while the request still has it."""

    position: int
    question_text: str
    model_answer: str
    answer: str
    topic: Sequence[TopicEntry]


@dataclass(frozen=True)
class ItemResult:
    position: int
    graded: GradedAnswer | None  # None: the call failed even after the retries


def caps(user_id: int) -> lotse_check.CheckCaps:
    """A few exam checks per learner and day — on top of the price and one run per exam."""
    return lotse_check.CheckCaps(
        bucket="ai_grade:exam",
        key=str(user_id),
        limit=settings.grading_max_exam_checks_per_day,
        window_seconds=lotse_check.DAY_SECONDS,
        detail="Too many exam checks today",
        log=f"exam-check rate limit: user={user_id} bucket=per_day",
        log_label="exam-check",
    )


def is_stale(attempt: ExamAttempt, now: datetime) -> bool:
    return (
        attempt.ai_check_status == STATUS_RUNNING
        and attempt.ai_check_started_at is not None
        and now - as_utc(attempt.ai_check_started_at) >= STALE_AFTER
    )


def expire_if_stale(db: Session, attempt: ExamAttempt, now: datetime) -> None:
    """A run cut off before it finished: mark it failed and give the whole price back."""
    if not is_stale(attempt, now):
        return
    paid = attempt.ai_check_tokens or 0
    # Conditional, so a run finishing at this very moment and this read can't both settle it.
    claimed = db.execute(
        update(ExamAttempt)
        .where(ExamAttempt.id == attempt.id, ExamAttempt.ai_check_status == STATUS_RUNNING)
        .values(ai_check_status=STATUS_FAILED, ai_check_tokens=0)
    ).rowcount  # type: ignore[attr-defined] # an UPDATE's result is a CursorResult
    db.commit()
    if claimed:
        token_wallet.refund(db, attempt.user_id, paid)
        logger.warning("exam-check cut off, refunded: exam=%s", attempt.id)
    db.refresh(attempt)


def check_items(attempt: ExamAttempt, catalog: Sequence[QuestionRead]) -> list[CheckItem]:
    """The answers the LLM has to look at: non-empty, not too long, against a text model answer.

    The others are decided without a call (`settle_without_call`)."""
    by_id = {q.id: q for q in catalog}
    items = []
    for eq in attempt.questions:
        source = by_id.get(eq.question_id) if eq.question_id is not None else None
        answer = (eq.answer_text or "").strip()
        if source is None or not answer or not source.answer_text.strip():
            continue
        if len(answer) > settings.grading_max_answer_chars:
            continue
        items.append(
            CheckItem(
                eq.position, source.question_text, source.answer_text, answer, topic_entries(source, catalog)
            )
        )
    return items


def settle_without_call(attempt: ExamAttempt) -> None:
    """An empty answer is "falsch" for sure — no call, no doubt. Everything else without a call
    (too long, sketch-only model answer, vanished question) stays without a suggestion, so the
    learner grades it themself."""
    for eq in attempt.questions:
        if not (eq.answer_text or "").strip():
            eq.ai_outcome = "falsch"
            eq.ai_sicher = True
            eq.ai_feedback = "Keine Antwort gegeben."
            eq.ai_richtig_genannt = []
            eq.ai_fehlt = []


def start(app, db: Session, user: User, attempt: ExamAttempt, now: datetime) -> None:
    """Claim the run and reserve its price; raises the HTTP error if it can't start.

    The price is the operator's current setting (ADR-0072); the run keeps it in `ai_check_tokens`,
    so a price change while it runs never changes what it costs or refunds."""
    price = pricing_service.exam_check_tokens(db)
    if user.token_balance < price:
        raise HTTPException(status_code=402, detail="Not enough tokens for an exam check")
    # Claimed in one conditional UPDATE, so two parallel requests can't both start (and pay for) it.
    # A failed run (fully refunded) may be started again.
    claimed = db.execute(
        update(ExamAttempt)
        .where(
            ExamAttempt.id == attempt.id,
            ExamAttempt.graded_at.is_(None),
            or_(ExamAttempt.ai_check_status.is_(None), ExamAttempt.ai_check_status == STATUS_FAILED),
        )
        .values(ai_check_status=STATUS_RUNNING, ai_check_started_at=now, ai_check_tokens=price)
    ).rowcount  # type: ignore[attr-defined] # an UPDATE's result is a CursorResult
    if not claimed:
        db.rollback()
        raise HTTPException(status_code=409, detail="This exam has already been checked")
    run_caps = caps(user.id)
    try:
        run_caps.enforce(app, user.id)
    except HTTPException:
        db.rollback()
        raise
    db.commit()
    if token_wallet.reserve(db, user.id, price) is None:
        run_caps.give_back(app, user.id)
        _set_status(db, attempt.id, STATUS_FAILED, tokens=0)
        raise HTTPException(status_code=402, detail="Not enough tokens for an exam check")
    db.refresh(attempt)
    settle_without_call(attempt)
    db.commit()


def _set_status(db: Session, attempt_id: int, status: str, *, tokens: int) -> None:
    db.execute(
        update(ExamAttempt)
        .where(ExamAttempt.id == attempt_id)
        .values(ai_check_status=status, ai_check_tokens=tokens)
    )
    db.commit()


def grade_with_retries(item: CheckItem) -> ItemResult:
    """One answer's check; a busy slot or a failed call is tried again a few times."""
    for attempt in range(RETRIES + 1):
        try:
            graded = grade_answer(item.question_text, item.model_answer, item.answer, item.topic)
            return ItemResult(item.position, graded)
        except GradingUnavailable as exc:
            logger.warning("exam-check call unavailable (try %s): %s", attempt + 1, exc)
            if attempt < RETRIES:
                time.sleep(RETRY_DELAY_SECONDS * (attempt + 1))
    return ItemResult(item.position, None)


def refund_for(price: int, failed: int, checked: int) -> int:
    """The share of `price` for the answers the run couldn't check, rounded in the learner's favour."""
    if checked == 0 or failed == 0:
        return 0
    return min(price, math.ceil(price * failed / checked))


def store_results(attempt: ExamAttempt, results: Sequence[ItemResult]) -> int:
    """Write the suggestions onto the exam's questions; returns how many were sanitized (ADR-0040)."""
    by_position = {q.position: q for q in attempt.questions}
    sanitized = 0
    for item in results:
        if item.graded is None:
            continue
        question: ExamAttemptQuestion = by_position[item.position]
        result = item.graded.result
        question.ai_outcome = result.outcome
        question.ai_sicher = result.sicher
        question.ai_feedback = result.feedback
        question.ai_richtig_genannt = list(result.richtig_genannt)
        question.ai_fehlt = list(result.fehlt)
        sanitized += item.graded.sanitized
    return sanitized


def run(session_factory: sessionmaker[Session], attempt_id: int, items: Sequence[CheckItem]) -> None:
    """The background part: grade every item, store the suggestions, settle the price."""
    with ThreadPoolExecutor(max_workers=MAX_PARALLEL_CALLS) as pool:
        results = list(pool.map(grade_with_retries, items))
    failed = sum(1 for r in results if r.graded is None)
    with session_factory() as db:
        attempt = db.get(ExamAttempt, attempt_id)
        if attempt is None or attempt.ai_check_status != STATUS_RUNNING:
            # Deleted meanwhile, or already given up on as stale (and refunded) — nothing to settle.
            return
        price = attempt.ai_check_tokens or 0
        if items and failed == len(items):
            attempt.ai_check_status = STATUS_FAILED
            attempt.ai_check_tokens = 0
            for question in attempt.questions:
                question.ai_outcome = question.ai_sicher = question.ai_feedback = None
                question.ai_richtig_genannt = question.ai_fehlt = None
            db.commit()
            token_wallet.refund(db, attempt.user_id, price)
            logger.warning("exam-check failed for every answer, refunded: exam=%s", attempt_id)
            return
        sanitized = store_results(attempt, results)
        # Nothing for the LLM (every answer empty, too long or sketch-only): the run cost nothing.
        refund = refund_for(price, failed, len(items)) if items else price
        attempt.ai_check_status = STATUS_DONE
        attempt.ai_check_tokens = price - refund
        if attempt.ai_check_tokens:
            db.add(LotseCheckLog(kind="exam", tokens=attempt.ai_check_tokens))
        db.commit()
        if refund:
            token_wallet.refund(db, attempt.user_id, refund)
        user = db.get(User, attempt.user_id)
        if user is not None:
            lotse_check.record_sanitizer_flag_and_log(
                db,
                user,
                sanitized=bool(sanitized),
                log_label="exam-check",
                detail=f"exam={attempt_id} failed={failed} sanitized={sanitized}",
            )


def accept_suggestions(attempt: ExamAttempt, positions: Sequence[int]) -> None:
    """Take the Lotsen-Check's suggestions over as the learner's grades — the learner's own
    confirmed step (ADR-0031): only for positions they named, each with a suggestion and no grade yet."""
    by_position = {q.position: q for q in attempt.questions}
    chosen = [by_position[p] for p in set(positions) if p in by_position]
    if len(chosen) != len(set(positions)) or any(
        q.ai_outcome is None or q.outcome is not None for q in chosen
    ):
        raise HTTPException(
            status_code=422, detail="Only ungraded questions with a suggestion can be accepted"
        )
    for question in chosen:
        question.outcome = question.ai_outcome
