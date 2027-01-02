"""The persistent URL map and viewer-filtered image resources."""

from collections.abc import Iterable, Sequence
from copy import deepcopy
from datetime import datetime
from hashlib import sha256
from itertools import batched

import sqlalchemy as sa
from sqlalchemy.orm import lazyload

from lithica import db, errors, model
from lithica.func import documents, posts, versions
from lithica.modules.cards import card, image_links
from lithica.modules.cards.model import ArchivedLink


def url_hash(url: str) -> str:
    return sha256(url.encode("utf-8")).hexdigest()


def current(post_id: int, urls: Iterable[str]) -> dict[str, ArchivedLink]:
    hashes = [url_hash(url) for url in urls]
    if not hashes:
        return {}
    rows = db.session.scalars(
        sa.select(ArchivedLink).where(
            ArchivedLink.card_post_id == post_id, ArchivedLink.url_hash.in_(hashes)
        )
    )
    return {row.url: row for row in rows}


def visible_posts(ids: Iterable[int]) -> dict[int, model.Post]:
    found: dict[int, model.Post] = {}
    valid = (id_ for id_ in dict.fromkeys(ids) if 0 < id_ <= 2**31 - 1)
    for batch in batched(valid, 500, strict=False):
        rows = db.session.scalars(
            sa.select(model.Post)
            .where(model.Post.post_id.in_(batch))
            .options(lazyload("*"))
        )
        found.update((post.post_id, post) for post in rows)
    return found


def _resource(post: model.Post | None) -> dict[str, object] | None:
    if post is None:
        return None
    return {
        "id": post.post_id,
        "mimeType": post.mime_type,
        "contentUrl": posts.get_post_content_url(post),
        "thumbnailUrl": posts.get_post_thumbnail_url(post),
    }


def original_urls(post_id: int, targets: Iterable[int]) -> dict[int, list[str]]:
    """The archived addresses the card has on record for these posts."""
    found: dict[int, list[str]] = {}
    for batch in batched(targets, 500, strict=False):
        for row in db.session.execute(
            sa.select(ArchivedLink.post_id, ArchivedLink.url).where(
                ArchivedLink.card_post_id == post_id,
                ArchivedLink.status == "archived",
                ArchivedLink.post_id.in_(batch),
            )
        ):
            found.setdefault(row.post_id, []).append(row.url)
    return found


def describe(
    post_id: int, found: tuple[list[str], list[int], int]
) -> dict[str, object]:
    """The card's record of the links that image_links collected."""
    urls, references, untracked = found
    rows = current(post_id, urls)
    visible = visible_posts(
        [
            *references,
            *(row.post_id for row in rows.values() if row.post_id is not None),
        ]
    )
    # A hidden post's addresses stay hidden with it.
    originals = original_urls(post_id, [id_ for id_ in references if id_ in visible])
    links: list[dict[str, object]] = []
    for url in urls:
        row = rows.get(url)
        links.append(
            {
                "url": url,
                "status": row.status if row else "new",
                "reason": row.reason if row else None,
                "attempts": row.attempts if row else 0,
                "lastAttemptTime": row.last_attempt_time if row else None,
                "post": _resource(visible.get(row.post_id))
                if row is not None and row.post_id is not None
                else None,
            }
        )
    return {
        "links": links,
        "references": [
            {
                "id": id_,
                "post": _resource(visible.get(id_)),
                "originalUrls": sorted(originals.get(id_, [])),
            }
            for id_ in references
        ],
        "untrackedLinks": untracked,
    }


def _visible_targets(post_id: int) -> dict[str, int]:
    """Every downloaded address of the card whose post the user can see."""
    archived = db.session.execute(
        sa.select(ArchivedLink.url, ArchivedLink.post_id).where(
            ArchivedLink.card_post_id == post_id,
            ArchivedLink.status == "archived",
            ArchivedLink.post_id.is_not(None),
        )
    ).all()
    visible = visible_posts(row.post_id for row in archived)
    return {row.url: row.post_id for row in archived if row.post_id in visible}


def verify_card(post: model.Post) -> None:
    if post.kind != "card" or documents.get(post).kind != "card":
        raise documents.DocumentNotFoundError("Card document not found.")


def read_texts(post: model.Post, texts: Sequence[str], swap: bool) -> dict[str, object]:
    """The links in texts that are not saved, by the card's record. Saves nothing."""
    verify_card(post)
    for text in texts:
        if (refused := card.refused_characters(text)) is not None:
            raise errors.ValidationError(f"Texts cannot contain {refused}.")
    targets = _visible_targets(post.post_id) if swap else {}
    swapped, replaced = (
        image_links.replace_texts(texts, targets) if targets else (list(texts), 0)
    )
    return {
        **describe(post.post_id, image_links.collect_texts(texts)),
        "texts": swapped,
        "replaced": replaced,
    }


def read_log(post: model.Post) -> list[dict[str, object]]:
    """The last download attempts of every address the card has on record."""
    verify_card(post)
    rows = db.session.scalars(
        sa.select(ArchivedLink)
        .where(ArchivedLink.card_post_id == post.post_id)
        .order_by(ArchivedLink.url)
    )
    return [
        {
            "url": row.url,
            "attempts": [
                {**attempt, "time": datetime.fromisoformat(attempt["time"])}
                for attempt in row.log
            ],
        }
        for row in rows
    ]


def replace_in_document(post: model.Post, version: int, user: model.User) -> int:
    document = documents.get(post, lock=True)
    db.session.refresh(post, ["kind"])
    if post.kind != "card" or document.kind != "card":
        raise documents.DocumentNotFoundError("Card document not found.")
    versions.verify_version(document, version)

    targets = _visible_targets(post.post_id)
    if not targets:
        return 0
    data = deepcopy(document.data)
    replaced = image_links.replace(data, targets)
    if replaced:
        documents.write(
            post,
            data,
            version,
            user if user.rank != model.User.RANK_ANONYMOUS else None,
            "Archived links replaced with Lithica references.",
        )
    return replaced
