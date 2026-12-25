import sqlalchemy as sa
from alembic import command
from alembic.config import Config

from lithica.tests.test_migration_token_hashes import migration_db  # noqa: F401 (pytest fixture)


def test_user_settings_migration(migration_db: tuple[sa.Engine, Config]) -> None:  # noqa: F811 (pytest fixture)
    engine, settings = migration_db
    command.upgrade(settings, "head")
    inspector = sa.inspect(engine)
    assert "user_setting" in inspector.get_table_names()
    columns = {
        column["name"]: column for column in inspector.get_columns("user_setting")
    }
    assert set(columns) == {"user_id", "name", "value", "last_edit_time"}
    assert not columns["value"]["nullable"]
    assert not columns["last_edit_time"]["nullable"]
    pk = inspector.get_pk_constraint("user_setting")
    assert pk["constrained_columns"] == ["user_id", "name"]
    fks = inspector.get_foreign_keys("user_setting")
    assert len(fks) == 1
    assert fks[0]["referred_table"] == "user"
    assert fks[0]["referred_columns"] == ["id"]
    assert fks[0]["constrained_columns"] == ["user_id"]
    assert fks[0].get("options", {}).get("ondelete") == "CASCADE"

    command.downgrade(settings, "41a4697f8220")
    assert "user_setting" not in sa.inspect(engine).get_table_names()

    command.upgrade(settings, "head")
    assert "user_setting" in sa.inspect(engine).get_table_names()
    command.check(settings)
