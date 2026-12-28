"""Tests for card and lorebook document-version read routes."""

import json
import zlib
from copy import deepcopy

from lithica import config, db, model
from lithica.func import documents, posts, site_settings
from lithica.modules.cards import api
from lithica.tests.api.http import assert_error, ok
from lithica.tests.modules import cards
from lithica.tests.modules.test_card_upload_documents import upload


def _create_lorebook(user, name: str, content: str, spec: str = "card_v3") -> int:
    post = posts.create_fileless_post("lorebook", user)
    db.session.flush()
    documents.create(
        post,
        "lorebook",
        {
            "spec": spec,
            "book": {"name": name, "entries": [{"content": content}]},
        },
        user,
        note=f"Created {name}",
    )
    return post.post_id


def _create_media(client, user, size: int = 12) -> int:
    return ok(
        client.post(
            "/posts",
            user=user,
            body={"safety": "safe"},
            files={"content": cards.picture(size)},
        )
    )["id"]


def test_card_version_returns_historical_text_and_metadata(site, user):
    client = site(["cards"])
    source = cards.v2_card()
    post_id = upload(client, user, source)
    post = posts.get_post_by_id(post_id)

    v1_data = deepcopy(documents.get(post).data)
    v1_data["card"]["data"]["name"] = "Updated Name"
    v1_data["card"]["data"]["description"] = "Updated description"
    v1_data["card"]["data"].update(
        nickname="Keeper",
        group_only_greetings=["Hello, all."],
        extensions={"depth_prompt": {"prompt": "Stay dry.", "depth": 1}},
    )
    documents.write(post, v1_data, 0, user, note="Edited text")
    db.session.commit()

    v0 = ok(
        client.get(
            f"/modules/cards/post/{post_id}/document-version/0",
            user=user,
        )
    )
    assert v0["version"]["number"] == 0
    assert v0["card"]["postId"] == post_id
    assert v0["card"]["name"] == source["data"]["name"]
    assert v0["card"]["description"] == source["data"]["description"]
    assert v0["card"]["nickname"] == ""
    assert v0["card"]["groupOnlyGreetings"] == []
    assert v0["card"]["characterNote"] is None
    # Current-file and archive fields are absent from CardVersion.
    for excluded in (
        "format",
        "images",
        "imagesRead",
        "links",
        "references",
        "archiveQueued",
        "untrackedLinks",
    ):
        assert excluded not in v0["card"]

    v1 = ok(
        client.get(
            f"/modules/cards/post/{post_id}/document-version/1",
            user=user,
        )
    )
    assert v1["version"]["number"] == 1
    assert v1["version"]["note"] == "Edited text"
    assert v1["card"]["name"] == "Updated Name"
    assert v1["card"]["description"] == "Updated description"
    assert v1["card"]["nickname"] == "Keeper"
    assert v1["card"]["groupOnlyGreetings"] == ["Hello, all."]
    assert v1["card"]["characterNote"] == {
        "prompt": "Stay dry.",
        "depth": 1,
        "role": "system",
    }


def test_card_version_older_schema_converted_without_writing(site, user):
    client = site(["cards"])
    post_id = upload(client, user, cards.v2_card())
    post = posts.get_post_by_id(post_id)

    # Simulate a schema_version=1 row that lacked the `avatar` key.
    row = documents.get_version(post, 0)
    raw = json.loads(zlib.decompress(row.data))
    raw.pop("avatar", None)
    original_bytes = zlib.compress(
        json.dumps(raw, sort_keys=True, separators=(",", ":")).encode("utf-8")
    )
    row.schema_version = 1
    row.data = original_bytes
    db.session.commit()

    answer = ok(
        client.get(
            f"/modules/cards/post/{post_id}/document-version/0",
            user=user,
        )
    )
    assert answer["version"]["schemaVersion"] == 1
    assert answer["card"]["avatar"] is None
    assert answer["card"]["name"] == cards.v2_card()["data"]["name"]

    # Reading must never modify the stored version row.
    db.session.expire_all()
    stored = documents.get_version(posts.get_post_by_id(post_id), 0)
    assert stored.schema_version == 1
    assert stored.data == original_bytes


