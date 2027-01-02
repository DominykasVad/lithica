"""Assemble character card exports (PNG, CHARX, JSON) from the current document."""

import base64
import json
import re
import tempfile
from collections.abc import Callable, Generator
from contextlib import contextmanager
from copy import deepcopy
from dataclasses import dataclass
from typing import Any, BinaryIO, Literal, cast

import sqlalchemy as sa
from sqlalchemy.orm import lazyload

from lithica import config, db, errors, model
from lithica.func import (
    auth,
    documents,
    file_types,
    files,
    images,
    mime,
    posts,
    share_links,
    site_settings,
    tags,
    visibility,
)
from lithica.func.content import Content
from lithica.modules.cards import (
    archived_links,
    charx,
    export_data,
    filename,
    image_links,
    png,
    reading,
    replacement,
)
from lithica.modules.cards import card as card_format
from lithica.modules.cards.model import CardImage

ExportFormat = Literal["png", "charx", "json"]
ExportSpec = Literal["v3+v2", "v3", "v2"]
ImageMode = Literal["links", "embedded"]

ALLOWED_SPECS: dict[ExportFormat, tuple[ExportSpec, ...]] = {
    "png": ("v3+v2", "v3", "v2"),
    "json": ("v3", "v2"),
    "charx": ("v3",),
}

DEFAULT_SPECS: dict[ExportFormat, ExportSpec] = {
    "png": "v3+v2",
    "json": "v3",
    "charx": "v3",
}

MEDIA_TYPES: dict[ExportFormat, str] = {
    "png": "image/png",
    "charx": charx.MIME_TYPE,
    "json": "application/json",
}

EXPRESSIONS_MEDIA_TYPE = "application/zip"

_REFERENCE = re.compile(r"lithica:post/([0-9]+)\Z")
_SAFE_SEGMENT = re.compile(r"[^a-z0-9_-]+")
_SPOOL_MAX_SIZE = 4 * 1024 * 1024
EXPORT_LINK_NOTE = "Card export"


class NoExpressionsError(errors.NotFoundError):
    pass


@dataclass
class ExportResult:
    file: tempfile.SpooledTemporaryFile[bytes]
    size: int
    media_type: str
    extension: str
    name: str
    skipped: int


@dataclass(frozen=True)
class _KeepAsset:
    entry: dict[str, Any]


@dataclass(frozen=True)
class _DefaultIcon:
    pass


@dataclass(frozen=True)
class _PostAsset:
    asset_type: str
    name: str
    post: model.Post
    is_main: bool = False


_PlannedAsset = _KeepAsset | _DefaultIcon | _PostAsset


def _ext_for(post: model.Post) -> str:
    return file_types.get_extension(post.mime_type or "") or "dat"


def _charx_kind(mime_type: str | None) -> str:
    if not mime_type:
        return "other"
    if mime.is_image(mime_type):
        return "images"
    if mime.is_video(mime_type):
        return "videos"
    return "other"


def _safe_type(asset_type: str) -> str:
    cleaned = _SAFE_SEGMENT.sub("_", asset_type.strip().lower()).strip("_")
    return cleaned or "other"


def _data_uri(post: model.Post, cache: dict[int, str]) -> str:
    cached = cache.get(post.post_id)
    if cached is not None:
        return cached
    stored = _stored_content(post)
    with stored.open() as handle:
        encoded = base64.b64encode(handle.read()).decode("ascii")
    uri = f"data:{post.mime_type or 'application/octet-stream'};base64,{encoded}"
    cache[post.post_id] = uri
    return uri


def _stored_content(post: model.Post) -> Content:
    stored = files.get(posts.get_post_content_path(post))
    if stored is None:
        raise errors.ValidationError(f"The file of post {post.post_id} is missing.")
    return stored


def _main_icon_index(raw_assets: list[object]) -> int | None:
    icons = [
        (idx, cast(dict[str, object], item))
        for idx, item in enumerate(raw_assets)
        if isinstance(item, dict)
        and cast(dict[str, object], item).get("type") == "icon"
    ]
    if not icons:
        return None
    return next((idx for idx, item in icons if item.get("name") == "main"), icons[0][0])


