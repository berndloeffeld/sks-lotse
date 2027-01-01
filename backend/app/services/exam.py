"""Exam attempts as the API presents them (ADR-0029): status, deadline, points and read models.

The routes in app/api/v1/exams.py own the HTTP side (ownership checks, 404/409); the scoring rules
themselves live in app/domain/exam.py.
"""

from datetime import UTC, datetime

from sqlalchemy import case, func, select
from sqlalchemy.orm import Session

from app.core.timeutil import as_utc
from app.domain.exam import (
    MAX_POINTS,
    OUTCOME_POINTS,
    POINTS_PER_QUESTION,
    SUBJECT_GROUPS,
    ExamStatus,
    result_for,
)
from app.models.exam_attempt import ExamAttempt, ExamAttemptQuestion
from app.models.question import Question
from app.models.user import User
from app.schemas.exam import ExamGroupScore, ExamQuestionRead, ExamRead, ExamStats, ExamStatsPoint
from app.schemas.question import QuestionImage
from app.services.catalog_derivations import derivation_for


def now() -> datetime:
    return datetime.now(UTC)


def status(attempt: ExamAttempt) -> ExamStatus:
    if attempt.submitted_at is None:
        return "in_progress"
    return "grading" if attempt.graded_at is None else "completed"


def expire_if_due(db: Session, attempt: ExamAttempt) -> None:
    """Auto-submits an attempt whose 90 minutes are over (no scheduler needed: checked on access)."""
    if attempt.submitted_at is None and now() >= as_utc(attempt.deadline_at):
        attempt.submitted_at = attempt.deadline_at
        attempt.timed_out = True
        db.commit()


def running_attempts(db: Session, user: User) -> list[ExamAttempt]:
    """The learner's exams still in progress after auto-submitting any past their deadline.

    Only unsubmitted attempts can be overdue (and at most one exists per learner), so the
    history never has to be loaded just to look for them.
    """
    stmt = select(ExamAttempt).where(ExamAttempt.user_id == user.id, ExamAttempt.submitted_at.is_(None))
    attempts = list(db.execute(stmt).scalars())
    for attempt in attempts:
        expire_if_due(db, attempt)
    return [attempt for attempt in attempts if attempt.submitted_at is None]


def own_attempts(db: Session, user: User) -> list[ExamAttempt]:
    running_attempts(db, user)
    stmt = select(ExamAttempt).where(ExamAttempt.user_id == user.id).order_by(ExamAttempt.started_at.desc())
    return list(db.execute(stmt).scalars())


def points(question: ExamAttemptQuestion) -> int | None:
    return None if question.outcome is None else OUTCOME_POINTS[question.outcome]


def total_points(attempt: ExamAttempt) -> int:
    return sum(points(q) or 0 for q in attempt.questions)


def group_scores(attempt: ExamAttempt) -> list[ExamGroupScore]:
    earned = dict.fromkeys(SUBJECT_GROUPS, 0)
    possible = dict.fromkeys(SUBJECT_GROUPS, 0)
    for question in attempt.questions:
        earned[question.subject_group] += points(question) or 0
        possible[question.subject_group] += POINTS_PER_QUESTION
    return [ExamGroupScore(subject_group=g, points=earned[g], max_points=possible[g]) for g in SUBJECT_GROUPS]


