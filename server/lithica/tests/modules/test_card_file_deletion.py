"""Preview and deletion logic for a card's original file."""

import base64
from collections.abc import Callable
from unittest.mock import patch

import pytest

from lithica import config, db, errors, model
from lithica.func import (
    app_token_rights,
    auth,
    documents,
    files,
    posts,
    user_tokens,
    util,
    visibility,
)
from lithica.modules.cards import api as cards_api
from lithica.modules.cards import assets, file_deletion, replacement
from lithica.modules.cards import jobs as card_jobs
from lithica.modules.cards.model import Card, CardImage
from lithica.tests.api.http import assert_error, assert_fits, ok
from lithica.tests.modules import cards

Site = Callable[[list[str]], object]


def _run_image_job(post: model.Post) -> None:
    job = (
        db.session.query(model.Job)
        .filter_by(type="cards-images", status="queued")
        .order_by(model.Job.id.desc())
        .first()
    )
    assert job is not None and job.payload["postId"] == post.post_id
    card_jobs.run_images(job.payload)
    job.status = "done"
    db.session.commit()


def _upload_file(client, user: model.User, content: bytes, **extra) -> model.Post:
    body = {"safety": "safe", **extra}
    created = ok(
        client.post("/posts", user=user, body=body, files={"content": content})
    )
    return posts.get_post_by_id(created["id"])


def test_png_preview_extra_card_chunks_and_assets(site, user: model.User) -> None:
    client = site(["cards"])
    v3 = cards.v3_card(
        name="Seraphina",
        assets=[
            {"type": "icon", "uri": "ccdefault:", "name": "main", "ext": "png"},
            {"type": "emotion", "uri": "__asset:0", "name": "happy", "ext": "png"},
            {"type": "other", "uri": "__asset:1", "name": "font", "ext": "woff2"},
        ],
    )
    v2 = cards.v2_card(name="Seraphina")
    content = cards.png_with(
        cards.text_chunk(b"ccv3", cards.encoded(v3)),
        cards.text_chunk(b"chara", cards.encoded(v2)),
        cards.text_chunk(b"chara-ext-asset_:0", base64.b64encode(cards.picture(20))),
        cards.text_chunk(b"chara-ext-asset_:1", base64.b64encode(b"not-an-image")),
        cards.text_chunk(b"chara-ext-asset_:2", base64.b64encode(cards.picture(30))),
    )
    post = _upload_file(client, user, content)

    # Before the cards-images job runs, images_read is false.
    before = file_deletion.preview(post)
    assert before == {
        "format": "png",
        "fileSize": len(content),
        "version": post.version,
        "confirmName": "Seraphina",
        "blockers": ["images-not-read"],
        "lost": {"cardData": 1, "files": 3},
    }

    # Run the image job: asset 0 is ingested, asset 1 (non-image) and asset 2
    # (unlisted in assets) are not.
    _run_image_job(post)
    db.session.refresh(post)
    after = file_deletion.preview(post)
    assert after == {
        "format": "png",
        "fileSize": len(content),
        "version": post.version,
        "confirmName": "Seraphina",
        "blockers": [],
        "lost": {"cardData": 1, "files": 2},
    }


def test_charx_preview_non_image_and_over_limit_image(
    site, user: model.User, monkeypatch: pytest.MonkeyPatch
) -> None:
    client = site(["cards"])
    monkeypatch.setattr(assets, "MAX_IMAGES", 2)
    icon_bytes = cards.picture(10)
    kept_img = cards.picture(20)
    over_limit_img = cards.picture(30)
    card = cards.charx_card(
        name="ArchiveHero",
        assets=[
            {
                "type": "icon",
                "uri": "embeded://" + cards.ICON_PATH,
                "name": "main",
                "ext": "png",
            },
            {
                "type": "emotion",
                "uri": "embedded://assets/kept.png",
                "name": "kept",
                "ext": "png",
            },
            {
                "type": "emotion",
                "uri": "embeded://assets/over_limit.png",
                "name": "over",
                "ext": "png",
            },
            {
                "type": "x-font",
                "uri": "embeded://assets/font.woff2",
                "name": "font",
                "ext": "woff2",
            },
        ],
    )
    content = cards.archive(
        {
            "card.json": cards.json.dumps(card).encode("utf-8"),
            "assets/": b"",
            cards.ICON_PATH: icon_bytes,
            "assets/kept.png": kept_img,
            "assets/over_limit.png": over_limit_img,
            "assets/font.woff2": b"wOF2-font-bytes",
            "scripts/helper.js": b"console.log(1);",
        }
    )
    post = _upload_file(client, user, content)

    before = file_deletion.preview(post)
    assert before["format"] == "charx"
    assert before["blockers"] == ["images-not-read"]
    assert before["lost"]["cardData"] == 0
    # Only the main icon was read on upload; 4 other file entries are not yet kept.
    assert before["lost"]["files"] == 4

    _run_image_job(post)
    after = file_deletion.preview(post)
    assert after == {
        "format": "charx",
        "fileSize": len(content),
        "version": post.version,
        "confirmName": "ArchiveHero",
        "blockers": [],
        # over_limit.png, font.woff2, helper.js have no CardImage row;
        # card.json and directory entry assets/ are not counted.
        "lost": {"cardData": 0, "files": 3},
    }