def _visible_card_images(
    card_id: int,
) -> tuple[dict[str, model.Post], dict[int, model.Post], dict[str, model.Post]]:
    rows = db.session.execute(
        sa.select(CardImage.uri, CardImage.position, model.Post)
        .join(model.Post, model.Post.post_id == CardImage.post_id)
        .where(
            CardImage.card_post_id == card_id,
            model.Post.kind == "media",
            model.Post.mime_type.is_not(None),
        )
        .order_by(CardImage.position, CardImage.uri)
        .options(lazyload("*"))
    )
    by_uri: dict[str, model.Post] = {}
    by_data_pos: dict[int, model.Post] = {}
    by_embedded: dict[str, model.Post] = {}
    for row_uri, position, media_post in rows:
        by_uri[row_uri] = media_post
        if row_uri.startswith("data:"):
            by_data_pos.setdefault(position, media_post)
        if (embedded := image_links.embedded_path(row_uri)) is not None:
            by_embedded.setdefault(embedded, media_post)
    return by_uri, by_data_pos, by_embedded


def _visible_related_assets(
    card_id: int,
) -> list[tuple[model.PostTypedRelation, model.Post]]:
    rows = db.session.execute(
        sa.select(model.PostTypedRelation, model.Post)
        .join(model.Post, model.Post.post_id == model.PostTypedRelation.from_post_id)
        .where(
            model.PostTypedRelation.to_post_id == card_id,
            model.PostTypedRelation.type.in_(("avatar-of", "expression-of")),
            model.Post.kind == "media",
            model.Post.mime_type.is_not(None),
        )
        .order_by(
            model.PostTypedRelation.type,
            model.PostTypedRelation.creation_time,
            model.PostTypedRelation.typed_relation_id,
        )
        .options(lazyload("*"))
    )
    return [(rel, media_post) for rel, media_post in rows]


@contextmanager
def _png_carrier(avatar: model.Post) -> Generator[BinaryIO]:
    stored = _stored_content(avatar)
    if avatar.mime_type == "image/png":
        with stored.open() as handle:
            yield handle
            return
    source: Content
    if mime.is_image(avatar.mime_type or ""):
        source = stored
    elif mime.is_video(avatar.mime_type or "") or mime.is_flash(avatar.mime_type or ""):
        thumb = files.get(posts.get_post_thumbnail_path(avatar))
        if thumb is None:
            raise errors.ValidationError(
                "The card's avatar has no thumbnail to export as a PNG."
            )
        source = thumb
    else:
        raise errors.ValidationError("The card's avatar cannot be encoded as a PNG.")
    with tempfile.SpooledTemporaryFile(max_size=_SPOOL_MAX_SIZE) as buffer:
        try:
            with images.pillow_image(source) as img:
                img.seek(0)
                img.save(buffer, format="PNG")
        except Exception as ex:
            raise errors.ValidationError(
                "The card's avatar could not be encoded as a PNG."
            ) from ex
        buffer.seek(0)
        yield cast(BinaryIO, buffer)


