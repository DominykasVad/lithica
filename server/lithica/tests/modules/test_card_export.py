"""Integration tests for card export (embedded mode, assets, text links, limits)."""

import base64
import io
import json
import re
import struct
import zlib
from collections.abc import Callable
from copy import deepcopy
from typing import Any, cast

import pytest
from PIL import Image

from lithica import config, db, model
from lithica.func import (
    documents,
    file_uploads,
    post_metadata,
    posts,
    tag_categories,
    util,
)
from lithica.func import tags as tag_funcs
from lithica.modules.cards import archived_links, charx, png
from lithica.modules.cards import card as card_format
from lithica.modules.cards.model import ArchivedLink, CardImage
from lithica.tests.api.http import ok
from lithica.tests.conftest import ApiClient
from lithica.tests.modules import cards
from lithica.tests.modules.test_card_data_creation import create


@pytest.fixture
def client(site: Callable[[list[str]], ApiClient]) -> ApiClient:
    config.config["visibility"] = "nsfw-login"
    config.config["privileges"]["posts:view"] = "anonymous"
    config.config["privileges"]["posts:edit:typed_relations"] = "regular"
    config.config["privileges"]["posts:delete"] = "regular"
    return site(["cards"])


def _upload_media(
    client: ApiClient,
    user: model.User,
    data: bytes,
    *,
    tags: list[str] | None = None,
    safety: str = "safe",
) -> int:
    return ok(
        client.post(
            "/posts",
            user=user,
            body={"safety": safety, "tags": tags or []},
            files={"content": data},
        )
    )["id"]


def _animated_gif() -> bytes:
    frames = [
        Image.new("RGB", (16, 16), (200, 10, 10)),
        Image.new("RGB", (16, 16), (10, 200, 10)),
    ]
    buf = io.BytesIO()
    frames[0].save(
        buf, format="GIF", save_all=True, append_images=frames[1:], duration=100, loop=0
    )
    return buf.getvalue()


def _pixels(data: bytes) -> tuple[tuple[int, int], bytes]:
    with Image.open(io.BytesIO(data)) as img:
        rgba = img.convert("RGBA")
        return rgba.size, rgba.tobytes()


def test_export_formats_specs_and_errors(client: ApiClient, user: model.User) -> None:
    avatar = cards.picture(12)
    uploaded = ok(
        client.post(
            "/posts",
            user=user,
            body={"safety": "safe"},
            files={"content": cards.png_card(cards.v3_card(name="Ada"), shade=12)},
        )
    )
    post_id = uploaded["id"]

    # Default export: PNG v3+v2 embedded.
    resp = client.post(f"/modules/cards/post/{post_id}/export", user=user, body={})
    assert resp.status_code == 200
    assert resp.headers["content-type"] == "image/png"
    assert resp.headers["x-content-type-options"] == "nosniff"
    assert resp.headers["cache-control"] == "no-store"
    assert resp.headers["x-lithica-export-skipped"] == "0"
    assert 'filename="Ada.png"' in resp.headers["content-disposition"]
    embedded = png.read(io.BytesIO(resp.content))
    assert [c.keyword for c in embedded.cards] == [png.V3_KEYWORD, png.V2_KEYWORD]
    v3_read = png.read_card(io.BytesIO(resp.content))
    assert v3_read is not None and v3_read["spec"] == "chara_card_v3"
    assert _pixels(resp.content) == _pixels(avatar)

    # PNG v3 only and v2 only.
    resp_v3 = client.post(
        f"/modules/cards/post/{post_id}/export",
        user=user,
        body={"format": "png", "spec": "v3"},
    )
    assert resp_v3.status_code == 200
    assert [c.keyword for c in png.read(io.BytesIO(resp_v3.content)).cards] == [
        png.V3_KEYWORD
    ]

    resp_v2 = client.post(
        f"/modules/cards/post/{post_id}/export",
        user=user,
        body={"format": "png", "spec": "v2"},
    )
    assert resp_v2.status_code == 200
    assert [c.keyword for c in png.read(io.BytesIO(resp_v2.content)).cards] == [
        png.V2_KEYWORD
    ]
    v2_read = png.read_card(io.BytesIO(resp_v2.content))
    assert v2_read is not None and v2_read["spec"] == "chara_card_v2"

    # CHARX v3.
    resp_charx = client.post(
        f"/modules/cards/post/{post_id}/export",
        user=user,
        body={"format": "charx"},
    )
    assert resp_charx.status_code == 200
    assert resp_charx.headers["content-type"] == charx.MIME_TYPE
    assert 'filename="Ada.charx"' in resp_charx.headers["content-disposition"]
    with charx.opened(io.BytesIO(resp_charx.content)) as opened:
        assert opened.card["spec"] == "chara_card_v3"
        assert charx.main_icon(opened) == avatar

    # JSON v3 and v2.
    resp_json_v3 = client.post(
        f"/modules/cards/post/{post_id}/export",
        user=user,
        body={"format": "json"},
    )
    assert resp_json_v3.status_code == 200
    assert resp_json_v3.headers["content-type"] == "application/json"
    parsed_v3 = json.loads(resp_json_v3.content)
    assert parsed_v3["spec"] == "chara_card_v3"
    assert parsed_v3["data"]["assets"][0]["uri"].startswith("data:image/png;base64,")

    resp_json_v2 = client.post(
        f"/modules/cards/post/{post_id}/export",
        user=user,
        body={"format": "json", "spec": "v2"},
    )
    assert resp_json_v2.status_code == 200
    parsed_v2 = json.loads(resp_json_v2.content)
    assert parsed_v2["spec"] == "chara_card_v2"
    assert "assets" not in parsed_v2["data"]

    # Invalid spec combinations.
    for body in (
        {"format": "charx", "spec": "v2"},
        {"format": "charx", "spec": "v3+v2"},
        {"format": "json", "spec": "v3+v2"},
    ):
        bad = client.post(f"/modules/cards/post/{post_id}/export", user=user, body=body)
        assert bad.status_code == 400

    # Non-card post -> 404 "has no character card".
    media_id = _upload_media(client, user, cards.picture(99))
    not_card = client.post(
        f"/modules/cards/post/{media_id}/export", user=user, body={"format": "json"}
    )
    assert not_card.status_code == 404
    assert "has no character card" in not_card.json()["description"]


def test_round_trip_png_and_charx(client: ApiClient, user: model.User) -> None:
    avatar = cards.picture(21)
    emotion = cards.picture(22)
    book_id = ok(
        client.post(
            "/modules/cards/lorebooks",
            user=user,
            body={"safety": "safe", "book": cards.LOREBOOK},
        )
    )["post"]["id"]
    card_id = ok(
        create(
            client,
            user,
            cards.v3_card(name="RoundTrip", first_mes="Hello there."),
            lorebooks=[book_id],
            images=[
                {"role": "avatar", "token": file_uploads.save(avatar)},
                {
                    "role": "expression",
                    "token": file_uploads.save(emotion),
                    "label": "smile",
                },
            ],
        )
    )["post"]["id"]
    before = ok(client.get(f"/modules/cards/post/{card_id}", user=user))

    png_resp = client.post(
        f"/modules/cards/post/{card_id}/export",
        user=user,
        body={"format": "png", "spec": "v3+v2", "images": "embedded"},
    )
    assert png_resp.status_code == 200
    assert png_resp.headers["x-lithica-export-skipped"] == "1"
    png_bytes = png_resp.content
    assert png.read(io.BytesIO(png_bytes)).assets == []
    charx_bytes = client.post(
        f"/modules/cards/post/{card_id}/export",
        user=user,
        body={"format": "charx", "spec": "v3", "images": "embedded"},
    ).content

    # Delete source card first (data duplicate otherwise), then upload PNG export.
    card_post = ok(client.get(f"/post/{card_id}", user=user))
    assert (
        client.delete(
            f"/post/{card_id}", user=user, body={"version": card_post["version"]}
        ).status_code
        == 200
    )

    re_png = ok(
        client.post(
            "/posts", user=user, body={"safety": "safe"}, files={"content": png_bytes}
        )
    )
    # Run the images job to attach non-main assets, as on normal upload.
    from lithica.modules.cards import file_images

    file_images.read_all(posts.get_post_by_id(re_png["id"]), user)
    db.session.commit()
    after_png = ok(client.get(f"/modules/cards/post/{re_png['id']}", user=user))
    assert after_png["name"] == before["name"]
    assert after_png["firstMessage"] == before["firstMessage"]
    assert after_png["lorebook"] == before["lorebook"]
    # PNG exports the main picture only; the expression had no original URL.
    assert len(after_png["images"]) == 1

    # Delete PNG card, upload CHARX export.
    re_png_post = ok(client.get(f"/post/{re_png['id']}", user=user))
    assert (
        client.delete(
            f"/post/{re_png['id']}",
            user=user,
            body={"version": re_png_post["version"]},
        ).status_code
        == 200
    )
    re_charx = ok(
        client.post(
            "/posts",
            user=user,
            body={"safety": "safe"},
            files={"content": charx_bytes},
        )
    )
    file_images.read_all(posts.get_post_by_id(re_charx["id"]), user)
    db.session.commit()
    after_charx = ok(client.get(f"/modules/cards/post/{re_charx['id']}", user=user))
    assert after_charx["name"] == before["name"]
    assert after_charx["firstMessage"] == before["firstMessage"]
    assert after_charx["lorebook"] == before["lorebook"]
    assert len(after_charx["images"]) == 2


