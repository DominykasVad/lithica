import base64
from concurrent.futures import ThreadPoolExecutor
from threading import Barrier
from typing import Any

import pytest
import sqlalchemy as sa
from fastapi.testclient import TestClient

from lithica import db, errors, model
from lithica.api import resources
from lithica.app import create_app
from lithica.func import auth, user_settings, user_tokens, users, util
from lithica.tests.api.http import assert_error, assert_fits, ok, shipped_config
from lithica.tests.conftest import get_unique_name


@pytest.fixture
def site(config_injector, tmpdir):
    config_injector(shipped_config(str(tmpdir.mkdir("data"))))


def _token_header(user_name: str, token_value: str) -> dict[str, str]:
    credentials = base64.b64encode(f"{user_name}:{token_value}".encode()).decode()
    return {"Authorization": f"Token {credentials}", "Accept": "application/json"}


def _basic_header(user_name: str, password: str) -> dict[str, str]:
    credentials = base64.b64encode(f"{user_name}:{password}".encode()).decode()
    return {"Authorization": f"Basic {credentials}", "Accept": "application/json"}


def test_empty_write_merge_remove_and_types(client, site, user_factory):
    alice = user_factory(name="alice", rank=model.User.RANK_REGULAR)
    db.session.add(alice)
    db.session.flush()

    initial = ok(client.get("/user/alice/settings", user=alice))
    assert initial == {"values": {}}
    assert_fits(resources.UserSettings, initial)

    # Case-insensitive user name in path works for the account itself.
    written = ok(
        client.put(
            "/user/ALICE/settings",
            user=alice,
            body={
                "values": {
                    "sardonyx.theme": "dark",
                    "sardonyx.showNsfw": True,
                    "sardonyx.perPage": 50,
                    "aZ09._-": "",
                    "max_str": "x" * 256,
                    "max_int": (1 << 53) - 1,
                    "min_int": -((1 << 53) - 1),
                    "zero": 0,
                    "flag_false": False,
                    "x" * 64: "long-key",
                }
            },
        )
    )
    assert_fits(resources.UserSettings, written)
    assert written["values"] == {
        "aZ09._-": "",
        "flag_false": False,
        "max_int": (1 << 53) - 1,
        "max_str": "x" * 256,
        "min_int": -((1 << 53) - 1),
        "sardonyx.perPage": 50,
        "sardonyx.showNsfw": True,
        "sardonyx.theme": "dark",
        "x" * 64: "long-key",
        "zero": 0,
    }

    # Merge changes only the named keys and removes null keys; missing null is a no-op.
    merged = ok(
        client.put(
            "/user/alice/settings",
            user=alice,
            body={
                "values": {
                    "sardonyx.theme": "dracula",
                    "sardonyx.perPage": None,
                    "not.stored": None,
                    "zero": False,
                    "flag_false": 0,
                }
            },
        )
    )
    assert merged["values"]["sardonyx.theme"] == "dracula"
    assert "sardonyx.perPage" not in merged["values"]
    assert merged["values"]["sardonyx.showNsfw"] is True
    assert merged["values"]["zero"] is False
    assert type(merged["values"]["zero"]) is bool
    assert merged["values"]["flag_false"] == 0
    assert type(merged["values"]["flag_false"]) is int

    # Empty merge keeps everything intact.
    after_empty = ok(
        client.put("/user/alice/settings", user=alice, body={"values": {}})
    )
    assert after_empty == merged
    assert ok(client.get("/user/alice/settings", user=alice)) == merged


