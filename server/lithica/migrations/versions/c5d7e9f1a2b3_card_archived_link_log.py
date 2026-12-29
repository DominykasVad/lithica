"""Keep the last download attempts of a card's archived links."""

import sqlalchemy as sa
from alembic import op

from lithica.model.types import json_type

revision = "c5d7e9f1a2b3"
down_revision = "8b3c4d5e6f70"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "cards_archived_link",
        sa.Column("log", json_type(), server_default="[]", nullable=False),
    )


def downgrade() -> None:
    op.drop_column("cards_archived_link", "log")
