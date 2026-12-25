"""Per-account settings stored unread by the server; names belong to clients."""

import re
from typing import Any, cast

import sqlalchemy as sa

from lithica import db, errors, model
from lithica.func import util

NAME_PATTERN = re.compile(r"[a-zA-Z0-9._-]{1,64}")
MAX_STRING_LENGTH = 256
# Signed 53-bit whole numbers (IEEE 754 JSON safe integer range).
MAX_INTEGER = (1 << 53) - 1
MIN_INTEGER = -MAX_INTEGER
MAX_SETTINGS_PER_USER = 64

type SettingValue = str | bool | int


def is_valid_name(name: Any) -> bool:
    # Any: input is untrusted JSON.
    return type(name) is str and NAME_PATTERN.fullmatch(name) is not None


def is_valid_value(value: Any) -> bool:
    # Any: input is untrusted JSON; use exact types so bool is not an integer.
    if type(value) is bool:
        return True
    if type(value) is int:
        return MIN_INTEGER <= value <= MAX_INTEGER
    if type(value) is str:
        if len(value) > MAX_STRING_LENGTH or "\x00" in value:
            return False
        try:
            value.encode("utf-8")
        except UnicodeEncodeError:
            return False
        return True
    return False


def get_all(user_id: int) -> dict[str, SettingValue]:
    table = cast(sa.Table, model.UserSetting.__table__)
    rows = (
        db.session.connection()
        .execute(
            sa.select(table.c.name, table.c.value)
            .where(table.c.user_id == user_id)
            .order_by(table.c.name)
        )
        .all()
    )
    return {row.name: row.value for row in rows}


def update(user_id: int, changes: dict[str, Any]) -> dict[str, SettingValue]:
    # Any: values are validated strictly here before anything is written.
    for name, value in changes.items():
        if not is_valid_name(name):
            raise errors.ValidationError(f"Invalid setting name: {name!r}.")
        if value is not None and not is_valid_value(value):
            raise errors.ValidationError(f"Invalid setting value for {name!r}.")

    if not changes:
        return get_all(user_id)

    conn = db.session.connection()
    user_table = cast(sa.Table, model.User.__table__)
    # Lock the account row so concurrent creates, updates and cap checks
    # serialize without colliding on (user_id, name) or touching user.version.
    locked = conn.execute(
        sa.select(user_table.c.id).where(user_table.c.id == user_id).with_for_update()
    ).scalar_one_or_none()
    if locked is None:
        raise errors.AuthError("Insufficient privileges to do this.")

    existing = get_all(user_id)
    resulting = dict(existing)
    for name, value in changes.items():
        if value is None:
            resulting.pop(name, None)
        else:
            resulting[name] = value

    if len(resulting) > MAX_SETTINGS_PER_USER:
        raise errors.ValidationError(
            f"At most {MAX_SETTINGS_PER_USER} settings are allowed per account."
        )

    table = cast(sa.Table, model.UserSetting.__table__)
    now = util.utcnow()
    for name, value in changes.items():
        if value is None:
            if name in existing:
                conn.execute(
                    table.delete().where(
                        (table.c.user_id == user_id) & (table.c.name == name)
                    )
                )
            continue
        if (
            name in existing
            and type(existing[name]) is type(value)
            and existing[name] == value
        ):
            continue
        if name in existing:
            conn.execute(
                table.update()
                .where((table.c.user_id == user_id) & (table.c.name == name))
                .values(value=value, last_edit_time=now)
            )
        else:
            conn.execute(
                table.insert().values(
                    user_id=user_id,
                    name=name,
                    value=value,
                    last_edit_time=now,
                )
            )

    return dict(sorted(resulting.items()))