def _plan_assets(
    card_id: int,
    fields: dict[str, Any],
    fmt: ExportFormat,
    image_mode: ImageMode,
    avatar: model.Post | None,
    archived_rows: dict[str, Any],
    visible_media: dict[int, model.Post],
    by_uri: dict[str, model.Post],
    by_data_pos: dict[int, model.Post],
    by_embedded: dict[str, model.Post],
) -> tuple[list[_PlannedAsset], int]:
    planned: list[_PlannedAsset] = []
    skipped = 0
    included_post_ids: set[int] = set()
    included_emotions: set[tuple[int, str]] = set()

    if avatar is not None:
        if fmt == "png":
            planned.append(_DefaultIcon())
        else:
            planned.append(_PostAsset("icon", "main", avatar, is_main=True))
        included_post_ids.add(avatar.post_id)

    raw_assets = fields.get("assets")
    if isinstance(raw_assets, list):
        items = cast(list[object], raw_assets)
        main_idx = _main_icon_index(items)
        for idx, item in enumerate(items):
            if idx == main_idx or not isinstance(item, dict):
                continue
            entry = cast(dict[str, Any], item)
            uri = entry.get("uri")
            asset_type = (
                cast(str, entry["type"])
                if isinstance(entry.get("type"), str)
                else "x-lithica"
            )
            if asset_type == "x_lithica_text":
                continue
            asset_name = (
                cast(str, entry["name"]) if isinstance(entry.get("name"), str) else ""
            )
            resolved: model.Post | None = None
            if isinstance(uri, str) and uri in by_uri:
                resolved = by_uri[uri]
            elif (
                isinstance(uri, str)
                and (embedded := image_links.embedded_path(uri)) is not None
                and embedded in by_embedded
            ):
                resolved = by_embedded[embedded]
            elif export_data.is_embedded_marker(uri) and idx in by_data_pos:
                resolved = by_data_pos[idx]
            elif isinstance(uri, str) and uri.strip().lower().startswith("https://"):
                if fmt == "png" and image_mode == "embedded":
                    planned.append(_KeepAsset(deepcopy(entry)))
                    continue
                clean_uri = uri.strip()
                row = archived_rows.get(clean_uri)
                if row is not None and row.status == "archived" and row.post_id:
                    resolved = visible_media.get(row.post_id)
                    if resolved is None:
                        skipped += 1
                        continue
                else:
                    planned.append(_KeepAsset(deepcopy(entry)))
                    continue
            elif isinstance(uri, str) and (match := _REFERENCE.fullmatch(uri.strip())):
                resolved = visible_media.get(int(match[1]))
                if resolved is None:
                    skipped += 1
                    continue
            else:
                skipped += 1
                continue

            planned.append(_PostAsset(asset_type, asset_name, resolved))
            included_post_ids.add(resolved.post_id)
            if asset_type == "emotion":
                included_emotions.add((resolved.post_id, asset_name))

    alt_index = 1
    for rel, media_post in _visible_related_assets(card_id):
        if rel.type == "avatar-of":
            if media_post.post_id not in included_post_ids:
                planned.append(_PostAsset("icon", f"alt-{alt_index}", media_post))
                alt_index += 1
                included_post_ids.add(media_post.post_id)
        elif rel.type == "expression-of":
            label = rel.label or ""
            if (media_post.post_id, label) not in included_emotions:
                planned.append(_PostAsset("emotion", label, media_post))
                included_emotions.add((media_post.post_id, label))
                included_post_ids.add(media_post.post_id)

    return planned, skipped


def _get_or_create_export_link(
    target: model.Post, user: model.User, domain: str
) -> str:
    existing = (
        db.session.query(model.ShareLink)
        .filter(
            model.ShareLink.post_id == target.post_id,
            model.ShareLink.user_id == user.user_id,
            model.ShareLink.note == EXPORT_LINK_NOTE,
            model.ShareLink.expires_at.is_(None),
        )
        .order_by(model.ShareLink.id)
        .first()
    )
    if existing is None or share_links.expired(existing):
        existing = share_links.create(target, user, EXPORT_LINK_NOTE, None)
    return f"{domain}/share/{share_links.derive_token(existing.salt)}"


def _exported_tags(post: model.Post, creator: str) -> list[str]:
    """
    The post's tags as an exported card has them, in the order the API gives
    them. The creator's tag is left out: the card has a field for the creator.
    """
    return [
        tag.names[0].name.replace("_", " ")
        for tag in tags.sort_tags(post.tags)
        if creator not in {name.name.lower() for name in tag.names}
    ]