def test_preview_empty_name_uses_post_id(site, user: model.User) -> None:
    client = site(["cards"])
    post_empty = _upload_file(client, user, cards.png_card(cards.v2_card(name="")))
    assert file_deletion.preview(post_empty)["confirmName"] == str(post_empty.post_id)

    post_spaces = _upload_file(
        client, user, cards.png_card(cards.v2_card(name="   \t "), shade=15)
    )
    assert file_deletion.preview(post_spaces)["confirmName"] == str(post_spaces.post_id)


def test_preview_counts_hidden_card_image_as_kept(site, user: model.User) -> None:
    client = site(["cards"])
    card = cards.charx_card(
        name="SafeCard",
        assets=[
            {
                "type": "icon",
                "uri": "embeded://" + cards.ICON_PATH,
                "name": "main",
                "ext": "png",
            },
            {
                "type": "emotion",
                "uri": "embeded://assets/secret.png",
                "name": "secret",
                "ext": "png",
            },
        ],
    )
    content = cards.charx(
        card, icon=cards.picture(10), **{"assets/secret.png": cards.picture(25)}
    )
    post = _upload_file(client, user, content)
    _run_image_job(post)
    # Tag the extracted media post as nsfw so anonymous viewers cannot see it.
    row = db.session.get(CardImage, (post.post_id, "embeded://assets/secret.png"))
    assert row is not None
    hidden_media = posts.get_post_by_id(row.post_id)
    posts.update_post_tags(hidden_media, ["nsfw"])
    db.session.commit()

    config.config["visibility"] = "nsfw-login"
    with visibility.as_viewer(None):
        info = file_deletion.preview(post)
    assert info["lost"] == {"cardData": 0, "files": 0}


def test_delete_check_order_and_nothing_written_on_refusal(
    site, user: model.User
) -> None:
    client = site(["cards"])

    # 1a. Not a card
    media = _upload_file(client, user, cards.picture(1))
    with pytest.raises(replacement.CardNotFoundError, match="has no character card"):
        file_deletion.delete(media, lambda: 999, lambda: "wrong", user)

    # 1b. Unconverted card (post.kind == "card" without a document)
    unconverted = _upload_file(client, user, cards.png_card(cards.v2_card(), shade=2))
    db.session.delete(documents.get(unconverted))
    db.session.commit()
    with pytest.raises(replacement.CardNotFoundError, match="hasn't been converted"):
        file_deletion.delete(unconverted, lambda: 999, lambda: "wrong", user)

    # 2. File-less card
    fileless = posts.create_fileless_post("card", user)
    db.session.flush()
    ghost_card = cards.v3_card(name="Ghost")
    ghost_card["data"].pop("character_book", None)
    documents.create(
        fileless,
        "card",
        {"spec": "card_v3", "card": ghost_card, "lorebooks": []},
        user,
    )
    db.session.commit()
    with pytest.raises(errors.ValidationError, match="This card has no file."):
        file_deletion.delete(fileless, lambda: 999, lambda: "wrong", user)

    # Card with pending images (images_read == False) to verify order 3 -> 4 -> 5.
    content = cards.charx(
        cards.charx_card(
            name="OrderCheck",
            assets=[
                {
                    "type": "icon",
                    "uri": "embeded://" + cards.ICON_PATH,
                    "name": "main",
                    "ext": "png",
                },
                {
                    "type": "emotion",
                    "uri": "embeded://assets/extra.png",
                    "name": "extra",
                    "ext": "png",
                },
            ],
        ),
        icon=cards.picture(10),
        **{"assets/extra.png": cards.picture(40)},
    )
    post = _upload_file(client, user, content)
    path = posts.get_post_content_path(post)
    checksum = util.get_sha1(content)
    assert not db.session.get(Card, post.post_id).images_read

    # 3. Stale version wins over images_read=False and bad confirmName
    with pytest.raises(errors.IntegrityError):
        file_deletion.delete(post, post.version + 5, "wrong", user)

    # 4. images_read=False wins over bad confirmName
    with pytest.raises(
        errors.ValidationError,
        match="The card's images are still being read from its file. Try again later.",
    ):
        file_deletion.delete(post, post.version, "wrong", user)

    # Finish reading images
    _run_image_job(post)

    # 5. Wrong confirmName (case folding and inner whitespace must NOT match)
    for bad in ("ordercheck", "Order Check", "", "   ", "other"):
        with pytest.raises(errors.ValidationError, match="The name doesn't match."):
            file_deletion.delete(post, post.version, bad, user)

    # Nothing was written by any refusal.
    db.session.refresh(post)
    assert files.has(path)
    assert posts.has_file(post)
    assert post.version == 1
    assert db.session.get(model.PostRetiredChecksum, checksum) is None
    assert documents.get(post).version == 0


