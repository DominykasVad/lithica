"""Saving edited character cards through PUT /modules/cards/post/{post_id}."""

import base64
import io
import zipfile
from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor
from copy import deepcopy
from threading import Barrier

import httpx2
import pytest
import sqlalchemy as sa

from lithica import config, db, errors, model, registry
from lithica.func import auth, documents, posts, user_tokens
from lithica.tests.api.http import assert_error, ok
from lithica.tests.conftest import ApiClient
from lithica.tests.modules import cards
from lithica.tests.modules.test_card_file_replace_concurrency import (
    committed_card,  # noqa: F401
)


@pytest.fixture(autouse=True)
def privileges(site: Callable[[list[str]], ApiClient]) -> None:
    config.config["privileges"].update(
        {
            "posts:edit:document": "regular",
            "posts:edit:typed_relations": "regular",
            "uploads:create": "regular",
        }
    )


def _upload_media(
    client: ApiClient,
    user: model.User,
    size: int = 40,
    *,
    tags: list[str] | None = None,
) -> int:
    return ok(
        client.post(
            "/posts",
            user=user,
            body={"safety": "safe", "tags": tags or []},
            files={"content": cards.picture(size)},
        )
    )["id"]


def _create_card(
    client: ApiClient,
    user: model.User,
    card_data: registry.Payload | None = None,
    **options: object,
) -> int:
    return ok(
        client.post(
            "/modules/cards/cards",
            user=user,
            body={
                "card": card_data if card_data is not None else cards.v3_card(),
                "safety": "safe",
                **options,
            },
        )
    )["post"]["id"]


def _create_lorebook(
    client: ApiClient,
    user: model.User,
    name: str = "World",
    *,
    tags: list[str] | None = None,
) -> int:
    return ok(
        client.post(
            "/modules/cards/lorebooks",
            user=user,
            body={
                "book": {"name": name, "entries": []},
                "safety": "safe",
                "tags": tags or [],
            },
        )
    )["post"]["id"]


def _put_card(
    client: ApiClient,
    post_id: int | str,
    body: dict[str, object],
    *,
    user: model.User | None = None,
    headers: dict[str, str] | None = None,
    fields: str | None = None,
) -> httpx2.Response:
    path = f"/modules/cards/post/{post_id}"
    if fields is not None:
        path += f"?fields={fields}"
    return client.put(path, user=user, headers=headers, body=body)


def _relations(card_id: int) -> set[tuple[int, str]]:
    return {
        (row.from_post_id, row.type)
        for row in db.session.scalars(
            sa.select(model.PostTypedRelation).where(
                model.PostTypedRelation.to_post_id == card_id
            )
        )
    }


def _app_token_headers(user: model.User, rights: list[str]) -> dict[str, str]:
    raw = auth.generate_app_token()
    token = user_tokens.new_token(user, True, model.UserToken.KIND_APP, raw)
    token.note = "test"
    token.rights = rights
    db.session.add(token)
    db.session.flush()
    encoded = base64.b64encode(f"{user.name}:{raw}".encode()).decode()
    return {"Authorization": f"Token {encoded}", "Accept": "application/json"}


