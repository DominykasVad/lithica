"""The routes of the cards module, and what they return."""

import json
import zlib
from collections.abc import Iterator, Sequence
from datetime import datetime
from typing import Annotated, Any, Literal

import sqlalchemy as sa
import sqlalchemy.orm as sa_orm
from fastapi import APIRouter, Depends, Request
from pydantic import Field
from starlette.responses import FileResponse, Response, StreamingResponse

from lithica import db, errors, model, registry
from lithica.api import resources
from lithica.api.dependencies import (
    CurrentUser,
    RequestDataParam,
    fields_of,
    get_user,
    max_base64_upload_size,
    read_body,
    require,
)
from lithica.api.routing import ERROR_RESPONSES, ApiRouter
from lithica.api.schemas import (
    Bool,
    Int,
    IntList,
    RequestModel,
    SkipAutoTags,
    Str,
    StrList,
    optional,
    request_body,
    required,
)
from lithica.func import (
    auth,
    documents,
    file_types,
    file_uploads,
    files,
    mime,
    post_metadata,
    posts,
    tags,
)
from lithica.modules.cards import (
    archived_links,
    archiving,
    data_creation,
    editing,
    export,
    file_deletion,
    file_images,
    filename,
    image_links,
    media,
    pictures,
    reading,
    related_images,
    replacement,
    tag_lookup,
    view,
)
from lithica.modules.cards import card as card_format
from lithica.modules.cards.model import (
    ArchiveReason,
    CardLorebook,
)
from lithica.modules.cards.model import (
    Card as CardRow,
)
from lithica.modules.cards.model import (
    Lorebook as LorebookRow,
)

CardNotFoundError = replacement.CardNotFoundError


class CardImagePost(resources.Resource):
    id: int
    thumbnail_url: str | None
    content_url: str | None
    mime_type: str | None


class CardAvatar(CardImagePost):
    listed: bool


class CardFileImage(resources.Resource):
    uri: str
    asset_type: str | None
    relation: str
    label: str | None
    post: CardImagePost


class CardSummary(resources.Resource):
    """The summary of a post's card, for lists of posts: the post field `card`."""

    name: str | None = Field(description="The card's name, shortened.")
    creator: str | None = Field(description="The card's creator, shortened.")
    spec: str = Field(description="`v1`, `v2` or `v3`.")
    format: str | None = Field(description="The file: `png` or `charx`.")
    avatar: CardAvatar | None
    greeting_count: int | None = Field(
        description="The first message and the alternate greetings."
    )
    lorebook_entry_count: int | None = Field(
        description="The entries of the card's lorebook."
    )


class LorebookSummary(resources.Resource):
    """The summary of a post's lorebook, for post lists: the `lorebook` field."""

    name: str = Field(description="The lorebook's name, shortened.")
    entry_count: int = Field(description="The entries of the lorebook.")


class LorebookEntry(resources.Resource):
    keys: list[str]
    secondary_keys: list[str]
    content: str
    enabled: bool | None
    order: float | None = Field(description="`insertion_order` of the card.")
    name: str
    comment: str
    constant: bool | None
    selective: bool | None
    case_sensitive: bool | None
    use_regex: bool | None
    position: str | None
    priority: float | None
    id: float | str | None
    extensions: dict[str, Any]


class Lorebook(resources.Resource):
    name: str
    description: str
    scan_depth: float | None
    token_budget: float | None
    recursive_scanning: bool | None
    extensions: dict[str, Any]
    entries: list[LorebookEntry]


class LorebookLink(resources.Resource):
    id: int
    name: str
    entry_count: int


class LorebookVersion(LorebookLink):
    spec: str
    lorebook: Lorebook


class LorebookAnswer(LorebookVersion):
    card_ids: list[int]


class LorebookDocumentVersion(resources.Resource):
    version: resources.DocumentVersion
    lorebook: LorebookVersion


LorebookNotFoundError = editing.LorebookNotFoundError


class ArchivedLink(resources.Resource):
    url: str
    status: Literal["new", "archived", "failed"]
    reason: ArchiveReason | None
    attempts: int
    last_attempt_time: datetime | None
    post: CardImagePost | None


class ImageReference(resources.Resource):
    id: int
    post: CardImagePost | None
    original_urls: list[str] = Field(
        description="The addresses this card has on record for the post, sorted; "
        "empty if the user cannot see it."
    )


class CharacterNote(resources.Resource):
    prompt: str
    depth: int = Field(description="How many messages from the end of the chat.")
    role: Literal["system", "user", "assistant"]


class CardVersion(resources.Resource):
    post_id: int
    spec: str = Field(description="The version of the card format: v1, v2 or v3.")
    avatar: CardAvatar | None
    name: str
    nickname: str
    description: str
    personality: str
    scenario: str
    first_message: str
    alternate_greetings: list[str]
    group_only_greetings: list[str]
    example_messages: str
    creator_notes: str
    system_prompt: str
    post_history_instructions: str
    character_note: CharacterNote | None = Field(
        description="SillyTavern's Character's Note (`extensions.depth_prompt`); "
        "`null` for a card without its text."
    )
    tags: list[str]
    creator: str
    character_version: str
    lorebooks: list[LorebookLink] = Field(default_factory=list[LorebookLink])
    lorebook: Lorebook | None = Field(description="`null` for a card without one.")


class Card(CardVersion):
    format: str | None = Field(
        description="The file the card came in: png or charx; null without a file."
    )
    images: list[CardFileImage]
    images_read: bool
    links: list[ArchivedLink]
    references: list[ImageReference]
    archive_queued: bool
    untracked_links: int


class CardDocumentVersion(resources.Resource):
    version: resources.DocumentVersion
    card: CardVersion