def _can_export_with_links(
    post: model.Post,
    user: model.User,
    planned_assets: list[_PlannedAsset],
    document_data: dict[str, Any],
    lookup_text_target: Callable[[image_links.Link], tuple[model.Post | None, bool]],
) -> bool:
    if "share_links:create" not in config.config[
        "privileges"
    ] or not auth.has_privilege(user, "share_links:create"):
        return False
    if not (config.config.get("domain") or "").strip().rstrip("/"):
        return False
    if site_settings.get("share_links_nsfw"):
        return True
    if visibility.is_nsfw(post):
        return False
    linked: dict[int, model.Post] = {}
    for item in planned_assets:
        if isinstance(item, _PostAsset):
            linked[item.post.post_id] = item.post

    def _collect(link: image_links.Link) -> None:
        target, _ = lookup_text_target(link)
        if target is not None:
            linked[target.post_id] = target
        return None

    image_links.rewrite(document_data, _collect, include_assets=False, embedded=True)
    return not any(visibility.is_nsfw(media_post) for media_post in linked.values())


def _limit_advice(
    message: str,
    *,
    fmt: ExportFormat,
    image_mode: ImageMode,
    can_links: bool,
) -> str:
    if image_mode != "embedded":
        return message
    if can_links:
        return f"{message} Export with share links instead."
    if fmt == "json":
        return f"{message} Export as CHARX instead."
    return message


def _card_document(post: model.Post) -> model.PostDocument:
    if post.kind != "card":
        raise replacement.CardNotFoundError(
            "Post %d has no character card." % post.post_id
        )
    try:
        return documents.get(post)
    except documents.DocumentNotFoundError:
        raise replacement.CardNotFoundError("The card hasn't been converted.") from None


def _linked_media(
    post: model.Post, document: model.PostDocument
) -> tuple[list[str], list[int], dict[str, Any], dict[int, model.Post]]:
    """
    The web addresses and the posts the card names, what is archived of the
    addresses, and the media posts among all of them the viewer can see.
    """
    tracked_urls, ref_ids, _untracked = image_links.collect(document.data)
    archived_rows = archived_links.current(post.post_id, tracked_urls)
    candidate_ids = [
        *ref_ids,
        *(row.post_id for row in archived_rows.values() if row.post_id is not None),
    ]
    visible_media = {
        pid: media_post
        for pid, media_post in archived_links.visible_posts(candidate_ids).items()
        if media_post.kind == "media" and posts.has_file(media_post)
    }
    return tracked_urls, ref_ids, archived_rows, visible_media