def test_edit_each_field_alone_and_all_together_and_fields_param(
    site: Callable[[list[str]], ApiClient], user: model.User
) -> None:
    client = site(["cards"])
    pic1 = _upload_media(client, user, 41)
    pic2 = _upload_media(client, user, 42)
    book1 = _create_lorebook(client, user, "Book One")
    book2 = _create_lorebook(client, user, "Book Two")

    card_id = _create_card(
        client,
        user,
        cards.v3_card(name="Original", description="Hello"),
        images=[{"role": "avatar", "postId": pic1}],
    )

    # 1. card alone (with default note)
    doc = ok(client.get(f"/post/{card_id}/document", user=user))
    edited = deepcopy(doc["data"]["card"])
    edited["data"]["description"] = "Changed"
    edited["data"]["extensions"] = {"custom": {"nested": [1, 2, 3]}}
    edited["data"]["group_only_greetings"] = ["Group hi"]
    edited["extra_top"] = "preserved"
    res = ok(
        _put_card(
            client,
            card_id,
            {"version": 0, "card": edited},
            user=user,
            fields="id,card",
        )
    )
    assert res["version"] == 1
    assert res["changed"] is True
    assert set(res["post"]) == {"id", "card"}
    assert res["post"]["card"]["name"] == "Original"
    assert documents.get_version(posts.get_post_by_id(card_id), 1).note == "Edited."
    stored_doc = ok(client.get(f"/post/{card_id}/document", user=user))
    assert stored_doc["data"]["card"] == edited

    # 2. lorebooks alone
    res = ok(
        _put_card(
            client,
            card_id,
            {"version": 1, "lorebooks": [book2, book1], "note": "Linked books."},
            user=user,
        )
    )
    assert res["version"] == 2 and res["changed"] is True
    assert (
        documents.get_version(posts.get_post_by_id(card_id), 2).note == "Linked books."
    )
    view = ok(client.get(f"/modules/cards/post/{card_id}", user=user))
    assert [b["id"] for b in view["lorebooks"]] == [book2, book1]

    # 3. avatar alone
    res = ok(_put_card(client, card_id, {"version": 2, "avatar": pic2}, user=user))
    assert res["version"] == 3 and res["changed"] is True
    assert _relations(card_id) == {(pic2, "avatar-of")}

    # 4. all together
    edited2 = deepcopy(edited)
    edited2["data"]["name"] = "Renamed"
    res = ok(
        _put_card(
            client,
            card_id,
            {
                "version": 3,
                "card": edited2,
                "lorebooks": [book1],
                "avatar": pic1,
                "keepOldAvatar": True,
                "note": "All fields.",
            },
            user=user,
        )
    )
    assert res["version"] == 4 and res["changed"] is True
    assert _relations(card_id) == {(pic1, "avatar-of"), (pic2, "avatar-of")}
    view = ok(client.get(f"/modules/cards/post/{card_id}", user=user))
    assert view["name"] == "Renamed"
    assert [b["id"] for b in view["lorebooks"]] == [book1]
    assert view["avatar"]["id"] == pic1


@pytest.mark.parametrize(
    ("initial", "expected_spec"),
    [
        (cards.V1_CARD, "v1"),
        (cards.v2_card(name="V2 Card"), "v2"),
        (cards.v3_card(name="V3 Card"), "v3"),
    ],
)
def test_v1_v2_v3_and_v2_to_v3_upgrade(
    site: Callable[[list[str]], ApiClient],
    user: model.User,
    initial: registry.Payload,
    expected_spec: str,
) -> None:
    client = site(["cards"])
    card_id = _create_card(client, user, initial)
    doc = ok(client.get(f"/post/{card_id}/document", user=user))
    edited = deepcopy(doc["data"]["card"])
    target = edited["data"] if "data" in edited else edited
    target["description"] = "Edited description"

    res = ok(_put_card(client, card_id, {"version": 0, "card": edited}, user=user))
    assert res["version"] == 1 and res["changed"] is True
    view = ok(client.get(f"/modules/cards/post/{card_id}", user=user))
    assert view["spec"] == expected_spec
    assert view["description"] == "Edited description"

    if expected_spec == "v2":
        upgraded = deepcopy(edited)
        upgraded["spec"] = "chara_card_v3"
        upgraded["spec_version"] = "3.0"
        res2 = ok(
            _put_card(client, card_id, {"version": 1, "card": upgraded}, user=user)
        )
        assert res2["version"] == 2 and res2["changed"] is True
        view2 = ok(client.get(f"/modules/cards/post/{card_id}", user=user))
        assert view2["spec"] == "v3"


def test_stale_version_no_change_and_nothing_named(
    site: Callable[[list[str]], ApiClient], user: model.User
) -> None:
    client = site(["cards"])
    card_id = _create_card(client, user, cards.v3_card(name="Stable"))
    doc = ok(client.get(f"/post/{card_id}/document", user=user))

    # No change: equal data makes no new version, changed is False
    res = ok(
        _put_card(
            client, card_id, {"version": 0, "card": doc["data"]["card"]}, user=user
        )
    )
    assert res["version"] == 0 and res["changed"] is False

    # Nothing named
    assert_error(
        _put_card(client, card_id, {"version": 0}, user=user),
        errors.ValidationError,
        "Nothing to change.",
    )
    assert_error(
        _put_card(client, card_id, {"version": 0, "note": "Only note"}, user=user),
        errors.ValidationError,
        "Nothing to change.",
    )

    # Stale version -> 409 IntegrityError
    edited = deepcopy(doc["data"]["card"])
    edited["data"]["description"] = "v1"
    ok(_put_card(client, card_id, {"version": 0, "card": edited}, user=user))
    edited["data"]["description"] = "v2"
    stale = _put_card(client, card_id, {"version": 0, "card": edited}, user=user)
    assert stale.status_code == 409
    assert_error(stale, errors.IntegrityError)
    assert documents.get(posts.get_post_by_id(card_id)).version == 1