class CardUpdate(RequestModel):
    version: Int = required()
    card: registry.Payload = optional()
    lorebooks: IntList = optional()
    avatar: Int | None = optional()
    keep_old_avatar: Bool = False
    note: Annotated[str, Field(max_length=256)] = optional()


class DocumentUpdated(resources.Resource):
    post: resources.Post
    version: int
    changed: bool


def _post(post_id: str) -> model.Post:
    try:
        number = int(post_id)
    except ValueError:
        raise posts.InvalidPostIdError("Invalid post ID: %r." % post_id) from None
    return posts.get_post_by_id(number)


def card_field(post: model.Post, user: model.User) -> dict[str, Any] | None:
    return card_fields([post], user)[post.post_id]


def card_fields(
    posts: Sequence[model.Post], _user: model.User
) -> dict[int, dict[str, Any] | None]:
    """Current summaries, file format and linked entry totals in one query."""
    ids = [post.post_id for post in posts]
    file_ids = {post.post_id for post in posts if post.mime_type is not None}
    found: dict[int, dict[str, Any] | None] = dict.fromkeys(ids)
    if not ids:
        return found
    entries = (
        sa.select(sa.func.coalesce(sa.func.sum(LorebookRow.entries), 0))
        .select_from(CardLorebook)
        .join(LorebookRow, LorebookRow.post_id == CardLorebook.lorebook_post_id)
        .where(CardLorebook.card_post_id == CardRow.post_id)
        .correlate(CardRow)
        .scalar_subquery()
    )
    file_format = (
        sa.select(model.PostContent.payload["format"].as_string())
        .where(
            model.PostContent.post_id == CardRow.post_id,
            model.PostContent.kind.in_(card_format.KINDS),
        )
        .order_by(model.PostContent.post_content_id)
        .limit(1)
        .correlate(CardRow)
        .scalar_subquery()
    )
    avatars = sa.select(model.Post).where(model.Post.kind == "media").subquery()
    avatar = sa_orm.aliased(model.Post, avatars)
    for row, format_, count, picture in db.session.execute(
        sa.select(CardRow, file_format, entries, avatar)
        .outerjoin(avatar, avatar.post_id == CardRow.avatar_post_id)
        .where(CardRow.post_id.in_(ids))
        .options(sa_orm.lazyload("*"))
    ):
        found[row.post_id] = {
            "name": row.name,
            "creator": row.creator,
            "spec": card_format.SPEC_NAMES[row.spec],
            "format": format_ if row.post_id in file_ids else None,
            "avatar": avatar_resource(picture),
            "greetingCount": row.greetings,
            "lorebookEntryCount": count,
        }
    return found


def lorebook_field(post: model.Post, user: model.User) -> dict[str, Any] | None:
    return lorebook_fields([post], user)[post.post_id]


def lorebook_fields(
    posts: Sequence[model.Post], _user: model.User
) -> dict[int, dict[str, Any] | None]:
    """Current lorebook summaries in one query."""
    found: dict[int, dict[str, Any] | None] = {post.post_id: None for post in posts}
    ids = [post.post_id for post in posts if post.kind == "lorebook"]
    if not ids:
        return found
    for row in db.session.scalars(
        sa.select(LorebookRow).where(LorebookRow.post_id.in_(ids))
    ):
        found[row.post_id] = {
            "name": row.name,
            "entryCount": row.entries,
        }
    return found


def avatar_resource(post: model.Post | None) -> dict[str, object] | None:
    if post is None or post.kind != "media":
        return None
    return {
        "id": post.post_id,
        "thumbnailUrl": posts.get_post_thumbnail_url(post),
        "contentUrl": posts.get_post_content_url(post),
        "mimeType": post.mime_type,
        "listed": post.listed,
    }


def _card_name(post: model.Post) -> str:
    row = db.session.get(CardRow, post.post_id)
    if row is not None:
        return row.name
    # An unconverted card still has its original download. Read only its
    # name from the file data, without the obsolete extracted summary.
    payload = model.PostContent.payload
    names = db.session.execute(
        sa.select(
            payload[("card", "data", "name")].as_string(),
            payload[("card", "name")].as_string(),
        )
        .where(
            model.PostContent.post_id == post.post_id,
            model.PostContent.kind.in_(card_format.KINDS),
        )
        .order_by(model.PostContent.post_content_id)
        .limit(1)
    ).first()
    if names is None:
        raise CardNotFoundError("Post %d has no character card." % post.post_id)
    return next((name for name in names if isinstance(name, str)), "")


cards = ApiRouter()


@cards.get(
    "/post/{post_id}",
    response_model=Card,
    summary="Get the character card of a post",
)
def get_card(
    post_id: str,
    _auth_user: Annotated[model.User, Depends(require("posts:view"))],
) -> dict[str, Any]:
    """
    Returns the current document of a character card, read for a viewer: the same fields
    for every version of the card format (V1, V2, V3) and for both files a
    card comes in (PNG, CHARX). Every field is present; a text the card does
    not have is empty, and a lorebook it does not have is `null`.

    The card as its file had it is the post's extracted content,
    `GET /post/<id>/content`.

    Errors:

    - the post does not exist
    - the post has no character card
    - privileges are too low
    """
    post = _post(post_id)
    if post.kind != "card":
        raise CardNotFoundError("Post %d has no character card." % post.post_id)
    try:
        document = documents.get(post)
    except documents.DocumentNotFoundError:
        raise CardNotFoundError("The card hasn't been converted.") from None
    data = document.data
    books = reading.visible_books(post.post_id)
    merged = reading.merge_books([book["book"] for _, book in books])
    # The normaliser retains the file-format meaning of the existing answer.
    file_format = db.session.scalar(
        sa.select(model.PostContent.payload["format"].as_string())
        .where(
            model.PostContent.post_id == post.post_id,
            model.PostContent.kind.in_(card_format.KINDS),
        )
        .order_by(model.PostContent.post_content_id)
        .limit(1)
    )
    result = view.normalised(
        post.post_id, data["spec"], {"card": data["card"], "format": file_format}
    )
    result["format"] = file_format if posts.has_file(post) else None
    result["lorebook"] = (
        view.normalised_lorebook(merged) if merged is not None else None
    )
    row = db.session.get(CardRow, post.post_id)
    result["avatar"] = avatar_resource(
        posts.try_get_post_by_id(row.avatar_post_id)
        if row is not None and row.avatar_post_id is not None
        else None
    )
    result["images"] = file_images.list_images(post.post_id)
    result["imagesRead"] = row.images_read if row is not None else False
    result["archiveQueued"] = archiving.is_queued(row) if row is not None else False
    result.update(archived_links.describe(post.post_id, image_links.collect(data)))
    result["lorebooks"] = _lorebook_links(books)
    return result