def test_rename_persists_and_delete_cascades(client, site, user_factory):
    alice = user_factory(name="alice", rank=model.User.RANK_REGULAR)
    db.session.add(alice)
    db.session.flush()
    user_id = alice.user_id

    ok(
        client.put(
            "/user/alice/settings",
            user=alice,
            body={"values": {"sardonyx.theme": "dark", "sardonyx.perPage": 100}},
        )
    )

    renamed = ok(
        client.put(
            "/user/alice",
            user=alice,
            body={"version": alice.version, "name": "alice2"},
        )
    )
    assert renamed["name"] == "alice2"

    # Settings follow the account under its new name; old name is refused.
    assert_error(client.get("/user/alice/settings", user=alice), errors.AuthError)
    after_rename = ok(client.get("/user/alice2/settings", user=alice))
    assert after_rename == {
        "values": {"sardonyx.perPage": 100, "sardonyx.theme": "dark"}
    }

    ok(
        client.delete(
            "/user/alice2",
            user=alice,
            body={"version": renamed["version"]},
        )
    )
    remaining = (
        db.session.query(model.UserSetting)
        .filter(model.UserSetting.user_id == user_id)
        .all()
    )
    assert remaining == []


def test_user_version_and_snapshots_untouched(client, site, user_factory):
    alice = user_factory(name="alice", rank=model.User.RANK_REGULAR)
    db.session.add(alice)
    db.session.flush()
    version_before = alice.version
    snapshots_before = db.session.query(model.Snapshot).count()

    ok(
        client.put(
            "/user/alice/settings",
            user=alice,
            body={"values": {"sardonyx.theme": "light"}},
        )
    )
    ok(
        client.put(
            "/user/alice/settings",
            user=alice,
            body={"values": {"sardonyx.theme": "dark", "sardonyx.showNsfw": True}},
        )
    )
    ok(
        client.put(
            "/user/alice/settings",
            user=alice,
            body={"values": {"sardonyx.theme": None}},
        )
    )

    db.session.expire_all()
    refreshed = users.get_user_by_name("alice")
    assert refreshed.version == version_before
    assert db.session.query(model.Snapshot).count() == snapshots_before


@pytest.mark.parametrize(
    "bad_values",
    [
        {"": "empty-name"},
        {"a" * 65: "name-too-long"},
        {"has space": "bad-char"},
        {"a/b": "slash"},
        {"a:b": "colon"},
        {"a\n": "newline"},
        {"café": "non-ascii"},
        {"str_too_long": "x" * 257},
        {"nul_char": "abc\x00def"},
        {"fraction": 1.5},
        {"whole_float": 1.0},
        {"int_too_large": 1 << 53},
        {"int_too_small": -(1 << 53)},
        {"list_value": ["a", "b"]},
        {"object_value": {"nested": True}},
    ],
)
def test_invalid_shape_refused_all_or_nothing(client, site, user_factory, bad_values):
    alice = user_factory(name="alice", rank=model.User.RANK_REGULAR)
    db.session.add(alice)
    db.session.flush()

    ok(
        client.put(
            "/user/alice/settings",
            user=alice,
            body={"values": {"existing": "keep"}},
        )
    )

    # Mix a valid change and a valid delete with the invalid item: nothing changes.
    payload = {"existing": None, "valid_new": "should-not-store", **bad_values}
    response = client.put("/user/alice/settings", user=alice, body={"values": payload})
    assert_error(response, errors.ValidationError)

    assert ok(client.get("/user/alice/settings", user=alice)) == {
        "values": {"existing": "keep"}
    }


def test_missing_or_non_object_values_refused(client, site, user_factory):
    alice = user_factory(name="alice", rank=model.User.RANK_REGULAR)
    db.session.add(alice)
    db.session.flush()

    assert_error(
        client.put("/user/alice/settings", user=alice, body={}),
        errors.MissingRequiredParameterError,
    )
    for bad in (None, [], "dark", 123, True):
        assert_error(
            client.put("/user/alice/settings", user=alice, body={"values": bad}),
            errors.InvalidParameterError,
        )


