"""Image links in card texts that are not saved."""

from collections.abc import Callable

import pytest

from lithica import config, db, errors, model
from lithica.func import documents, posts, util
from lithica.modules.cards import archived_links, image_links
from lithica.modules.cards.model import ArchivedLink
from lithica.tests.api.http import assert_error, ok
from lithica.tests.conftest import ApiClient
from lithica.tests.modules import cards
from lithica.tests.modules.test_card_data_creation import create
from lithica.tests.modules.test_card_image_links import EXPECTED, TEXT

URL = "https://images.test/"


@pytest.fixture
def client(site: Callable[[list[str]], ApiClient]) -> ApiClient:
    config.config["visibility"] = "nsfw-login"
    config.config["privileges"]["posts:view"] = "anonymous"
    config.config["privileges"]["posts:edit:document"] = "anonymous"
    return site(["cards"])


def _picture(client: ApiClient, user: model.User, size: int, *tags: str) -> int:
    return ok(
        client.post(
            "/posts",
            user=user,
            body={"safety": "safe", "tags": list(tags)},
            files={"content": cards.picture(size)},
        )
    )["id"]


def _card(client: ApiClient, user: model.User, **fields: object) -> int:
    return ok(create(client, user, cards.v3_card(**fields)))["post"]["id"]


def _record(card_id: int, url: str, target: int | None) -> None:
    db.session.add(
        ArchivedLink(
            card_post_id=card_id,
            url=url,
            url_hash=archived_links.url_hash(url),
            status="archived" if target is not None else "failed",
            reason=None if target is not None else "too-large",
            post_id=target,
            attempts=2,
            last_attempt_time=util.utcnow(),
        )
    )
    db.session.commit()


def _path(post_id: int) -> str:
    return f"/modules/cards/post/{post_id}/image-links"


def test_texts_are_read_with_the_cards_record_and_swapped(
    client: ApiClient, user: model.User
) -> None:
    visible = _picture(client, user, 30)
    hidden = _picture(client, user, 40, "nsfw")
    post_id = _card(client, user, first_mes=f"![saved]({URL}saved)")
    for url in EXPECTED:
        _record(post_id, url, visible)
    _record(post_id, URL + "hidden", hidden)
    _record(post_id, URL + "failed", None)
    relations = db.session.query(model.PostTypedRelation).count()

    texts = [
        f'\r\n<img src="{URL}img">\r\n  tail \r\n',
        "",
        TEXT,
        f"![h]({URL}hidden) ![f]({URL}failed) ![n]({URL}new) "
        f"![r](lithica:post/{hidden})",
        URL + "img",
    ]
    answer = ok(client.post(_path(post_id), body={"texts": texts}))
    assert answer["texts"] == texts and answer["replaced"] == 0
    states = {link["url"]: link for link in answer["links"]}
    assert list(states) == [
        URL + "img",
        *(url for url in EXPECTED if url != URL + "img"),
        *(URL + name for name in ("hidden", "failed", "new")),
    ]
    assert states[URL + "img"]["post"]["id"] == visible
    assert states[URL + "hidden"]["status"] == "archived"
    assert states[URL + "hidden"]["post"] is None
    failed = states[URL + "failed"]
    assert (failed["status"], failed["reason"], failed["attempts"]) == (
        "failed",
        "too-large",
        2,
    )
    assert states[URL + "new"]["status"] == "new"
    assert answer["untrackedLinks"] == 0
    assert answer["references"] == [
        {"id": id_, "post": None, "originalUrls": []} for id_ in (19, 29, hidden)
    ]

    swapped = ok(client.post(_path(post_id), body={"texts": texts, "swap": True}))
    assert swapped["replaced"] == len(EXPECTED) + 1
    expected = TEXT
    for url in EXPECTED:
        expected = expected.replace(
            url.replace("&", "&amp;"), f"lithica:post/{visible}"
        )
    assert swapped["texts"] == [
        f'\r\n<img src="lithica:post/{visible}">\r\n  tail \r\n',
        "",
        expected,
        texts[3],
        URL + "img",
    ]
    # described as sent: the swapped texts are the client's until it saves them
    assert swapped["links"] == answer["links"]
    again = ok(client.post(_path(post_id), body={"texts": swapped["texts"]}))
    assert again["references"][0]["originalUrls"] == sorted(EXPECTED)

    as_user = ok(
        client.post(_path(post_id), user=user, body={"texts": texts, "swap": True})
    )
    assert f"![h](lithica:post/{hidden})" in as_user["texts"][3]

    post = posts.get_post_by_id(post_id)
    assert documents.get(post).version == 0
    assert f"![saved]({URL}saved)" in str(documents.get(post).data)
    assert db.session.query(model.PostTypedRelation).count() == relations
    assert db.session.query(ArchivedLink).count() == len(EXPECTED) + 2


def test_limits_of_texts(client: ApiClient, user: model.User) -> None:
    post_id = _card(client, user)
    path = _path(post_id)
    many = [f"![a]({URL}{i})" for i in range(image_links.MAX_LINKS + 3)]
    many.append(f"![long]({URL}{'x' * image_links.MAX_URL_LENGTH})")
    answer = ok(client.post(path, body={"texts": many}))
    assert len(answer["links"]) == 500 and answer["untrackedLinks"] == 3
    assert ok(client.post(path, body={"texts": []}))["texts"] == []
    assert len(ok(client.post(path, body={"texts": ["x"] * 1000}))["texts"]) == 1000
    assert_error(client.post(path, body={}), errors.MissingRequiredParameterError)
    for texts in (["x"] * 1001, "a, b", [1], None, ["a\x00"]):
        assert_error(client.post(path, body={"texts": texts}), errors.ValidationError)
    # as multipart: the test client cannot write a lone surrogate as plain JSON
    assert_error(
        client.post(path, body={"texts": ["\ud800"]}, files={"unused": b""}),
        errors.ValidationError,
    )


def test_texts_need_a_visible_card_and_the_privilege(
    client: ApiClient, user: model.User
) -> None:
    body = {"texts": ["x"]}
    picture = _picture(client, user, 31)
    assert_error(
        client.post(_path(picture), body=body), documents.DocumentNotFoundError
    )
    raw = cards.v3_card()
    hidden = ok(create(client, user, raw, tags=["nsfw"]))["post"]["id"]
    assert_error(client.post(_path(hidden), body=body), posts.PostNotFoundError)
    ok(client.post(_path(hidden), user=user, body=body))
    config.config["privileges"]["posts:edit:document"] = "moderator"
    assert client.post(_path(hidden), user=user, body=body).status_code == 403