def test_refusals_and_embedded_markers_preserved(
    site: Callable[[list[str]], ApiClient], user: model.User
) -> None:
    client = site(["cards"])
    # Create a card with an embedded data URI initially so the stored document has
    # an {"embedded": ...} marker that must remain valid on subsequent edits.
    with_embedded = cards.v3_card(name="Embedded")
    with_embedded["data"]["extensions"] = {
        "icon": "data:image/png;base64,AAAA",
    }
    with_embedded["data"]["assets"] = [
        {"type": "icon", "uri": "ccdefault:", "name": "main", "ext": "png"}
    ]
    card_id = _create_card(client, user, with_embedded)
    doc = ok(client.get(f"/post/{card_id}/document", user=user))
    stored_card = doc["data"]["card"]
    assert stored_card["data"]["extensions"]["icon"] == {
        "embedded": {"type": "image/png", "name": "icon", "size": 3}
    }

    # Keeping the {"embedded": ...} marker and identical assets succeeds.
    ok_edit = deepcopy(stored_card)
    ok_edit["data"]["description"] = "Still valid"
    res = ok(_put_card(client, card_id, {"version": 0, "card": ok_edit}, user=user))
    assert res["version"] == 1 and res["changed"] is True

    # Not a card
    assert_error(
        _put_card(client, card_id, {"version": 1, "card": {"foo": "bar"}}, user=user),
        errors.ValidationError,
    )

    # Empty / whitespace name
    for bad_name in ("", "   \t\n  "):
        bad = deepcopy(ok_edit)
        bad["data"]["name"] = bad_name
        assert_error(
            _put_card(client, card_id, {"version": 1, "card": bad}, user=user),
            errors.ValidationError,
        )

    # Base64 data URI refused
    bad_uri = deepcopy(ok_edit)
    bad_uri["data"]["description"] = "pic data:image/png;base64,AAAA"
    err = assert_error(
        _put_card(client, card_id, {"version": 1, "card": bad_uri}, user=user),
        errors.ValidationError,
    )
    assert "base64" in err["description"]

    # NUL refused
    bad_nul = deepcopy(ok_edit)
    bad_nul["data"]["description"] = "bad\x00text"
    err = assert_error(
        _put_card(client, card_id, {"version": 1, "card": bad_nul}, user=user),
        errors.ValidationError,
    )
    assert "NUL" in err["description"]

    # Lone surrogate refused (call editing directly since JSON transport may reject)
    bad_surrogate = deepcopy(ok_edit)
    bad_surrogate["data"]["description"] = "bad\ud800text"
    with pytest.raises(errors.ValidationError, match="surrogate"):
        from lithica.modules.cards import editing

        editing.check_storable(bad_surrogate, "Card")

    # character_book refused
    bad_book = deepcopy(ok_edit)
    bad_book["data"]["character_book"] = {"name": "Inline", "entries": []}
    err = assert_error(
        _put_card(client, card_id, {"version": 1, "card": bad_book}, user=user),
        errors.ValidationError,
    )
    assert "lorebooks" in err["description"]

    # assets changed (modified, removed, or missing vs empty list)
    bad_assets = deepcopy(ok_edit)
    bad_assets["data"]["assets"] = []
    err = assert_error(
        _put_card(client, card_id, {"version": 1, "card": bad_assets}, user=user),
        errors.ValidationError,
    )
    assert "assets" in err["description"]
    bad_assets_missing = deepcopy(ok_edit)
    del bad_assets_missing["data"]["assets"]
    err = assert_error(
        _put_card(
            client, card_id, {"version": 1, "card": bad_assets_missing}, user=user
        ),
        errors.ValidationError,
    )
    assert "assets" in err["description"]

    # Card without assets refuses adding assets=[]
    no_assets_id = _create_card(client, user, cards.v3_card(name="No Assets"))
    no_assets_doc = ok(client.get(f"/post/{no_assets_id}/document", user=user))
    added_assets = deepcopy(no_assets_doc["data"]["card"])
    added_assets["data"]["assets"] = []
    err = assert_error(
        _put_card(
            client, no_assets_id, {"version": 0, "card": added_assets}, user=user
        ),
        errors.ValidationError,
    )
    assert "assets" in err["description"]

    # keepOldAvatar without avatar
    err = assert_error(
        _put_card(
            client,
            card_id,
            {"version": 1, "card": ok_edit, "keepOldAvatar": True},
            user=user,
        ),
        errors.ValidationError,
    )
    assert "keepOldAvatar" in err["description"]

    # Lorebook validation: duplicates, >100, non-lorebook, missing
    book = _create_lorebook(client, user, "Real")
    media_id = _upload_media(client, user, 51)
    assert_error(
        _put_card(
            client, card_id, {"version": 1, "lorebooks": [book, book]}, user=user
        ),
        errors.ValidationError,
    )
    assert_error(
        _put_card(
            client, card_id, {"version": 1, "lorebooks": list(range(1, 102))}, user=user
        ),
        errors.ValidationError,
    )
    assert_error(
        _put_card(client, card_id, {"version": 1, "lorebooks": [media_id]}, user=user),
        errors.ValidationError,
    )
    assert_error(
        _put_card(client, card_id, {"version": 1, "lorebooks": [999999]}, user=user),
        errors.ValidationError,
    )

    # Avatar validation: missing, non-media (card, lorebook), fileless
    assert_error(
        _put_card(client, card_id, {"version": 1, "avatar": 999999}, user=user),
        errors.ValidationError,
    )
    assert_error(
        _put_card(client, card_id, {"version": 1, "avatar": book}, user=user),
        errors.ValidationError,
    )
    assert_error(
        _put_card(client, card_id, {"version": 1, "avatar": no_assets_id}, user=user),
        errors.ValidationError,
    )

    # Note too long
    assert_error(
        _put_card(
            client,
            card_id,
            {"version": 1, "card": ok_edit, "note": "x" * 257},
            user=user,
        ),
        errors.ValidationError,
    )


