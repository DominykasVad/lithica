"""Existing cards remember the first linked book as the one they came with."""

import sqlalchemy as sa
from alembic import command
from alembic.config import Config

from lithica.func import util
from lithica.tests.test_migration_token_hashes import migration_db  # noqa: F401

BEFORE = "c5d7e9f1a2b3"
REVISION = "a4b6c8d0e2f5"


def test_embedded_lorebook_migration(migration_db: tuple[sa.Engine, Config]) -> None:  # noqa: F811
    engine, settings = migration_db
    command.upgrade(settings, BEFORE)
    metadata = sa.MetaData()
    post = sa.Table("post", metadata, autoload_with=engine)
    card = sa.Table("cards_card", metadata, autoload_with=engine)
    link = sa.Table("cards_card_lorebook", metadata, autoload_with=engine)

    def make(connection: sa.Connection, kind: str) -> int:
        return connection.execute(
            post.insert()
            .values(
                creation_time=util.utcnow(),
                safety="safe",
                version=1,
                kind=kind,
                listed=True,
            )
            .returning(post.c.id)
        ).scalar_one()

    with engine.begin() as connection:
        books = [make(connection, "lorebook") for _ in range(3)]
        # Several books are linked against the order of their IDs.
        linked = [[], [books[0]], [books[2], books[0], books[1]]]
        ids = [make(connection, "card") for _ in linked]
        for card_id, own in zip(ids, linked, strict=True):
            connection.execute(
                card.insert().values(
                    post_id=card_id,
                    spec="chara_card_v3",
                    name="Existing",
                    creator="",
                    greetings=1,
                )
            )
            for position, book_id in enumerate(own):
                connection.execute(
                    link.insert().values(
                        card_post_id=card_id,
                        lorebook_post_id=book_id,
                        position=position,
                    )
                )

    def embedded() -> list[int | None]:
        table = sa.Table("cards_card", sa.MetaData(), autoload_with=engine)
        with engine.connect() as connection:
            return list(
                connection.scalars(
                    sa.select(table.c.embedded_lorebook_id).order_by(table.c.post_id)
                )
            )

    command.upgrade(settings, REVISION)
    assert embedded() == [None, books[0], books[2]]
    command.upgrade(settings, "head")
    command.check(settings)

    command.downgrade(settings, BEFORE)
    old = sa.Table("cards_card", sa.MetaData(), autoload_with=engine)
    assert "embedded_lorebook_id" not in old.c
    with engine.connect() as connection:
        assert connection.scalar(sa.select(sa.func.count()).select_from(link)) == 4

    command.upgrade(settings, "head")
    assert embedded() == [None, books[0], books[2]]
    with engine.begin() as connection:
        connection.execute(post.delete().where(post.c.id == books[2]))
    assert embedded() == [None, books[0], None]
