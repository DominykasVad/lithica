"""Remember the lorebook that came inside each card."""

import sqlalchemy as sa
from alembic import op

revision = "a4b6c8d0e2f5"
down_revision = "c5d7e9f1a2b3"
branch_labels = None
depends_on = None

FOREIGN_KEY = "cards_card_embedded_lorebook_id_fkey"

card = sa.table(
    "cards_card",
    sa.column("post_id", sa.Integer),
    sa.column("embedded_lorebook_id", sa.Integer),
)
link = sa.table(
    "cards_card_lorebook",
    sa.column("card_post_id", sa.Integer),
    sa.column("lorebook_post_id", sa.Integer),
    sa.column("position", sa.Integer),
)


def upgrade() -> None:
    op.add_column(
        "cards_card", sa.Column("embedded_lorebook_id", sa.Integer(), nullable=True)
    )
    op.create_foreign_key(
        FOREIGN_KEY,
        "cards_card",
        "post",
        ["embedded_lorebook_id"],
        ["id"],
        ondelete="SET NULL",
    )
    # Until now the card's own book was always linked first.
    op.execute(
        card.update().values(
            embedded_lorebook_id=sa.select(link.c.lorebook_post_id)
            .where(link.c.card_post_id == card.c.post_id, link.c.position == 0)
            .scalar_subquery()
        )
    )


def downgrade() -> None:
    op.drop_constraint(FOREIGN_KEY, "cards_card", type_="foreignkey")
    op.drop_column("cards_card", "embedded_lorebook_id")