def test_assets_resolution_dedup_relations_and_visibility(
    client: ApiClient, user: model.User
) -> None:
    avatar_bytes = cards.picture(31)
    pos_bytes = cards.picture(32)
    archived_bytes = cards.picture(33)
    ref_bytes = cards.picture(34)
    alt_bytes = cards.picture(35)
    expr_bytes = cards.picture(36)
    gallery_bytes = cards.picture(37)
    hidden_bytes = cards.picture(38)

    avatar_id = _upload_media(client, user, avatar_bytes)
    pos_id = _upload_media(client, user, pos_bytes)
    archived_id = _upload_media(client, user, archived_bytes)
    ref_id = _upload_media(client, user, ref_bytes)
    alt_id = _upload_media(client, user, alt_bytes)
    expr_id = _upload_media(client, user, expr_bytes)
    gallery_id = _upload_media(client, user, gallery_bytes)
    hidden_id = _upload_media(
        client, user, hidden_bytes, tags=["nsfw"], safety="unsafe"
    )

    visible_book_id = ok(
        client.post(
            "/modules/cards/lorebooks",
            user=user,
            body={"safety": "safe", "book": {"name": "Visible", "entries": []}},
        )
    )["post"]["id"]
    hidden_book_id = ok(
        client.post(
            "/modules/cards/lorebooks",
            user=user,
            body={
                "safety": "unsafe",
                "tags": ["nsfw"],
                "book": {"name": "HiddenBook", "entries": []},
            },
        )
    )["post"]["id"]

    card_payload = cards.v3_card(
        name="AssetsTest",
        assets=[
            {"type": "icon", "uri": "ccdefault:", "name": "main", "ext": "png"},
            {
                "type": "x-pos",
                "uri": "embeded://old/pos.png",
                "name": "by-pos",
                "ext": "png",
            },
            {
                "type": "x-dup",
                "uri": f"lithica:post/{pos_id}",
                "name": "same-post",
                "ext": "png",
            },
            {
                "type": "background",
                "uri": "https://img.test/archived.png",
                "name": "arch",
                "ext": "png",
            },
            {
                "type": "background",
                "uri": "https://img.test/unarchived.png",
                "name": "keep-https",
                "ext": "png",
            },
            {
                "type": "x-ref",
                "uri": f"lithica:post/{ref_id}",
                "name": "by-ref",
                "ext": "png",
            },
            {
                "type": "x-hidden-ref",
                "uri": f"lithica:post/{hidden_id}",
                "name": "hidden-ref",
                "ext": "png",
            },
            {
                "type": "x-missing",
                "uri": "embeded://missing.png",
                "name": "missing",
                "ext": "png",
            },
        ],
    )
    card_payload["data"].pop("character_book", None)
    card_id = ok(
        create(
            client,
            user,
            card_payload,
            lorebooks=[visible_book_id, hidden_book_id],
            images=[
                {"role": "avatar", "postId": avatar_id},
                {"role": "alternate-avatar", "postId": alt_id},
                {"role": "expression", "postId": expr_id, "label": "wink"},
                {"role": "gallery", "postId": gallery_id},
            ],
        )
    )["post"]["id"]

    db.session.add(
        CardImage(
            card_post_id=card_id,
            uri="embeded://old/pos.png",
            post_id=pos_id,
            type="embedded-in",
            asset_type="x-pos",
            label="by-pos",
            position=1,
        )
    )
    db.session.add(
        ArchivedLink(
            card_post_id=card_id,
            url="https://img.test/archived.png",
            url_hash=archived_links.url_hash("https://img.test/archived.png"),
            status="archived",
            reason=None,
            post_id=archived_id,
            attempts=1,
            last_attempt_time=util.utcnow(),
        )
    )
    post_metadata.create_typed_relation(
        archived_id, card_id, "archived-from", None, user
    )
    db.session.commit()

    # Anonymous viewer: hidden_id and hidden_book_id are invisible.
    resp = client.post(
        f"/modules/cards/post/{card_id}/export",
        body={"format": "charx", "images": "embedded"},
    )
    assert resp.status_code == 200
    # 2 skipped: hidden_ref + missing embeded://
    assert resp.headers["x-lithica-export-skipped"] == "2"
    with charx.opened(io.BytesIO(resp.content)) as opened:
        out_assets: list[dict[str, Any]] = opened.card["data"]["assets"]  # type: ignore[index]
        names = [(a["type"], a["name"]) for a in out_assets]
        assert names == [
            ("icon", "main"),
            ("x-pos", "by-pos"),
            ("x-dup", "same-post"),
            ("background", "arch"),
            ("background", "keep-https"),
            ("x-ref", "by-ref"),
            ("icon", "alt-1"),
            ("emotion", "wink"),
        ]
        # Same post (pos_id) appears once in the archive, shared by both entries.
        assert out_assets[1]["uri"] == out_assets[2]["uri"]
        assert out_assets[4]["uri"] == "https://img.test/unarchived.png"
        # Gallery and archived-from posts are not added as assets.
        file_entries = [e.filename for e in opened.entries if e.filename != "card.json"]
        # Unique posts: avatar, pos, archived, ref, alt, expr = 6 files.
        assert len(file_entries) == 6
        # Only visible book is included (single book -> unchanged, no HiddenBook).
        book = opened.card["data"]["character_book"]  # type: ignore[index]
        assert book["name"] == "Visible"
        assert "HiddenBook" not in json.dumps(opened.card)
        assert f"lithica:post/{hidden_id}" not in json.dumps(opened.card)
        assert "hidden-ref" not in json.dumps(opened.card)


def test_png_refused_without_avatar_and_handles_gif_and_video(
    client: ApiClient, user: model.User
) -> None:
    # Card without avatar: PNG refused, JSON/CHARX succeed without main icon.
    no_avatar_id = ok(create(client, user, cards.v3_card(name="NoAvatar")))["post"][
        "id"
    ]
    bad = client.post(
        f"/modules/cards/post/{no_avatar_id}/export", user=user, body={"format": "png"}
    )
    assert bad.status_code == 400
    assert "no avatar" in bad.json()["description"]

    ok_json = client.post(
        f"/modules/cards/post/{no_avatar_id}/export", user=user, body={"format": "json"}
    )
    assert ok_json.status_code == 200
    assert json.loads(ok_json.content)["data"]["assets"] == []

    # Animated GIF avatar -> re-encoded to PNG (first frame).
    gif_id = _upload_media(client, user, _animated_gif())
    gif_card_id = ok(
        create(
            client,
            user,
            cards.v3_card(name="GifAvatar"),
            images=[{"role": "avatar", "postId": gif_id}],
        )
    )["post"]["id"]
    resp_gif = client.post(
        f"/modules/cards/post/{gif_card_id}/export", user=user, body={"format": "png"}
    )
    assert resp_gif.status_code == 200
    assert resp_gif.content.startswith(png.SIGNATURE)
    with Image.open(io.BytesIO(resp_gif.content)) as img:
        assert img.size == (16, 16)
        assert img.convert("RGB").getpixel((0, 0)) == (200, 10, 10)

    # Video avatar -> thumbnail re-encoded to PNG.
    video_post, _ = posts.create_post(cards.picture(61), ["video_tag"], user)
    video_post.mime_type = "video/mp4"
    video_post.type = model.Post.TYPE_VIDEO
    from lithica.func import files as storage

    storage.save(posts.get_post_content_path(video_post), b"\x00\x00\x00\x18ftypisom")
    storage.save(posts.get_post_thumbnail_path(video_post), cards.picture(60))
    db.session.commit()

    vid_card_id = ok(
        create(
            client,
            user,
            cards.v3_card(name="VidAvatar"),
            images=[{"role": "avatar", "postId": video_post.post_id}],
        )
    )["post"]["id"]
    resp_vid = client.post(
        f"/modules/cards/post/{vid_card_id}/export", user=user, body={"format": "png"}
    )
    assert resp_vid.status_code == 200
    assert resp_vid.content.startswith(png.SIGNATURE)
    assert _pixels(resp_vid.content) == _pixels(cards.picture(60))

    # Truncated PNG avatar refused cleanly by png.write with 400, never 500.
    bad_png_id = _upload_media(client, user, cards.picture(62))
    bad_png_post = posts.get_post_by_id(bad_png_id)
    storage.save(
        posts.get_post_content_path(bad_png_post),
        cards.picture(62)[:33],  # signature + IHDR, truncated before IDAT/IEND
    )
    bad_png_card_id = ok(
        create(
            client,
            user,
            cards.v3_card(name="BadPngAvatar"),
            images=[{"role": "avatar", "postId": bad_png_id}],
        )
    )["post"]["id"]
    resp_bad = client.post(
        f"/modules/cards/post/{bad_png_card_id}/export",
        user=user,
        body={"format": "png"},
    )
    assert resp_bad.status_code == 400
    assert (
        resp_bad.json()["description"]
        == "The card's avatar could not be used as a PNG."
    )


def test_text_links_resolution_and_extensions_untouched(
    client: ApiClient, user: model.User
) -> None:
    img_bytes = cards.picture(44)
    img_id = _upload_media(client, user, img_bytes)
    hidden_id = _upload_media(
        client, user, cards.picture(45), tags=["nsfw"], safety="unsafe"
    )

    text = (
        "![md](https://img.test/a.png)\n"
        '<img src="https://img.test/b.png" srcset="https://img.test/a.png 1x, '
        f'lithica:post/{img_id} 2x">\n'
        '<div style="background: url(https://img.test/a.png)"></div>\n'
        "`![code](https://img.test/a.png)`\n"
        "![hidden](https://img.test/hidden.png)\n"
        f"![missing-ref](lithica:post/{hidden_id})\n"
    )
    card_id = ok(
        create(
            client,
            user,
            cards.v3_card(
                name="TextLinks",
                first_mes=text,
                extensions={"keep": "![ext](https://img.test/a.png)"},
            ),
        )
    )["post"]["id"]
    for url, target in (
        ("https://img.test/b.png", img_id),
        ("https://img.test/a.png", img_id),
        ("https://img.test/hidden.png", hidden_id),
    ):
        db.session.add(
            ArchivedLink(
                card_post_id=card_id,
                url=url,
                url_hash=archived_links.url_hash(url),
                status="archived",
                reason=None,
                post_id=target,
                attempts=1,
                last_attempt_time=util.utcnow(),
            )
        )
    db.session.commit()

    # Export as anonymous (hidden_id is invisible): outside URLs stay as given,
    # visible lithica:post/<id> restores the first sorted archived URL, hidden
    # lithica:post/<id> stays and is counted as skipped, and no base64 appears.
    resp = client.post(
        f"/modules/cards/post/{card_id}/export",
        body={"format": "json", "spec": "v3", "images": "embedded"},
    )
    assert resp.status_code == 200
    assert resp.headers["x-lithica-export-skipped"] == "1"
    exported = json.loads(resp.content)
    out_text = exported["data"]["first_mes"]
    assert "data:" not in out_text
    assert "![md](https://img.test/a.png)" in out_text
    assert 'src="https://img.test/b.png"' in out_text
    assert 'srcset="https://img.test/a.png 1x, https://img.test/a.png 2x"' in out_text
    assert "url(https://img.test/a.png)" in out_text
    assert "`![code](https://img.test/a.png)`" in out_text
    assert "![hidden](https://img.test/hidden.png)" in out_text
    assert f"![missing-ref](lithica:post/{hidden_id})" in out_text
    assert exported["data"]["extensions"] == {"keep": "![ext](https://img.test/a.png)"}


