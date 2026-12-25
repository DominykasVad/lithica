"""Store small settings per user account."""

import sqlalchemy as sa
from alembic import op

from lithica.model.types import json_type

revision = "8b3c4d5e6f70"
down_revision = "41a4697f8220"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "user_setting",
        sa.Column(
            "user_id",
            sa.Integer,
            sa.ForeignKey("user.id", ondelete="CASCADE"),
            primary_key=True,
        ),
        sa.Column("name", sa.Unicode(64), primary_key=True),
        sa.Column("value", json_type(), nullable=False),
        sa.Column("last_edit_time", sa.DateTime, nullable=False),
    )


def downgrade() -> None:
    op.drop_table("user_setting")