@cards.put(
    "/post/{post_id}",
    operation_id="update_card",
    response_model=DocumentUpdated,
    openapi_extra=request_body(CardUpdate),
    summary="Save an edited character card",
)
def update_card(
    post_id: str,
    auth_user: CurrentUser,
    fields: Annotated[list[str], Depends(fields_of(posts.PostSerializer))],
    body: Annotated[CardUpdate, Depends(read_body(CardUpdate))],
) -> dict[str, Any]:
    """Save an edit of a character card as at most one new document version.

    `version` is required (the current document version; stale gives 409).
    `card`, `lorebooks` and `avatar` are optional; naming none is refused.
    Sent data is stored unchanged or refused (embedded base64 data URIs, NUL
    and lone surrogates are ValidationError). `assets` may not change and
    `character_book` is refused. Changing `avatar` also requires
    `posts:edit:typed_relations`; with `keepOldAvatar: false` (default) the
    previous avatar loses its `avatar-of` relation.
    """
    has_card = body.has("card")
    has_lorebooks = body.has("lorebooks")
    has_avatar = body.has("avatar")
    if has_card or has_lorebooks or has_avatar:
        auth.verify_privilege(auth_user, "posts:edit:document")
        if has_avatar:
            auth.verify_privilege(auth_user, "posts:edit:typed_relations")
    auth.verify_changed_something()
    if body.has("keep_old_avatar") and not has_avatar:
        raise errors.ValidationError("keepOldAvatar is only allowed with avatar.")
    post = _post(post_id)
    version = body.require("version")
    doc_version, changed = editing.update_card(
        post,
        version,
        auth_user,
        card=body.card if has_card else None,
        has_card=has_card,
        lorebooks=body.lorebooks if has_lorebooks else None,
        has_lorebooks=has_lorebooks,
        avatar=body.avatar if has_avatar else None,
        has_avatar=has_avatar,
        keep_old_avatar=body.keep_old_avatar,
        note=body.note if body.has("note") else "Edited.",
    )
    db.session.commit()
    return {
        "post": posts.serialize_post(post, auth_user, fields),
        "version": doc_version,
        "changed": changed,
    }


def _lorebook_links(
    books: Sequence[tuple[int, dict[str, Any]]],
) -> list[dict[str, Any]]:
    return [
        {
            "id": id_,
            "name": card_format.as_text(book["book"].get("name")),
            "entryCount": len(
                card_format.lorebook_entries({"character_book": book["book"]})
            ),
        }
        for id_, book in books
    ]


def _validated_version_data(
    kind_name: str, version: model.PostDocumentVersion
) -> dict[str, Any]:
    raw = json.loads(zlib.decompress(version.data))
    kind = registry.document_kinds().get(kind_name)
    if kind is None:
        raise documents.DocumentNotFoundError("Document not found.")
    try:
        return kind.validate(raw)
    except registry.DocumentRejected as error:
        raise errors.ValidationError(str(error)) from error


@cards.get(
    "/post/{post_id}/document-version/{number}",
    operation_id="get_card_document_version",
    response_model=CardDocumentVersion,
    summary="Get a version of a character card",
)
def get_card_document_version(
    post_id: str,
    number: int,
    auth_user: Annotated[model.User, Depends(require("posts:view"))],
) -> dict[str, Any]:
    """Return one retained version of a character card in the card answer's shape.

    Runs the version's stored data through card document validation without writing.
    Linked lorebooks are resolved in the version's order using each visible book's
    current content; deleted or hidden books and avatars are omitted.

    Errors:

    - the post does not exist or is hidden (404 PostNotFoundError)
    - the post is not a card or is unconverted (404 CardNotFoundError)
    - the version does not exist or was pruned (404 DocumentNotFoundError)
    - privileges are too low (403)
    """
    post = _post(post_id)
    if post.kind != "card":
        raise CardNotFoundError("Post %d has no character card." % post.post_id)
    try:
        documents.get(post)
    except documents.DocumentNotFoundError:
        raise CardNotFoundError("The card hasn't been converted.") from None
    version = documents.get_version(post, number)
    data = _validated_version_data("card", version)
    books = reading.visible_books_by_ids(data["lorebooks"])
    merged = reading.merge_books([book["book"] for _, book in books])
    card_data = view.normalised(post.post_id, data["spec"], {"card": data["card"]})
    card_data.pop("format", None)
    avatar_id = data.get("avatar")
    card_data["avatar"] = avatar_resource(
        posts.try_get_post_by_id(avatar_id) if avatar_id is not None else None
    )
    card_data["lorebooks"] = _lorebook_links(books)
    card_data["lorebook"] = (
        view.normalised_lorebook(merged) if merged is not None else None
    )
    return {
        "version": documents.serialize_version(version, auth_user),
        "card": card_data,
    }