@pytest.mark.parametrize(
    ("fmt", "spec"),
    [
        ("png", "v3+v2"),
        ("png", "v3"),
        ("png", "v2"),
        ("json", "v3"),
        ("json", "v2"),
    ],
)
def test_png_and_json_embedded_text_links_and_assets_unchanged(
    client: ApiClient, user: model.User, fmt: str, spec: str
) -> None:
    avatar_bytes = cards.picture(120)
    emotion_bytes = cards.picture(121)
    downloaded_bytes = cards.picture(122)
    swapped_one_bytes = cards.picture(123)
    swapped_two_bytes = cards.picture(124)
    library_only_bytes = cards.picture(125)
    hidden_bytes = cards.picture(126)

    avatar_id = _upload_media(client, user, avatar_bytes)
    emotion_id = _upload_media(client, user, emotion_bytes)
    downloaded_id = _upload_media(client, user, downloaded_bytes)
    swapped_one_id = _upload_media(client, user, swapped_one_bytes)
    swapped_two_id = _upload_media(client, user, swapped_two_bytes)
    library_only_id = _upload_media(client, user, library_only_bytes)
    hidden_id = _upload_media(
        client, user, hidden_bytes, tags=["nsfw"], safety="unsafe"
    )

    text = (
        "![downloaded](https://img.test/downloaded.png)\n"
        f"![swapped-one](lithica:post/{swapped_one_id})\n"
        f"![swapped-two](lithica:post/{swapped_two_id})\n"
        f"![library-only](lithica:post/{library_only_id})\n"
        f"![hidden-ref](lithica:post/{hidden_id})\n"
    )
    card_id = ok(
        create(
            client,
            user,
            cards.v3_card(name="PngJsonText", first_mes=text),
            images=[
                {"role": "avatar", "postId": avatar_id},
                {"role": "expression", "postId": emotion_id, "label": "smile"},
            ],
        )
    )["post"]["id"]

    for url, target in (
        ("https://img.test/downloaded.png", downloaded_id),
        ("https://img.test/one.png", swapped_one_id),
        ("https://img.test/z-second.png", swapped_two_id),
        ("https://img.test/a-first.png", swapped_two_id),
        ("https://secret.test/hidden-only.png", hidden_id),
    ):
        db.session.add(
            ArchivedLink(
                card_post_id=card_id,
                url=url,
                url_hash=archived_links.url_hash(url),
                status="archived",
                reason=None,
                post_id=target,
                attempts=1,
                last_attempt_time=util.utcnow(),
            )
        )
    db.session.commit()

    # Anonymous viewer cannot see hidden_id.
    resp = client.post(
        f"/modules/cards/post/{card_id}/export",
        body={"format": fmt, "spec": spec, "images": "embedded"},
    )
    assert resp.status_code == 200
    # 2 text refs skipped (library_only_id + hidden_id); PNG v3/v3+v2 also skips
    # the expression (emotion_id) which has no original address.
    expected_skipped = "3" if fmt == "png" and spec in ("v3", "v3+v2") else "2"
    assert resp.headers["x-lithica-export-skipped"] == expected_skipped

    exported_cards = _exported_cards(resp.content, fmt)
    assert len(exported_cards) == (2 if spec == "v3+v2" else 1)
    for exported_card in exported_cards:
        out_text = exported_card["data"]["first_mes"]
        assert "data:" not in out_text
        assert "![downloaded](https://img.test/downloaded.png)" in out_text
        assert "![swapped-one](https://img.test/one.png)" in out_text
        assert "![swapped-two](https://img.test/a-first.png)" in out_text
        assert "https://img.test/z-second.png" not in out_text
        assert f"![library-only](lithica:post/{library_only_id})" in out_text
        assert f"![hidden-ref](lithica:post/{hidden_id})" in out_text
        assert "https://secret.test/hidden-only.png" not in json.dumps(exported_card)

    # PNG holds only the main picture (no asset chunks); JSON v3 keeps data URIs.
    if fmt == "png":
        assert png.read(io.BytesIO(resp.content)).assets == []
        assert b"chara-ext-asset_:" not in resp.content
        if spec in ("v3", "v3+v2"):
            v3_card = exported_cards[0]
            assert v3_card["data"]["assets"] == [
                {"type": "icon", "uri": "ccdefault:", "name": "main", "ext": "png"}
            ]
    elif fmt == "json" and spec == "v3":
        out_assets = exported_cards[0]["data"]["assets"]
        assert out_assets[0]["uri"].startswith("data:image/png;base64,")
        assert out_assets[1]["uri"].startswith("data:image/png;base64,")


@pytest.mark.parametrize("spec", ["v3+v2", "v3", "v2"])
def test_png_embedded_assets_links_and_no_extra_chunks(
    client: ApiClient, user: model.User, spec: str
) -> None:
    avatar_bytes = cards.picture(140)
    downloaded_bytes = cards.picture(141)
    hidden_url_bytes = cards.picture(142)
    ref_url_bytes = cards.picture(143)
    ref_no_url_bytes = cards.picture(144)
    hidden_ref_bytes = cards.picture(145)
    from_file_bytes = cards.picture(146)
    alt_url_bytes = cards.picture(147)
    alt_no_url_bytes = cards.picture(148)
    hidden_alt_bytes = cards.picture(149)
    expr_url_bytes = cards.picture(150)
    expr_no_url_bytes = cards.picture(151)
    hidden_expr_bytes = cards.picture(152)

    avatar_id = _upload_media(client, user, avatar_bytes)
    downloaded_id = _upload_media(client, user, downloaded_bytes)
    hidden_url_id = _upload_media(
        client, user, hidden_url_bytes, tags=["nsfw"], safety="unsafe"
    )
    ref_url_id = _upload_media(client, user, ref_url_bytes)
    ref_no_url_id = _upload_media(client, user, ref_no_url_bytes)
    hidden_ref_id = _upload_media(
        client, user, hidden_ref_bytes, tags=["nsfw"], safety="unsafe"
    )
    from_file_id = _upload_media(client, user, from_file_bytes)
    alt_url_id = _upload_media(client, user, alt_url_bytes)
    alt_no_url_id = _upload_media(client, user, alt_no_url_bytes)
    hidden_alt_id = _upload_media(
        client, user, hidden_alt_bytes, tags=["nsfw"], safety="unsafe"
    )
    expr_url_id = _upload_media(client, user, expr_url_bytes)
    expr_no_url_id = _upload_media(client, user, expr_no_url_bytes)
    hidden_expr_id = _upload_media(
        client, user, hidden_expr_bytes, tags=["nsfw"], safety="unsafe"
    )

    # Plant a stale chara-ext-asset_: chunk on the avatar's stored PNG file.
    from lithica.func import files as storage

    avatar_post = posts.get_post_by_id(avatar_id)
    storage.save(
        posts.get_post_content_path(avatar_post),
        cards.png_with(
            cards.text_chunk(b"chara-ext-asset_:leftover.png", b"AAAA"),
            shade=140,
        ),
    )

    card_payload = cards.v3_card(
        name="PngLinksOnly",
        assets=[
            {"type": "icon", "uri": "ccdefault:", "name": "main", "ext": "png"},
            {
                "type": "background",
                "uri": "https://img.test/unarchived.png",
                "name": "outside-new",
                "ext": "png",
            },
            {
                "type": "background",
                "uri": "https://img.test/downloaded.png",
                "name": "outside-downloaded",
                "ext": "png",
            },
            {
                "type": "background",
                "uri": "https://img.test/hidden-url.png",
                "name": "outside-hidden",
                "ext": "png",
            },
            {
                "type": "x-ref",
                "uri": f"lithica:post/{ref_url_id}",
                "name": "ref-with-url",
                "ext": "png",
            },
            {
                "type": "x-ref",
                "uri": f"lithica:post/{ref_no_url_id}",
                "name": "ref-no-url",
                "ext": "png",
            },
            {
                "type": "x-ref",
                "uri": f"lithica:post/{hidden_ref_id}",
                "name": "ref-hidden",
                "ext": "png",
            },
            {
                "type": "x-file",
                "uri": "__asset:from-file.png",
                "name": "from-file",
                "ext": "png",
            },
            {
                "type": "x-missing",
                "uri": "embeded://missing.png",
                "name": "missing",
                "ext": "png",
            },
        ],
    )
    card_payload["data"].pop("character_book", None)
    card_id = ok(
        create(
            client,
            user,
            card_payload,
            images=[
                {"role": "avatar", "postId": avatar_id},
                {"role": "alternate-avatar", "postId": alt_url_id},
                {"role": "alternate-avatar", "postId": alt_no_url_id},
                {"role": "alternate-avatar", "postId": hidden_alt_id},
                {"role": "expression", "postId": expr_url_id, "label": "happy"},
                {"role": "expression", "postId": expr_no_url_id, "label": "sad"},
                {"role": "expression", "postId": hidden_expr_id, "label": "secret"},
            ],
        )
    )["post"]["id"]

    db.session.add(
        CardImage(
            card_post_id=card_id,
            uri="__asset:from-file.png",
            post_id=from_file_id,
            type="embedded-in",
            asset_type="x-file",
            label="from-file",
            position=7,
        )
    )
    for url, target in (
        ("https://img.test/downloaded.png", downloaded_id),
        ("https://img.test/hidden-url.png", hidden_url_id),
        ("https://img.test/z-ref.png", ref_url_id),
        ("https://img.test/a-ref.png", ref_url_id),
        ("https://secret.test/hidden-ref.png", hidden_ref_id),
        ("https://img.test/z-alt.png", alt_url_id),
        ("https://img.test/a-alt.png", alt_url_id),
        ("https://secret.test/hidden-alt.png", hidden_alt_id),
        ("https://img.test/z-expr.png", expr_url_id),
        ("https://img.test/a-expr.png", expr_url_id),
        ("https://secret.test/hidden-expr.png", hidden_expr_id),
    ):
        db.session.add(
            ArchivedLink(
                card_post_id=card_id,
                url=url,
                url_hash=archived_links.url_hash(url),
                status="archived",
                reason=None,
                post_id=target,
                attempts=1,
                last_attempt_time=util.utcnow(),
            )
        )
    db.session.commit()

    # Anonymous viewer cannot see the hidden posts.
    resp = client.post(
        f"/modules/cards/post/{card_id}/export",
        body={"format": "png", "spec": spec, "images": "embedded"},
    )
    assert resp.status_code == 200
    assert png.read(io.BytesIO(resp.content)).assets == []
    assert b"chara-ext-asset_:" not in resp.content

    exported_cards = _exported_cards(resp.content, "png")
    assert len(exported_cards) == (2 if spec == "v3+v2" else 1)
    for exported_card in exported_cards:
        dumped = json.dumps(exported_card)
        assert "https://secret.test/" not in dumped

    if spec in ("v3+v2", "v3"):
        # Skipped: ref_no_url, hidden_ref, from_file, missing, alt_no_url, expr_no_url.
        assert resp.headers["x-lithica-export-skipped"] == "6"
        v3_card = exported_cards[0]
        assert v3_card["data"]["assets"] == [
            {"type": "icon", "uri": "ccdefault:", "name": "main", "ext": "png"},
            {
                "type": "background",
                "uri": "https://img.test/unarchived.png",
                "name": "outside-new",
                "ext": "png",
            },
            {
                "type": "background",
                "uri": "https://img.test/downloaded.png",
                "name": "outside-downloaded",
                "ext": "png",
            },
            {
                "type": "background",
                "uri": "https://img.test/hidden-url.png",
                "name": "outside-hidden",
                "ext": "png",
            },
            {
                "type": "x-ref",
                "uri": "https://img.test/a-ref.png",
                "name": "ref-with-url",
                "ext": "png",
            },
            {
                "type": "icon",
                "uri": "https://img.test/a-alt.png",
                "name": "alt-1",
                "ext": "png",
            },
            {
                "type": "emotion",
                "uri": "https://img.test/a-expr.png",
                "name": "happy",
                "ext": "png",
            },
        ]
        if spec == "v3+v2":
            assert "assets" not in exported_cards[1]["data"]
    else:
        assert resp.headers["x-lithica-export-skipped"] == "0"
        assert "assets" not in exported_cards[0]["data"]


