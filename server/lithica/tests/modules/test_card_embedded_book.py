"""A card remembers which lorebook came with it, whatever is linked later."""

from collections.abc import Callable

import pytest

from lithica import config, db, model
from lithica.func import documents, posts
from lithica.modules.cards.model import Card
from lithica.tests.api.http import ok
from lithica.tests.conftest import ApiClient
from lithica.tests.modules import cards
from lithica.tests.modules.test_card_data_creation import create, external
from lithica.tests.modules.test_card_editing import (
    _create_lorebook,  # pyright: ignore[reportPrivateUsage]
    _put_card,  # pyright: ignore[reportPrivateUsage]
)
from lithica.tests.modules.test_card_file_replace import replace
from lithica.tests.modules.test_card_upload_documents import upload

Site = Callable[[list[str]], ApiClient]


@pytest.fixture(autouse=True)
def privileges(site: Site) -> None:
    config.config["privileges"].update(
        {
            "posts:edit:document": "regular",
            "posts:edit:external_ids": "regular",
            "posts:edit:typed_relations": "regular",
        }
    )


def embedded(post_id: int) -> int | None:
    db.session.flush()
    db.session.expire_all()
    row = db.session.get(Card, post_id)
    assert row is not None
    return row.embedded_lorebook_id


def linked(post_id: int) -> list[int]:
    return documents.get(posts.get_post_by_id(post_id)).data["lorebooks"]


def test_upload_and_replacement_set_the_book(site: Site, user: model.User) -> None:
    client = site(["cards"])
    post_id = upload(client, user, cards.v2_card())
    first = embedded(post_id)
    assert first is not None and linked(post_id) == [first]
    for name, shade, book in (
        ("New", 1, dict(cards.LOREBOOK, name="Other")),
        ("Newer", 2, {}),
    ):
        card = cards.v2_card(name=name, character_book=book)
        ok(replace(client, user, post_id, cards.png_card(card, shade=shade)))
        assert embedded(post_id) == (linked(post_id)[0] if book else None)
        assert embedded(post_id) != first
    bookless = upload(
        client, user, cards.v2_card(name="Bookless", character_book={}), shade=3
    )
    assert embedded(bookless) is None


def test_card_data_sets_the_book(site: Site, user: model.User) -> None:
    client = site(["cards"])
    by_hand = _create_lorebook(client, user)
    options = {"externalIds": external(1), "lorebooks": [by_hand]}
    post_id = ok(create(client, user, **options))["post"]["id"]
    own = embedded(post_id)
    assert own is not None and linked(post_id) == [own, by_hand]

    # Kept as it is: nothing is written, so nothing is remembered anew.
    bookless = cards.v3_card(character_book={})
    ok(create(client, user, bookless, **options))
    assert embedded(post_id) == own

    ok(create(client, user, bookless, onExisting="update", **options))
    assert embedded(post_id) is None and linked(post_id) == [by_hand]

    # The same links and card, but the book now comes with the card.
    book = documents.get(posts.get_post_by_id(by_hand)).data["book"]
    result = ok(
        create(
            client,
            user,
            cards.v3_card(character_book=book),
            onExisting="update",
            **options,
        )
    )
    assert result["outcome"] == "unchanged"
    assert embedded(post_id) == by_hand


def test_edits_and_restored_versions_keep_the_book(
    site: Site, user: model.User
) -> None:
    client = site(["cards"])
    post_id = upload(client, user, cards.v2_card())
    own = embedded(post_id)
    assert own is not None
    by_hand = _create_lorebook(client, user)

    changed = cards.v2_card(description="Edited")
    del changed["data"]["character_book"]
    ok(_put_card(client, post_id, {"version": 0, "card": changed}, user=user))
    assert embedded(post_id) == own

    for version, books in ((1, [by_hand, own]), (2, [by_hand]), (3, [])):
        body: dict[str, object] = {"version": version, "lorebooks": books}
        ok(_put_card(client, post_id, body, user=user))
        assert linked(post_id) == books
        assert embedded(post_id) == own

    ok(
        client.post(
            f"/post/{post_id}/document-version/2/restore",
            user=user,
            body={"version": 4},
        )
    )
    assert linked(post_id) == [by_hand, own]
    assert embedded(post_id) == own


def test_a_deleted_book_is_forgotten(site: Site, user: model.User) -> None:
    client = site(["cards"])
    post_id = upload(client, user, cards.v2_card())
    own = embedded(post_id)
    assert own is not None
    posts.delete(posts.get_post_by_id(own))
    assert embedded(post_id) is None