def test_avatar_transitions_and_exports_use_new_picture(
    site: Callable[[list[str]], ApiClient], user: model.User
) -> None:
    client = site(["cards"])
    pic1 = _upload_media(client, user, 40)
    pic2 = _upload_media(client, user, 60)
    pic3 = _upload_media(client, user, 80)

    card_id = _create_card(
        client,
        user,
        cards.v3_card(name="Avatar Card"),
        images=[{"role": "avatar", "postId": pic1}],
    )

    # Same avatar again -> no change, relation stays
    same = ok(_put_card(client, card_id, {"version": 0, "avatar": pic1}, user=user))
    assert same["version"] == 0 and same["changed"] is False
    assert _relations(card_id) == {(pic1, "avatar-of")}

    # New avatar with keepOldAvatar=False (default): old loses avatar-of, post stays
    ok(_put_card(client, card_id, {"version": 0, "avatar": pic2}, user=user))
    assert _relations(card_id) == {(pic2, "avatar-of")}
    assert posts.try_get_post_by_id(pic1) is not None

    # Export as PNG and CHARX uses pic2
    png_resp = client.post(
        f"/modules/cards/post/{card_id}/export",
        user=user,
        body={"format": "png"},
    )
    assert png_resp.status_code == 200
    assert png_resp.content[:8] == b"\x89PNG\r\n\x1a\n"
    from PIL import Image

    with (
        Image.open(io.BytesIO(png_resp.content)) as exported_img,
        Image.open(io.BytesIO(cards.picture(60))) as expected_img,
    ):
        assert (
            exported_img.convert("RGBA").tobytes()
            == expected_img.convert("RGBA").tobytes()
        )

    charx_resp = client.post(
        f"/modules/cards/post/{card_id}/export",
        user=user,
        body={"format": "charx"},
    )
    assert charx_resp.status_code == 200
    with zipfile.ZipFile(io.BytesIO(charx_resp.content)) as zf:
        icon_entries = [n for n in zf.namelist() if n.startswith("assets/icon/")]
        assert len(icon_entries) == 1
        assert zf.read(icon_entries[0]) == cards.picture(60)

    # New avatar with keepOldAvatar=True: old becomes alternate
    ok(
        _put_card(
            client,
            card_id,
            {"version": 1, "avatar": pic3, "keepOldAvatar": True},
            user=user,
        )
    )
    assert _relations(card_id) == {(pic2, "avatar-of"), (pic3, "avatar-of")}

    # Set avatar to null with keepOldAvatar=False: pic3 loses avatar-of, pic2 stays
    ok(_put_card(client, card_id, {"version": 2, "avatar": None}, user=user))
    assert _relations(card_id) == {(pic2, "avatar-of")}
    assert ok(client.get(f"/modules/cards/post/{card_id}", user=user))["avatar"] is None