def test_png_uploaded_with_asset_chunks_read_and_exported_without_them(
    client: ApiClient, user: model.User
) -> None:
    smile = cards.picture(161)
    v3 = cards.v3_card(
        name="WithAssetChunk",
        assets=[
            {"type": "icon", "uri": "ccdefault:", "name": "main", "ext": "png"},
            {
                "type": "emotion",
                "uri": "__asset:smile.png",
                "name": "smile",
                "ext": "png",
            },
        ],
    )
    uploaded_png = cards.png_with(
        cards.text_chunk(b"ccv3", base64.b64encode(json.dumps(v3).encode("utf-8"))),
        cards.text_chunk(b"chara-ext-asset_:smile.png", base64.b64encode(smile)),
        shade=160,
    )
    created = ok(
        client.post(
            "/posts",
            user=user,
            body={"safety": "safe"},
            files={"content": uploaded_png},
        )
    )
    post_id = created["id"]
    from lithica.modules.cards import file_images

    file_images.read_all(posts.get_post_by_id(post_id), user)
    db.session.commit()

    # Uploaded asset chunk is read as before.
    card_view = ok(client.get(f"/modules/cards/post/{post_id}", user=user))
    assert [img["uri"] for img in card_view["images"]] == [
        "ccdefault:",
        "__asset:smile.png",
    ]

    # PNG export drops the asset chunk and skips the file-only picture.
    resp_png = client.post(
        f"/modules/cards/post/{post_id}/export",
        user=user,
        body={"format": "png", "spec": "v3+v2", "images": "embedded"},
    )
    assert resp_png.status_code == 200
    assert resp_png.headers["x-lithica-export-skipped"] == "1"
    assert png.read(io.BytesIO(resp_png.content)).assets == []
    assert b"chara-ext-asset_:" not in resp_png.content
    v3_out = _exported_cards(resp_png.content, "png")[0]
    assert v3_out["data"]["assets"] == [
        {"type": "icon", "uri": "ccdefault:", "name": "main", "ext": "png"}
    ]

    # CHARX still embeds both pictures.
    resp_charx = client.post(
        f"/modules/cards/post/{post_id}/export",
        user=user,
        body={"format": "charx", "images": "embedded"},
    )
    assert resp_charx.status_code == 200
    assert resp_charx.headers["x-lithica-export-skipped"] == "0"
    with charx.opened(io.BytesIO(resp_charx.content)) as opened:
        out_assets: list[dict[str, Any]] = opened.card["data"]["assets"]  # type: ignore[index]
        assert [(a["type"], a["name"]) for a in out_assets] == [
            ("icon", "main"),
            ("emotion", "smile"),
        ]
        assert charx.asset_bytes(opened, out_assets[1]["uri"], 1024**2) == smile


def _padded_png(shade: int, extra_bytes: int) -> bytes:
    """A valid small PNG padded with a harmless private chunk to reach a target size."""
    base = cards.picture(shade)
    # Insert a private ancillary chunk (liTh) right before the 12-byte IEND chunk.
    payload = bytes([shade & 0xFF]) * extra_bytes
    chunk_type = b"liTh"
    crc = zlib.crc32(chunk_type + payload) & 0xFFFFFFFF
    chunk = (
        struct.pack(">I4s", len(payload), chunk_type) + payload + struct.pack(">I", crc)
    )
    return base[:-12] + chunk + base[-12:]


def _all_text_strings(card: dict[str, Any]) -> list[str]:
    data = card["data"]
    texts: list[str] = []
    for key in (
        "description",
        "personality",
        "scenario",
        "first_mes",
        "mes_example",
        "creator_notes",
        "system_prompt",
        "post_history_instructions",
    ):
        value = data.get(key)
        if isinstance(value, str):
            texts.append(value)
    for key in ("alternate_greetings", "group_only_greetings"):
        value = data.get(key)
        if isinstance(value, list):
            texts.extend(item for item in value if isinstance(item, str))
    note = (data.get("extensions") or {}).get("depth_prompt")
    if isinstance(note, dict) and isinstance(note.get("prompt"), str):
        texts.append(note["prompt"])
    return texts


def test_charx_embedded_text_pictures(client: ApiClient, user: model.User) -> None:
    avatar_bytes = cards.picture(101)
    emotion_bytes = cards.picture(102)
    pic_bytes = cards.picture(103)
    hidden_bytes = cards.picture(104)

    avatar_id = _upload_media(client, user, avatar_bytes)
    emotion_id = _upload_media(client, user, emotion_bytes)
    pic_id = _upload_media(client, user, pic_bytes)
    hidden_id = _upload_media(
        client, user, hidden_bytes, tags=["nsfw"], safety="unsafe"
    )

    video_bytes = b"\x00\x00\x00\x18ftypisom"
    video_post, _ = posts.create_post(cards.picture(105), ["video_tag"], user)
    video_post.mime_type = "video/mp4"
    video_post.type = model.Post.TYPE_VIDEO
    from lithica.func import files as storage

    storage.save(posts.get_post_content_path(video_post), video_bytes)
    storage.save(posts.get_post_thumbnail_path(video_post), cards.picture(106))
    db.session.commit()
    video_id = video_post.post_id

    card_payload = cards.v3_card(
        name="CharxTextPics",
        description=(
            "![md](https://img.test/pic.png) "
            "![again](https://img.test/pic.png) "
            "![unarchived](https://img.test/not-downloaded.png)"
        ),
        personality=("![ref-pic][p]\n\n[p]: https://img.test/pic.png"),
        scenario=f'<img src="lithica:post/{avatar_id}">',
        first_mes=(
            f'<img srcset="lithica:post/{emotion_id} 1x, https://img.test/pic.png 2x">'
            f'<source srcset="lithica:post/{video_id} 1x">'
        ),
        alternate_greetings=[
            f'<div style="background: url(lithica:post/{pic_id})"></div>',
            f"![hidden-ref](lithica:post/{hidden_id})",
        ],
        group_only_greetings=[
            f"<style>.bg {{ background-image: url(lithica:post/{avatar_id}); }}</style>"
        ],
        mes_example=f"![ex](lithica:post/{emotion_id})",
        creator_notes="![hidden-url](https://img.test/hidden.png)",
        system_prompt=f"![sys](lithica:post/{pic_id})",
        post_history_instructions=f"![phi](lithica:post/{video_id})",
        extensions={
            "depth_prompt": {
                "prompt": f"![note](lithica:post/{pic_id})",
                "depth": 4,
                "role": "system",
            },
            "keep": "![ext](https://img.test/pic.png)",
        },
    )
    card_id = ok(
        create(
            client,
            user,
            card_payload,
            images=[
                {"role": "avatar", "postId": avatar_id},
                {"role": "expression", "postId": emotion_id, "label": "happy"},
            ],
        )
    )["post"]["id"]

    for url, target in (
        ("https://img.test/pic.png", pic_id),
        ("https://img.test/hidden.png", hidden_id),
    ):
        db.session.add(
            ArchivedLink(
                card_post_id=card_id,
                url=url,
                url_hash=archived_links.url_hash(url),
                status="archived",
                reason=None,
                post_id=target,
                attempts=1,
                last_attempt_time=util.utcnow(),
            )
        )
    db.session.commit()

    # Export as anonymous so hidden_id is invisible.
    resp = client.post(
        f"/modules/cards/post/{card_id}/export",
        body={"format": "charx", "images": "embedded"},
    )
    assert resp.status_code == 200
    assert resp.headers["x-lithica-export-skipped"] == "2"

    with charx.opened(io.BytesIO(resp.content)) as opened:
        out_data: dict[str, Any] = opened.card["data"]  # type: ignore[assignment]
        out_assets: list[dict[str, Any]] = out_data["assets"]
        archive_files = {
            e.filename for e in opened.entries if e.filename != charx.CARD_NAME
        }

        # Every archive file is named in assets, and every embeded:// URI in the
        # card names a file in the archive.
        asset_paths = {
            a["uri"].removeprefix("embeded://")
            for a in out_assets
            if a["uri"].startswith("embeded://")
        }
        assert asset_paths == archive_files

        text_blobs = _all_text_strings(opened.card)
        assert all("data:" not in blob for blob in text_blobs)

        embedded_refs = set(
            re.findall(r"embeded://[A-Za-z0-9_./-]+", "\n".join(text_blobs))
        )
        for uri in embedded_refs:
            assert uri.removeprefix("embeded://") in archive_files

        # Text assets have type x_lithica_text, name str(post_id), under assets/other/.
        text_assets = {
            a["name"]: a for a in out_assets if a["type"] == "x_lithica_text"
        }
        assert set(text_assets) == {
            str(pic_id),
            str(avatar_id),
            str(emotion_id),
            str(video_id),
        }
        assert text_assets[str(pic_id)]["uri"].startswith(
            "embeded://assets/other/images/"
        )
        assert text_assets[str(pic_id)]["ext"] == "png"
        assert text_assets[str(video_id)]["uri"].startswith(
            "embeded://assets/other/videos/"
        )
        assert text_assets[str(video_id)]["ext"] == "mp4"

        # Avatar and emotion each get their own file under assets/other/ separate
        # from their icon/emotion asset paths.
        icon_asset = next(
            a for a in out_assets if a["type"] == "icon" and a["name"] == "main"
        )
        emotion_asset = next(a for a in out_assets if a["type"] == "emotion")
        assert text_assets[str(avatar_id)]["uri"] != icon_asset["uri"]
        assert text_assets[str(emotion_id)]["uri"] != emotion_asset["uri"]

        # Total archive files: icon + emotion + 4 text assets = 6.
        assert len(archive_files) == 6
        assert (
            charx.asset_bytes(opened, text_assets[str(pic_id)]["uri"], 1024**2)
            == pic_bytes
        )
        assert (
            charx.asset_bytes(opened, text_assets[str(video_id)]["uri"], 1024**2)
            == video_bytes
        )

        # Spot-check every field and syntax form was rewritten.
        pic_uri = text_assets[str(pic_id)]["uri"]
        avatar_uri = text_assets[str(avatar_id)]["uri"]
        emotion_uri = text_assets[str(emotion_id)]["uri"]
        video_uri = text_assets[str(video_id)]["uri"]

        assert f"![md]({pic_uri})" in out_data["description"]
        assert f"![again]({pic_uri})" in out_data["description"]
        assert (
            "![unarchived](https://img.test/not-downloaded.png)"
            in out_data["description"]
        )
        assert f"[p]: {pic_uri}" in out_data["personality"]
        assert f'<img src="{avatar_uri}">' == out_data["scenario"]
        assert f'srcset="{emotion_uri} 1x, {pic_uri} 2x"' in out_data["first_mes"]
        assert f'<source srcset="{video_uri} 1x">' in out_data["first_mes"]
        assert f"url({pic_uri})" in out_data["alternate_greetings"][0]
        assert (
            f"![hidden-ref](lithica:post/{hidden_id})"
            == out_data["alternate_greetings"][1]
        )
        assert f"url({avatar_uri})" in out_data["group_only_greetings"][0]
        assert f"![ex]({emotion_uri})" == out_data["mes_example"]
        assert "![hidden-url](https://img.test/hidden.png)" == out_data["creator_notes"]
        assert f"![sys]({pic_uri})" == out_data["system_prompt"]
        assert f"![phi]({video_uri})" == out_data["post_history_instructions"]
        assert f"![note]({pic_uri})" == out_data["extensions"]["depth_prompt"]["prompt"]
        assert out_data["extensions"]["keep"] == "![ext](https://img.test/pic.png)"