def test_card_version_avatar_visibility_and_deletion(site, user, user_factory):
    client = site(["cards"])
    config.config["visibility"] = "nsfw-login"
    config.config["privileges"]["posts:view"] = model.User.RANK_ANONYMOUS
    anon = user_factory(rank=model.User.RANK_ANONYMOUS)

    post_id = upload(client, user, cards.v2_card())
    post = posts.get_post_by_id(post_id)
    v0_avatar_id = documents.get(post).data["avatar"]
    assert v0_avatar_id is not None

    new_avatar_id = _create_media(client, user, size=20)
    v1_data = deepcopy(documents.get(post).data)
    v1_data["avatar"] = new_avatar_id
    documents.write(post, v1_data, 0, user, note="New avatar")
    db.session.commit()

    # Logged-in viewer sees v0's avatar on v0 and v1's avatar on v1.
    v0 = ok(client.get(f"/modules/cards/post/{post_id}/document-version/0", user=user))
    v1 = ok(client.get(f"/modules/cards/post/{post_id}/document-version/1", user=user))
    assert v0["card"]["avatar"]["id"] == v0_avatar_id
    assert v1["card"]["avatar"]["id"] == new_avatar_id

    # Mark v0's avatar as NSFW -> hidden from anon, still visible to user.
    posts.update_post_tags(posts.get_post_by_id(v0_avatar_id), ["nsfw"])
    db.session.commit()
    v0_anon = ok(
        client.get(f"/modules/cards/post/{post_id}/document-version/0", user=anon)
    )
    assert v0_anon["card"]["avatar"] is None
    v0_user = ok(
        client.get(f"/modules/cards/post/{post_id}/document-version/0", user=user)
    )
    assert v0_user["card"]["avatar"]["id"] == v0_avatar_id

    # Delete v0's avatar -> null for everyone.
    posts.delete(posts.get_post_by_id(v0_avatar_id))
    db.session.commit()
    v0_after = ok(
        client.get(f"/modules/cards/post/{post_id}/document-version/0", user=user)
    )
    assert v0_after["card"]["avatar"] is None


def test_card_version_books_order_current_content_and_filtering(
    site, user, user_factory
):
    client = site(["cards"])
    config.config["visibility"] = "nsfw-login"
    config.config["privileges"]["posts:view"] = model.User.RANK_ANONYMOUS
    anon = user_factory(rank=model.User.RANK_ANONYMOUS)

    post_id = upload(client, user, cards.v2_card())
    post = posts.get_post_by_id(post_id)
    book_a = _create_lorebook(user, "Alpha", "Alpha v0")
    book_b = _create_lorebook(user, "Beta", "Beta v0")
    book_c = _create_lorebook(user, "Gamma", "Gamma v0")
    db.session.flush()

    # Version 1 links [book_b, book_a, book_c].
    v1_data = deepcopy(documents.get(post).data)
    v1_data["lorebooks"] = [book_b, book_a, book_c]
    documents.write(post, v1_data, 0, user, note="Linked three books")

    # Version 2 unlinks all books.
    v2_data = deepcopy(v1_data)
    v2_data["lorebooks"] = []
    documents.write(post, v2_data, 1, user, note="Cleared books")

    # Update book_a's content after v1 was written.
    book_a_post = posts.get_post_by_id(book_a)
    documents.write(
        book_a_post,
        {
            "spec": "card_v3",
            "book": {"name": "Alpha Revised", "entries": [{"content": "Alpha v1"}]},
        },
        0,
        user,
        note="Updated Alpha",
    )

    # Mark book_b as NSFW (hidden from anon) and delete book_c.
    posts.update_post_tags(posts.get_post_by_id(book_b), ["nsfw"])
    posts.delete(posts.get_post_by_id(book_c))
    db.session.commit()

    # Logged-in user sees [book_b, book_a] in v1's order with book_a's current content;
    # deleted book_c is dropped.
    v1_user = ok(
        client.get(f"/modules/cards/post/{post_id}/document-version/1", user=user)
    )
    assert [b["id"] for b in v1_user["card"]["lorebooks"]] == [book_b, book_a]
    assert v1_user["card"]["lorebooks"][1]["name"] == "Alpha Revised"
    assert [e["content"] for e in v1_user["card"]["lorebook"]["entries"]] == [
        "Beta v0",
        "Alpha v1",
    ]

    # Anon sees only [book_a]; hidden book_b and deleted book_c are dropped.
    v1_anon = ok(
        client.get(f"/modules/cards/post/{post_id}/document-version/1", user=anon)
    )
    assert [b["id"] for b in v1_anon["card"]["lorebooks"]] == [book_a]
    assert [e["content"] for e in v1_anon["card"]["lorebook"]["entries"]] == [
        "Alpha v1"
    ]