def export_card(
    post: model.Post,
    user: model.User,
    *,
    fmt: ExportFormat = "png",
    spec: ExportSpec | None = None,
    image_mode: ImageMode = "embedded",
    max_json_size: int,
) -> ExportResult:
    """Build an exported card file in a spooled temporary file."""
    chosen_spec = DEFAULT_SPECS[fmt] if spec is None else spec
    if chosen_spec not in ALLOWED_SPECS[fmt]:
        allowed = ", ".join(ALLOWED_SPECS[fmt])
        raise errors.ValidationError(
            f"Spec {chosen_spec!r} is not allowed for {fmt} exports "
            f"(allowed: {allowed})."
        )
    domain = ""
    if image_mode == "links":
        auth.verify_privilege(user, "share_links:create")
        domain = (config.config.get("domain") or "").strip().rstrip("/")
        if not domain:
            raise errors.ValidationError(
                "Exports with share links need 'domain' to be set."
            )

    document = _card_document(post)

    skipped = 0
    avatar_id = document.data.get("avatar")
    avatar: model.Post | None = None
    if isinstance(avatar_id, int):
        found = posts.try_get_post_by_id(avatar_id)
        if found is not None and found.kind == "media" and posts.has_file(found):
            avatar = found
        else:
            skipped += 1
    if fmt == "png" and avatar is None:
        raise errors.ValidationError("The card has no avatar to export as a PNG.")

    books = [book["book"] for _, book in reading.visible_books(post.post_id)]
    tracked_urls, ref_ids, archived_rows, visible_media = _linked_media(post, document)
    tracked_set = set(tracked_urls)

    work_doc = deepcopy(document.data)
    fields = card_format.fields_of(work_doc["spec"], work_doc["card"])
    card_tags = _exported_tags(
        post, card_format.creator_tag(work_doc["spec"], work_doc["card"])
    )
    wants_v3 = chosen_spec in ("v3", "v3+v2")
    wants_v2 = chosen_spec in ("v2", "v3+v2")

    by_uri, by_data_pos, by_embedded = _visible_card_images(post.post_id)
    planned_assets: list[_PlannedAsset] = []
    if wants_v3:
        planned_assets, asset_skipped = _plan_assets(
            post.post_id,
            fields,
            fmt,
            image_mode,
            avatar,
            archived_rows,
            visible_media,
            by_uri,
            by_data_pos,
            by_embedded,
        )
        skipped += asset_skipped

    def _lookup_text_target(link: image_links.Link) -> tuple[model.Post | None, bool]:
        if link.reference is not None:
            target = visible_media.get(link.reference)
            return target, target is None
        if (embedded := link.embedded) is not None:
            target = by_embedded.get(embedded)
            return target, target is None
        if link.url not in tracked_set:
            return None, False
        row = archived_rows.get(link.url)
        if row is None or row.status != "archived" or row.post_id is None:
            return None, False
        target = visible_media.get(row.post_id)
        return target, target is None

    linked_posts: dict[int, model.Post] = {}
    if image_mode == "links":
        for item in planned_assets:
            if isinstance(item, _PostAsset):
                linked_posts[item.post.post_id] = item.post

        def _collect_text_post(link: image_links.Link) -> None:
            target, _ = _lookup_text_target(link)
            if target is not None:
                linked_posts[target.post_id] = target
            return None

        image_links.rewrite(
            work_doc, _collect_text_post, include_assets=False, embedded=True
        )

        if not site_settings.get("share_links_nsfw"):
            if visibility.is_nsfw(post):
                raise errors.ValidationError(
                    "Share links for NSFW posts are disabled: the card is NSFW. "
                    "Export with embedded images instead."
                )
            nsfw_count = sum(
                1
                for media_post in linked_posts.values()
                if visibility.is_nsfw(media_post)
            )
            if nsfw_count > 0:
                raise errors.ValidationError(
                    f"Share links for NSFW posts are disabled: {nsfw_count} images "
                    "are NSFW. Export with embedded images instead."
                )

    spool = tempfile.SpooledTemporaryFile(max_size=_SPOOL_MAX_SIZE)
    try:
        with db.session.begin_nested():
            link_urls: dict[int, str] = {}
            if image_mode == "links":
                for pid, media_post in linked_posts.items():
                    link_urls[pid] = _get_or_create_export_link(
                        media_post, user, domain
                    )

            data_uri_cache: dict[int, str] = {}
            built_assets: list[dict[str, Any]] = []
            charx_entries: list[tuple[str, Content]] = []
            charx_icon_path: str | None = None
            embedded_uris: dict[int, str] = {}
            next_asset_index = 0
            reserved_paths: set[str] = set()
            if image_mode == "embedded" and fmt == "charx":

                def _collect_unresolved(link: image_links.Link) -> None:
                    if (
                        embedded := link.embedded
                    ) is not None and embedded not in by_embedded:
                        reserved_paths.add(embedded.lower())
                    return None

                image_links.rewrite(
                    work_doc, _collect_unresolved, include_assets=False, embedded=True
                )
                for item in planned_assets:
                    if isinstance(item, _KeepAsset):
                        keep_uri = item.entry.get("uri")
                        if isinstance(keep_uri, str) and (
                            embedded := image_links.embedded_path(keep_uri)
                        ):
                            reserved_paths.add(embedded.lower())

            def _next_charx_path(asset_type: str, kind: str, ext: str) -> str:
                nonlocal next_asset_index
                while True:
                    path = f"assets/{asset_type}/{kind}/{next_asset_index}.{ext}"
                    next_asset_index += 1
                    if path.lower() not in reserved_paths:
                        return path

            original_urls: dict[int, list[str]] = {}
            if image_mode == "embedded" and fmt in ("png", "json"):
                original_targets: list[int] = [
                    id_ for id_ in ref_ids if id_ in visible_media
                ]
                original_targets.extend(
                    media_post.post_id for media_post in by_embedded.values()
                )
                if fmt == "png":
                    original_targets.extend(
                        item.post.post_id
                        for item in planned_assets
                        if isinstance(item, _PostAsset)
                    )
                original_urls = archived_links.original_urls(
                    post.post_id, dict.fromkeys(original_targets)
                )

            if wants_v3:
                for item in planned_assets:
                    if isinstance(item, _KeepAsset):
                        built_assets.append(item.entry)
                    elif isinstance(item, _DefaultIcon):
                        built_assets.append(
                            {
                                "type": "icon",
                                "uri": "ccdefault:",
                                "name": "main",
                                "ext": "png",
                            }
                        )
                    else:
                        ext = _ext_for(item.post)
                        if image_mode == "links":
                            uri = link_urls[item.post.post_id]
                        elif fmt == "json":
                            uri = _data_uri(item.post, data_uri_cache)
                        elif fmt == "png":
                            urls = original_urls.get(item.post.post_id)
                            if not urls:
                                skipped += 1
                                continue
                            uri = min(urls)
                        else:
                            uri = embedded_uris.get(item.post.post_id)
                            if uri is None:
                                kind = _charx_kind(item.post.mime_type)
                                path = _next_charx_path(
                                    _safe_type(item.asset_type), kind, ext
                                )
                                uri = f"embeded://{path}"
                                embedded_uris[item.post.post_id] = uri
                                charx_entries.append((path, _stored_content(item.post)))
                                if item.is_main:
                                    charx_icon_path = path
                            elif item.is_main and charx_icon_path is None:
                                charx_icon_path = uri.removeprefix("embeded://")
                        built_assets.append(
                            {
                                "type": item.asset_type,
                                "uri": uri,
                                "name": item.name,
                                "ext": ext,
                            }
                        )

            charx_text_uris: dict[int, str] = {}

            def _resolve_text_link(link: image_links.Link) -> str | None:
                nonlocal skipped
                if image_mode == "embedded" and fmt in ("png", "json"):
                    if link.reference is not None:
                        target = visible_media.get(link.reference)
                    elif (embedded := link.embedded) is not None:
                        target = by_embedded.get(embedded)
                    else:
                        return None
                    if target is None:
                        skipped += 1
                        return None
                    urls = original_urls.get(target.post_id)
                    if not urls:
                        skipped += 1
                        return None
                    return min(urls)
                target, is_skipped = _lookup_text_target(link)
                if is_skipped:
                    skipped += 1
                    return None
                if target is None:
                    return None
                if image_mode == "links":
                    return link_urls[target.post_id]
                uri = charx_text_uris.get(target.post_id)
                if uri is None:
                    ext = _ext_for(target)
                    kind = _charx_kind(target.mime_type)
                    path = _next_charx_path("other", kind, ext)
                    uri = f"embeded://{path}"
                    charx_text_uris[target.post_id] = uri
                    charx_entries.append((path, _stored_content(target)))
                    built_assets.append(
                        {
                            "type": "x_lithica_text",
                            "uri": uri,
                            "name": str(target.post_id),
                            "ext": ext,
                        }
                    )
                return uri

            image_links.rewrite(
                work_doc, _resolve_text_link, include_assets=False, embedded=True
            )

            v3_card = export_data.build_v3(
                work_doc["spec"],
                work_doc["card"],
                creation_time=post.creation_time,
                modification_time=document.update_time,
                books=books,
                tags=card_tags,
                assets=built_assets if wants_v3 else [],
            )
            v2_card = export_data.to_v2(v3_card) if wants_v2 else None
            name = card_format.as_text(v3_card["data"].get("name"))

            def _can_links() -> bool:
                return _can_export_with_links(
                    post, user, planned_assets, document.data, _lookup_text_target
                )

            if fmt == "json":
                payload = v3_card if wants_v3 else v2_card
                assert payload is not None
                encoded = json.dumps(
                    payload, ensure_ascii=False, separators=(",", ":")
                ).encode("utf-8")
                if len(encoded) > max_json_size:
                    limit_mib = max_json_size // (1024 * 1024)
                    raise errors.ValidationError(
                        _limit_advice(
                            f"The exported JSON exceeds the {limit_mib} MiB limit.",
                            fmt=fmt,
                            image_mode=image_mode,
                            can_links=_can_links(),
                        )
                    )
                spool.write(encoded)
            elif fmt == "charx":
                try:
                    charx.write(
                        cast(BinaryIO, spool),
                        v3_card,
                        charx_entries,
                        icon_path=charx_icon_path,
                    )
                except charx.Rejected as ex:
                    message = (
                        _limit_advice(
                            str(ex),
                            fmt=fmt,
                            image_mode=image_mode,
                            can_links=_can_links(),
                        )
                        if ex.images_limit
                        else str(ex)
                    )
                    raise errors.ValidationError(message) from ex
            else:
                assert avatar is not None
                try:
                    with _png_carrier(avatar) as carrier:
                        png.write(
                            carrier,
                            cast(BinaryIO, spool),
                            v3=v3_card if wants_v3 else None,
                            v2=v2_card if wants_v2 else None,
                        )
                except png.Oversized as ex:
                    raise errors.ValidationError(str(ex)) from ex
                except ValueError as ex:
                    raise errors.ValidationError(
                        "The card's avatar could not be used as a PNG."
                    ) from ex
        size = spool.tell()
        spool.seek(0)
        return ExportResult(
            file=spool,
            size=size,
            media_type=MEDIA_TYPES[fmt],
            extension=fmt,
            name=name,
            skipped=skipped,
        )
    except Exception:
        spool.close()
        raise


