from datetime import timedelta

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Request
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, sessionmaker

from app.core.database import get_db, get_session_factory
from app.core.jwt import get_current_user
from app.domain.exam import EXAM_DURATION_MINUTES, QUESTION_COUNT, compose_exam
from app.domain.exam_variant import subjects_for_variant
from app.models.exam_attempt import ExamAttempt, ExamAttemptQuestion
from app.models.question import Question
from app.models.user import User
from app.schemas.exam import (
    ExamAcceptSuggestions,
    ExamAnswerUpdate,
    ExamGradeUpdate,
    ExamRead,
    ExamStats,
    ExamSummary,
)
from app.services import exam as exam_service
from app.services import exam_check
from app.services.catalog import catalog
from app.services.progress import record_exam_gradings

router = APIRouter(prefix="/exams", tags=["exams"], dependencies=[Depends(get_current_user)])


def _get_attempt(db: Session, user: User, exam_id: int) -> ExamAttempt:
    attempt = db.get(ExamAttempt, exam_id)
    # Someone else's exam is reported as missing, not forbidden.
    if attempt is None or attempt.user_id != user.id:
        raise HTTPException(status_code=404, detail="Exam not found")
    exam_service.expire_if_due(db, attempt)
    exam_check.expire_if_stale(db, attempt, exam_service.now())
    return attempt


def _get_question(attempt: ExamAttempt, position: int) -> ExamAttemptQuestion:
    for question in attempt.questions:
        if question.position == position:
            return question
    raise HTTPException(status_code=404, detail="Exam question not found")


def _require_in_progress(attempt: ExamAttempt) -> None:
    if exam_service.status(attempt) != "in_progress":
        raise HTTPException(status_code=409, detail="The exam is already submitted")


@router.post("", response_model=ExamRead, status_code=201)
def start_exam(db: Session = Depends(get_db), current_user: User = Depends(get_current_user)) -> ExamRead:
    allowed = subjects_for_variant(current_user.exam_variant)
    if allowed is None:
        raise HTTPException(status_code=400, detail="Choose an exam variant in your profile first")
    if exam_service.running_attempts(db, current_user):
        raise HTTPException(status_code=409, detail="An exam is already in progress")

    rows = db.execute(select(Question.id, Question.subject).where(Question.subject.in_(allowed))).all()
    picked = compose_exam([(row.id, row.subject) for row in rows])
    if len(picked) < QUESTION_COUNT:
        raise HTTPException(status_code=503, detail="Not enough questions in the catalog")

    now = exam_service.now()
    attempt = ExamAttempt(
        user_id=current_user.id,
        exam_variant=current_user.exam_variant,
        started_at=now,
        deadline_at=now + timedelta(minutes=EXAM_DURATION_MINUTES),
        timed_out=False,
        counts_for_progress=current_user.exam_counts_for_progress,
        questions=[
            ExamAttemptQuestion(question_id=question_id, subject_group=group, position=index)
            for index, (question_id, group) in enumerate(picked, start=1)
        ],
    )
    db.add(attempt)
    try:
        db.commit()
    except IntegrityError:
        # A parallel start won the race past the check above; the database's
        # one-running-exam-per-learner index rejected this one.
        db.rollback()
        raise HTTPException(status_code=409, detail="An exam is already in progress") from None
    return exam_service.read_exam(db, attempt)


@router.get("", response_model=list[ExamSummary])
def list_exams(db: Session = Depends(get_db), current_user: User = Depends(get_current_user)):
    return [
        ExamSummary(**exam_service.summary_fields(a)) for a in exam_service.own_attempts(db, current_user)
    ]


@router.get("/stats", response_model=ExamStats)
def exam_stats(db: Session = Depends(get_db), current_user: User = Depends(get_current_user)) -> ExamStats:
    return exam_service.stats(db, current_user)


@router.get("/{exam_id}", response_model=ExamRead)
def get_exam(exam_id: int, db: Session = Depends(get_db), current_user: User = Depends(get_current_user)):
    return exam_service.read_exam(db, _get_attempt(db, current_user, exam_id))


