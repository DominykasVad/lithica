"""`card:` finds the posts related to a card, `card-name:` cards by their name."""

from collections.abc import Callable

import pytest

from lithica import config, db, model
from lithica.func import posts, util
from lithica.tests.api.http import ok
from lithica.tests.conftest import ApiClient
from lithica.tests.modules import cards
from lithica.tests.modules.test_card_upload_documents import upload

Site = Callable[[list[str]], ApiClient]
Hits = Callable[..., list[int]]


@pytest.fixture
def hits(site: Site, user: model.User) -> Hits:
    """The ids a search finds, as the answer has them, sorted."""
    client = site(["cards"])

    def search(query: str, viewer: model.User = user) -> list[int]:
        answer = ok(
            client.get("/posts", user=viewer, query={"query": query, "fields": "id"})
        )
        ids = [row["id"] for row in answer["results"]]
        # the count is a query of its own
        assert answer["total"] == len(ids)
        return sorted(ids)

    return search


@pytest.fixture
def anonymous(user_factory: Callable[..., model.User]) -> model.User:
    config.config["visibility"] = "nsfw-login"
    config.config["privileges"]["posts:list"] = model.User.RANK_ANONYMOUS
    config.config["privileges"]["posts:view"] = model.User.RANK_ANONYMOUS
    return user_factory(rank=model.User.RANK_ANONYMOUS)


@pytest.fixture
def add_picture(post_factory: Callable[..., model.Post]) -> Callable[..., int]:
    def add(*, listed: bool = True) -> int:
        post = post_factory()
        post.listed = listed
        db.session.add(post)
        db.session.flush()
        return post.post_id

    return add


def add_post(user: model.User, kind: str) -> int:
    post = posts.create_fileless_post(kind, user)
    db.session.flush()
    return post.post_id


def relate(picture: int, card: int, *types: str) -> None:
    for name in types:
        db.session.add(
            model.PostTypedRelation(
                from_post_id=picture,
                to_post_id=card,
                type=name,
                creation_time=util.utcnow(),
            )
        )
    db.session.flush()


def test_pictures_of_a_card(
    hits: Hits, user: model.User, add_picture: Callable[..., int]
) -> None:
    ada, bob = add_post(user, "card"), add_post(user, "card")
    both = add_picture()
    unlisted = add_picture(listed=False)
    of_bob = add_picture()
    other = add_picture()
    # two relations to one card, and one to another card
    relate(both, ada, "gallery-of", "expression-of")
    relate(both, bob, "gallery-of")
    relate(unlisted, ada, "avatar-of")
    relate(of_bob, bob, "embedded-in")
    db.session.commit()

    assert hits(f"card:{ada}") == [both]
    assert hits(f"card:{ada} listed:any") == [both, unlisted]
    assert hits(f"card:{ada} listed:no") == [unlisted]
    assert hits(f"card:{ada},{bob} listed:any") == [both, unlisted, of_bob]
    assert hits(f"card:{ada} card:{bob} listed:any") == [both]
    assert hits(f"-card:{ada} kind:media listed:any") == [of_bob, other]
    assert hits(f"-card:{ada},{bob} kind:media listed:any") == [other]
    # only towards the card, and a number that is no post finds nothing
    assert hits(f"card:{both} listed:any") == []
    assert hits("card:999999 listed:any") == []

    posts.delete(posts.get_post_by_id(ada))
    db.session.commit()
    assert hits(f"card:{ada} listed:any") == []
    assert hits(f"-card:{ada} kind:media listed:any") == [
        both,
        unlisted,
        of_bob,
        other,
    ]


def test_a_hidden_card_is_like_none(
    hits: Hits,
    user: model.User,
    anonymous: model.User,
    add_picture: Callable[..., int],
) -> None:
    hidden, shown = add_post(user, "card"), add_post(user, "card")
    picture = add_picture()
    nsfw_picture = add_picture()
    relate(picture, hidden, "gallery-of")
    relate(nsfw_picture, shown, "gallery-of")
    for post_id in (hidden, nsfw_picture):
        posts.update_post_tags(posts.get_post_by_id(post_id), ["nsfw"])
    db.session.commit()

    missing = 999999
    for query in ("card:{}", "-card:{}", f"card:{{}},{shown}", f"-card:{{}},{shown}"):
        assert hits(query.format(hidden), anonymous) == hits(
            query.format(missing), anonymous
        )
    assert hits(f"card:{hidden}", anonymous) == []
    assert hits(f"-card:{hidden}", anonymous) == [shown, picture]
    assert hits(f"card:{shown}", anonymous) == []
    # who may see them finds them
    assert hits(f"card:{hidden}") == [picture]
    assert hits(f"card:{shown}") == [nsfw_picture]
    assert hits(f"-card:{hidden}") == [hidden, shown, nsfw_picture]


def test_search_by_card_name(
    site: Site, hits: Hits, user: model.User, anonymous: model.User
) -> None:
    client = site(["cards"])
    keeper, odd, plain, nsfw = [
        upload(client, user, cards.v2_card(name=name, character_book=None), shade=shade)
        for shade, name in enumerate(
            ["Ada the Keeper", "100%_sure: a,b\\c..", "100 is sure", "Ada at Night"]
        )
    ]
    posts.update_post_tags(posts.get_post_by_id(nsfw), ["nsfw"])
    book = add_post(user, "lorebook")
    db.session.commit()

    assert hits("card-name:ada*") == [keeper, nsfw]
    assert hits("card-name:*KEEPER*") == [keeper]
    assert hits("card-name:*ada* card-name:*night*") == [nsfw]
    assert hits("card-name:ada") == []
    assert hits("card-name:*keeper,100*") == [keeper, odd, plain]
    # `%` and `_` are themselves, and the rest can be escaped
    assert hits("card-name:*0%_s*") == [odd]
    assert hits(r"card-name:*sure\:* card-name:*a\,b\\c\.\.") == [odd]
    assert hits("-card-name:*ada* kind:card") == [odd, plain]
    # what is no card has no such name
    assert hits("-card-name:* -kind:media") == [book]

    # an anonymous viewer isn't told of a hidden one, by neither form
    assert hits("card-name:*ada*", anonymous) == [keeper]
    assert hits("-card-name:*keeper* kind:card", anonymous) == [odd, plain]