def test_privileges_app_tokens_and_not_found(
    site: Callable[[list[str]], ApiClient],
    user: model.User,
    user_factory: Callable[..., model.User],
) -> None:
    client = site(["cards"])
    pic = _upload_media(client, user, 45)
    card_id = _create_card(client, user, cards.v3_card(name="Priv Card"))
    doc = ok(client.get(f"/post/{card_id}/document", user=user))
    edited = deepcopy(doc["data"]["card"])
    edited["data"]["description"] = "Edited"

    # Missing posts:edit:document
    config.config["privileges"]["posts:edit:document"] = "administrator"
    assert_error(
        _put_card(client, card_id, {"version": 0, "card": edited}, user=user),
        errors.AuthError,
    )
    config.config["privileges"]["posts:edit:document"] = "regular"

    # Missing posts:edit:typed_relations when sending avatar
    config.config["privileges"]["posts:edit:typed_relations"] = "administrator"
    assert_error(
        _put_card(client, card_id, {"version": 0, "avatar": pic}, user=user),
        errors.AuthError,
    )
    # Without avatar, posts:edit:document alone is enough
    res = ok(_put_card(client, card_id, {"version": 0, "card": edited}, user=user))
    assert res["version"] == 1
    config.config["privileges"]["posts:edit:typed_relations"] = "regular"

    # App tokens: read refused, write allowed
    read_headers = _app_token_headers(user, ["read"])
    write_headers = _app_token_headers(user, ["write"])
    assert_error(
        _put_card(
            client, card_id, {"version": 1, "card": edited}, headers=read_headers
        ),
        errors.AuthError,
    )
    edited2 = deepcopy(edited)
    edited2["data"]["description"] = "By write app token"
    res2 = ok(
        _put_card(
            client,
            card_id,
            {"version": 1, "card": edited2, "avatar": pic},
            headers=write_headers,
        )
    )
    assert res2["version"] == 2 and res2["changed"] is True

    # Missing and non-card posts -> 404
    assert_error(
        _put_card(client, 999999, {"version": 0, "card": edited}, user=user),
        posts.PostNotFoundError,
    )
    assert_error(
        _put_card(client, pic, {"version": 0, "card": edited}, user=user),
        errors.NotFoundError,
    )


def test_nsfw_login_hides_cards_and_allows_already_linked_books(
    site: Callable[[list[str]], ApiClient], user: model.User
) -> None:
    client = site(["cards"])
    nsfw_book = _create_lorebook(client, user, "NSFW Book", tags=["nsfw"])
    safe_card = _create_card(client, user, cards.v3_card(name="Safe Card"))
    nsfw_card = _create_card(
        client,
        user,
        cards.v3_card(name="NSFW Card"),
        tags=["nsfw"],
    )
    # Link nsfw_book to safe_card while logged in
    ok(
        _put_card(
            client, safe_card, {"version": 0, "lorebooks": [nsfw_book]}, user=user
        )
    )

    config.config["visibility"] = "nsfw-login"
    edited = cards.v3_card(name="Probed")
    edited["data"].pop("character_book", None)

    # Anonymous visitor without edit privilege gets 403 for missing, hidden, and visible
    for target_id in (999999, nsfw_card, safe_card):
        resp = _put_card(client, target_id, {"version": 0, "card": edited})
        assert resp.status_code == 403
        assert_error(resp, errors.AuthError)

    # Even if anonymous had edit privilege, hidden card and missing card give same 404
    config.config["privileges"]["posts:edit:document"] = "anonymous"
    for target_id in (999999, nsfw_card):
        resp = _put_card(client, target_id, {"version": 0, "card": edited})
        assert resp.status_code == 404
        assert_error(resp, posts.PostNotFoundError)

    # Safe card already linking nsfw_book can still be saved with [nsfw_book]
    res = ok(
        _put_card(
            client,
            safe_card,
            {"version": 1, "lorebooks": [nsfw_book], "card": edited},
        )
    )
    assert res["version"] == 2 and res["changed"] is True

    # Adding an unlinked hidden lorebook is refused
    other_nsfw_book = _create_lorebook(client, user, "Other NSFW", tags=["nsfw"])
    assert_error(
        _put_card(
            client,
            safe_card,
            {"version": 2, "lorebooks": [nsfw_book, other_nsfw_book]},
        ),
        errors.ValidationError,
    )