class ArchiveImagesInput(RequestModel):
    retry_failed: Bool = True
    urls: Annotated[list[str], Field(min_length=1, max_length=500)] = optional()


class ArchiveImagesAnswer(resources.Resource):
    queued: bool


@cards.post(
    "/post/{post_id}/archive",
    operation_id="archive_card_images",
    response_model=ArchiveImagesAnswer,
    summary="Queue archiving for a card's image links",
    openapi_extra=request_body(ArchiveImagesInput),
)
def archive_card_images(
    post_id: str,
    auth_user: Annotated[model.User, Depends(require("posts:edit:typed_relations"))],
    _upload_user: Annotated[model.User, Depends(require("uploads:create"))],
    body: Annotated[ArchiveImagesInput, Depends(read_body(ArchiveImagesInput))],
) -> dict[str, bool]:
    """Queue the current card's external images. retryFailed defaults to true.

    With `urls`, only these addresses are downloaded and recorded for the card,
    whether or not its saved text has them; such a request is always queued.
    Addresses the saved card does not have also need `posts:edit:document`.
    """
    queued = archiving.queue(
        _post(post_id),
        body.retry_failed,
        auth_user,
        body.urls if body.has("urls") else None,
    )
    db.session.commit()
    return {"queued": queued}


class DownloadAttemptStep(resources.Resource):
    name: Literal["address", "connection", "response", "download", "content", "saving"]
    result: Literal[
        "ok",
        "not-allowed",
        "no-answer",
        "timed-out",
        "http-error",
        "too-many-redirects",
        "too-large",
        "not-media",
        "unavailable",
        "failed",
    ]
    http_status: int | None = Field(description="Only for `response`.")
    milliseconds: int | None = Field(description="Since the attempt began.")


class DownloadAttempt(resources.Resource):
    time: datetime
    downloader: str = Field(
        description="`direct`, or `reused` when another card's copy was taken."
    )
    reason: ArchiveReason | None
    steps: list[DownloadAttemptStep]


class ArchivedLinkLog(resources.Resource):
    url: str
    attempts: list[DownloadAttempt] = Field(
        description="The last five, the newest first."
    )


class ArchivedLinksLog(resources.Resource):
    links: list[ArchivedLinkLog]


@cards.get(
    "/post/{post_id}/archived-links/log",
    operation_id="get_archived_links_log",
    response_model=ArchivedLinksLog,
    summary="Get the download attempts of a card's image links",
)
def get_archived_links_log(
    post_id: str,
    _auth_user: Annotated[model.User, Depends(require("posts:edit:typed_relations"))],
) -> dict[str, object]:
    """Return the last attempts for every address this card has on record.

    A host that does not resolve and one that is not public give the same
    step, `address` with `not-allowed`: the log does not tell them apart.
    """
    return {"links": archived_links.read_log(_post(post_id))}


class ImageLinksInput(RequestModel):
    texts: Annotated[list[str], Field(max_length=1000)] = required()
    swap: Bool = False


class ImageLinksAnswer(resources.Resource):
    links: list[ArchivedLink]
    references: list[ImageReference]
    untracked_links: int
    texts: list[str]
    replaced: int


@cards.post(
    "/post/{post_id}/image-links",
    operation_id="read_image_links",
    response_model=ImageLinksAnswer,
    summary="Read the image links in card texts that aren't saved",
    openapi_extra=request_body(ImageLinksInput),
)
def read_image_links(
    post_id: str,
    _auth_user: Annotated[model.User, Depends(require("posts:edit:document"))],
    body: Annotated[ImageLinksInput, Depends(read_body(ImageLinksInput))],
) -> dict[str, object]:
    """Read links as the card answer does, but in the sent texts. Saves nothing.

    `links`, `references` and `untrackedLinks` are those of the texts as sent,
    with the states this card has on record. `texts` returns them in order; with
    `swap`, each downloaded address whose post the user can see is replaced by
    `lithica:post/<id>`, and `replaced` counts the occurrences.
    """
    return archived_links.read_texts(_post(post_id), body.require("texts"), body.swap)


class ReplaceArchivedLinksInput(RequestModel):
    version: Int = required()


class ReplaceArchivedLinksAnswer(resources.Resource):
    post: resources.Post
    replaced: int


@cards.post(
    "/post/{post_id}/archived-links/replace",
    operation_id="replace_archived_links",
    response_model=ReplaceArchivedLinksAnswer,
    summary="Replace archived card URLs with Lithica references",
    openapi_extra=request_body(ReplaceArchivedLinksInput),
)
def replace_archived_links(
    post_id: str,
    auth_user: Annotated[model.User, Depends(require("posts:edit:document"))],
    fields: Annotated[list[str], Depends(fields_of(posts.PostSerializer))],
    body: Annotated[
        ReplaceArchivedLinksInput, Depends(read_body(ReplaceArchivedLinksInput))
    ],
) -> dict[str, object]:
    """Replace visible archived image URLs in one version. A stale version gives 409."""
    post = _post(post_id)
    replaced = archived_links.replace_in_document(
        post, body.require("version"), auth_user
    )
    db.session.commit()
    return {"post": posts.serialize_post(post, auth_user, fields), "replaced": replaced}


