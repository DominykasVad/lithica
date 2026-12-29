"""Fetch and relate the current card's external images in bounded batches."""

import json
import logging
from collections import Counter
from collections.abc import Iterable, Iterator
from contextlib import ExitStack
from dataclasses import dataclass, field
from datetime import datetime
from typing import Any

import sqlalchemy as sa
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import lazyload

from lithica import db, errors, model, registry
from lithica.func import (
    auth,
    documents,
    jobs,
    mime,
    net,
    post_metadata,
    posts,
    site_settings,
    util,
    visibility,
)
from lithica.func.content import Content
from lithica.modules.cards import archived_links, card, image_links, media
from lithica.modules.cards.model import ArchivedLink, ArchiveReason, Card

logger = logging.getLogger(__name__)

JOB = "cards-archive"
BATCH_SIZE = 10
LOGGED_ATTEMPTS = 5
MAX_SIZE = 32 * 1024 * 1024
LEASE_SECONDS = BATCH_SIZE * net.DOWNLOAD_TOTAL_TIMEOUT + 600
_MAX_LOG_REASONS: tuple[ArchiveReason, ...] = (
    "failed",
    "too-large",
    "not-media",
    "unavailable",
)


class ArchiveJobError(RuntimeError):
    """A sanitized failure for the engine's job log and admin job history."""


def _locked_card(post_id: int) -> Card | None:
    # Use the same post-then-projection lock order as the document write hook
    # and the file image worker. A card can disappear while a job is queued.
    locked = db.session.scalar(
        sa.select(model.Post.post_id)
        .where(model.Post.post_id == post_id)
        .with_for_update()
        .execution_options(**{visibility.ALL_POSTS: True})
    )
    if locked is None:
        return None
    return db.session.scalar(
        sa.select(Card)
        .where(Card.post_id == post_id)
        .with_for_update()
        .execution_options(populate_existing=True)
    )


def _active_jobs(post_id: int, *, whole_card: bool = False) -> int:
    """The card's queued and running jobs, or only those for all of its links."""
    query = (
        sa.select(sa.func.count())
        .select_from(model.Job)
        .where(
            model.Job.type == JOB,
            model.Job.status.in_(("queued", "running")),
            model.Job.payload["postId"].as_integer() == post_id,
        )
    )
    if whole_card:
        query = query.where(model.Job.payload["urls"].as_string().is_(None))
    return db.session.scalar(query) or 0


def is_queued(row: Card) -> bool:
    # A job that failed for good leaves the mark behind.
    return row.archive_queued and _active_jobs(row.post_id) > 0


def _enqueue(
    post: model.Post,
    row: Card,
    retry_failed: bool,
    actor: model.User | None = None,
) -> None:
    row.archive_queued = True
    jobs.enqueue(
        JOB,
        {
            "postId": post.post_id,
            "checksum": post.checksum,
            "retryBefore": util.utcnow().isoformat() if retry_failed else None,
        },
        actor,
    )


def _batches(payload: registry.Payload, urls: Iterable[str]) -> Iterator[list[str]]:
    """Split the addresses so that each batch fits in the payload of one job."""
    batch: list[str] = []
    for url in urls:
        encoded = json.dumps({**payload, "urls": [*batch, url]})
        if batch and (len(batch) == BATCH_SIZE or len(encoded) > jobs.MAX_PAYLOAD_SIZE):
            yield batch
            batch = []
        batch.append(url)
    if batch:
        yield batch


