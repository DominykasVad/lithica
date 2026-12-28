"""Card documents and their current projections.

A later data shape must bump schema_version and validation must convert every
older shape: restoring history feeds old versions through validation too.
"""

import hashlib
import json
import zlib
from collections.abc import Sequence
from copy import deepcopy
from itertools import batched
from typing import cast

import sqlalchemy as sa
import sqlalchemy.orm as sa_orm

from lithica import db, model, registry
from lithica.func import documents, post_metadata, posts, visibility
from lithica.modules.cards import archiving, image_links
from lithica.modules.cards import card as card_format
from lithica.modules.cards.model import Card, CardImage, CardLorebook, Lorebook


def validate_card(data: registry.Payload) -> registry.Payload:
    """Validate current and (after a schema bump) convert every older shape."""
    spec = data.get("spec")
    card = data.get("card")
    books = data.get("lorebooks")
    if (
        spec not in card_format.KINDS
        or not isinstance(card, dict)
        or not isinstance(books, list)
    ):
        raise registry.DocumentRejected("Invalid card document.")
    ids = cast(list[object], books)
    if (
        len(ids) > 100
        or any(type(i) is not int for i in ids)
        or len(set(ids)) != len(ids)
    ):
        raise registry.DocumentRejected(
            "Lorebooks must be distinct integer IDs (at most 100)."
        )
    if "character_book" in card_format.fields_of(spec, cast(registry.Payload, card)):
        raise registry.DocumentRejected(
            "Card documents link their lorebooks separately."
        )
    # Validation is independent of the viewer: restore drops deleted books only.
    existing = set(
        db.session.execute(
            sa.select(model.Post.post_id)
            .where(model.Post.post_id.in_(ids), model.Post.kind == "lorebook")
            .execution_options(**{visibility.ALL_POSTS: True})
        ).scalars()
    )
    avatar = data.get("avatar")
    avatar_id = None
    if type(avatar) is int:
        avatar_id = db.session.scalar(
            sa.select(model.Post.post_id)
            .where(model.Post.post_id == avatar, model.Post.kind == "media")
            .execution_options(**{visibility.ALL_POSTS: True})
        )
    return {
        "spec": spec,
        "card": card,
        "lorebooks": [i for i in ids if i in existing],
        "avatar": avatar_id,
    }


def validate_lorebook(data: registry.Payload) -> registry.Payload:
    """Validate current and (after a schema bump) convert every older shape."""
    if data.get("spec") not in (
        card_format.KIND_V2,
        card_format.KIND_V3,
    ) or not isinstance(data.get("book"), dict):
        raise registry.DocumentRejected("Invalid lorebook document.")
    return {"spec": data["spec"], "book": data["book"]}


def _valid_post_ids(ids: Sequence[int]) -> list[int]:
    return [i for i in ids if 0 < i <= 2**31 - 1]