@cards.get(
    "/lorebook/{post_id}", response_model=LorebookAnswer, summary="Get a lorebook"
)
def get_lorebook(
    post_id: str, _auth_user: Annotated[model.User, Depends(require("posts:view"))]
) -> dict[str, Any]:
    """Return the current lorebook document, normalised as in a card answer.

    Includes its id, name, entryCount, format spec (`v2` or `v3`) and
    visible linking cardIds in ascending order. Unlisted linking cards
    remain accessible; the site's NSFW visibility rules still apply.

    Errors:

    - the post is hidden, missing, or not a lorebook (404 LorebookNotFoundError)
    - the post has no lorebook document (404 LorebookNotFoundError)
    - privileges are too low (403)
    """
    try:
        post = _post(post_id)
        if post.kind != "lorebook":
            raise LorebookNotFoundError("Lorebook not found.")
        document = documents.get(post)
    except (posts.PostNotFoundError, documents.DocumentNotFoundError):
        raise LorebookNotFoundError("Lorebook not found.") from None
    book = view.normalised_lorebook(document.data["book"])
    card_ids = list(
        db.session.scalars(
            sa.select(model.Post.post_id)
            .join(CardLorebook, CardLorebook.card_post_id == model.Post.post_id)
            .where(
                CardLorebook.lorebook_post_id == post.post_id, model.Post.kind == "card"
            )
            .order_by(model.Post.post_id)
        )
    )
    return {
        "id": post.post_id,
        "spec": card_format.SPEC_NAMES[document.data["spec"]],
        "name": book["name"],
        "entryCount": len(book["entries"]),
        "lorebook": book,
        "cardIds": card_ids,
    }


class LorebookUpdate(RequestModel):
    version: Int = required()
    book: registry.Payload = required()
    note: Annotated[str, Field(max_length=256)] = optional()


@cards.put(
    "/lorebook/{post_id}",
    operation_id="update_lorebook",
    response_model=DocumentUpdated,
    openapi_extra=request_body(LorebookUpdate),
    summary="Save an edited lorebook",
)
def update_lorebook(
    post_id: str,
    auth_user: Annotated[model.User, Depends(require("posts:edit:document"))],
    fields: Annotated[list[str], Depends(fields_of(posts.PostSerializer))],
    body: Annotated[LorebookUpdate, Depends(read_body(LorebookUpdate))],
) -> dict[str, Any]:
    """Save an edit of a lorebook as at most one new document version.

    `version` (the current document version; stale gives 409) and `book`
    (the whole raw book, as `data.book` of `GET /post/{id}/document`) are
    required. Sent data is stored unchanged or refused (embedded base64 data
    URIs, NUL and lone surrogates are ValidationError). The book's spec
    stays unchanged, and identical data creates no new version.
    """
    try:
        post = _post(post_id)
    except posts.PostNotFoundError:
        raise LorebookNotFoundError("Lorebook not found.") from None
    version = body.require("version")
    book = body.require("book")
    doc_version, changed = editing.update_lorebook(
        post,
        version,
        auth_user,
        book=book,
        note=body.note if body.has("note") else "Edited.",
    )
    db.session.commit()
    return {
        "post": posts.serialize_post(post, auth_user, fields),
        "version": doc_version,
        "changed": changed,
    }


@cards.get(
    "/lorebook/{post_id}/document-version/{number}",
    operation_id="get_lorebook_document_version",
    response_model=LorebookDocumentVersion,
    summary="Get a version of a lorebook",
)
def get_lorebook_document_version(
    post_id: str,
    number: int,
    auth_user: Annotated[model.User, Depends(require("posts:view"))],
) -> dict[str, Any]:
    """Return one retained version of a lorebook in the lorebook answer's shape.

    Runs the version's stored data through lorebook document validation without
    writing. Omits `cardIds`.

    Errors:

    - the post is hidden, missing, not a lorebook, or has no document
      (404 LorebookNotFoundError)
    - the version does not exist or was pruned (404 DocumentNotFoundError)
    - privileges are too low (403)
    """
    try:
        post = _post(post_id)
        if post.kind != "lorebook":
            raise LorebookNotFoundError("Lorebook not found.")
        documents.get(post)
    except (posts.PostNotFoundError, documents.DocumentNotFoundError):
        raise LorebookNotFoundError("Lorebook not found.") from None
    version = documents.get_version(post, number)
    data = _validated_version_data("lorebook", version)
    book = view.normalised_lorebook(data["book"])
    return {
        "version": documents.serialize_version(version, auth_user),
        "lorebook": {
            "id": post.post_id,
            "spec": card_format.SPEC_NAMES[data["spec"]],
            "name": book["name"],
            "entryCount": len(book["entries"]),
            "lorebook": book,
        },
    }


class CardFileInput(RequestModel):
    content_token: Str = optional()
    content_url: Str = optional()


class CardFileReplace(CardFileInput):
    version: Int = required()
    keep_old_picture: Bool = True
    skip_auto_tags: SkipAutoTags = []


class CardFileReplaced(resources.Resource):
    post: resources.Post
    kept_post_id: int | None
    same_picture: bool


@cards.put(
    "/post/{post_id}/file",
    operation_id="replace_card_file",
    response_model=CardFileReplaced,
    openapi_extra=request_body(CardFileReplace, "content"),
    summary="Replace a character card's file",
)
def replace_card_file(
    post_id: str,
    auth_user: Annotated[model.User, Depends(require("posts:edit:content"))],
    fields: Annotated[list[str], Depends(fields_of(posts.PostSerializer))],
    data: RequestDataParam,
    body: Annotated[CardFileReplace, Depends(read_body(CardFileReplace))],
) -> dict[str, Any]:
    """Replace a converted card's file against its post version.

    keepOldPicture defaults to true. Differing old pictures become related
    media; identical pixels retain the existing avatar post. Creates a document
    version noted `File replaced.` only when data changes. Refused files leave
    database state and stored files unchanged; stale post versions give 409.

    `skipAutoTags` names tags of the new file's card that are not added, as
    on `POST /posts`. Tags the post has stay.
    """
    post = _post(post_id)
    kept_id, same = replacement.replace(
        post,
        data.get_file("content", use_video_downloader=False),
        body.require("version"),
        body.keep_old_picture,
        auth_user,
        skip_auto_tags=body.skip_auto_tags,
    )
    db.session.commit()
    return {
        "post": posts.serialize_post(post, auth_user, fields),
        "keptPostId": kept_id,
        "samePicture": same,
    }