def test_concurrent_saves_same_version_one_wins_one_409(
    committed_card: tuple[int, int, int],  # noqa: F811
) -> None:
    post_id, user_id, _post_version = committed_card
    with db.session_scope():
        post = posts.get_post_by_id(post_id)
        doc = documents.get(post)
        base_card = deepcopy(doc.data["card"])
        base_version = doc.version

    barrier = Barrier(2)

    def save(label: str) -> str:
        from lithica.modules.cards import editing

        with db.session_scope():
            user = db.session.get(model.User, user_id)
            assert user is not None
            post = posts.get_post_by_id(post_id)
            edited = deepcopy(base_card)
            edited["data"]["description"] = label
            barrier.wait(10)
            try:
                editing.update_card(
                    post,
                    base_version,
                    user,
                    card=edited,
                    has_card=True,
                    lorebooks=None,
                    has_lorebooks=False,
                    avatar=None,
                    has_avatar=False,
                    keep_old_avatar=False,
                    note=label,
                )
                db.session.commit()
                return "ok"
            except errors.IntegrityError:
                db.session.rollback()
                return "409"

    with ThreadPoolExecutor(max_workers=2) as pool:
        f1 = pool.submit(save, "first")
        f2 = pool.submit(save, "second")
        outcomes = sorted([f1.result(20), f2.result(20)])

    assert outcomes == ["409", "ok"]
    with db.session_scope():
        assert documents.get(posts.get_post_by_id(post_id)).version == base_version + 1


def test_creator_tag_follows_creator_and_preserves_other_tags(
    site: Callable[[list[str]], ApiClient],
    user: model.User,
    tag_category_factory: Callable[..., model.TagCategory],
) -> None:
    client = site(["cards"])
    creator_cat = tag_category_factory(name="creator")
    db.session.add(creator_cat)
    db.session.flush()

    card_id = _create_card(
        client,
        user,
        cards.v3_card(name="Creator Card", creator="Alice", tags=["fantasy"]),
        tags=["manual_tag"],
    )
    post = posts.get_post_by_id(card_id)
    assert {t.first_name for t in post.tags} == {"alice", "fantasy", "manual_tag"}
    initial_post_version = post.version
    initial_snapshots = db.session.scalar(
        sa.select(sa.func.count())
        .select_from(model.Snapshot)
        .where(
            model.Snapshot.resource_type == "post",
            model.Snapshot.resource_pkey == card_id,
        )
    )
    assert initial_snapshots is not None

    # 1. Edit description and card's own tags without changing creator:
    #    no tag changes, post version and snapshot count stay unchanged.
    doc = ok(client.get(f"/post/{card_id}/document", user=user))
    edited = deepcopy(doc["data"]["card"])
    edited["data"]["description"] = "New desc"
    edited["data"]["tags"] = ["scifi", "space"]
    ok(_put_card(client, card_id, {"version": 0, "card": edited}, user=user))
    db.session.refresh(post)
    assert {t.first_name for t in post.tags} == {"alice", "fantasy", "manual_tag"}
    assert post.version == initial_post_version

    # 2. Other spelling (alias) of the same creator tag:
    #    post.tags, post.version and snapshot count stay unchanged.
    alice_tag = next(t for t in post.tags if t.first_name == "alice")
    alice_tag.names.append(model.TagName("alice_alias", 1))
    db.session.flush()
    edited2 = deepcopy(edited)
    edited2["data"]["creator"] = "Alice Alias"
    ok(_put_card(client, card_id, {"version": 1, "card": edited2}, user=user))
    db.session.refresh(post)
    assert {t.first_name for t in post.tags} == {"alice", "fantasy", "manual_tag"}
    assert post.version == initial_post_version

    # 3. Change creator to a brand new tag without tags:create privilege:
    #    old creator tag removed, new tag created in category 'creator',
    #    other tags stay, post version bumped and snapshot made.
    config.config["privileges"]["tags:create"] = "administrator"
    edited3 = deepcopy(edited2)
    edited3["data"]["creator"] = "Bob New"
    ok(_put_card(client, card_id, {"version": 2, "card": edited3}, user=user))
    db.session.refresh(post)
    assert {t.first_name for t in post.tags} == {"bob_new", "fantasy", "manual_tag"}
    bob_tag = next(t for t in post.tags if t.first_name == "bob_new")
    assert bob_tag.category.name == "creator"
    assert post.version == initial_post_version + 1
    after_change_snapshots = db.session.scalar(
        sa.select(sa.func.count())
        .select_from(model.Snapshot)
        .where(
            model.Snapshot.resource_type == "post",
            model.Snapshot.resource_pkey == card_id,
        )
    )
    assert after_change_snapshots == initial_snapshots + 1

    # 4. Empty the creator: old creator tag removed, other tags stay,
    #    post version bumped and snapshot made.
    edited4 = deepcopy(edited3)
    edited4["data"]["creator"] = "   "
    ok(_put_card(client, card_id, {"version": 3, "card": edited4}, user=user))
    db.session.refresh(post)
    assert {t.first_name for t in post.tags} == {"fantasy", "manual_tag"}
    assert post.version == initial_post_version + 2
    after_empty_snapshots = db.session.scalar(
        sa.select(sa.func.count())
        .select_from(model.Snapshot)
        .where(
            model.Snapshot.resource_type == "post",
            model.Snapshot.resource_pkey == card_id,
        )
    )
    assert after_empty_snapshots == initial_snapshots + 2


