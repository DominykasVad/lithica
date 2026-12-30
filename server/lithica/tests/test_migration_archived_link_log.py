from datetime import datetime

import sqlalchemy as sa
from alembic import command
from alembic.config import Config

from lithica.tests.test_migration_token_hashes import migration_db  # noqa: F401 (pytest fixture)

BEFORE = "8b3c4d5e6f70"
REVISION = "c5d7e9f1a2b3"


def test_archived_link_log_migration(
    migration_db: tuple[sa.Engine, Config],  # noqa: F811 (pytest fixture)
) -> None:
    engine, settings = migration_db
    command.upgrade(settings, BEFORE)
    metadata = sa.MetaData()
    metadata.reflect(engine, only=["post", "cards_archived_link"])
    post = metadata.tables["post"]
    link = metadata.tables["cards_archived_link"]
    now = datetime(2026, 12, 1)
    fillers = {sa.Integer: 0, sa.Boolean: False, sa.DateTime: now}
    values = {
        column.name: next(
            (value for kind, value in fillers.items() if isinstance(column.type, kind)),
            "x",
        )
        for column in post.columns
        if not column.nullable and column.server_default is None
    }
    row = {
        "card_post_id": 1,
        "url_hash": "0" * 64,
        "url": "https://images.test/a",
        "status": "failed",
        "reason": "failed",
        "attempts": 3,
        "last_attempt_time": now,
    }
    with engine.begin() as conn:
        conn.execute(sa.insert(post).values(**{**values, "id": 1}))
        conn.execute(sa.insert(link).values(**row))

    def read() -> dict[str, object]:
        table = sa.Table("cards_archived_link", sa.MetaData(), autoload_with=engine)
        with engine.connect() as conn:
            return dict(conn.execute(sa.select(table)).mappings().one())

    command.upgrade(settings, REVISION)
    assert read() == {**row, "post_id": None, "log": []}
    command.upgrade(settings, "head")
    command.check(settings)
    command.downgrade(settings, BEFORE)
    assert read() == {**row, "post_id": None}
    command.upgrade(settings, REVISION)
    assert read()["log"] == []