class CardFileComparison(resources.Resource):
    same_pixels: bool
    similarity: float | None
    old_picture: bool
    new_picture: bool


class CardFileDeletionLost(resources.Resource):
    card_data: int
    files: int


class CardFileDeletionPreview(resources.Resource):
    format: Literal["png", "charx"]
    file_size: int
    version: int
    confirm_name: str
    blockers: list[Literal["images-not-read"]]
    lost: CardFileDeletionLost


class CardFileDelete(RequestModel):
    version: Int = required()
    confirm_name: str = required()


@cards.get(
    "/post/{post_id}/file/deletion",
    operation_id="get_card_file_deletion",
    response_model=CardFileDeletionPreview,
    summary="Preview deleting a character card's original file",
)
def get_card_file_deletion(
    post_id: str,
    _auth_user: Annotated[model.User, Depends(require("posts:delete:file"))],
) -> file_deletion.Preview:
    """Inspect a card's original file and describe what deleting it would lose.

    Returns the file format (`png` or `charx`), `fileSize`, current post
    `version`, `confirmName` (the current card name with surrounding whitespace
    removed, or the post ID when blank), any `blockers` (`images-not-read`
    while file images are still pending), and `lost` counts for extra PNG card
    chunks (`cardData`) and unkept embedded files (`files`).
    """
    return file_deletion.preview(_post(post_id))


@cards.delete(
    "/post/{post_id}/file",
    operation_id="delete_card_file",
    response_model=resources.Post,
    openapi_extra=request_body(CardFileDelete),
    summary="Delete a character card's original file",
)
def delete_card_file(
    post_id: str,
    auth_user: Annotated[model.User, Depends(require("posts:delete:file"))],
    fields: Annotated[list[str], Depends(fields_of(posts.PostSerializer))],
    body: Annotated[CardFileDelete, Depends(read_body(CardFileDelete))],
) -> dict[str, Any]:
    """Delete a converted card's original file while keeping its card data.

    Requires the post's current `version` (stale gives 409) and `confirmName`
    matching the deletion preview after stripping surrounding whitespace and
    Unicode NFC normalisation (case and inner whitespace stay exact). Refused
    while the card's images have not yet been read from its file. Retires the
    file's checksum for duplicate detection and leaves the document untouched.
    """
    post = _post(post_id)
    file_deletion.delete(
        post,
        lambda: body.require("version"),
        lambda: body.require("confirm_name"),
        auth_user,
    )
    db.session.commit()
    serialized = posts.serialize_post(post, auth_user, fields)
    assert serialized is not None
    return serialized


@cards.post(
    "/post/{post_id}/file/compare",
    operation_id="compare_card_file",
    response_model=CardFileComparison,
    openapi_extra=request_body(CardFileInput, "content"),
    summary="Compare a new card file's picture with the current one",
)
def compare_card_file(
    post_id: str,
    _auth_user: Annotated[model.User, Depends(require("posts:edit:content"))],
    data: RequestDataParam,
) -> pictures.Comparison:
    """Compare RGBA pixels and advisory greyscale signatures without writes.

    Uses the same file inputs as replacement. Similarity is rounded to two
    decimals, or null when no signature is available; it never decides keeping.
    """
    post = _post(post_id)
    replacement.card_document(post)
    return pictures.compare(
        replacement.old_picture(post),
        pictures.picture(data.get_file("content", use_video_downloader=False)),
    )


# The download answers with the file, not with JSON, so it does not ask the
# request to accept JSON and does not go through the JSON router.
downloads = APIRouter(dependencies=[Depends(get_user)], responses=ERROR_RESPONSES)


@downloads.get(
    "/post/{post_id}/download",
    summary="Download the character card of a post",
    response_class=FileResponse,
    responses={
        200: {
            "description": "The stored file, as it was uploaded.",
            "content": {
                "application/octet-stream": {
                    "schema": {"type": "string", "format": "binary"}
                }
            },
        }
    },
)
def download_card(
    post_id: str,
    _auth_user: Annotated[model.User, Depends(require("posts:view"))],
) -> FileResponse:
    """
    Returns the file of a post that has a character card, unchanged: the PNG
    picture or the CHARX file that was uploaded. It is sent as an attachment
    named after the character, with the extension of the stored file
    (`Content-Disposition`, with `filename*` for a name that is not ASCII),
    or `card-<post id>` where the card's name cannot be a file name.

    Unlike the rest of the API, this route answers with the file, so a
    request does not have to accept JSON; its errors are JSON all the same.

    Errors:

    - the post does not exist
    - the post has no character card, or its file is missing
    - privileges are too low
    """
    post = _post(post_id)
    if post.mime_type is None:
        raise CardNotFoundError("The file of post %d is missing." % post.post_id)
    # only the name: the card may be megabytes, and the file is what is sent
    name = _card_name(post)
    stored = files.get(posts.get_post_content_path(post))
    if stored is None:
        raise CardNotFoundError("The file of post %d is missing." % post.post_id)
    extension = file_types.get_extension(post.mime_type) or "dat"
    return FileResponse(
        stored.path,
        media_type=post.mime_type,
        headers={
            "Content-Disposition": filename.content_disposition(
                name, post.post_id, extension
            ),
            # the file is somebody's upload: a browser must not guess at it
            "X-Content-Type-Options": "nosniff",
        },
    )


