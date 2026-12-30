"""A new file swaps the card's own book; books linked by hand stay."""

from collections.abc import Callable

import pytest

from lithica import config, db, errors, model, registry
from lithica.func import documents, posts
from lithica.modules.cards.model import Card
from lithica.modules.cards.replacement import swap_embedded_book
from lithica.tests.api.http import assert_error, ok
from lithica.tests.conftest import ApiClient
from lithica.tests.modules import cards
from lithica.tests.modules.test_card_data_creation import create
from lithica.tests.modules.test_card_editing import (
    _create_lorebook,  # pyright: ignore[reportPrivateUsage]
    _put_card,  # pyright: ignore[reportPrivateUsage]
)
from lithica.tests.modules.test_card_file_replace import replace
from lithica.tests.modules.test_card_file_replace_edges import (
    _disk,  # pyright: ignore[reportPrivateUsage]
)
from lithica.tests.modules.test_card_upload_documents import upload

Site = Callable[[list[str]], ApiClient]


@pytest.mark.parametrize(
    "linked,old,new,expected",
    [
        # The new book takes the old one's place.
        ([1, 2, 3], 1, 9, [9, 2, 3]),
        ([2, 1, 3], 1, 9, [2, 9, 3]),
        # No place to take: unlinked before, or there was none.
        ([2, 3], 1, 9, [9, 2, 3]),
        ([2, 3], None, 9, [9, 2, 3]),
        ([], None, 9, [9]),
        # Already linked: once, at the old book's place or where it was.
        ([1, 2, 3], 1, 3, [3, 2]),
        ([3, 2, 1], 1, 3, [2, 3]),
        ([2, 1, 3], 1, 1, [2, 1, 3]),
        ([2, 3], 1, 3, [2, 3]),
        ([2, 3], None, 3, [2, 3]),
        ([2, 3], 1, 1, [1, 2, 3]),
        # No new book: only the old one leaves.
        ([2, 1, 3], 1, None, [2, 3]),
        ([2, 3], 1, None, [2, 3]),
        ([2, 3], None, None, [2, 3]),
    ],
)
def test_swap_embedded_book(
    linked: list[int], old: int | None, new: int | None, expected: list[int]
) -> None:
    before = list(linked)
    assert swap_embedded_book(linked, old, new) == expected
    assert linked == before


@pytest.fixture(autouse=True)
def privileges(site: Site) -> None:
    config.config["privileges"].update(
        {
            "posts:edit:document": "regular",
            "posts:edit:typed_relations": "regular",
        }
    )


def linked(post_id: int) -> list[int]:
    return documents.get(posts.get_post_by_id(post_id)).data["lorebooks"]


def embedded(post_id: int) -> int | None:
    db.session.flush()
    db.session.expire_all()
    row = db.session.get(Card, post_id)
    assert row is not None
    return row.embedded_lorebook_id


def link(client: ApiClient, user: model.User, post_id: int, books: list[int]) -> None:
    version = documents.get(posts.get_post_by_id(post_id)).version
    ok(_put_card(client, post_id, {"version": version, "lorebooks": books}, user=user))


def own_book(post_id: int) -> int:
    book_id = embedded(post_id)
    assert book_id is not None
    return book_id


def card_file(book: registry.Payload, *, shade: int = 80, **data: object) -> bytes:
    card = cards.v3_card(**{"name": "New", "character_book": book, **data})
    return cards.png_card(card, shade=shade)


OTHER_BOOK = dict(cards.LOREBOOK, name="Other coast")


@pytest.mark.parametrize("book", ["other", "same", "none", "linked"])
def test_books_linked_by_hand_stay(site: Site, user: model.User, book: str) -> None:
    client = site(["cards"])
    post_id = upload(client, user, cards.v3_card())
    own = own_book(post_id)
    first, last = (_create_lorebook(client, user, name) for name in ("A", "B"))
    link(client, user, post_id, [first, own, last])
    content = {
        "other": OTHER_BOOK,
        "same": cards.LOREBOOK,
        "none": {},
        "linked": documents.get(posts.get_post_by_id(last)).data["book"],
    }[book]
    ok(replace(client, user, post_id, card_file(content)))
    new = embedded(post_id)
    if book == "other":
        assert new is not None and new not in (first, own, last)
        assert linked(post_id) == [first, new, last]
    elif book == "same":
        assert new == own
        assert linked(post_id) == [first, own, last]
    else:
        assert new == (last if book == "linked" else None)
        assert linked(post_id) == [first, last]
    assert posts.get_post_by_id(own).kind == "lorebook"