def test_max_64_settings_per_account(client, site, user_factory):
    alice = user_factory(name="alice", rank=model.User.RANK_REGULAR)
    db.session.add(alice)
    db.session.flush()

    full = {f"k{i:02d}": i for i in range(64)}
    saved = ok(client.put("/user/alice/settings", user=alice, body={"values": full}))
    assert len(saved["values"]) == 64

    # Updating an existing key at the cap succeeds.
    updated = ok(
        client.put("/user/alice/settings", user=alice, body={"values": {"k00": "v0"}})
    )
    assert updated["values"]["k00"] == "v0"
    assert len(updated["values"]) == 64

    # Adding a 65th key alongside a valid edit is refused all or nothing.
    refused = client.put(
        "/user/alice/settings",
        user=alice,
        body={"values": {"k00": "should-not-change", "k64": 64}},
    )
    assert_error(refused, errors.ValidationError)
    assert ok(client.get("/user/alice/settings", user=alice))["values"]["k00"] == "v0"

    # Removing one and adding one in the same PUT stays at 64 and succeeds.
    swapped = ok(
        client.put(
            "/user/alice/settings",
            user=alice,
            body={"values": {"k00": None, "k64": 64}},
        )
    )
    assert "k00" not in swapped["values"]
    assert swapped["values"]["k64"] == 64
    assert len(swapped["values"]) == 64


def test_only_self_allowed_and_missing_user_looks_identical(
    config_injector, tmpdir, committing_session
):
    config_injector(shipped_config(str(tmpdir.mkdir("auth-data"))))
    with db.session_scope():
        alice = users.create_user("alice", "secret123", "alice@example.com")
        alice.rank = model.User.RANK_REGULAR
        bob = users.create_user("bob", "secret123", "bob@example.com")
        bob.rank = model.User.RANK_REGULAR
        admin = users.create_user("admin", "secret123", "admin@example.com")
        admin.rank = model.User.RANK_ADMINISTRATOR
        db.session.add_all([alice, bob, admin])
        db.session.flush()

        alice_login_val = auth.generate_authorization_token()
        bob_login_val = auth.generate_authorization_token()
        admin_login_val = auth.generate_authorization_token()
        alice_app_val = auth.generate_app_token()

        alice_login = user_tokens.new_token(
            alice, True, model.UserToken.KIND_LOGIN, alice_login_val
        )
        bob_login = user_tokens.new_token(
            bob, True, model.UserToken.KIND_LOGIN, bob_login_val
        )
        admin_login = user_tokens.new_token(
            admin, True, model.UserToken.KIND_LOGIN, admin_login_val
        )
        alice_app = user_tokens.new_token(
            alice, True, model.UserToken.KIND_APP, alice_app_val
        )
        alice_app.note = "all rights"
        alice_app.rights = ["read", "write", "upload"]
        db.session.add_all([alice_login, bob_login, admin_login, alice_app])
        db.session.commit()

    http = TestClient(create_app(), follow_redirects=False)

    # Alice succeeds with both Basic auth and login token.
    res = http.put(
        "/user/alice/settings",
        headers=_basic_header("alice", "secret123"),
        json={"values": {"sardonyx.theme": "dark"}},
    )
    assert res.status_code == 200, res.text
    assert res.json() == {"values": {"sardonyx.theme": "dark"}}

    res = http.get(
        "/user/alice/settings",
        headers=_token_header("alice", alice_login_val),
    )
    assert res.status_code == 200, res.text
    assert res.json() == {"values": {"sardonyx.theme": "dark"}}

    # Anonymous, another user, an administrator, and Alice's own app token are
    # all refused on both GET and PUT — identically for existing and missing users,
    # and even when the PUT body is malformed JSON (auth runs before reading body).
    callers: list[tuple[str, dict[str, str]]] = [
        ("anonymous", {"Accept": "application/json"}),
        ("other-user", _token_header("bob", bob_login_val)),
        ("admin", _token_header("admin", admin_login_val)),
        ("self-app-token", _token_header("alice", alice_app_val)),
    ]
    for label, headers in callers:
        get_existing = http.get("/user/alice/settings", headers=headers)
        get_missing = http.get("/user/does-not-exist/settings", headers=headers)
        assert_error(get_existing, errors.AuthError)
        assert_error(get_missing, errors.AuthError)
        assert get_existing.status_code == get_missing.status_code
        assert get_existing.json() == get_missing.json(), label

        put_existing = http.put(
            "/user/alice/settings",
            headers=headers | {"Content-Type": "application/json"},
            content=b"{not-json",
        )
        put_missing = http.put(
            "/user/does-not-exist/settings",
            headers=headers | {"Content-Type": "application/json"},
            content=b"{not-json",
        )
        assert_error(put_existing, errors.AuthError)
        assert_error(put_missing, errors.AuthError)
        assert put_existing.status_code == put_missing.status_code
        assert put_existing.json() == put_missing.json(), label

    # Nothing changed from any refused caller.
    check = http.get(
        "/user/alice/settings",
        headers=_token_header("alice", alice_login_val),
    )
    assert check.json() == {"values": {"sardonyx.theme": "dark"}}


