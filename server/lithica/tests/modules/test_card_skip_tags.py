"""Leaving out some of a card's tags when its file is uploaded or replaced."""

import pytest

from lithica import config, db, errors, model
from lithica.func import documents, posts
from lithica.modules.cards.model import CardImage
from lithica.tests.api.http import assert_error, ok
from lithica.tests.modules import cards


@pytest.fixture
def client(site, tag_category_factory):
    client = site(["cards"])
    config.config["privileges"]["posts:edit:typed_relations"] = "regular"
    db.session.add(tag_category_factory(name="creator"))
    db.session.commit()
    return client


@pytest.fixture
def make_tag(client, tag_factory):
    def make(*names, implies=()):
        category = db.session.query(model.TagCategory).filter_by(name="default").one()
        tag = tag_factory(names=list(names), category=category)
        tag.implications = list(implies)
        db.session.add(tag)
        db.session.commit()
        return tag

    return make


def _png(*tags, **data):
    return cards.png_card(cards.v2_card(tags=list(tags), **data))


def _upload(client, user, content, **body):
    response = client.post(
        "/posts",
        user=user,
        body={"safety": "safe", **body},
        files={"content": content},
    )
    return ok(response)


def _replace(client, user, post_id, content, **body):
    version = posts.get_post_by_id(post_id).version
    return client.put(
        f"/modules/cards/post/{post_id}/file",
        user=user,
        body={"version": version, **body},
        files={"content": content},
    )


def _tags(post):
    return {tag["names"][0] for tag in post["tags"]}


def _exists(name):
    return db.session.query(model.TagName).filter_by(name=name).count() > 0


@pytest.mark.parametrize("kind", ["png", "charx"])
def test_tags_left_out_are_not_created(client, user, kind):
    tags = ["lighthouse", "Slice of Life", "sea"]
    content = _png(*tags) if kind == "png" else cards.charx(cards.charx_card(tags=tags))
    created = _upload(
        client, user, content, skipAutoTags=["SLICE_OF_LIFE", "sea", "unknown"]
    )
    assert _tags(created) == {"somebody", "lighthouse"}
    assert not _exists("slice_of_life") and not _exists("sea")
    # the card itself keeps all of its tags
    post = posts.get_post_by_id(created["id"])
    assert documents.get(post).data["card"]["data"]["tags"] == tags
    assert post.contents[0].payload["card"]["data"]["tags"] == tags


@pytest.mark.parametrize("skip", ["sol", "SLICE_OF_LIFE", "soul"])
def test_left_out_by_any_name_of_the_tag(client, user, make_tag, skip):
    make_tag("slice_of_life", "sol", "soul")
    created = _upload(client, user, _png("SOL", "sea"), skipAutoTags=[skip])
    assert _tags(created) == {"somebody", "sea"}


def test_what_the_site_decides_stays(client, user, make_tag):
    nsfw = make_tag("nsfw", "not_safe")
    make_tag("explicit", implies=[make_tag("lewd", implies=[nsfw])])
    names = ["not_safe", "explicit", "somebody", "sea"]
    created = _upload(client, user, _png(*names), skipAutoTags=[*names, "nsfw"])
    assert _tags(created) == {"nsfw", "explicit", "somebody"}


@pytest.mark.parametrize("book", [cards.LOREBOOK, None])
def test_nsfw_tag_that_does_not_exist_yet_stays(client, user, book):
    created = _upload(
        client,
        user,
        _png("NSFW", "sea", character_book=book),
        skipAutoTags=["nsfw", "sea"],
    )
    assert _tags(created) == {"nsfw", "somebody"}
    assert created["nsfw"] is True
    pictures = db.session.query(CardImage).filter_by(card_post_id=created["id"]).all()
    assert pictures
    for row in pictures:
        picture = posts.get_post_by_id(row.post_id)
        assert [tag.first_name for tag in picture.tags] == ["nsfw"]