def test_delete_unicode_nfc_and_keeps_document_untouched(
    site, user: model.User
) -> None:
    client = site(["cards"])
    # Composed name stored in document; decomposed name sent to confirm.
    composed = "Caf\u00e9"
    decomposed = "Cafe\u0301"
    content = cards.png_card(cards.v2_card(name=composed), shade=50)
    post = _upload_file(client, user, content)
    path = posts.get_post_content_path(post)
    checksum = post.checksum
    assert checksum is not None

    with patch("lithica.func.snapshots._post_to_webhooks"):
        file_deletion.delete(post, post.version, decomposed, user)
    db.session.commit()

    assert not files.has(path)
    assert not posts.has_file(post)
    assert post.version == 2
    assert documents.get(post).version == 0
    retired = db.session.get(model.PostRetiredChecksum, checksum)
    assert retired is not None and retired.reason == "deleted"

    # Reverse direction: decomposed stored in document; composed sent to confirm.
    content2 = cards.png_card(cards.v2_card(name=decomposed), shade=60)
    post2 = _upload_file(client, user, content2)
    with patch("lithica.func.snapshots._post_to_webhooks"):
        file_deletion.delete(post2, post2.version, composed, user)
    db.session.commit()
    assert not posts.has_file(post2)


def test_confirm_name_trims_surrounding_whitespace_only(site, user: model.User) -> None:
    client = site(["cards"])
    first = _upload_file(
        client,
        user,
        cards.png_card(cards.v2_card(name="Dina & Simla "), shade=70),
    )
    assert file_deletion.preview(first)["confirmName"] == "Dina & Simla"

    # Case changes and doubled inner whitespace are refused.
    for bad in ("dina & simla", "Dina  & Simla"):
        with pytest.raises(errors.ValidationError, match="The name doesn't match."):
            file_deletion.delete(first, first.version, bad, user)
    assert posts.has_file(first)

    # Exact trimmed name confirms it.
    with patch("lithica.func.snapshots._post_to_webhooks"):
        file_deletion.delete(first, first.version, "Dina & Simla", user)
    db.session.commit()
    assert not posts.has_file(first)

    # Surrounding whitespace in the given value also confirms it.
    second = _upload_file(
        client,
        user,
        cards.png_card(
            cards.v2_card(name="Dina & Simla ", description="second copy"), shade=75
        ),
    )
    assert file_deletion.preview(second)["confirmName"] == "Dina & Simla"
    with patch("lithica.func.snapshots._post_to_webhooks"):
        file_deletion.delete(second, second.version, " Dina & Simla ", user)
    db.session.commit()
    assert not posts.has_file(second)


def _auth_header(name: str, token: str) -> dict[str, str]:
    encoded = base64.b64encode(f"{name}:{token}".encode()).decode("ascii")
    return {"Authorization": f"Token {encoded}"}