def test_lorebook_version_returns_historical_entries(site, user):
    client = site(["cards"])
    book_id = _create_lorebook(user, "Original Book", "Entry zero")
    book_post = posts.get_post_by_id(book_id)
    documents.write(
        book_post,
        {
            "spec": "card_v3",
            "book": {
                "name": "Revised Book",
                "entries": [{"content": "Entry one"}, {"content": "Entry two"}],
            },
        },
        0,
        user,
        note="Added second entry",
    )
    db.session.commit()

    v0 = ok(
        client.get(
            f"/modules/cards/lorebook/{book_id}/document-version/0",
            user=user,
        )
    )
    assert v0["version"]["number"] == 0
    assert v0["version"]["note"] == "Created Original Book"
    assert v0["lorebook"]["id"] == book_id
    assert v0["lorebook"]["name"] == "Original Book"
    assert v0["lorebook"]["entryCount"] == 1
    assert v0["lorebook"]["spec"] == "v3"
    assert "cardIds" not in v0["lorebook"]
    assert [e["content"] for e in v0["lorebook"]["lorebook"]["entries"]] == [
        "Entry zero"
    ]

    v1 = ok(
        client.get(
            f"/modules/cards/lorebook/{book_id}/document-version/1",
            user=user,
        )
    )
    assert v1["version"]["number"] == 1
    assert v1["lorebook"]["name"] == "Revised Book"
    assert v1["lorebook"]["entryCount"] == 2


def test_pruning_keeps_version_0_and_pruned_version_is_404(site, user):
    client = site(["cards"])
    site_settings.update(site_settings.version(), {"document_versions_kept": 2}, user)
    db.session.commit()

    # Card pruning
    card_id = upload(client, user, cards.v2_card())
    card_post = posts.get_post_by_id(card_id)
    for n in range(1, 4):
        data = deepcopy(documents.get(card_post).data)
        data["card"]["data"]["description"] = f"Version {n}"
        documents.write(card_post, data, n - 1, user, note=f"Edit {n}")

    # Lorebook pruning
    book_id = _create_lorebook(user, "Book", "v0")
    book_post = posts.get_post_by_id(book_id)
    for n in range(1, 4):
        documents.write(
            book_post,
            {
                "spec": "card_v3",
                "book": {"name": "Book", "entries": [{"content": f"v{n}"}]},
            },
            n - 1,
            user,
            note=f"Edit {n}",
        )
    db.session.commit()

    # Retained versions: 0, 2, 3. Version 1 was pruned.
    assert (
        ok(client.get(f"/modules/cards/post/{card_id}/document-version/0", user=user))[
            "version"
        ]["number"]
        == 0
    )
    assert_error(
        client.get(f"/modules/cards/post/{card_id}/document-version/1", user=user),
        documents.DocumentNotFoundError,
    )
    assert_error(
        client.get(f"/modules/cards/post/{card_id}/document-version/99", user=user),
        documents.DocumentNotFoundError,
    )

    assert (
        ok(
            client.get(
                f"/modules/cards/lorebook/{book_id}/document-version/0", user=user
            )
        )["version"]["number"]
        == 0
    )
    assert_error(
        client.get(f"/modules/cards/lorebook/{book_id}/document-version/1", user=user),
        documents.DocumentNotFoundError,
    )
    assert_error(
        client.get(f"/modules/cards/lorebook/{book_id}/document-version/99", user=user),
        documents.DocumentNotFoundError,
    )