def test_new_book_goes_first_when_the_own_one_was_unlinked(
    site: Site, user: model.User
) -> None:
    client = site(["cards"])
    post_id = upload(client, user, cards.v3_card())
    own = own_book(post_id)
    first, last = (_create_lorebook(client, user, name) for name in ("A", "B"))
    link(client, user, post_id, [first, last])
    ok(replace(client, user, post_id, card_file(OTHER_BOOK)))
    new = own_book(post_id)
    assert new != own and linked(post_id) == [new, first, last]


def test_deleted_books_leave_the_list(site: Site, user: model.User) -> None:
    client = site(["cards"])
    post_id = upload(client, user, cards.v3_card())
    own = own_book(post_id)
    first, last = (_create_lorebook(client, user, name) for name in ("A", "B"))
    link(client, user, post_id, [first, own, last])
    for book_id in (first, own):
        posts.delete(posts.get_post_by_id(book_id))
    db.session.commit()
    ok(replace(client, user, post_id, card_file(OTHER_BOOK)))
    assert linked(post_id) == [own_book(post_id), last]


def test_second_replacement_swaps_the_first_ones_book(
    site: Site, user: model.User
) -> None:
    client = site(["cards"])
    post_id = upload(client, user, cards.v3_card())
    by_hand = _create_lorebook(client, user)
    link(client, user, post_id, [by_hand, own_book(post_id)])
    ok(replace(client, user, post_id, card_file(OTHER_BOOK)))
    first = own_book(post_id)
    third = dict(cards.LOREBOOK, name="Third coast")
    ok(replace(client, user, post_id, card_file(third, shade=90, name="Newer")))
    second = own_book(post_id)
    assert second != first and linked(post_id) == [by_hand, second]


def test_first_file_of_a_card_made_from_data(site: Site, user: model.User) -> None:
    client = site(["cards"])
    by_hand = _create_lorebook(client, user)
    post_id = ok(create(client, user, lorebooks=[by_hand]))["post"]["id"]
    own = own_book(post_id)
    assert linked(post_id) == [own, by_hand]
    ok(replace(client, user, post_id, card_file(OTHER_BOOK)))
    new = own_book(post_id)
    assert new != own and linked(post_id) == [new, by_hand]


def test_books_hidden_from_the_user_stay(
    site: Site, user: model.User, user_factory: Callable[..., model.User]
) -> None:
    client = site(["cards"])
    post_id = upload(client, user, cards.v3_card())
    hidden = _create_lorebook(client, user, "Hidden", tags=["nsfw"])
    seen = _create_lorebook(client, user, "Seen")
    link(client, user, post_id, [hidden, own_book(post_id), seen])
    config.config["visibility"] = "nsfw-login"
    config.config["privileges"]["posts:edit:content"] = "anonymous"
    config.config["privileges"]["posts:view"] = "anonymous"
    anonymous = user_factory(rank=model.User.RANK_ANONYMOUS)
    path = f"/modules/cards/post/{post_id}"
    ok(replace(client, anonymous, post_id, card_file(OTHER_BOOK)))
    new = own_book(post_id)
    assert linked(post_id) == [hidden, new, seen]
    shown = ok(client.get(path, user=anonymous))["lorebooks"]
    assert [book["id"] for book in shown] == [new, seen]


def test_a_101st_book_is_refused_and_changes_nothing(
    site: Site, user: model.User
) -> None:
    client = site(["cards"])
    post_id = upload(client, user, cards.v3_card())
    own = own_book(post_id)
    books: list[int] = []
    for i in range(100):
        book = posts.create_fileless_post("lorebook", user)
        db.session.flush()
        data = {"spec": "card_v3", "book": {"name": str(i), "entries": []}}
        documents.create(book, "lorebook", data, user)
        books.append(book.post_id)
    link(client, user, post_id, books)
    db.session.commit()

    def state() -> tuple[object, ...]:
        post = posts.get_post_by_id(post_id)
        return (
            _disk(),
            post.version,
            post.checksum,
            documents.get(post).version,
            embedded(post_id),
            linked(post_id),
            db.session.query(model.Post).count(),
            db.session.query(model.Tag).count(),
            db.session.query(model.Snapshot).count(),
            db.session.query(model.PostDocumentVersion).count(),
        )

    before = state()
    content = card_file(OTHER_BOOK, tags=["never seen before"])
    response = replace(client, user, post_id, content)
    assert_error(
        response,
        errors.ValidationError,
        "A card may link at most 100 lorebooks.",
    )
    assert state() == before

    # With the own book among the hundred, the new one takes its place.
    link(client, user, post_id, [*books[:99], own])
    ok(replace(client, user, post_id, content))
    assert linked(post_id) == [*books[:99], own_book(post_id)]
