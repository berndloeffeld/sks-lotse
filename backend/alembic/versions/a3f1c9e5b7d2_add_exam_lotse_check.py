"""add the exam-wide Lotsen-Check columns

Revision ID: a3f1c9e5b7d2
Revises: e7b2c4f9a1d3
Create Date: 2026-11-30 12:00:00.000000

ADR-0072. Only nullable columns are added, so the version still serving while this runs (which
doesn't map them) keeps working.
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

# revision identifiers, used by Alembic.
revision: str = "a3f1c9e5b7d2"
down_revision: str | None = "e7b2c4f9a1d3"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("exam_attempts", sa.Column("ai_check_status", sa.String(length=16), nullable=True))
    op.add_column(
        "exam_attempts", sa.Column("ai_check_started_at", sa.DateTime(timezone=True), nullable=True)
    )
    op.add_column("exam_attempts", sa.Column("ai_check_tokens", sa.Integer(), nullable=True))
    op.add_column("exam_attempt_questions", sa.Column("ai_outcome", sa.String(length=32), nullable=True))
    op.add_column("exam_attempt_questions", sa.Column("ai_sicher", sa.Boolean(), nullable=True))
    op.add_column("exam_attempt_questions", sa.Column("ai_feedback", sa.Text(), nullable=True))
    op.add_column("exam_attempt_questions", sa.Column("ai_richtig_genannt", sa.JSON(), nullable=True))
    op.add_column("exam_attempt_questions", sa.Column("ai_fehlt", sa.JSON(), nullable=True))


def downgrade() -> None:
    for column in ("ai_fehlt", "ai_richtig_genannt", "ai_feedback", "ai_sicher", "ai_outcome"):
        op.drop_column("exam_attempt_questions", column)
    for column in ("ai_check_tokens", "ai_check_started_at", "ai_check_status"):
        op.drop_column("exam_attempts", column)
