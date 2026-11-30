from datetime import datetime

from pydantic import BaseModel, Field

from app.domain.exam import QUESTION_COUNT
from app.schemas.derivation import DerivationBlock
from app.schemas.progress import GradingOutcomeField
from app.schemas.question import QuestionImage

# Generous for a written exam answer, but bounds what one request can store.
ANSWER_MAX_LENGTH = 10_000


class ExamAnswerUpdate(BaseModel):
    answer_text: str = Field(max_length=ANSWER_MAX_LENGTH)


class ExamGradeUpdate(BaseModel):
    outcome: GradingOutcomeField


class ExamAcceptSuggestions(BaseModel):
    """The positions whose Lotsen-Check suggestion the learner takes over as their grade (ADR-0072)."""

    positions: list[int] = Field(min_length=1, max_length=QUESTION_COUNT)


class ExamQuestionRead(BaseModel):
    position: int
    subject_group: str
    question_id: int | None
    # None when the question has since vanished from the catalog.
    subject: str | None
    number: int | None
    question_text: str | None
    question_images: list[QuestionImage]
    # The learner's own answer.
    answer_text: str | None
    # Withheld until the exam is submitted, so it can't leak during the exam.
    official_answer: str | None
    official_answer_images: list[QuestionImage]
    # SKS Lotse's own, not official (ADR-0065); withheld like the official answer.
    derivation: list[DerivationBlock]
    outcome: str | None
    points: int | None
    # The Lotsen-Check's suggestion once the whole exam was checked (ADR-0072); None when it wasn't
    # or this answer couldn't be checked. `ai_sicher` False: the Lotse itself isn't sure.
    ai_outcome: str | None
    ai_sicher: bool | None
    ai_feedback: str | None
    ai_richtig_genannt: list[str]
    ai_fehlt: list[str]


class ExamGroupScore(BaseModel):
    subject_group: str
    points: int
    max_points: int


class ExamSummary(BaseModel):
    id: int
    status: str
    exam_variant: str
    started_at: datetime
    submitted_at: datetime | None
    timed_out: bool
    # Whether the final self-assessment goes into the Lernstand (ADR-0061).
    counts_for_progress: bool
    answered_count: int
    question_count: int
    # Only once the self-assessment is complete.
    points: int | None
    max_points: int
    result: str | None


class ExamRead(ExamSummary):
    deadline_at: datetime
    # The Lotsen-Check of the whole exam (ADR-0072): None = not run, else running / done / failed.
    ai_check_status: str | None
    # Lets the client correct for a wrong device clock when counting down.
    server_now: datetime
    group_scores: list[ExamGroupScore] | None
    questions: list[ExamQuestionRead]


class ExamStatsPoint(BaseModel):
    exam_id: int
    submitted_at: datetime
    points: int
    result: str


class ExamStats(BaseModel):
    completed_count: int
    passed_count: int
    average_points: float | None
    best_points: int | None
    max_points: int
    # Most recent last, at most 10.
    recent: list[ExamStatsPoint]
    # Share of possible points per subject group across all completed exams.
    group_scores: list[ExamGroupScore]