def test_charx_embedded_text_pictures_over_card_json_limit(
    client: ApiClient, user: model.User
) -> None:
    # Three 3 MiB pictures (> 8 MiB MAX_CARD_SIZE in total) referenced in texts.
    big_pics = [_padded_png(110 + i, 3 * 1024 * 1024) for i in range(3)]
    pic_ids = [_upload_media(client, user, data) for data in big_pics]
    card_id = ok(
        create(
            client,
            user,
            cards.v3_card(
                name="BigTextPics",
                first_mes="\n".join(
                    f"![p{i}](lithica:post/{pid})" for i, pid in enumerate(pic_ids)
                ),
            ),
        )
    )["post"]["id"]

    resp = client.post(
        f"/modules/cards/post/{card_id}/export",
        user=user,
        body={"format": "charx", "images": "embedded"},
    )
    assert resp.status_code == 200
    assert resp.headers["x-lithica-export-skipped"] == "0"

    with charx.opened(io.BytesIO(resp.content)) as opened:
        card_entry = opened.find(charx.CARD_NAME)
        assert card_entry is not None
        assert card_entry.file_size < 16 * 1024
        out_assets: list[dict[str, Any]] = opened.card["data"]["assets"]  # type: ignore[index]
        archive_files = {
            e.filename for e in opened.entries if e.filename != charx.CARD_NAME
        }
        assert len(archive_files) == 3
        assert {
            a["uri"].removeprefix("embeded://") for a in out_assets
        } == archive_files
        assert "data:" not in opened.card["data"]["first_mes"]  # type: ignore[index]
        for pid, expected_bytes in zip(pic_ids, big_pics, strict=True):
            asset = next(a for a in out_assets if a["name"] == str(pid))
            assert asset["uri"] in opened.card["data"]["first_mes"]  # type: ignore[index]
            assert (
                charx.asset_bytes(opened, asset["uri"], 4 * 1024 * 1024)
                == expected_bytes
            )


def test_export_limits_per_format(
    client: ApiClient, user: model.User, monkeypatch: pytest.MonkeyPatch
) -> None:
    avatar_id = _upload_media(client, user, cards.picture(51))
    card_id = ok(
        create(
            client,
            user,
            cards.v3_card(name="Limits", description="x" * 1000),
            images=[{"role": "avatar", "postId": avatar_id}],
        )
    )["post"]["id"]

    # PNG chunk limit.
    monkeypatch.setattr(card_format, "MAX_CARD_SIZE", 500)
    r_png = client.post(
        f"/modules/cards/post/{card_id}/export", user=user, body={"format": "png"}
    )
    assert r_png.status_code == 400
    assert "chunk limit" in r_png.json()["description"]
    monkeypatch.undo()

    # CHARX card.json limit.
    monkeypatch.setattr(charx, "MAX_CARD_SIZE", 500)
    r_charx = client.post(
        f"/modules/cards/post/{card_id}/export", user=user, body={"format": "charx"}
    )
    assert r_charx.status_code == 400
    assert "card.json" in r_charx.json()["description"]
    monkeypatch.undo()

    # JSON max_base64_upload_size limit.
    monkeypatch.setitem(config.config, "max_base64_upload_size", 500)
    r_json = client.post(
        f"/modules/cards/post/{card_id}/export", user=user, body={"format": "json"}
    )
    assert r_json.status_code == 400
    assert "JSON" in r_json.json()["description"]


def test_export_limit_advice_conditions(
    client: ApiClient, user: model.User, monkeypatch: pytest.MonkeyPatch
) -> None:
    avatar_id = _upload_media(client, user, cards.picture(130))
    extra_id = _upload_media(client, user, cards.picture(131))
    nsfw_pic_id = _upload_media(
        client, user, cards.picture(132), tags=["nsfw"], safety="unsafe"
    )

    safe_card_id = ok(
        create(
            client,
            user,
            cards.v3_card(name="SafeLimit", description="x" * 1000),
            images=[
                {"role": "avatar", "postId": avatar_id},
                {"role": "expression", "postId": extra_id, "label": "ok"},
            ],
        )
    )["post"]["id"]
    nsfw_card_id = ok(
        create(
            client,
            user,
            cards.v3_card(name="NsfwLimit", description="x" * 1000),
            safety="unsafe",
            tags=["nsfw"],
            images=[{"role": "avatar", "postId": avatar_id}],
        )
    )["post"]["id"]
    nsfw_text_card_id = ok(
        create(
            client,
            user,
            cards.v3_card(
                name="NsfwTextLimit",
                description="x" * 1000,
                first_mes=f"![spicy](lithica:post/{nsfw_pic_id})",
            ),
            images=[{"role": "avatar", "postId": avatar_id}],
        )
    )["post"]["id"]

    # Helper to hit JSON limit.
    def _json_error(card_id: int) -> str:
        resp = client.post(
            f"/modules/cards/post/{card_id}/export",
            user=user,
            body={"format": "json"},
        )
        assert resp.status_code == 400
        return resp.json()["description"]

    monkeypatch.setitem(config.config, "max_base64_upload_size", 500)

    # 1. Caller can use share links -> advises share links.
    monkeypatch.setitem(config.config["privileges"], "share_links:create", "regular")
    monkeypatch.setitem(config.config, "domain", "https://booru.test")
    monkeypatch.setitem(config.config, "share_links_nsfw", False)
    assert _json_error(safe_card_id).endswith("Export with share links instead.")

    # 2. Missing share_links:create -> advises CHARX.
    monkeypatch.setitem(config.config["privileges"], "share_links:create", "power")
    assert _json_error(safe_card_id).endswith("Export as CHARX instead.")
    monkeypatch.setitem(config.config["privileges"], "share_links:create", "regular")

    # 3. Missing domain -> advises CHARX.
    monkeypatch.setitem(config.config, "domain", "")
    assert _json_error(safe_card_id).endswith("Export as CHARX instead.")
    monkeypatch.setitem(config.config, "domain", "https://booru.test")

    # 4. share_links_nsfw off + NSFW card -> advises CHARX.
    assert _json_error(nsfw_card_id).endswith("Export as CHARX instead.")

    # 5. share_links_nsfw off + safe card with NSFW text picture -> advises CHARX.
    assert _json_error(nsfw_text_card_id).endswith("Export as CHARX instead.")

    # 6. share_links_nsfw on + NSFW card -> advises share links.
    monkeypatch.setitem(config.config, "share_links_nsfw", True)
    assert _json_error(nsfw_card_id).endswith("Export with share links instead.")
    assert _json_error(nsfw_text_card_id).endswith("Export with share links instead.")
    monkeypatch.setitem(config.config, "share_links_nsfw", False)
    monkeypatch.setitem(config.config, "max_base64_upload_size", 64 * 1024 * 1024)

    # PNG chunk limit: NEVER advises share links or CHARX.
    monkeypatch.setattr(card_format, "MAX_CARD_SIZE", 500)
    r_png_ok = client.post(
        f"/modules/cards/post/{safe_card_id}/export", user=user, body={"format": "png"}
    )
    assert r_png_ok.status_code == 400
    assert (
        r_png_ok.json()["description"]
        == "The exported PNG card data exceeds the 0 MiB chunk limit."
    )
    r_png_nsfw = client.post(
        f"/modules/cards/post/{nsfw_card_id}/export", user=user, body={"format": "png"}
    )
    assert r_png_nsfw.status_code == 400
    assert (
        r_png_nsfw.json()["description"]
        == "The exported PNG card data exceeds the 0 MiB chunk limit."
    )
    monkeypatch.undo()

    # Re-apply privilege and domain after monkeypatch.undo().
    monkeypatch.setitem(config.config["privileges"], "share_links:create", "regular")
    monkeypatch.setitem(config.config, "domain", "https://booru.test")
    monkeypatch.setitem(config.config, "share_links_nsfw", False)

    # CHARX card.json limit: NEVER advises share links or CHARX.
    monkeypatch.setattr(charx, "MAX_CARD_SIZE", 500)
    r_charx_card = client.post(
        f"/modules/cards/post/{safe_card_id}/export",
        user=user,
        body={"format": "charx"},
    )
    assert r_charx_card.status_code == 400
    assert (
        r_charx_card.json()["description"] == "card.json exceeds the 0 MiB CHARX limit."
    )
    monkeypatch.setattr(charx, "MAX_CARD_SIZE", 8 * 1024 * 1024)

    # CHARX entry, icon, and unpacked limits: share links when allowed, else
    # just the limit.
    for attr, limit, needle in (
        ("MAX_ENTRIES", 1, "entry limit."),
        ("MAX_ICON_SIZE", 10, "icon limit."),
        ("MAX_TOTAL_SIZE", 10, "unpacked size limit."),
    ):
        original = getattr(charx, attr)
        monkeypatch.setattr(charx, attr, limit)
        r_can = client.post(
            f"/modules/cards/post/{safe_card_id}/export",
            user=user,
            body={"format": "charx"},
        )
        assert r_can.status_code == 400
        assert r_can.json()["description"].endswith(
            f"{needle} Export with share links instead."
        )
        r_cannot = client.post(
            f"/modules/cards/post/{nsfw_card_id}/export",
            user=user,
            body={"format": "charx"},
        )
        assert r_cannot.status_code == 400
        assert r_cannot.json()["description"].endswith(needle)
        assert "Export" not in r_cannot.json()["description"]
        monkeypatch.setattr(charx, attr, original)