def _sync_relations(post_id: int, data: registry.Payload) -> None:
    """Keep avatar-of and text-referenced embedded-in relations in sync."""
    card_post = db.session.get(model.Post, post_id)
    if card_post is None or card_post.kind != "card":
        return

    current_version = db.session.scalar(
        sa.select(model.PostDocument.version).where(
            model.PostDocument.post_id == post_id
        )
    )
    actor: model.User | None = None
    previous_refs: set[int] = set()
    if current_version is not None:
        user_id = db.session.scalar(
            sa.select(model.PostDocumentVersion.user_id).where(
                model.PostDocumentVersion.post_id == post_id,
                model.PostDocumentVersion.number == current_version,
            )
        )
        if user_id is not None:
            actor = db.session.get(model.User, user_id)
        if current_version > 0:
            prev_blob = db.session.scalar(
                sa.select(model.PostDocumentVersion.data).where(
                    model.PostDocumentVersion.post_id == post_id,
                    model.PostDocumentVersion.number == current_version - 1,
                )
            )
            if prev_blob is not None:
                _, prev_ids, _ = image_links.collect(
                    json.loads(zlib.decompress(prev_blob))
                )
                previous_refs = set(_valid_post_ids(prev_ids))

    _, raw_refs, _ = image_links.collect(data)
    current_refs = _valid_post_ids(raw_refs)
    current_ref_set = set(current_refs)

    dropped = sorted(previous_refs - current_ref_set)
    if dropped:
        file_image_ids: set[int] = set()
        for batch in batched(dropped, 500, strict=False):
            file_image_ids.update(
                db.session.scalars(
                    sa.select(CardImage.post_id).where(
                        CardImage.card_post_id == post_id,
                        CardImage.post_id.in_(batch),
                    )
                )
            )
        to_remove = [i for i in dropped if i not in file_image_ids]
        for batch in batched(to_remove, 500, strict=False):
            db.session.execute(
                sa.delete(model.PostTypedRelation).where(
                    model.PostTypedRelation.from_post_id.in_(batch),
                    model.PostTypedRelation.to_post_id == post_id,
                    model.PostTypedRelation.type == "embedded-in",
                )
            )
        if to_remove:
            db.session.flush()

    card_rel_count = (
        db.session.scalar(
            sa.select(sa.func.count(model.PostTypedRelation.typed_relation_id))
            .where(
                sa.or_(
                    model.PostTypedRelation.from_post_id == post_id,
                    model.PostTypedRelation.to_post_id == post_id,
                )
            )
            .execution_options(**{visibility.ALL_POSTS: True})
        )
        or 0
    )
    if card_rel_count >= 1000:
        return

    need_avatar: model.Post | None = None
    avatar_id = data.get("avatar")
    if (
        isinstance(avatar_id, int)
        and 0 < avatar_id <= 2**31 - 1
        and avatar_id != post_id
    ):
        has_avatar = (
            db.session.scalar(
                sa.select(model.PostTypedRelation.typed_relation_id)
                .where(
                    model.PostTypedRelation.from_post_id == avatar_id,
                    model.PostTypedRelation.to_post_id == post_id,
                    model.PostTypedRelation.type == "avatar-of",
                )
                .execution_options(**{visibility.ALL_POSTS: True})
            )
            is not None
        )
        if not has_avatar:
            avatar_post = posts.try_get_post_by_id(avatar_id)
            if avatar_post is not None and avatar_post.kind == "media":
                need_avatar = avatar_post

    to_embed: list[model.Post] = []
    candidates = [i for i in current_refs if i != post_id]
    if candidates:
        already_related: set[int] = set()
        media_posts: dict[int, model.Post] = {}
        for batch in batched(candidates, 500, strict=False):
            already_related.update(
                db.session.scalars(
                    sa.select(model.PostTypedRelation.from_post_id)
                    .where(
                        model.PostTypedRelation.from_post_id.in_(batch),
                        model.PostTypedRelation.to_post_id == post_id,
                    )
                    .execution_options(**{visibility.ALL_POSTS: True})
                )
            )
            for media_post in db.session.scalars(
                sa.select(model.Post)
                .where(
                    model.Post.post_id.in_(batch),
                    model.Post.kind == "media",
                )
                .options(sa_orm.lazyload("*"))
            ):
                media_posts[media_post.post_id] = media_post
        if need_avatar is not None:
            already_related.add(need_avatar.post_id)
        seen_embed: set[int] = set()
        for ref_id in candidates:
            if ref_id in already_related or ref_id in seen_embed:
                continue
            media_post = media_posts.get(ref_id)
            if media_post is None:
                continue
            seen_embed.add(ref_id)
            to_embed.append(media_post)

    if need_avatar is None and not to_embed:
        return

    # Lock every post that will get a relation in one ordered query so two
    # concurrent saves naming overlapping pictures in opposite order cannot
    # deadlock inside relate_posts().
    lock_ids = sorted(
        {
            post_id,
            *([need_avatar.post_id] if need_avatar is not None else []),
            *(media_post.post_id for media_post in to_embed),
        }
    )
    db.session.execute(
        sa.select(model.Post.post_id)
        .where(model.Post.post_id.in_(lock_ids))
        .order_by(model.Post.post_id)
        .with_for_update(),
        execution_options={visibility.ALL_POSTS: True},
    ).all()

    if need_avatar is not None and card_rel_count < 1000:
        try:
            post_metadata.relate_posts(need_avatar, card_post, "avatar-of", None, actor)
            card_rel_count += 1
        except (
            post_metadata.InvalidTypedRelationError,
            post_metadata.TypedRelationAlreadyExistsError,
        ):
            pass

    for media_post in to_embed:
        if card_rel_count >= 1000:
            break
        try:
            post_metadata.relate_posts(
                media_post, card_post, "embedded-in", None, actor
            )
            card_rel_count += 1
        except (
            post_metadata.InvalidTypedRelationError,
            post_metadata.TypedRelationAlreadyExistsError,
        ):
            pass


def after_card(post_id: int, data: registry.Payload) -> None:
    summary = card_format.summary(data["spec"], data["card"])
    db.session.merge(
        Card(
            post_id=post_id,
            spec=data["spec"],
            name=summary["name"],
            creator=summary["creator"],
            greetings=summary["greetings"],
            data_hash=card_key(data["spec"], data["card"]),
            avatar_post_id=data.get("avatar"),
        )
    )
    db.session.execute(
        sa.delete(CardLorebook).where(CardLorebook.card_post_id == post_id)
    )
    db.session.add_all(
        [
            CardLorebook(card_post_id=post_id, lorebook_post_id=book_id, position=i)
            for i, book_id in enumerate(data["lorebooks"])
        ]
    )

    db.session.flush()
    _sync_relations(post_id, data)
    archiving.queue_automatic(post_id, data)


def after_lorebook(post_id: int, data: registry.Payload) -> None:
    book = data["book"]
    db.session.merge(
        Lorebook(
            post_id=post_id,
            name=card_format.as_text(book.get("name"))[:200],
            entries=len(card_format.lorebook_entries({"character_book": book})),
        )
    )


def split_card(
    spec: str, stored: registry.Payload
) -> tuple[registry.Payload, registry.Payload | None]:
    card = deepcopy(stored)
    fields = card_format.fields_of(spec, card)
    book = fields.pop("character_book", None)
    return (
        {"spec": spec, "card": card, "lorebooks": [], "avatar": None},
        {"spec": spec, "book": book}
        if spec != card_format.KIND_V1 and isinstance(book, dict) and book
        else None,
    )


def card_key(spec: str, card: registry.Payload) -> str:
    """Identity of validated, book-free card data, independent of its carrier."""
    return hashlib.sha256(
        documents.encode_content({"spec": spec, "card": card})
    ).hexdigest()


def find_card(key: str, exclude: int | None = None) -> int | None:
    query = sa.select(Card.post_id).where(Card.data_hash == key)
    if exclude is not None:
        query = query.where(Card.post_id != exclude)
    return db.session.scalar(
        query.order_by(Card.post_id)
        .limit(1)
        .execution_options(**{visibility.ALL_POSTS: True})
    )


def duplicate_of(
    post: model.Post, contents: Sequence[registry.ExtractedContent]
) -> int | None:
    if post.kind == "media":
        return None
    for content in contents:
        if content.kind not in card_format.KINDS:
            continue
        stored = card_format.stored(content.payload["card"])
        if stored is None:
            continue
        data, _book = split_card(content.kind, stored)
        data = validate_card(data)
        return find_card(card_key(data["spec"], data["card"]), post.post_id)
    return None