def stats(db: Session, user: User) -> ExamStats:
    """The learner's statistics over their completed exams (ADR-0029)."""
    running_attempts(db, user)
    # Aggregated in SQL: the statistics never need the answers, only the points.
    points_case = case(*((ExamAttemptQuestion.outcome == o, p) for o, p in OUTCOME_POINTS.items()), else_=0)
    earned = func.coalesce(func.sum(points_case), 0)
    completed = ExamAttempt.user_id == user.id, ExamAttempt.graded_at.is_not(None)

    per_attempt = db.execute(
        select(ExamAttempt.id, ExamAttempt.submitted_at, earned)
        .join(ExamAttemptQuestion, ExamAttemptQuestion.attempt_id == ExamAttempt.id)
        .where(*completed)
        .group_by(ExamAttempt.id, ExamAttempt.submitted_at, ExamAttempt.started_at)
        .order_by(ExamAttempt.started_at)
    ).all()
    totals = [int(total) for _, _, total in per_attempt]

    # Every group in exam order, (0, 0) for one no completed exam had yet.
    per_group = dict.fromkeys(SUBJECT_GROUPS, (0, 0)) | {
        group: (int(group_earned), count * POINTS_PER_QUESTION)
        for group, group_earned, count in db.execute(
            select(ExamAttemptQuestion.subject_group, earned, func.count())
            .join(ExamAttempt, ExamAttempt.id == ExamAttemptQuestion.attempt_id)
            .where(*completed)
            .group_by(ExamAttemptQuestion.subject_group)
        )
    }
    return ExamStats(
        completed_count=len(per_attempt),
        passed_count=sum(1 for t in totals if result_for(t) == "bestanden"),
        average_points=round(sum(totals) / len(totals), 1) if totals else None,
        best_points=max(totals) if totals else None,
        max_points=MAX_POINTS,
        recent=[
            ExamStatsPoint(exam_id=exam_id, submitted_at=submitted_at, points=total, result=result_for(total))
            for (exam_id, submitted_at, _), total in list(zip(per_attempt, totals, strict=True))[-10:]
            # Always true, a graded exam was submitted; it only tells mypy so.
            if submitted_at is not None
        ],
        group_scores=[
            ExamGroupScore(subject_group=g, points=got, max_points=possible)
            for g, (got, possible) in per_group.items()
        ],
    )


def summary_fields(attempt: ExamAttempt) -> dict:
    completed = status(attempt) == "completed"
    earned = total_points(attempt) if completed else None
    return {
        "id": attempt.id,
        "status": status(attempt),
        "exam_variant": attempt.exam_variant,
        "started_at": attempt.started_at,
        "submitted_at": attempt.submitted_at,
        "timed_out": attempt.timed_out,
        "counts_for_progress": attempt.counts_for_progress,
        "answered_count": sum(1 for q in attempt.questions if q.answer_text and q.answer_text.strip()),
        "question_count": len(attempt.questions),
        "points": earned,
        "max_points": MAX_POINTS,
        "result": result_for(earned) if earned is not None else None,
    }


def read_exam(db: Session, attempt: ExamAttempt) -> ExamRead:
    catalog = {}
    question_ids = [q.question_id for q in attempt.questions if q.question_id is not None]
    if question_ids:
        catalog = {
            q.id: q for q in db.execute(select(Question).where(Question.id.in_(question_ids))).scalars()
        }
    revealed = status(attempt) != "in_progress"
    questions = []
    for eq in attempt.questions:
        source = catalog.get(eq.question_id) if eq.question_id is not None else None
        questions.append(
            ExamQuestionRead(
                position=eq.position,
                subject_group=eq.subject_group,
                question_id=eq.question_id,
                subject=source.subject if source else None,
                number=source.number if source else None,
                question_text=source.question_text if source else None,
                question_images=[QuestionImage.model_validate(i) for i in source.question_images]
                if source
                else [],
                answer_text=eq.answer_text,
                official_answer=source.answer_text if source and revealed else None,
                official_answer_images=(
                    [QuestionImage.model_validate(i) for i in source.answer_images]
                    if source and revealed
                    else []
                ),
                derivation=derivation_for(source.subject, source.number) if source and revealed else [],
                outcome=eq.outcome,
                points=points(eq),
                ai_outcome=eq.ai_outcome,
                ai_sicher=eq.ai_sicher,
                ai_feedback=eq.ai_feedback,
                ai_richtig_genannt=eq.ai_richtig_genannt or [],
                ai_fehlt=eq.ai_fehlt or [],
            )
        )
    completed = status(attempt) == "completed"
    return ExamRead(
        **summary_fields(attempt),
        deadline_at=attempt.deadline_at,
        ai_check_status=attempt.ai_check_status,
        server_now=now(),
        group_scores=group_scores(attempt) if completed else None,
        questions=questions,
    )