def test_creator_change_keeps_non_creator_category_tag(
    site: Callable[[list[str]], ApiClient],
    user: model.User,
    tag_category_factory: Callable[..., model.TagCategory],
) -> None:
    client = site(["cards"])
    creator_cat = tag_category_factory(name="creator")
    db.session.add(creator_cat)
    db.session.flush()

    # Create ordinary tag 'fantasy' in the default category first, then create a
    # card whose creator is "Fantasy" and whose tags also include "fantasy".
    posts.create_post(cards.picture(70), ["fantasy"], user)
    db.session.flush()

    card_id = _create_card(
        client,
        user,
        cards.v3_card(name="Genre Maker", creator="Fantasy", tags=["fantasy"]),
    )
    post = posts.get_post_by_id(card_id)
    fantasy_tag = next(t for t in post.tags if t.first_name == "fantasy")
    assert fantasy_tag.category.name != "creator"

    # Changing creator to "Bob" must keep the default-category 'fantasy' tag
    # while adding 'bob' in the 'creator' category.
    doc = ok(client.get(f"/post/{card_id}/document", user=user))
    edited = deepcopy(doc["data"]["card"])
    edited["data"]["creator"] = "Bob"
    ok(_put_card(client, card_id, {"version": 0, "card": edited}, user=user))
    db.session.refresh(post)
    assert {t.first_name for t in post.tags} == {"fantasy", "bob"}
    bob_tag = next(t for t in post.tags if t.first_name == "bob")
    assert bob_tag.category.name == "creator"

    # Changing creator again from "Bob" (category 'creator') to "Carol" removes
    # 'bob', adds 'carol', and still keeps 'fantasy'.
    edited2 = deepcopy(edited)
    edited2["data"]["creator"] = "Carol"
    ok(_put_card(client, card_id, {"version": 1, "card": edited2}, user=user))
    db.session.refresh(post)
    assert {t.first_name for t in post.tags} == {"fantasy", "carol"}


def _put_lorebook(
    client: ApiClient,
    post_id: int | str,
    body: dict[str, object],
    *,
    user: model.User | None = None,
    headers: dict[str, str] | None = None,
    fields: str | None = None,
) -> httpx2.Response:
    path = f"/modules/cards/lorebook/{post_id}"
    if fields is not None:
        path += f"?fields={fields}"
    return client.put(path, user=user, headers=headers, body=body)