def export_expressions(post: model.Post) -> ExportResult:
    """
    The card's expressions as a ZIP of pictures named after their labels:
    the ones a CHARX export has as `emotion` assets, in its order. Skipped
    are those that are no stored picture: videos, and web addresses nobody
    downloaded.
    """
    document = _card_document(post)
    fields = card_format.fields_of(document.data["spec"], document.data["card"])
    _urls, _ids, archived_rows, visible_media = _linked_media(post, document)
    by_uri, by_data_pos, by_embedded = _visible_card_images(post.post_id)
    planned, _skipped = _plan_assets(
        post.post_id,
        fields,
        "charx",
        "embedded",
        None,
        archived_rows,
        visible_media,
        by_uri,
        by_data_pos,
        by_embedded,
    )
    pictures: list[_PostAsset] = []
    skipped = 0
    for item in planned:
        if isinstance(item, _PostAsset) and item.asset_type == "emotion":
            if mime.is_image(item.post.mime_type or ""):
                pictures.append(item)
            else:
                skipped += 1
        elif isinstance(item, _KeepAsset) and item.entry.get("type") == "emotion":
            skipped += 1
    if not pictures:
        raise NoExpressionsError("The card has no expression pictures.")
    names = filename.expression_names([item.name for item in pictures])
    spool = tempfile.SpooledTemporaryFile(max_size=_SPOOL_MAX_SIZE)
    try:
        try:
            charx.write_files(
                cast(BinaryIO, spool),
                [
                    (f"{name}.{_ext_for(item.post)}", _stored_content(item.post))
                    for name, item in zip(names, pictures, strict=True)
                ],
            )
        except charx.Rejected as ex:
            raise errors.ValidationError(str(ex)) from ex
        size = spool.tell()
        spool.seek(0)
        return ExportResult(
            file=spool,
            size=size,
            media_type=EXPRESSIONS_MEDIA_TYPE,
            extension="zip",
            name=card_format.as_text(fields.get("name")),
            skipped=skipped,
        )
    except Exception:
        spool.close()
        raise