def test_concurrent_create_same_and_different_settings(
    config_injector, tmpdir, committing_session
):
    config_injector(shipped_config(str(tmpdir.mkdir("concurrent-user-settings"))))
    with db.session_scope():
        alice = model.User()
        alice.name = get_unique_name()
        alice.password_salt = "dummy"
        alice.password_hash = "dummy"
        alice.email = "alice@example.com"
        alice.rank = model.User.RANK_REGULAR
        alice.creation_time = util.utcnow()
        alice.avatar_style = model.User.AVATAR_GRAVATAR
        db.session.add(alice)
        db.session.flush()
        user_id = alice.user_id
        user_name = alice.name
        token_value = auth.generate_authorization_token()
        token = user_tokens.new_token(
            alice, True, model.UserToken.KIND_LOGIN, token_value
        )
        db.session.add(token)
        db.session.commit()

    # Two sessions creating the exact same new setting at the same time: neither fails.
    barrier = Barrier(2)

    def write_same(theme: str) -> dict[str, Any]:
        with db.session_scope():
            # Both sessions observe an empty table before either writes.
            assert user_settings.get_all(user_id) == {}
            barrier.wait(timeout=10)
            result = user_settings.update(user_id, {"sardonyx.theme": theme})
            db.session.commit()
            return result

    with ThreadPoolExecutor(max_workers=2) as executor:
        results = list(executor.map(write_same, ["dark", "light"]))
    assert all(r["sardonyx.theme"] in ("dark", "light") for r in results)

    with db.session_scope():
        stored = user_settings.get_all(user_id)
        assert stored["sardonyx.theme"] in ("dark", "light")
        row = db.session.scalars(
            sa.select(model.UserSetting).where(model.UserSetting.user_id == user_id)
        ).one()
        assert row.last_edit_time <= util.utcnow()

    # Two HTTP requests creating different settings concurrently: both survive, no 500.
    app = create_app()
    http_barrier = Barrier(2)

    def put_distinct(pair: tuple[str, Any]) -> int:
        key, value = pair
        http = TestClient(app, follow_redirects=False)
        http_barrier.wait(timeout=10)
        response = http.put(
            f"/user/{user_name}/settings",
            headers=_token_header(user_name, token_value),
            json={"values": {key: value}},
        )
        return response.status_code

    with ThreadPoolExecutor(max_workers=2) as executor:
        statuses = list(
            executor.map(
                put_distinct,
                [("sardonyx.perPage", 50), ("sardonyx.showNsfw", True)],
            )
        )
    assert statuses == [200, 200]

    with db.session_scope():
        stored = user_settings.get_all(user_id)
        assert stored["sardonyx.perPage"] == 50
        assert stored["sardonyx.showNsfw"] is True
        assert stored["sardonyx.theme"] in ("dark", "light")
