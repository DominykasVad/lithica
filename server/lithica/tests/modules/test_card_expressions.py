"""Tests for a card's expressions as a ZIP archive."""

import io
import zipfile
from collections.abc import Callable
from typing import Any

import pytest

from lithica import config, db, model
from lithica.func import files, posts
from lithica.modules.cards import charx, filename
from lithica.tests.api.http import ok
from lithica.tests.conftest import ApiClient
from lithica.tests.modules import cards
from lithica.tests.modules.test_card_data_creation import create


@pytest.fixture
def client(site: Callable[[list[str]], ApiClient]) -> ApiClient:
    config.config["visibility"] = "nsfw-login"
    config.config["privileges"]["posts:view"] = "anonymous"
    config.config["privileges"]["posts:edit:typed_relations"] = "regular"
    return site(["cards"])


def _picture(
    client: ApiClient, user: model.User, data: bytes, *, nsfw: bool = False
) -> int:
    return ok(
        client.post(
            "/posts",
            user=user,
            body={
                "safety": "unsafe" if nsfw else "safe",
                "tags": ["nsfw"] if nsfw else [],
            },
            files={"content": data},
        )
    )["id"]


def _video(user: model.User) -> int:
    post, _ = posts.create_post(cards.picture(90), ["video_tag"], user)
    post.mime_type = "video/mp4"
    post.type = model.Post.TYPE_VIDEO
    files.save(posts.get_post_content_path(post), b"\x00\x00\x00\x18ftypisom")
    db.session.commit()
    return post.post_id


def _card(
    client: ApiClient,
    user: model.User,
    *,
    name: str = "Ada",
    assets: list[dict[str, Any]] | None = None,
    expressions: list[tuple[int, str]] | None = None,
    nsfw: bool = False,
) -> int:
    return ok(
        create(
            client,
            user,
            cards.v3_card(name=name, assets=assets or []),
            safety="unsafe" if nsfw else "safe",
            tags=["nsfw"] if nsfw else [],
            images=[
                {"role": "expression", "postId": post_id, "label": label}
                for post_id, label in expressions or []
            ],
        )
    )["post"]["id"]


def _emotion(uri: str, name: str) -> dict[str, Any]:
    return {"type": "emotion", "uri": uri, "name": name, "ext": "png"}


def _path(post_id: int) -> str:
    return f"/modules/cards/post/{post_id}/expressions"


def _opened(content: bytes) -> list[tuple[str, bytes]]:
    with zipfile.ZipFile(io.BytesIO(content)) as archive:
        assert archive.testzip() is None
        assert {one.compress_type for one in archive.infolist()} <= {zipfile.ZIP_STORED}
        return [(one.filename, archive.read(one)) for one in archive.infolist()]


@pytest.mark.parametrize(
    "labels,names",
    [
        (["joy", "joy", "joy"], ["joy", "joy-1", "joy-2"]),
        (["  Joy ", "JOY"], ["joy", "joy-1"]),
        (["very-happy", "v1.5"], ["very_happy", "v1_5"]),
        (
            ["very-happy", "very.happy", "very_happy"],
            ["very_happy", "very_happy-1", "very_happy-2"],
        ),
        (["joy-1", "joy", "joy"], ["joy_1", "joy", "joy-1"]),
        (["a/b", "a\\b", "../../etc"], ["a_b", "a_b-1", "______etc"]),
        ([".hidden"], ["_hidden"]),
        (
            ["joy 😀", "😀", "", "..."],
            ["joy 😀", "expression", "expression-1", "expression-2"],
        ),
        (["con", "NUL", "com1"], ["_con", "_nul", "_com1"]),
        (["jo\x00y\n", "a\u202eb"], ["joy", "ab"]),
        (["Straße", "strasse"], ["straße", "strasse-1"]),
        (["x" * 300, "x" * 301], ["x" * 100, "x" * 100 + "-1"]),
    ],
)
def test_names(labels: list[str], names: list[str]) -> None:
    found = filename.expression_names(labels)
    assert len({name.casefold() for name in found}) == len(labels)
    assert found == names


