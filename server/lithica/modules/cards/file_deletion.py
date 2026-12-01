"""Preview and delete a converted card's original file."""

import unicodedata
from collections.abc import Callable
from typing import Literal, TypedDict

import sqlalchemy as sa

from lithica import db, errors, model
from lithica.func import documents, files, posts, versions, visibility
from lithica.func.content import Content
from lithica.modules.cards import card as card_format
from lithica.modules.cards import charx, png, replacement
from lithica.modules.cards.model import Card, CardImage


class Lost(TypedDict):
    cardData: int
    files: int


class Preview(TypedDict):
    format: Literal["png", "charx"]
    fileSize: int
    version: int
    confirmName: str
    blockers: list[Literal["images-not-read"]]
    lost: Lost


def _card_document(post: model.Post, *, lock: bool = False) -> model.PostDocument:
    if lock:
        locked = db.session.scalar(
            sa.select(model.Post.post_id)
            .where(model.Post.post_id == post.post_id)
            .with_for_update()
            .execution_options(**{visibility.ALL_POSTS: True})
        )
        if locked is None:
            raise posts.PostNotFoundError("Post %r not found." % post.post_id)
        if visibility.hides_nsfw():
            visibility.hiding_tag_ids(refresh=True)
            if posts.try_get_post_by_id(post.post_id) is None:
                raise posts.PostNotFoundError("Post %r not found." % post.post_id)
        db.session.refresh(post)
    if post.kind != "card":
        raise replacement.CardNotFoundError(
            "Post %d has no character card." % post.post_id
        )
    try:
        document = documents.get(post)
    except documents.DocumentNotFoundError:
        raise replacement.CardNotFoundError("The card hasn't been converted.") from None
    if document.kind != "card":
        raise replacement.CardNotFoundError(
            "Post %d has no character card." % post.post_id
        )
    return document


def confirm_name(post_id: int, document: model.PostDocument) -> str:
    fields = card_format.fields_of(document.data["spec"], document.data["card"])
    name = card_format.as_text(fields.get("name")).strip()
    return name or str(post_id)


def _file_format(post: model.Post) -> Literal["png", "charx"]:
    if post.mime_type == "image/png":
        return "png"
    if post.mime_type == charx.MIME_TYPE:
        return "charx"
    raise errors.ValidationError("Unsupported card file format.")


def _kept_uris(post_id: int) -> set[str]:
    # Query CardImage URIs directly (never joining Post or returning IDs) so
    # rows pointing at posts the viewer cannot see still count as kept.
    return set(
        db.session.scalars(
            sa.select(CardImage.uri).where(CardImage.card_post_id == post_id)
        )
    )


def _lost(post: model.Post, fmt: Literal["png", "charx"], stored: Content) -> Lost:
    kept = _kept_uris(post.post_id)
    if fmt == "png":
        with stored.open() as handle:
            embedded = png.read(handle)
        card_data = max(len(embedded.cards) - 1, 0)
        lost_files = sum(
            1 for asset in embedded.assets if f"__asset:{asset.path}" not in kept
        )
        return {"cardData": card_data, "files": lost_files}
    try:
        with stored.open() as handle, charx.opened(handle) as archive:
            lost_files = sum(
                1
                for entry in archive.entries
                if entry.filename != charx.CARD_NAME
                and not entry.is_dir()
                and not any(
                    f"{prefix}{entry.filename}" in kept
                    for prefix in charx.EMBEDDED_PREFIXES
                )
            )
    except (charx.NotCharx, charx.Rejected):
        raise errors.ValidationError("The card's file could not be read.") from None
    return {"cardData": 0, "files": lost_files}


def preview(post: model.Post) -> Preview:
    document = _card_document(post)
    if not posts.has_file(post):
        raise errors.ValidationError("This card has no file.")
    fmt = _file_format(post)
    stored = files.get(posts.get_post_content_path(post))
    if stored is None:
        raise replacement.CardNotFoundError(
            "The file of post %d is missing." % post.post_id
        )
    row = db.session.get(Card, post.post_id)
    blockers: list[Literal["images-not-read"]] = (
        [] if row is not None and row.images_read else ["images-not-read"]
    )
    return {
        "format": fmt,
        "fileSize": post.file_size if post.file_size is not None else stored.size,
        "version": post.version,
        "confirmName": confirm_name(post.post_id, document),
        "blockers": blockers,
        "lost": _lost(post, fmt, stored),
    }


def delete(
    post: model.Post,
    based_on: int | Callable[[], int],
    given_name: str | Callable[[], str],
    user: model.User,
) -> None:
    document = _card_document(post, lock=True)
    if not posts.has_file(post):
        raise errors.ValidationError("This card has no file.")
    versions.verify_version(post, based_on() if callable(based_on) else based_on)
    # Match the post-then-projection lock order of cards-images jobs.
    db.session.execute(
        sa.select(Card.post_id).where(Card.post_id == post.post_id).with_for_update()
    )
    row = db.session.get(Card, post.post_id)
    if row is not None:
        db.session.refresh(row)
    if row is None or not row.images_read:
        raise errors.ValidationError(
            "The card's images are still being read from its file. Try again later."
        )
    expected = unicodedata.normalize("NFC", confirm_name(post.post_id, document))
    raw_given = given_name() if callable(given_name) else given_name
    given = unicodedata.normalize("NFC", raw_given.strip())
    if given != expected:
        raise errors.ValidationError("The name doesn't match.")
    posts.remove_file(post, user)