def test_lorebook_edit_basics_and_linking_cards_see_edit(
    site: Callable[[list[str]], ApiClient], user: model.User
) -> None:
    client = site(["cards"])
    book_id = ok(
        client.post(
            "/modules/cards/lorebooks",
            user=user,
            body={
                "book": {
                    "name": "World V2",
                    "description": "Old",
                    "entries": [
                        {
                            "keys": ["city"],
                            "content": "Old city",
                            "enabled": True,
                            "insertion_order": 1,
                        }
                    ],
                },
                "spec": "v2",
                "safety": "safe",
            },
        )
    )["post"]["id"]
    card1_data = cards.v3_card(name="Card One")
    card1_data["data"].pop("character_book", None)
    card2_data = cards.v3_card(name="Card Two")
    card2_data["data"].pop("character_book", None)
    card1 = _create_card(client, user, card1_data, lorebooks=[book_id])
    card2 = _create_card(client, user, card2_data, lorebooks=[book_id])

    doc = ok(client.get(f"/post/{book_id}/document", user=user))
    assert doc["data"]["spec"] == "card_v2"

    # No change -> changed is False, no new version
    same = ok(
        _put_lorebook(
            client, book_id, {"version": 0, "book": doc["data"]["book"]}, user=user
        )
    )
    assert same["version"] == 0 and same["changed"] is False

    # Edit book, preserving unknown fields/extensions and keeping spec v2
    edited_book = deepcopy(doc["data"]["book"])
    edited_book["name"] = "World Renamed"
    edited_book["extensions"] = {"custom": True}
    edited_book["extra_field"] = 42
    edited_book["entries"].append(
        {
            "keys": ["forest"],
            "content": "Deep woods",
            "enabled": True,
            "insertion_order": 2,
        }
    )
    res = ok(
        _put_lorebook(
            client,
            book_id,
            {"version": 0, "book": edited_book},
            user=user,
            fields="id,lorebook",
        )
    )
    assert res["version"] == 1 and res["changed"] is True
    assert set(res["post"]) == {"id", "lorebook"}
    assert res["post"]["lorebook"] == {"name": "World Renamed", "entryCount": 2}
    assert documents.get_version(posts.get_post_by_id(book_id), 1).note == "Edited."

    stored_doc = ok(client.get(f"/post/{book_id}/document", user=user))
    assert stored_doc["data"]["spec"] == "card_v2"
    assert stored_doc["data"]["book"] == edited_book

    # Every linking card sees the updated lorebook name, count, and entries
    for cid in (card1, card2):
        view = ok(client.get(f"/modules/cards/post/{cid}", user=user))
        assert view["lorebooks"] == [
            {"id": book_id, "name": "World Renamed", "entryCount": 2}
        ]
        assert len(view["lorebook"]["entries"]) == 2
        assert view["lorebook"]["entries"][1]["content"] == "Deep woods"

    # Stale version -> 409 IntegrityError
    stale = _put_lorebook(
        client, book_id, {"version": 0, "book": edited_book}, user=user
    )
    assert stale.status_code == 409
    assert_error(stale, errors.IntegrityError)


def test_lorebook_refusals_privileges_and_nsfw_login(
    site: Callable[[list[str]], ApiClient], user: model.User
) -> None:
    client = site(["cards"])
    safe_book = _create_lorebook(client, user, "Safe Book")
    nsfw_book = _create_lorebook(client, user, "NSFW Book", tags=["nsfw"])
    card_id = _create_card(client, user, cards.v3_card(name="Not A Book"))

    # Missing book parameter
    assert_error(
        _put_lorebook(client, safe_book, {"version": 0}, user=user),
        errors.MissingRequiredParameterError,
    )

    # Base64 data URI and NUL refused
    err = assert_error(
        _put_lorebook(
            client,
            safe_book,
            {
                "version": 0,
                "book": {"name": "Bad", "description": "data:image/png;base64,AAAA"},
            },
            user=user,
        ),
        errors.ValidationError,
    )
    assert "base64" in err["description"]
    err = assert_error(
        _put_lorebook(
            client,
            safe_book,
            {"version": 0, "book": {"name": "Bad\x00Name", "entries": []}},
            user=user,
        ),
        errors.ValidationError,
    )
    assert "NUL" in err["description"]

    # Non-lorebook and missing -> 404 LorebookNotFoundError
    for bad_id in (999999, card_id):
        resp = _put_lorebook(
            client,
            bad_id,
            {"version": 0, "book": {"name": "X", "entries": []}},
            user=user,
        )
        assert resp.status_code == 404

    # App tokens: read refused, write allowed
    read_headers = _app_token_headers(user, ["read"])
    write_headers = _app_token_headers(user, ["write"])
    assert_error(
        _put_lorebook(
            client,
            safe_book,
            {"version": 0, "book": {"name": "Updated", "entries": []}},
            headers=read_headers,
        ),
        errors.AuthError,
    )
    res = ok(
        _put_lorebook(
            client,
            safe_book,
            {"version": 0, "book": {"name": "Updated", "entries": []}},
            headers=write_headers,
        )
    )
    assert res["version"] == 1 and res["changed"] is True

    # nsfw-login: anonymous visitor learns nothing
    config.config["visibility"] = "nsfw-login"
    for target_id in (999999, nsfw_book, safe_book):
        resp = _put_lorebook(
            client,
            target_id,
            {"version": 0, "book": {"name": "Probe", "entries": []}},
        )
        assert resp.status_code == 403
        assert_error(resp, errors.AuthError)

    config.config["privileges"]["posts:edit:document"] = "anonymous"
    for target_id in (999999, nsfw_book):
        resp = _put_lorebook(
            client,
            target_id,
            {"version": 0, "book": {"name": "Probe", "entries": []}},
        )
        assert resp.status_code == 404