def test_share_link_mode_reuse_and_png_avatar_excluded(
    client: ApiClient, user: model.User, monkeypatch: pytest.MonkeyPatch
) -> None:
    config.config["privileges"]["share_links:create"] = "regular"
    monkeypatch.setitem(config.config, "domain", "https://booru.test/")

    avatar_id = _upload_media(client, user, cards.picture(71))
    expr_id = _upload_media(client, user, cards.picture(72))
    text_img_id = _upload_media(client, user, cards.picture(73))

    card_id = ok(
        create(
            client,
            user,
            cards.v3_card(
                name="LinkCard",
                first_mes=f"Look: ![pic](lithica:post/{text_img_id})",
            ),
            images=[
                {"role": "avatar", "postId": avatar_id},
                {"role": "expression", "postId": expr_id, "label": "happy"},
            ],
        )
    )["post"]["id"]

    # Manual links (different note or with expiry) must never be reused.
    from lithica.func import share_links

    manual_other_note = share_links.create(
        posts.get_post_by_id(expr_id), user, "Manual note", None
    )
    manual_expiring = share_links.create(
        posts.get_post_by_id(expr_id), user, "Card export", "2099-01-01T00:00:00"
    )
    db.session.commit()

    resp = client.post(
        f"/modules/cards/post/{card_id}/export",
        user=user,
        body={"format": "png", "spec": "v3+v2", "images": "links"},
    )
    assert resp.status_code == 200
    exported = png.read_card(io.BytesIO(resp.content))
    assert exported is not None
    # PNG's own picture never gets a share link.
    assert db.session.query(model.ShareLink).filter_by(post_id=avatar_id).count() == 0
    # Expression got a new "Card export" link (manual links not reused).
    expr_links = (
        db.session.query(model.ShareLink)
        .filter_by(post_id=expr_id)
        .order_by(model.ShareLink.id)
        .all()
    )
    assert len(expr_links) == 3
    export_link = next(
        link
        for link in expr_links
        if link.id not in (manual_other_note.id, manual_expiring.id)
    )
    assert export_link.note == "Card export"
    assert export_link.expires_at is None
    expected_expr_url = (
        f"https://booru.test/share/{share_links.derive_token(export_link.salt)}"
    )
    out_assets: list[dict[str, Any]] = exported["data"]["assets"]  # type: ignore[index]
    assert out_assets[0]["uri"] == "ccdefault:"
    assert out_assets[1]["uri"] == expected_expr_url

    text_link = db.session.query(model.ShareLink).filter_by(post_id=text_img_id).one()
    expected_text_url = (
        f"https://booru.test/share/{share_links.derive_token(text_link.salt)}"
    )
    assert f"![pic]({expected_text_url})" in exported["data"]["first_mes"]  # type: ignore[index]

    # Second export reuses the exact same "Card export" links.
    resp2 = client.post(
        f"/modules/cards/post/{card_id}/export",
        user=user,
        body={"format": "charx", "images": "links"},
    )
    assert resp2.status_code == 200
    assert db.session.query(model.ShareLink).filter_by(post_id=expr_id).count() == 3
    assert db.session.query(model.ShareLink).filter_by(post_id=text_img_id).count() == 1
    # CHARX does create a link for the avatar (it is not a PNG carrier).
    assert db.session.query(model.ShareLink).filter_by(post_id=avatar_id).count() == 1


def test_share_link_mode_nsfw_domain_privilege_and_rollback(
    client: ApiClient, user: model.User, monkeypatch: pytest.MonkeyPatch
) -> None:
    config.config["privileges"]["share_links:create"] = "power"
    avatar_id = _upload_media(client, user, cards.picture(81))
    safe_img_id = _upload_media(client, user, cards.picture(82))
    nsfw_img_id = _upload_media(
        client, user, cards.picture(83), tags=["nsfw"], safety="unsafe"
    )

    safe_card_id = ok(
        create(
            client,
            user,
            cards.v3_card(name="SafeCard"),
            images=[
                {"role": "avatar", "postId": avatar_id},
                {"role": "expression", "postId": safe_img_id, "label": "ok"},
            ],
        )
    )["post"]["id"]

    # Privilege check: regular user lacks share_links:create (power).
    monkeypatch.setitem(config.config, "domain", "https://booru.test")
    no_priv = client.post(
        f"/modules/cards/post/{safe_card_id}/export",
        user=user,
        body={"format": "json", "images": "links"},
    )
    assert no_priv.status_code == 403

    # Grant privilege; missing domain refused.
    config.config["privileges"]["share_links:create"] = "regular"
    monkeypatch.setitem(config.config, "domain", "")
    no_domain = client.post(
        f"/modules/cards/post/{safe_card_id}/export",
        user=user,
        body={"format": "json", "images": "links"},
    )
    assert no_domain.status_code == 400
    assert "domain" in no_domain.json()["description"]
    assert db.session.query(model.ShareLink).count() == 0

    monkeypatch.setitem(config.config, "domain", "https://booru.test")

    # NSFW card with untagged images refused while share_links_nsfw is off.
    nsfw_card_id = ok(
        create(
            client,
            user,
            cards.v3_card(name="NsfwCard"),
            safety="unsafe",
            tags=["nsfw"],
            images=[
                {"role": "avatar", "postId": avatar_id},
                {"role": "expression", "postId": safe_img_id, "label": "ok"},
            ],
        )
    )["post"]["id"]
    refused_card = client.post(
        f"/modules/cards/post/{nsfw_card_id}/export",
        user=user,
        body={"format": "json", "images": "links"},
    )
    assert refused_card.status_code == 400
    assert (
        refused_card.json()["description"]
        == "Share links for NSFW posts are disabled: the card is NSFW. "
        "Export with embedded images instead."
    )
    assert db.session.query(model.ShareLink).count() == 0

    # Embedded mode allows NSFW card even while share_links_nsfw is off.
    ok_embedded = client.post(
        f"/modules/cards/post/{nsfw_card_id}/export",
        user=user,
        body={"format": "json", "images": "embedded"},
    )
    assert ok_embedded.status_code == 200

    # Safe card with one NSFW image refused, 0 links created.
    mixed_card_id = ok(
        create(
            client,
            user,
            cards.v3_card(name="MixedCard"),
            images=[
                {"role": "avatar", "postId": avatar_id},
                {"role": "expression", "postId": nsfw_img_id, "label": "spicy"},
            ],
        )
    )["post"]["id"]
    refused_img = client.post(
        f"/modules/cards/post/{mixed_card_id}/export",
        user=user,
        body={"format": "json", "images": "links"},
    )
    assert refused_img.status_code == 400
    assert (
        "Share links for NSFW posts are disabled: 1 images are NSFW."
        in refused_img.json()["description"]
    )
    assert db.session.query(model.ShareLink).count() == 0

    # Refused by a format limit creates no share links either.
    monkeypatch.setitem(config.config, "max_base64_upload_size", 50)
    refused_limit = client.post(
        f"/modules/cards/post/{safe_card_id}/export",
        user=user,
        body={"format": "json", "images": "links"},
    )
    assert refused_limit.status_code == 400
    assert db.session.query(model.ShareLink).count() == 0
    monkeypatch.setitem(config.config, "max_base64_upload_size", 64 * 1024 * 1024)

    # Turning share_links_nsfw on permits the NSFW export.
    monkeypatch.setitem(config.config, "share_links_nsfw", True)
    allowed = client.post(
        f"/modules/cards/post/{nsfw_card_id}/export",
        user=user,
        body={"format": "json", "images": "links"},
    )
    assert allowed.status_code == 200
    assert db.session.query(model.ShareLink).count() == 2


def test_assets_match_by_uri_and_position_only_for_data_markers(
    client: ApiClient, user: model.User
) -> None:
    avatar_bytes = cards.picture(91)
    first_bytes = cards.picture(92)
    second_bytes = cards.picture(93)
    data_bytes = cards.picture(94)
    data_uri = f"data:image/png;base64,{base64.b64encode(data_bytes).decode('ascii')}"

    avatar_id = _upload_media(client, user, avatar_bytes)
    first_id = _upload_media(client, user, first_bytes)
    second_id = _upload_media(client, user, second_bytes)
    data_id = _upload_media(client, user, data_bytes)

    # Document assets are reordered relative to the stored CardImage positions,
    # include an unmatched URI, a marker at a non-data position, and a marker
    # at a data: URI position.
    card_payload = cards.v3_card(
        name="ReorderedAssets",
        assets=[
            {"type": "icon", "uri": "ccdefault:", "name": "main", "ext": "png"},
            {
                "type": "x-item",
                "uri": "embeded://assets/x/second.png",
                "name": "second",
                "ext": "png",
            },
            {
                "type": "x-item",
                "uri": "embeded://assets/x/missing.png",
                "name": "missing",
                "ext": "png",
            },
            {
                "type": "x-item",
                "uri": "embeded://assets/x/first.png",
                "name": "first",
                "ext": "png",
            },
            {
                "type": "x-item",
                "uri": data_uri,
                "name": "inline-data",
                "ext": "png",
            },
        ],
    )
    card_payload["data"].pop("character_book", None)
    card_id = ok(
        create(
            client,
            user,
            card_payload,
            images=[{"role": "avatar", "postId": avatar_id}],
        )
    )["post"]["id"]

    # Stored CardImage map has first at position 1, second at position 2, and
    # the data: URI at position 4.
    db.session.add_all(
        [
            CardImage(
                card_post_id=card_id,
                uri="embeded://assets/x/first.png",
                post_id=first_id,
                type="embedded-in",
                asset_type="x-item",
                label="first",
                position=1,
            ),
            CardImage(
                card_post_id=card_id,
                uri="embeded://assets/x/second.png",
                post_id=second_id,
                type="embedded-in",
                asset_type="x-item",
                label="second",
                position=2,
            ),
            CardImage(
                card_post_id=card_id,
                uri=data_uri,
                post_id=data_id,
                type="embedded-in",
                asset_type="x-item",
                label="inline-data",
                position=4,
            ),
        ]
    )
    db.session.commit()

    resp = client.post(
        f"/modules/cards/post/{card_id}/export",
        user=user,
        body={"format": "charx", "images": "embedded"},
    )
    assert resp.status_code == 200
    # Only the unmatched embeded://assets/x/missing.png entry is skipped.
    assert resp.headers["x-lithica-export-skipped"] == "1"
    with charx.opened(io.BytesIO(resp.content)) as opened:
        out_assets: list[dict[str, Any]] = opened.card["data"]["assets"]  # type: ignore[index]
        by_name = {a["name"]: a["uri"] for a in out_assets}
        assert list(by_name) == ["main", "second", "first", "inline-data"]
        assert charx.asset_bytes(opened, by_name["second"], 1024**2) == second_bytes
        assert charx.asset_bytes(opened, by_name["first"], 1024**2) == first_bytes
        assert charx.asset_bytes(opened, by_name["inline-data"], 1024**2) == data_bytes