def test_http_routes_lifecycle_and_export_after_deletion(
    site, user_factory: Callable[..., model.User]
) -> None:
    client = site(["cards"])
    config.config["privileges"]["posts:delete:file"] = model.User.RANK_MODERATOR
    regular = user_factory(rank=model.User.RANK_REGULAR)
    moderator = user_factory(rank=model.User.RANK_MODERATOR)
    db.session.add_all([regular, moderator])
    db.session.commit()

    # Upload a PNG with both ccv3 and chara chunks and a composed Unicode name.
    composed = "Caf\u00e9"
    decomposed = "Cafe\u0301"
    v3 = cards.v3_card(name=composed)
    v2 = cards.v2_card(name=composed)
    content = cards.png_with(
        cards.text_chunk(b"ccv3", cards.encoded(v3)),
        cards.text_chunk(b"chara", cards.encoded(v2)),
        shade=12,
    )
    post = _upload_file(client, regular, content)
    path = posts.get_post_content_path(post)
    thumb_path = posts.get_post_thumbnail_path(post)
    checksum = post.checksum
    assert checksum is not None

    # Default privilege: regular refused (403), moderator allowed (200).
    assert (
        client.get(
            f"/modules/cards/post/{post.post_id}/file/deletion", user=regular
        ).status_code
        == 403
    )
    assert (
        client.delete(
            f"/modules/cards/post/{post.post_id}/file",
            user=regular,
            body={"version": post.version, "confirmName": composed},
        ).status_code
        == 403
    )

    # App token of a moderator carrying all rights is still refused (403).
    app_value = auth.generate_app_token()
    app_token = user_tokens.new_token(
        moderator, True, model.UserToken.KIND_APP, app_value
    )
    app_token.note = "all-rights"
    app_token.rights = sorted(app_token_rights.RIGHTS)
    db.session.add(app_token)
    db.session.commit()
    app_headers = _auth_header(moderator.name, app_value)
    assert (
        client.get(
            f"/modules/cards/post/{post.post_id}/file/deletion", headers=app_headers
        ).status_code
        == 403
    )
    assert (
        client.delete(
            f"/modules/cards/post/{post.post_id}/file",
            headers=app_headers,
            body={"version": post.version, "confirmName": composed},
        ).status_code
        == 403
    )

    # Moderator gets the deletion preview.
    preview_body = ok(
        client.get(f"/modules/cards/post/{post.post_id}/file/deletion", user=moderator)
    )
    assert_fits(cards_api.CardFileDeletionPreview, preview_body)
    assert preview_body == {
        "format": "png",
        "fileSize": len(content),
        "version": 1,
        "confirmName": composed,
        "blockers": [],
        "lost": {"cardData": 1, "files": 0},
    }

    # Stale version returns 409 and changes nothing.
    stale = client.delete(
        f"/modules/cards/post/{post.post_id}/file",
        user=moderator,
        body={"version": 999, "confirmName": decomposed},
    )
    assert stale.status_code == 409
    assert files.has(path)

    # Wrong confirmName returns 400 and changes nothing.
    wrong = client.delete(
        f"/modules/cards/post/{post.post_id}/file",
        user=moderator,
        body={"version": 1, "confirmName": "wrong"},
    )
    assert_error(wrong, errors.ValidationError, "The name doesn't match.")
    assert files.has(path)

    # Delete succeeds with decomposed NFC match, returning selected post fields.
    deleted = ok(
        client.delete(
            f"/modules/cards/post/{post.post_id}/file",
            user=moderator,
            query={"fields": "id,version,type,mimeType,checksum,contentUrl,card"},
            body={"version": 1, "confirmName": decomposed},
        )
    )
    assert deleted["id"] == post.post_id
    assert deleted["version"] == 2
    assert deleted["type"] is None
    assert deleted["mimeType"] is None
    assert deleted["checksum"] is None
    assert deleted["contentUrl"] is None
    assert deleted["card"]["format"] is None
    assert not files.has(path)
    assert not files.has(thumb_path)
    assert db.session.get(model.PostRetiredChecksum, checksum).reason == "deleted"

    # Second preview/delete refuses file-less card.
    assert_error(
        client.get(f"/modules/cards/post/{post.post_id}/file/deletion", user=moderator),
        errors.ValidationError,
        "This card has no file.",
    )
    assert_error(
        client.delete(
            f"/modules/cards/post/{post.post_id}/file",
            user=moderator,
            body={"version": 2, "confirmName": composed},
        ),
        errors.ValidationError,
        "This card has no file.",
    )

    # Download gives the existing "no file" error.
    assert_error(
        client.get(f"/modules/cards/post/{post.post_id}/download", user=regular),
        replacement.CardNotFoundError,
        f"The file of post {post.post_id} is missing.",
    )

    # Card answer has format: null and retains its data and avatar.
    card_body = ok(client.get(f"/modules/cards/post/{post.post_id}", user=regular))
    assert card_body["format"] is None
    assert card_body["name"] == composed
    assert card_body["avatar"] is not None

    # Export (7.5a) still works: PNG (from the avatar), CHARX, and JSON.
    for fmt, media_type in (
        ("png", "image/png"),
        ("charx", "application/x-charx"),
        ("json", "application/json"),
    ):
        exported = client.post(
            f"/modules/cards/post/{post.post_id}/export",
            user=regular,
            body={"format": fmt},
        )
        assert exported.status_code == 200, (fmt, exported.text)
        assert exported.headers["content-type"].startswith(media_type)
        assert len(exported.content) > 0


def test_http_routes_hide_nsfw_post_as_404(site, user: model.User) -> None:
    client = site(["cards"])
    post = _upload_file(
        client, user, cards.png_card(cards.v2_card(name="HiddenCard")), tags=["nsfw"]
    )
    config.config["visibility"] = "nsfw-login"
    config.config["privileges"]["posts:delete:file"] = model.User.RANK_ANONYMOUS

    preview_res = client.get(f"/modules/cards/post/{post.post_id}/file/deletion")
    assert preview_res.status_code == 404
    delete_res = client.delete(
        f"/modules/cards/post/{post.post_id}/file",
        body={"version": post.version, "confirmName": "HiddenCard"},
    )
    assert delete_res.status_code == 404
    db.session.refresh(post)
    assert posts.has_file(post)