def _enqueue_chosen(
    post: model.Post,
    row: Card,
    data: registry.Payload,
    urls: list[str],
    retry_failed: bool,
    actor: model.User,
) -> None:
    for url in urls:
        if not image_links.is_external(url) or card.refused_characters(url):
            raise errors.ValidationError(
                "Only the http and https addresses of image links, of at most "
                f"{image_links.MAX_URL_LENGTH} characters, can be downloaded."
            )
    # Without this, the route would fetch any address for someone who may
    # not put it into the card.
    if not set(urls).issubset(image_links.all_urls(data)):
        auth.verify_privilege(actor, "posts:edit:document")
    payload: registry.Payload = {
        "postId": post.post_id,
        "retryBefore": util.utcnow().isoformat() if retry_failed else None,
    }
    row.archive_queued = True
    for batch in _batches(payload, dict.fromkeys(urls)):
        jobs.enqueue(JOB, {**payload, "urls": batch}, actor)


def queue(
    post: model.Post,
    retry_failed: bool,
    actor: model.User,
    urls: list[str] | None = None,
) -> bool:
    """Queue all links of the saved card, or only these addresses, saved or not."""
    document = documents.get(post, lock=True)
    row = _locked_card(post.post_id)
    db.session.refresh(post, ["kind", "checksum"])
    if post.kind != "card" or document.kind != "card" or row is None:
        raise documents.DocumentNotFoundError("Card document not found.")
    if urls is not None:
        _enqueue_chosen(post, row, document.data, urls, retry_failed, actor)
        return True
    # Recover from an exhausted engine job retry when the user asks again.
    if row.archive_queued and _active_jobs(post.post_id, whole_card=True):
        return False
    _enqueue(post, row, retry_failed, actor)
    return True


def _matches(post: model.Post, data: registry.Payload) -> bool:
    creator = card.as_text(card.fields_of(data["spec"], data["card"]).get("creator"))
    names = site_settings.get("cards.archive_creators")
    tags = {name.strip().casefold() for name in site_settings.get("cards.archive_tags")}
    creators = {name.strip().casefold() for name in names if name.strip()}
    return creator.strip().casefold() in creators or any(
        name.name.casefold() in tags for tag in post.tags for name in tag.names
    )


def queue_automatic(post_id: int, data: registry.Payload) -> None:
    if site_settings.get("cards.archive_mode") != "automatic":
        return
    post = posts.try_get_post_by_id(post_id)
    if post is None or post.kind != "card" or not _matches(post, data):
        return
    row = _locked_card(post_id)
    if row is not None and not (
        row.archive_queued and _active_jobs(post_id, whole_card=True)
    ):
        _enqueue(post, row, False)


def _existing(url: str) -> model.Post | None:
    return db.session.scalar(
        sa.select(model.Post)
        .join(ArchivedLink, ArchivedLink.post_id == model.Post.post_id)
        .where(
            ArchivedLink.url_hash == archived_links.url_hash(url),
            ArchivedLink.url == url,
            ArchivedLink.status == "archived",
            model.Post.kind == "media",
            model.Post.checksum.is_not(None),
        )
        .order_by(model.Post.post_id)
        .options(lazyload("*"))
        .limit(1)
    )


@dataclass(frozen=True)
class _Prepared:
    """A download, or without a result the expectation that none is needed."""

    result: Content | ArchiveReason | None = None
    steps: net.DownloadSteps = field(default_factory=net.DownloadSteps)


@dataclass(frozen=True)
class _Outcome:
    post_id: int | None
    reason: ArchiveReason | None
    # another card's copy was taken
    copied: bool = False
    # no new post was made
    reused: bool = False


def _download(url: str, cleanup: ExitStack) -> _Prepared:
    steps = net.DownloadSteps()
    try:
        content = net.download(url, max_size=MAX_SIZE, log_failures=False, steps=steps)
    except net.DownloadTooLargeError:
        return _Prepared("too-large", steps)
    except (net.DownloadError, net.InvalidDownloadUrlError, ValueError):
        return _Prepared("failed", steps)
    cleanup.callback(content.delete)
    mime_type = mime.get_mime_type(content)
    if not mime.is_image(mime_type) and not mime.is_video(mime_type):
        steps.add("content", "not-media")
        return _Prepared("not-media", steps)
    steps.add("content")
    return _Prepared(content, steps)