EXPORTS = [
    ("png", "v3+v2"),
    ("png", "v3"),
    ("png", "v2"),
    ("charx", "v3"),
    ("json", "v3"),
    ("json", "v2"),
]


def _export(
    client: ApiClient, user: model.User, post_id: int, fmt: str, spec: str
) -> bytes:
    response = client.post(
        f"/modules/cards/post/{post_id}/export",
        user=user,
        body={"format": fmt, "spec": spec},
    )
    assert response.status_code == 200, response.text
    return response.content


def _exported_cards(data: bytes, fmt: str) -> list[dict[str, Any]]:
    """Every card in an exported file: a PNG may hold two."""
    if fmt == "json":
        return [json.loads(data)]
    if fmt == "charx":
        with charx.opened(io.BytesIO(data)) as opened:
            return [opened.card]
    found: list[dict[str, Any]] = []
    for chunk in png.read(io.BytesIO(data)).cards:
        text = png.read_text(io.BytesIO(data), chunk)
        assert text is not None
        card = card_format.decode(text)
        assert isinstance(card, dict)
        found.append(card)
    return found


def _exported_tags(client: ApiClient, user: model.User, post_id: int) -> list[str]:
    """The tags of a card's exports, which are the same in all of them."""
    lists = [
        card["data"]["tags"]
        for fmt, spec in EXPORTS
        for card in _exported_cards(_export(client, user, post_id, fmt, spec), fmt)
    ]
    assert len(lists) == len(EXPORTS) + 1  # v3+v2 is two cards
    assert all(one == lists[0] for one in lists)
    return lists[0]


def _upload_card(
    client: ApiClient, user: model.User, card: dict[str, Any], tags: list[str]
) -> int:
    return _upload_media(client, user, cards.png_card(card), tags=tags)


def _set_tags(
    client: ApiClient, user: model.User, post_id: int, names: list[str]
) -> list[str]:
    """Give a post these tags; their first names as the API orders them."""
    config.config["privileges"]["posts:edit:tags"] = "regular"
    version = ok(client.get(f"/post/{post_id}", user=user))["version"]
    post = ok(
        client.put(
            f"/post/{post_id}", user=user, body={"version": version, "tags": names}
        )
    )
    return [tag["names"][0] for tag in post["tags"]]


@pytest.mark.parametrize("card", [cards.V1_CARD, cards.v2_card(), cards.v3_card()])
def test_export_writes_the_posts_tags(
    client: ApiClient, user: model.User, card: dict[str, Any]
) -> None:
    post_id = _upload_card(client, user, card, [])
    before = documents.get(posts.get_post_by_id(post_id))
    data, version = deepcopy(before.data), before.version

    # one of the card's own tags is removed, three others are added
    shown = _set_tags(
        client, user, post_id, ["somebody", "slow_burn", "nsfw", "lighthouse", "Alpha"]
    )
    expected = [name.replace("_", " ") for name in shown]
    if card is not cards.V1_CARD:  # a V1 card names no creator
        expected.remove("somebody")
    assert _exported_tags(client, user, post_id) == expected
    assert {"slow burn", "nsfw", "lighthouse", "Alpha"} <= set(expected)

    assert _set_tags(client, user, post_id, []) == []
    assert _exported_tags(client, user, post_id) == []

    db.session.expire_all()
    after = documents.get(posts.get_post_by_id(post_id))
    assert (after.data, after.version) == (data, version)


def test_exported_tags_follow_the_category_order(
    client: ApiClient,
    user: model.User,
    tag_category_factory: Callable[..., model.TagCategory],
) -> None:
    post_id = _upload_card(client, user, cards.v3_card(creator=""), [])
    _set_tags(client, user, post_id, ["alpha", "beta"])
    first = tag_category_factory(name="first", order=0)
    db.session.add(first)
    tag_categories.get_default_category().order = 5
    tag_funcs.get_tag_by_name("beta").category = first
    db.session.commit()

    shown = ok(client.get(f"/post/{post_id}", user=user))["tags"]
    assert [tag["names"][0] for tag in shown] == ["beta", "alpha"]
    assert _exported_tags(client, user, post_id) == ["beta", "alpha"]


def test_exported_tags_with_several_names(client: ApiClient, user: model.User) -> None:
    post_id = _upload_card(client, user, cards.v3_card(creator="Some Body"), [])
    _set_tags(client, user, post_id, ["slow_burn", "some_body"])
    tag_funcs.update_tag_names(
        tag_funcs.get_tag_by_name("slow_burn"), ["slow_burn", "slowburn"]
    )
    # the creator's tag, under a later name and in another case
    tag_funcs.update_tag_names(
        tag_funcs.get_tag_by_name("some_body"), ["pen_name", "SOME_Body"]
    )
    db.session.commit()

    assert _exported_tags(client, user, post_id) == ["slow burn"]


@pytest.mark.parametrize("fmt,spec", [("png", "v3+v2"), ("png", "v2"), ("charx", "v3")])
def test_exported_card_uploaded_again_gets_the_same_tags(
    client: ApiClient, user: model.User, fmt: str, spec: str
) -> None:
    post_id = _upload_card(client, user, cards.v3_card(), [])
    names = _set_tags(client, user, post_id, ["somebody", "slow_burn", "nsfw", "new"])
    exported = _export(client, user, post_id, fmt, spec)

    # an empty site
    for post in db.session.query(model.Post).all():
        posts.delete(post)
    for tag in db.session.query(model.Tag).all():
        tag_funcs.delete(tag)
    db.session.commit()
    assert db.session.query(model.Tag).count() == 0

    again = ok(
        client.post(
            "/posts",
            user=user,
            body={"safety": "safe"},
            files={"content": exported},
        )
    )
    assert [tag["names"][0] for tag in again["tags"]] == names