@pytest.mark.parametrize("default", ["default", "creator"])
def test_card_tag_equal_to_the_creator_stays(client, user, default):
    if default == "creator":
        # a site may put everything in one category; the creator is still fixed
        for category in db.session.query(model.TagCategory):
            category.default = category.name == "creator"
        db.session.commit()
    content = _png("Some Body", "sea", creator="some body")
    created = _upload(client, user, content, skipAutoTags=["some_body", "sea"])
    assert _tags(created) == {"some_body"}


def test_tags_of_the_request_win(client, user, make_tag):
    make_tag("slice_of_life", "sol")
    created = _upload(
        client,
        user,
        _png("sea", "slice of life", "storm"),
        tags=["sea", "sol"],
        skipAutoTags=["sea", "slice_of_life", "storm"],
    )
    assert _tags(created) == {"sea", "slice_of_life", "somebody"}


@pytest.mark.parametrize("body", [{}, {"skipAutoTags": []}])
def test_nothing_to_leave_out(client, user, body):
    created = _upload(client, user, _png("sea", "storm"), **body)
    assert _tags(created) == {"sea", "storm", "somebody"}


def test_picture_without_a_card(client, user):
    created = _upload(client, user, cards.picture(), tags=["sea"], skipAutoTags=["sea"])
    assert _tags(created) == {"sea"}


def test_at_most_a_thousand_names(client, user):
    names = ["n%d" % number for number in range(1000)]
    content = _png("sea", "n999")
    refused = client.post(
        "/posts",
        user=user,
        body={"safety": "safe", "skipAutoTags": [*names, "more"]},
        files={"content": content},
    )
    assert_error(refused, errors.ValidationError)
    assert db.session.query(model.Post).count() == 0
    created = _upload(client, user, content, skipAutoTags=names)
    assert _tags(created) == {"sea", "somebody"}
    refused = _replace(
        client, user, created["id"], _png("x"), skipAutoTags=[*names, "more"]
    )
    assert_error(refused, errors.ValidationError)


def test_replaced_file(client, user, make_tag):
    make_tag("explicit", implies=[make_tag("nsfw")])
    post_id = _upload(client, user, _png("sea", "storm"))["id"]
    new = cards.png_card(
        cards.v2_card(tags=["sea", "calm", "fog", "explicit"], creator="Other"),
        shade=80,
    )
    skip = ["sea", "calm", "explicit", "other"]
    answer = ok(_replace(client, user, post_id, new, skipAutoTags=skip))
    # what the post has stays, also when it is in the list
    assert _tags(answer["post"]) == {
        "sea",
        "storm",
        "somebody",
        "fog",
        "explicit",
        "other",
    }
    assert not _exists("calm")


@pytest.mark.parametrize("existing", [False, True])
def test_nsfw_card_stays_hidden_from_visitors(
    client, user, user_factory, make_tag, existing
):
    if existing:
        make_tag("explicit", implies=[make_tag("nsfw")])
    name = "explicit" if existing else "nsfw"
    config.config["visibility"] = "nsfw-login"
    card = cards.charx_card(tags=[name, "sea"], character_book=cards.LOREBOOK)
    content = cards.charx(card, icon=cards.picture(30))
    created = _upload(client, user, content, skipAutoTags=[name, "sea", "nsfw"])
    assert _tags(created) == {name, "somebody"}
    book_ids = documents.get(posts.get_post_by_id(created["id"])).data["lorebooks"]
    image_ids = [
        row.post_id
        for row in db.session.query(CardImage).filter_by(card_post_id=created["id"])
    ]
    assert book_ids and image_ids
    config.config["privileges"]["posts:view"] = model.User.RANK_ANONYMOUS
    visitor = user_factory(rank=model.User.RANK_ANONYMOUS)
    for post_id in [created["id"], *book_ids, *image_ids]:
        assert client.get("/post/%d" % post_id, user=user).status_code == 200
        db.session.expire_all()
        assert client.get("/post/%d" % post_id, user=visitor).status_code == 404