@router.put("/{exam_id}/questions/{position}/answer", status_code=204)
def save_answer(
    exam_id: int,
    position: int,
    body: ExamAnswerUpdate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> None:
    attempt = _get_attempt(db, current_user, exam_id)
    question = _get_question(attempt, position)
    _require_in_progress(attempt)
    question.answer_text = body.answer_text
    db.commit()


@router.post("/{exam_id}/submit", response_model=ExamRead)
def submit_exam(exam_id: int, db: Session = Depends(get_db), current_user: User = Depends(get_current_user)):
    attempt = _get_attempt(db, current_user, exam_id)
    _require_in_progress(attempt)
    attempt.submitted_at = exam_service.now()
    db.commit()
    return exam_service.read_exam(db, attempt)


def _record_gradings(db: Session, user: User, attempt: ExamAttempt) -> None:
    """Feed the final self-assessment into the Lernstand, if this exam counts for it (ADR-0061).

    Only once the self-assessment is final, so a grade changed while grading is still open counts
    once, with its final value.
    """
    if not attempt.counts_for_progress:
        return
    gradings = {q.question_id: q.outcome for q in attempt.questions if q.question_id and q.outcome}
    record_exam_gradings(db, user.id, gradings, exam_service.now())


def _require_grading(attempt: ExamAttempt) -> None:
    status = exam_service.status(attempt)
    if status == "in_progress":
        raise HTTPException(status_code=409, detail="Submit the exam before grading it")
    if status == "completed":
        raise HTTPException(status_code=409, detail="The self-assessment is already complete")


def _finalize_if_complete(db: Session, user: User, attempt: ExamAttempt) -> None:
    """Commit the grades; once every question has one, close the self-assessment."""
    finalized = all(q.outcome is not None for q in attempt.questions)
    if finalized:
        attempt.graded_at = exam_service.now()
    db.commit()
    if finalized:
        _record_gradings(db, user, attempt)


@router.put("/{exam_id}/questions/{position}/grade", response_model=ExamRead)
def grade_question(
    exam_id: int,
    position: int,
    body: ExamGradeUpdate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    attempt = _get_attempt(db, current_user, exam_id)
    question = _get_question(attempt, position)
    _require_grading(attempt)
    question.outcome = body.outcome
    _finalize_if_complete(db, current_user, attempt)
    return exam_service.read_exam(db, attempt)


@router.post("/{exam_id}/ai-check", response_model=ExamRead, status_code=202)
def start_ai_check(
    request: Request,
    exam_id: int,
    background_tasks: BackgroundTasks,
    db: Session = Depends(get_db),
    session_factory: sessionmaker[Session] = Depends(get_session_factory),
    current_user: User = Depends(get_current_user),
):
    """Have the Lotse check every answer of the submitted exam (ADR-0072, 20 tokens). Runs in the
    background; the exam's `ai_check_status` says when the suggestions are there."""
    attempt = _get_attempt(db, current_user, exam_id)
    _require_grading(attempt)
    exam_check.start(request.app, db, current_user, attempt, exam_service.now())
    items = exam_check.check_items(attempt, catalog(request, db))
    background_tasks.add_task(exam_check.run, session_factory, attempt.id, items)
    return exam_service.read_exam(db, attempt)


@router.put("/{exam_id}/grades/accept-suggestions", response_model=ExamRead)
def accept_suggestions(
    exam_id: int,
    body: ExamAcceptSuggestions,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Take the Lotsen-Check's suggestions over as the grades of the named questions — the
    learner's confirmed step for the answers they didn't review one by one (ADR-0072)."""
    attempt = _get_attempt(db, current_user, exam_id)
    _require_grading(attempt)
    exam_check.accept_suggestions(attempt, body.positions)
    _finalize_if_complete(db, current_user, attempt)
    return exam_service.read_exam(db, attempt)


@router.delete("/{exam_id}", status_code=204)
def delete_exam(
    exam_id: int, db: Session = Depends(get_db), current_user: User = Depends(get_current_user)
) -> None:
    db.delete(_get_attempt(db, current_user, exam_id))
    db.commit()