def test_errors_and_permissions(site, user, user_factory):
    from lithica import errors

    client = site(["cards"])
    config.config["visibility"] = "nsfw-login"
    config.config["privileges"]["posts:view"] = model.User.RANK_ANONYMOUS
    anon = user_factory(rank=model.User.RANK_ANONYMOUS)

    card_id = upload(client, user, cards.v2_card())
    book_id = _create_lorebook(user, "Book", "v0")
    media_id = _create_media(client, user)
    unconverted_card = posts.create_fileless_post("card", user)
    empty_book = posts.create_fileless_post("lorebook", user)
    db.session.commit()

    # Card route errors
    assert_error(
        client.get(f"/modules/cards/post/{media_id}/document-version/0", user=user),
        api.CardNotFoundError,
    )
    assert_error(
        client.get(f"/modules/cards/post/{book_id}/document-version/0", user=user),
        api.CardNotFoundError,
    )
    assert_error(
        client.get(
            f"/modules/cards/post/{unconverted_card.post_id}/document-version/0",
            user=user,
        ),
        api.CardNotFoundError,
    )
    assert_error(
        client.get("/modules/cards/post/999999/document-version/0", user=user),
        posts.PostNotFoundError,
    )

    # Lorebook route errors
    assert_error(
        client.get(f"/modules/cards/lorebook/{media_id}/document-version/0", user=user),
        api.LorebookNotFoundError,
    )
    assert_error(
        client.get(f"/modules/cards/lorebook/{card_id}/document-version/0", user=user),
        api.LorebookNotFoundError,
    )
    assert_error(
        client.get(
            f"/modules/cards/lorebook/{empty_book.post_id}/document-version/0",
            user=user,
        ),
        api.LorebookNotFoundError,
    )
    assert_error(
        client.get("/modules/cards/lorebook/999999/document-version/0", user=user),
        api.LorebookNotFoundError,
    )

    # Hidden NSFW posts
    posts.update_post_tags(posts.get_post_by_id(card_id), ["nsfw"])
    posts.update_post_tags(posts.get_post_by_id(book_id), ["nsfw"])
    db.session.commit()
    assert_error(
        client.get(f"/modules/cards/post/{card_id}/document-version/0", user=anon),
        posts.PostNotFoundError,
    )
    assert_error(
        client.get(f"/modules/cards/lorebook/{book_id}/document-version/0", user=anon),
        api.LorebookNotFoundError,
    )

    # Missing posts:view privilege -> 403
    config.config["privileges"]["posts:view"] = model.User.RANK_ADMINISTRATOR
    assert_error(
        client.get(f"/modules/cards/post/{card_id}/document-version/0", user=user),
        errors.AuthError,
    )
    assert_error(
        client.get(f"/modules/cards/lorebook/{book_id}/document-version/0", user=user),
        errors.AuthError,
    )


def test_card_schema_has_expected_fields_and_openapi_operation_ids():
    from lithica import openapi

    doc = openapi.build()
    schemas = doc["components"]["schemas"]
    card_props = set(schemas["Card"]["properties"])
    version_props = set(schemas["CardVersion"]["properties"])
    assert card_props - version_props == {
        "format",
        "images",
        "imagesRead",
        "links",
        "references",
        "archiveQueued",
        "untrackedLinks",
    }
    assert version_props < card_props

    card_route = doc["paths"][
        "/modules/cards/post/{post_id}/document-version/{number}"
    ]["get"]
    assert card_route["operationId"] == "get_card_document_version"
    book_route = doc["paths"][
        "/modules/cards/lorebook/{post_id}/document-version/{number}"
    ]["get"]
    assert book_route["operationId"] == "get_lorebook_document_version"