def _archive_one(
    post: model.Post, url: str, download: Content | ArchiveReason | None
) -> _Outcome | None:
    picture = _existing(url)
    if picture is not None:
        media.relate(picture, post, "archived-from", None, post.user)
        return _Outcome(picture.post_id, None, copied=True, reused=True)

    if not isinstance(download, Content):
        # If the reusable post disappeared, leave the URL due for another batch.
        return _Outcome(None, download) if download is not None else None
    picture, created = media.obtain(download, post, post.user, from_file=True)
    if picture is None:
        return _Outcome(None, "unavailable")
    if created and not util.value_exceeds_column_size(url, model.Post.source):
        posts.update_post_source(picture, url)
    media.relate(picture, post, "archived-from", None, post.user, created=created)
    if created:
        media.release([picture])
        db.session.flush()
    return _Outcome(picture.post_id, None, reused=not created)


def _log_entry(
    prepared: _Prepared, outcome: _Outcome, time: datetime
) -> dict[str, Any]:
    steps = prepared.steps.get()
    reason = outcome.reason
    if prepared.steps.touched_private:
        # What a private address answered is not for the log.
        reason = "failed" if reason is not None else None
    elif outcome.post_id is not None or not isinstance(prepared.result, str):
        # Without a time: the picture waited for the rest of its batch.
        steps.append(net.DownloadStep("saving", reason or "ok", None, None))
    return {
        "time": time.isoformat(),
        "downloader": "reused" if outcome.copied else "direct",
        "reason": reason,
        "steps": [
            {
                "name": step.name,
                "result": step.result,
                "httpStatus": step.http_status,
                "milliseconds": step.milliseconds,
            }
            for step in steps
        ],
    }


def _record(
    card_post_id: int,
    url: str,
    previous: ArchivedLink | None,
    prepared: _Prepared,
    outcome: _Outcome,
) -> None:
    row = previous
    if row is None:
        row = ArchivedLink(
            card_post_id=card_post_id,
            url_hash=archived_links.url_hash(url),
            url=url,
            attempts=0,
            log=[],
        )
        db.session.add(row)
    row.post_id = outcome.post_id
    row.status = "archived" if outcome.post_id is not None else "failed"
    row.reason = outcome.reason
    row.attempts += 1
    row.last_attempt_time = util.utcnow()
    entry = _log_entry(prepared, outcome, row.last_attempt_time)
    row.log = [entry, *row.log][:LOGGED_ATTEMPTS]
    db.session.flush()


def _attempt(
    post: model.Post, url: str, prepared: _Prepared, previous: ArchivedLink | None
) -> _Outcome | None:
    try:
        with db.session.begin_nested():
            outcome = _archive_one(post, url, prepared.result)
            if outcome is None:
                return None
            _record(post.post_id, url, previous, prepared, outcome)
        return outcome
    except posts.InvalidPostContentError:
        failure: ArchiveReason = "not-media"
    except (
        posts.PostAlreadyUploadedError,
        posts.PostNotFoundError,
        post_metadata.InvalidTypedRelationError,
    ):
        failure = "unavailable"
    except IntegrityError:
        if previous is None and url in archived_links.current(post.post_id, [url]):
            return None  # Another writer already recorded the URL.
        failure = "unavailable"
    # The failed attempt's savepoint has rolled back any media or relation.
    outcome = _Outcome(None, failure, copied=prepared.result is None)
    with db.session.begin_nested():
        _record(post.post_id, url, previous, prepared, outcome)
    return outcome


def _due(
    urls: list[str], rows: dict[str, ArchivedLink], cutoff: datetime | None
) -> list[str]:
    return [
        url
        for url in urls
        if (existing := rows.get(url)) is None
        or (
            cutoff is not None
            and existing.status == "failed"
            and existing.last_attempt_time < cutoff
        )
    ]