class CardExportInput(RequestModel):
    format: export.ExportFormat = "png"
    spec: export.ExportSpec | None = None
    images: export.ImageMode = "embedded"


def _stream_export(result: export.ExportResult) -> Iterator[bytes]:
    try:
        while chunk := result.file.read(64 * 1024):
            yield chunk
    finally:
        result.file.close()


def _export_response(
    post: model.Post, result: export.ExportResult, suffix: str = ""
) -> StreamingResponse:
    return StreamingResponse(
        _stream_export(result),
        media_type=result.media_type,
        headers={
            "Content-Disposition": filename.content_disposition(
                result.name, post.post_id, result.extension, suffix
            ),
            "Content-Length": str(result.size),
            "X-Content-Type-Options": "nosniff",
            "Cache-Control": "no-store",
            "X-Lithica-Export-Skipped": str(result.skipped),
        },
    )


@downloads.post(
    "/post/{post_id}/export",
    operation_id="export_card",
    response_class=StreamingResponse,
    openapi_extra=request_body(CardExportInput),
    summary="Export the current version of a character card",
    responses={
        200: {
            "description": "The exported character card file.",
            "content": {
                media_type: {"schema": {"type": "string", "format": "binary"}}
                for media_type in export.MEDIA_TYPES.values()
            },
        }
    },
)
def export_card(
    post_id: str,
    auth_user: Annotated[model.User, Depends(require("posts:view"))],
    body: Annotated[CardExportInput, Depends(read_body(CardExportInput))],
) -> StreamingResponse:
    """Build and download a character card from its current document version.

    Accepts `format` (`png`, `charx`, `json`; default `png`), `spec` (`v3+v2`,
    `v3`, `v2`; defaults to `v3+v2` for PNG and `v3` for CHARX and JSON), and
    `images` (`embedded` or `links`; default `embedded`).

    The card's `tags` are the post's, without the creator's tag.

    Returns the built file as an attachment with `X-Lithica-Export-Skipped`
    counting unresolved or hidden images and references.
    """
    post = _post(post_id)
    result = export.export_card(
        post,
        auth_user,
        fmt=body.format,
        spec=body.spec,
        image_mode=body.images,
        max_json_size=max_base64_upload_size(),
    )
    if body.images == "links":
        db.session.commit()
    return _export_response(post, result)


@downloads.get(
    "/post/{post_id}/expressions",
    response_class=StreamingResponse,
    summary="Download the expressions of a character card",
    responses={
        200: {
            "description": "A ZIP archive of the expressions' pictures.",
            "content": {
                export.EXPRESSIONS_MEDIA_TYPE: {
                    "schema": {"type": "string", "format": "binary"}
                }
            },
        }
    },
)
def download_card_expressions(
    post_id: str,
    _auth_user: Annotated[model.User, Depends(require("posts:view"))],
) -> StreamingResponse:
    """
    Returns the card's expressions as a ZIP archive, which SillyTavern and
    Lumiverse import: the pictures the viewer can see, as they are stored, in
    the order a CHARX export has them in. There are no folders, and a
    picture's name is its expression in lower case: `joy.png`, and for more
    of the same `joy-1.png`, `joy-2.png`.

    Sent as an attachment named after the character, with
    `X-Lithica-Export-Skipped` counting the expressions left out because they
    are videos or web addresses that are not downloaded.

    Errors:

    - the post does not exist
    - the post has no character card, or the card no expression pictures
    - there are more than 1000 pictures, or more than 512 MiB of them
    - privileges are too low
    """
    post = _post(post_id)
    return _export_response(post, export.export_expressions(post), " expressions")


class CardPictureInput(RequestModel):
    content_token: Str = required()


@downloads.post(
    "/file-picture",
    operation_id="get_card_file_picture",
    response_class=Response,
    openapi_extra=request_body(CardPictureInput),
    summary="Get a temporary card file's picture",
    responses={
        200: {
            "description": "The card's picture, with its detected image type.",
            "content": {
                "image/*": {"schema": {"type": "string", "format": "binary"}},
                "video/*": {"schema": {"type": "string", "format": "binary"}},
            },
        }
    },
)
def get_card_file_picture(
    request: Request,
    _auth_user: Annotated[model.User, Depends(require("uploads:create"))],
    body: Annotated[CardPictureInput, Depends(read_body(CardPictureInput))],
) -> Response:
    """Return a temporary card file's picture: its main icon or a PNG's carrier.

    Accepts only a contentToken in the body. Returns 404 when no picture
    exists, with nosniff, sandbox CSP and no-store headers on image responses.
    """
    if request.query_params:
        raise errors.ValidationError(
            "This route accepts contentToken only in the request body."
        )
    token = body.require("content_token")
    stored = file_uploads.get(token)
    if stored is None:
        raise errors.MissingRequiredFileError("Required file 'content' is missing.")
    picture = pictures.picture(stored)
    if picture is None:
        raise CardNotFoundError("The file has no picture.")
    return Response(
        picture,
        media_type=mime.get_mime_type(picture),
        headers={
            "X-Content-Type-Options": "nosniff",
            "Content-Security-Policy": "default-src 'none'; sandbox",
            "Cache-Control": "no-store",
        },
    )


class DataOptions(RequestModel):
    safety: Str = optional()
    tags: StrList = Field(default_factory=list[str])
    external_ids: list[dict[str, str]] = optional()
    note: Annotated[str, Field(max_length=256)] = optional()
    version: Int = optional()
    on_existing: Literal["keep", "update"] = Field(
        default="keep",
        description="What to do with a post the request resolves to: `keep` "
        "adds only unknown external IDs, `update` writes the request to it.",
    )