def test_archive_has_the_expressions_of_a_charx_export(
    client: ApiClient, user: model.User
) -> None:
    pictures = [cards.picture(shade) for shade in (11, 12, 13, 14)]
    gallery = _picture(client, user, cards.picture(15))
    ids = [_picture(client, user, data) for data in pictures]
    hidden = _picture(client, user, cards.picture(16), nsfw=True)
    post_id = _card(
        client,
        user,
        name="Zoë",
        assets=[
            _emotion(f"lithica:post/{ids[0]}", "Joy"),
            _emotion("https://img.test/sad.png", "sad"),
            _emotion(f"lithica:post/{hidden}", "secret"),
            _emotion(f"lithica:post/{_video(user)}", "dance"),
            {**_emotion(f"lithica:post/{gallery}", "room"), "type": "background"},
        ],
        # the first is the card's own asset once more
        expressions=[
            (ids[0], "Joy"),
            (ids[1], "joy"),
            (ids[2], "very-happy"),
            (ids[3], "anger"),
        ],
    )

    response = client.get(_path(post_id))

    assert response.status_code == 200
    assert response.headers["content-type"] == "application/zip"
    assert response.headers["content-length"] == str(len(response.content))
    assert response.headers["x-content-type-options"] == "nosniff"
    assert response.headers["cache-control"] == "no-store"
    # the video and the address; the hidden picture is not told
    assert response.headers["x-lithica-export-skipped"] == "2"
    assert response.headers["content-disposition"] == (
        'attachment; filename="Zo_ expressions.zip"; '
        "filename*=UTF-8''Zo%C3%AB%20expressions.zip"
    )
    names = ["joy.png", "joy-1.png", "very_happy.png", "anger.png"]
    assert _opened(response.content) == list(zip(names, pictures, strict=True))

    # the same ones, in the same order, as the CHARX export has
    exported = client.post(
        f"/modules/cards/post/{post_id}/export", body={"format": "charx"}
    )
    with charx.opened(io.BytesIO(exported.content)) as opened:
        data: Any = opened.card["data"]
        emotions = [one["name"] for one in data["assets"] if one["type"] == "emotion"]
    assert emotions == ["Joy", "sad", "dance", "joy", "very-happy", "anger"]

    # who sees the hidden picture gets it
    names = [name for name, _ in _opened(client.get(_path(post_id), user=user).content)]
    assert names == [
        "joy.png",
        "secret.png",
        "joy-1.png",
        "very_happy.png",
        "anger.png",
    ]


def test_card_without_a_usable_name(client: ApiClient, user: model.User) -> None:
    picture = _picture(client, user, cards.picture(21))
    post_id = _card(client, user, name="???", expressions=[(picture, "joy")])
    header = client.get(_path(post_id)).headers["content-disposition"]
    assert header == f'attachment; filename="card-{post_id} expressions.zip"'


def test_without_expression_pictures(client: ApiClient, user: model.User) -> None:
    hidden = _picture(client, user, cards.picture(31), nsfw=True)
    for post_id in (
        _card(client, user, name="None"),
        _card(client, user, name="Hidden", expressions=[(hidden, "joy")]),
        _card(client, user, name="Video", expressions=[(_video(user), "joy")]),
    ):
        response = client.get(_path(post_id))
        assert response.status_code == 404
        assert response.json()["name"] == "NoExpressionsError"
        assert response.json()["description"] == "The card has no expression pictures."


def test_not_a_card_and_hidden_card(client: ApiClient, user: model.User) -> None:
    picture = _picture(client, user, cards.picture(41))
    response = client.get(_path(picture))
    assert response.status_code == 404
    assert "has no character card" in response.json()["description"]

    post_id = _card(client, user, nsfw=True, expressions=[(picture, "joy")])
    hidden = client.get(_path(post_id))
    assert hidden.status_code == 404
    assert hidden.json()["name"] == "PostNotFoundError"
    assert client.get(_path(post_id), user=user).status_code == 200

    config.config["privileges"]["posts:view"] = "regular"
    assert client.get(_path(post_id)).status_code == 403


def test_limits(
    client: ApiClient, user: model.User, monkeypatch: pytest.MonkeyPatch
) -> None:
    pictures = [cards.picture(shade) for shade in (51, 52)]
    post_id = _card(
        client,
        user,
        expressions=[(_picture(client, user, data), "joy") for data in pictures],
    )
    size = sum(map(len, pictures))
    monkeypatch.setattr(charx, "MAX_ENTRIES", 2)
    monkeypatch.setattr(charx, "MAX_TOTAL_SIZE", size)
    assert client.get(_path(post_id)).status_code == 200

    monkeypatch.setattr(charx, "MAX_TOTAL_SIZE", size - 1)
    response = client.get(_path(post_id))
    assert response.status_code == 400
    assert "size limit" in response.json()["description"]

    monkeypatch.setattr(charx, "MAX_ENTRIES", 1)
    response = client.get(_path(post_id))
    assert response.status_code == 400
    assert "1 file limit" in response.json()["description"]


@pytest.mark.parametrize("prefix", ["embeded://", "embedded://"])
def test_charx_emotion_asset_in_expressions_zip(
    client: ApiClient, user: model.User, prefix: str
) -> None:
    import json

    from lithica.func import posts
    from lithica.modules.cards import file_images

    avatar = cards.picture(61)
    emotion = cards.picture(62)
    raw = cards.charx_card(
        name="CharxMood",
        assets=[
            {
                "type": "icon",
                "uri": "embeded://assets/icon/images/main.png",
                "name": "main",
                "ext": "png",
            },
            {
                "type": "emotion",
                "uri": f"{prefix}assets/emotion/images/smile.png",
                "name": "smile",
                "ext": "png",
            },
        ],
    )
    archive = cards.archive(
        {
            charx.CARD_NAME: json.dumps(raw).encode("utf-8"),
            "assets/icon/images/main.png": avatar,
            "assets/emotion/images/smile.png": emotion,
        }
    )
    post_id = ok(
        client.post(
            "/posts",
            user=user,
            body={"safety": "safe"},
            files={"content": archive},
        )
    )["id"]
    file_images.read_all(posts.get_post_by_id(post_id), user)
    db.session.commit()

    response = client.get(_path(post_id), user=user)
    assert response.status_code == 200
    assert response.headers["x-lithica-export-skipped"] == "0"
    assert _opened(response.content) == [("smile.png", emotion)]
