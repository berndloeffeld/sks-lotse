"""re-sync the catalog with the text pypdf 7.3 extracts

Revision ID: d6b2f8e4a915
Revises: a3f1c9e5b7d2
Create Date: 2026-12-14 12:00:00.000000

pypdf up to 7.1 put a space before some commas and full stops that follow a word set in a
different font run ("Hochwasser ," instead of "Hochwasser,"); since 7.2 it doesn't. The PDF has no
such space, so the stored text was a slip of the extraction. Bumping pypdf (security fixes) changes
build_catalog()'s output in a few dozen answers; this sync brings the stored rows in line. Upserts in place,
so question ids and learner progress are unaffected.
"""

from collections.abc import Sequence

from alembic import op
from app.services.catalog_seed import build_catalog, sync_catalog

# revision identifiers, used by Alembic.
revision: str = "d6b2f8e4a915"
down_revision: str | None = "a3f1c9e5b7d2"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    sync_catalog(op.get_bind(), build_catalog())


def downgrade() -> None:
    # Nothing to restore: the space before the punctuation is a parsing defect, not state worth keeping.
    pass