class RelatedImageInput(RequestModel):
    role: related_images.Role
    token: str | None = None
    post_id: int | None = None
    label: str | None = None


class CardDataInput(DataOptions):
    card: registry.Payload = required()
    lorebooks: IntList = Field(default_factory=list[int])
    images: list[RelatedImageInput] = Field(
        default_factory=list[RelatedImageInput], max_length=200
    )


class LorebookDataInput(DataOptions):
    book: registry.Payload = required()
    spec: Literal["v2", "v3"] = "v3"


class DataCreated(resources.Resource):
    post: resources.Post
    outcome: Literal["created", "updated", "unchanged"]


class CardDataCreated(DataCreated):
    skipped_images: list[int]


def _data_options(body: DataOptions) -> data_creation.Options:
    return data_creation.Options(
        safety=body.safety if body.has("safety") else None,
        tags=body.tags,
        external_ids=post_metadata.external_pairs(body.external_ids)
        if body.has("external_ids")
        else None,
        note=body.note if body.has("note") else None,
        version=body.version if body.has("version") else None,
        on_existing=body.on_existing,
    )


@cards.post(
    "/cards",
    operation_id="create_card_from_data",
    response_model=CardDataCreated,
    openapi_extra=request_body(CardDataInput),
    summary="Create or update a card from data",
)
def create_card_from_data(
    user: Annotated[model.User, Depends(require("posts:create:identified"))],
    fields: Annotated[list[str], Depends(fields_of(posts.PostSerializer))],
    body: Annotated[CardDataInput, Depends(read_body(CardDataInput))],
) -> dict[str, Any]:
    """Resolve external IDs, then current card data; create version 0 or keep.

    Safety is required on creation. A found card is kept as it is unless
    `onExisting` is `update`; updates retain safety and tags, a supplied document
    version must be current, and unchanged data adds no version. External IDs
    are added, never removed. The entire request is atomic.
    """
    images = [
        related_images.Image(i.role, i.token, i.post_id, i.label) for i in body.images
    ]
    created_images: list[model.Post] = []
    pending_files: list[str] = []
    try:
        with db.session.begin_nested():
            post, outcome, skipped, created_images = data_creation.create_card(
                body.require("card"), user, _data_options(body), body.lorebooks, images
            )
            # Any: heterogeneous API response, described by CardDataCreated.
            result: dict[str, Any] = {
                "post": posts.serialize_post(post, user, fields),
                "outcome": outcome,
                "skippedImages": skipped,
            }
            pending_files = media.release(created_images)
        db.session.commit()
    except Exception:
        # Only this request's new media can have reached disk, and only after
        # all validation, documents, IDs, relations and snapshots succeeded.
        try:
            media.discard(pending_files)
        finally:
            db.session.rollback()
        raise
    return result


@cards.post(
    "/lorebooks",
    operation_id="create_lorebook_from_data",
    response_model=DataCreated,
    openapi_extra=request_body(LorebookDataInput),
    summary="Create or update a lorebook from data",
)
def create_lorebook_from_data(
    user: Annotated[model.User, Depends(require("posts:create:identified"))],
    fields: Annotated[list[str], Depends(fields_of(posts.PostSerializer))],
    body: Annotated[LorebookDataInput, Depends(read_body(LorebookDataInput))],
) -> dict[str, Any]:
    """Resolve external IDs, then identical book data on the same NSFW side.

    New books require safety. A found book is kept as it is unless `onExisting`
    is `update`; updates require document-edit privilege and keep safety and
    tags; a stale document version receives 409. IDs are additive.
    """
    with db.session.begin_nested():
        post, outcome = data_creation.create_lorebook(
            body.require("book"), body.spec, user, _data_options(body)
        )
        result = {"post": posts.serialize_post(post, user, fields), "outcome": outcome}
    db.session.commit()
    return result


class TagLookupInput(RequestModel):
    names: Annotated[
        list[Annotated[str, Field(max_length=1000)]], Field(max_length=5000)
    ] = required()


class TagLookupResult(resources.Resource):
    name: str
    sources: list[str]
    tag: resources.MicroTag | None
    fixed: bool


@cards.post(
    "/tag-lookup",
    operation_id="look_up_card_tags",
    response_model=resources.Unpaged[TagLookupResult],
    openapi_extra=request_body(TagLookupInput),
    summary="Look up a card's tags",
)
def look_up_card_tags(
    _auth_user: Annotated[model.User, Depends(require("tags:list"))],
    body: Annotated[TagLookupInput, Depends(read_body(TagLookupInput))],
) -> dict[str, Any]:
    """Tell which of a card's tags the site has; nothing is created.

    `names` are tags as cards write them, at most 5000 of at most 1000
    characters. There is one result per different tag, in the order first
    asked: `name` as the site would write it, the `sources` that became it,
    the existing `tag` or null, and whether it is `fixed`: the NSFW tag, also
    when the site has none yet, or a tag that implies it, which
    `skipAutoTags` does not leave out. Names the site does not accept as a
    tag have no result.

    Errors:

    - there are too many names, or one is too long
    - privileges are too low
    """
    return {
        "results": [
            {
                "name": result.name,
                "sources": result.sources,
                "tag": None
                if result.tag is None
                else tags.serialize_relation(result.tag),
                "fixed": result.fixed,
            }
            for result in tag_lookup.look_up(body.require("names"))
        ]
    }


# both, under the module's path; a plain router, so that the download is not
# wrapped as JSON
router = APIRouter()
router.include_router(cards)
router.include_router(downloads)