def test_export_embedded_text_links_all_formats_and_modes(
    client: ApiClient, user: model.User
) -> None:
    from lithica.modules.cards import export as export_mod
    from lithica.modules.cards import file_images, image_links

    config.config["domain"] = "https://booru.test"
    config.config["privileges"]["share_links:create"] = "regular"
    config.config["privileges"]["posts:edit:document"] = "regular"

    avatar = cards.picture(10)
    pic_a = cards.picture(20)
    pic_b = cards.picture(30)
    pic_c = cards.picture(40)
    text = (
        '![md](embeded://assets/other/images/a.png "t") '
        "![alt](embedded://assets/other/images/b.png) "
        "![up](EMBEDED://assets/other/images/a.png) "
        "![ent](embeded://assets/other/a&amp;b.png) "
        '<img src="EMBEDDED://assets/other/images/b.png" '
        'srcset="embeded://assets/other/images/a.png 1x, '
        'embedded://assets/other/a&amp;b.png 2x"> '
        "<div style=\"background: url('embeded://assets/other/images/a.png')\"></div>"
        "<style>p { background: url(embedded://assets/other/images/b.png) }</style>"
    )
    raw_card = cards.charx_card(
        name="EmbeddedText",
        first_mes=text,
        assets=[
            {
                "type": "icon",
                "uri": "embeded://assets/icon/images/main.png",
                "name": "main",
                "ext": "png",
            },
            {
                "type": "x_lithica_text",
                "uri": "embeded://assets/other/images/a.png",
                "name": "1",
                "ext": "png",
            },
            {
                "type": "x_lithica_text",
                "uri": "embedded://assets/other/images/b.png",
                "name": "2",
                "ext": "png",
            },
            {
                "type": "x_lithica_text",
                "uri": "embeded://assets/other/a&b.png",
                "name": "3",
                "ext": "png",
            },
        ],
    )
    archive_bytes = cards.archive(
        {
            charx.CARD_NAME: json.dumps(raw_card).encode("utf-8"),
            "assets/icon/images/main.png": avatar,
            "assets/other/images/a.png": pic_a,
            "assets/other/images/b.png": pic_b,
            "assets/other/a&b.png": pic_c,
        }
    )
    card_id = ok(
        client.post(
            "/posts",
            user=user,
            body={"safety": "safe"},
            files={"content": archive_bytes},
        )
    )["id"]
    file_images.read_all(posts.get_post_by_id(card_id), user)
    db.session.commit()

    # Nothing new in links, references, untrackedLinks (card route and image-links).
    card_info = ok(client.get(f"/modules/cards/post/{card_id}", user=user))
    assert card_info["links"] == []
    assert card_info["references"] == []
    assert card_info["untrackedLinks"] == 0
    draft_links = ok(
        client.post(
            f"/modules/cards/post/{card_id}/image-links",
            user=user,
            body={"texts": [text]},
        )
    )
    assert draft_links["links"] == []
    assert draft_links["references"] == []
    assert draft_links["untrackedLinks"] == 0

    # CHARX embedded: all 9 occurrences rewritten, 3 text files + 1 icon = 4 entries.
    charx_resp = client.post(
        f"/modules/cards/post/{card_id}/export",
        user=user,
        body={"format": "charx", "spec": "v3", "images": "embedded"},
    )
    assert charx_resp.status_code == 200
    assert charx_resp.headers["x-lithica-export-skipped"] == "0"
    with charx.opened(io.BytesIO(charx_resp.content)) as opened:
        non_card = [e.filename for e in opened.entries if e.filename != charx.CARD_NAME]
        assert len(non_card) == 4
        data = cast(dict[str, Any], opened.card["data"])
        exported_text = cast(str, data["first_mes"])
        found = list(image_links.in_text(exported_text, embedded=True))
        assert len(found) == 9
        bytes_by_order = [
            opened.archive.read(link.embedded)
            for link in found
            if link.embedded is not None
        ]
        assert bytes_by_order == [
            pic_a,
            pic_b,
            pic_a,
            pic_c,
            pic_b,
            pic_a,
            pic_c,
            pic_a,
            pic_b,
        ]

    # PNG and JSON embedded without original URLs: text stays, all 9 skipped.
    for fmt, spec in (("png", "v3+v2"), ("png", "v2"), ("json", "v3"), ("json", "v2")):
        resp = client.post(
            f"/modules/cards/post/{card_id}/export",
            user=user,
            body={"format": fmt, "spec": spec, "images": "embedded"},
        )
        assert resp.status_code == 200
        assert resp.headers["x-lithica-export-skipped"] == "9"
        for exported_card in _exported_cards(resp.content, fmt):
            assert exported_card["data"]["first_mes"] == text

    # Record an original URL for pic_a's post -> PNG and JSON use it for its 4 uses.
    row_a = (
        db.session.query(CardImage)
        .filter(
            CardImage.card_post_id == card_id,
            CardImage.uri == "embeded://assets/other/images/a.png",
        )
        .one()
    )
    origin_url = "https://origin.test/pic_a.png"
    db.session.add(
        ArchivedLink(
            card_post_id=card_id,
            url=origin_url,
            url_hash=archived_links.url_hash(origin_url),
            status="archived",
            reason=None,
            post_id=row_a.post_id,
            attempts=1,
            last_attempt_time=util.utcnow(),
        )
    )
    db.session.commit()
    for fmt, spec in (("png", "v3+v2"), ("json", "v3")):
        resp = client.post(
            f"/modules/cards/post/{card_id}/export",
            user=user,
            body={"format": fmt, "spec": spec, "images": "embedded"},
        )
        assert resp.status_code == 200
        assert resp.headers["x-lithica-export-skipped"] == "5"
        for exported_card in _exported_cards(resp.content, fmt):
            out_text = exported_card["data"]["first_mes"]
            assert out_text.count(origin_url) == 4
            assert "embedded://assets/other/images/b.png" in out_text

    # Links mode: all 9 become share links across formats.
    for fmt, spec in (("charx", "v3"), ("png", "v3"), ("json", "v3")):
        resp = client.post(
            f"/modules/cards/post/{card_id}/export",
            user=user,
            body={"format": fmt, "spec": spec, "images": "links"},
        )
        assert resp.status_code == 200
        assert resp.headers["x-lithica-export-skipped"] == "0"
        out_text = _exported_cards(resp.content, fmt)[0]["data"]["first_mes"]
        assert out_text.count("https://booru.test/share/") == 9

    # Mark pic_a NSFW with share_links_nsfw off: links mode refused, advice omits links.
    _set_tags(client, user, row_a.post_id, ["nsfw"])

    refused = client.post(
        f"/modules/cards/post/{card_id}/export",
        user=user,
        body={"format": "charx", "spec": "v3", "images": "links"},
    )
    assert refused.status_code == 400
    assert "NSFW" in refused.json()["description"]

    with pytest.raises(Exception) as exc_info:
        export_mod.export_card(
            posts.get_post_by_id(card_id),
            user,
            fmt="json",
            spec="v3",
            image_mode="embedded",
            max_json_size=10,
        )
    assert "Export with share links instead." not in str(exc_info.value)
    assert "Export as CHARX instead." in str(exc_info.value)


def test_export_embedded_text_hidden_missing_collision_and_replaced_file(
    client: ApiClient, user: model.User
) -> None:
    from lithica.modules.cards import file_images

    avatar = cards.picture(11)
    visible_pic = cards.picture(21)
    hidden_pic = cards.picture(31)

    # Text names:
    # - a valid picture (pic)
    # - a hidden picture (hid)
    # - two missing pictures whose paths match what the new CHARX would pick
    #   for the avatar (assets/icon/images/0.png) and first text picture
    #   (assets/other/images/1.png).
    text = (
        "![ok](embeded://assets/other/images/ok.png) "
        "![hid](embeded://assets/other/images/hid.png) "
        "![miss0](embeded://assets/icon/images/0.png) "
        "![miss1](embedded://assets/other/images/1.png)"
    )
    raw_card = cards.charx_card(
        name="Collisions",
        first_mes=text,
        assets=[
            {
                "type": "icon",
                "uri": "embeded://assets/icon/images/main.png",
                "name": "main",
                "ext": "png",
            },
            {
                "type": "x_lithica_text",
                "uri": "embeded://assets/other/images/ok.png",
                "name": "ok",
                "ext": "png",
            },
            {
                "type": "x_lithica_text",
                "uri": "embeded://assets/other/images/hid.png",
                "name": "hid",
                "ext": "png",
            },
        ],
    )
    archive_bytes = cards.archive(
        {
            charx.CARD_NAME: json.dumps(raw_card).encode("utf-8"),
            "assets/icon/images/main.png": avatar,
            "assets/other/images/ok.png": visible_pic,
            "assets/other/images/hid.png": hidden_pic,
        }
    )
    card_id = ok(
        client.post(
            "/posts",
            user=user,
            body={"safety": "safe"},
            files={"content": archive_bytes},
        )
    )["id"]
    file_images.read_all(posts.get_post_by_id(card_id), user)
    # Hide hid.png from anonymous under nsfw-login.
    hid_row = (
        db.session.query(CardImage)
        .filter(
            CardImage.card_post_id == card_id,
            CardImage.uri == "embeded://assets/other/images/hid.png",
        )
        .one()
    )
    _set_tags(client, user, hid_row.post_id, ["nsfw"])

    # Export as anonymous: hid, miss0, miss1 are unresolved (skipped == 3).
    resp = client.post(
        f"/modules/cards/post/{card_id}/export",
        body={"format": "charx", "spec": "v3", "images": "embedded"},
    )
    assert resp.status_code == 200
    assert resp.headers["x-lithica-export-skipped"] == "3"
    with charx.opened(io.BytesIO(resp.content)) as opened:
        names = {e.filename for e in opened.entries if e.filename != charx.CARD_NAME}
        assert "assets/icon/images/0.png" not in names
        assert "assets/other/images/1.png" not in names
        assert "assets/other/images/hid.png" not in names
        data = cast(dict[str, Any], opened.card["data"])
        out_text = cast(str, data["first_mes"])
        assert "![hid](embeded://assets/other/images/hid.png)" in out_text
        assert "![miss0](embeded://assets/icon/images/0.png)" in out_text
        assert "![miss1](embedded://assets/other/images/1.png)" in out_text
        ok_match = re.search(r"!\[ok\]\(embeded://([^)]+)\)", out_text)
        assert ok_match is not None
        assert opened.archive.read(ok_match[1]) == visible_pic
        assert charx.main_icon(opened) == avatar

    # Replace the card's file with a PNG (different CardImage rows): the text's
    # embeded:// paths are not guessed by position; all 4 stay and are skipped.
    config.config["privileges"]["posts:edit:content"] = "regular"
    version = ok(client.get(f"/post/{card_id}", user=user))["version"]
    new_png = cards.png_card(cards.v3_card(name="Collisions", first_mes=text), shade=55)
    ok(
        client.put(
            f"/modules/cards/post/{card_id}/file",
            user=user,
            body={"version": version},
            files={"content": new_png},
        )
    )
    resp_after = client.post(
        f"/modules/cards/post/{card_id}/export",
        user=user,
        body={"format": "charx", "spec": "v3", "images": "embedded"},
    )
    assert resp_after.status_code == 200
    assert resp_after.headers["x-lithica-export-skipped"] == "4"
    with charx.opened(io.BytesIO(resp_after.content)) as opened:
        data = cast(dict[str, Any], opened.card["data"])
        assert data["first_mes"] == text
        names = {e.filename for e in opened.entries if e.filename != charx.CARD_NAME}
        assert "assets/icon/images/0.png" not in names
        assert "assets/other/images/1.png" not in names


def test_export_charx_embedded_text_round_trips_three_times(
    client: ApiClient, user: model.User
) -> None:
    from lithica.modules.cards import file_images, image_links

    pic_avatar = cards.picture(15)
    pic_other = cards.picture(25)
    avatar_id = _upload_media(client, user, pic_avatar)
    other_id = _upload_media(client, user, pic_other)

    card_id = ok(
        create(
            client,
            user,
            cards.v3_card(
                name="ThreeRounds",
                first_mes=(
                    f"![av](lithica:post/{avatar_id}) ![other](lithica:post/{other_id})"
                ),
            ),
            images=[{"role": "avatar", "postId": avatar_id}],
        )
    )["post"]["id"]

    current_id = card_id
    for _ in range(3):
        resp = client.post(
            f"/modules/cards/post/{current_id}/export",
            user=user,
            body={"format": "charx", "spec": "v3", "images": "embedded"},
        )
        assert resp.status_code == 200
        assert resp.headers["x-lithica-export-skipped"] == "0"
        charx_bytes = resp.content
        with charx.opened(io.BytesIO(charx_bytes)) as opened:
            non_card = [
                e.filename for e in opened.entries if e.filename != charx.CARD_NAME
            ]
            assert len(non_card) == 3
            data = cast(dict[str, Any], opened.card["data"])
            assert len(data["assets"]) == 3
            assert charx.main_icon(opened) == pic_avatar
            found = list(
                image_links.in_text(cast(str, data["first_mes"]), embedded=True)
            )
            assert len(found) == 2
            assert found[0].embedded is not None and found[1].embedded is not None
            assert opened.archive.read(found[0].embedded) == pic_avatar
            assert opened.archive.read(found[1].embedded) == pic_other

        # Wipe posts so the next upload starts fresh.
        for existing in db.session.query(model.Post).all():
            posts.delete(existing)
        db.session.commit()

        uploaded = ok(
            client.post(
                "/posts",
                user=user,
                body={"safety": "safe"},
                files={"content": charx_bytes},
            )
        )
        current_id = uploaded["id"]
        file_images.read_all(posts.get_post_by_id(current_id), user)
        db.session.commit()
        info = ok(client.get(f"/modules/cards/post/{current_id}", user=user))
        assert info["links"] == []
        assert info["references"] == []
        assert info["untrackedLinks"] == 0