def _wanted(
    payload: registry.Payload,
    post: model.Post | None,
    document: model.PostDocument | None,
) -> tuple[list[str], int] | None:
    """The job's addresses and how many more the card has; None if it is stale."""
    if (
        post is None
        or post.kind != "card"
        or document is None
        or document.kind != "card"
    ):
        return None
    if "urls" in payload:
        return payload["urls"], 0
    if post.checksum != payload.get("checksum"):
        return None
    urls, _, extra = image_links.collect(document.data)
    return urls, extra


def _finish_batch(
    payload: registry.Payload,
    post_id: int,
    cutoff: datetime | None,
    prepared: dict[str, _Prepared],
) -> None:
    row = _locked_card(post_id)
    if row is None:
        return
    # The unlocked read may have loaded any of these rows before an edit.
    db.session.expire_all()
    post = posts.try_get_post_by_id(post_id)
    document = db.session.get(model.PostDocument, post_id)
    wanted = _wanted(payload, post, document)
    if post is not None and wanted is not None:
        _record_batch(payload, post, wanted, cutoff, prepared)
    elif (
        post is not None
        and post.kind == "card"
        and document is not None
        and document.kind == "card"
        # Replacement could have occurred while the old job was queued.
        and site_settings.get("cards.archive_mode") == "automatic"
        and _matches(post, document.data)
    ):
        _enqueue(post, row, False)
    db.session.flush()
    # This job counts as running until its transaction ends.
    row.archive_queued = _active_jobs(post_id) > 1


def _record_batch(
    payload: registry.Payload,
    post: model.Post,
    wanted: tuple[list[str], int],
    cutoff: datetime | None,
    prepared: dict[str, _Prepared],
) -> None:
    post_id = post.post_id
    urls, extra = wanted
    with visibility.as_viewer(post.user):
        if visibility.hides_nsfw():
            visibility.hiding_tag_ids(refresh=True)
        rows = archived_links.current(post_id, urls)
        reused = 0
        archived = 0
        failures: Counter[ArchiveReason] = Counter()
        for url in _due(urls, rows, cutoff):
            if url not in prepared:
                continue
            result = _attempt(post, url, prepared[url], rows.get(url))
            if result is None:
                continue
            if result.reason is None:
                archived += 1
                reused += int(result.reused)
            else:
                failures[result.reason] += 1
        if _due(urls, archived_links.current(post_id, urls), cutoff):
            jobs.enqueue(JOB, payload)
        logger.info(
            "Card image archive: found=%d archived=%d reused=%d "
            "failed=%d too-large=%d not-media=%d unavailable=%d",
            len(urls) + extra,
            archived,
            reused,
            *(failures[reason] for reason in _MAX_LOG_REASONS),
        )


def _run(payload: registry.Payload) -> None:
    post_id = int(payload["postId"])
    if db.session.get(Card, post_id) is None:
        return
    post = posts.try_get_post_by_id(post_id)
    document = db.session.get(model.PostDocument, post_id)
    retry_before = payload.get("retryBefore")
    cutoff = datetime.fromisoformat(retry_before) if retry_before else None
    with ExitStack() as cleanup:
        prepared: dict[str, _Prepared] = {}
        wanted = _wanted(payload, post, document)
        if post is not None and wanted is not None:
            urls, _ = wanted
            due = _due(urls, archived_links.current(post_id, urls), cutoff)
            with visibility.as_viewer(post.user):
                for url in due[:BATCH_SIZE]:
                    prepared[url] = (
                        _Prepared() if _existing(url) else _download(url, cleanup)
                    )
        _finish_batch(payload, post_id, cutoff, prepared)


def run(payload: registry.Payload) -> None:
    try:
        _run(payload)
    except Exception:
        # The engine persists the job error message. SQL and HTTP exceptions
        # may contain URLs, so let the engine retry with a fixed message.
        raise ArchiveJobError("Card image archive could not complete.") from None
