"""Save edits to existing card and lorebook documents."""

from copy import deepcopy
from typing import cast

import sqlalchemy as sa

from lithica import db, errors, model, registry
from lithica.func import documents, posts, snapshots, tags, util, versions
from lithica.modules.cards import card as card_format
from lithica.modules.cards import replacement

_MISSING = object()
_CREATOR_CATEGORY = "creator"


class LorebookNotFoundError(errors.NotFoundError):
    pass


def _check_string(value: str, what: str, *, allow_data_uri: bool = False) -> None:
    if "\x00" in value:
        raise errors.ValidationError(f"{what} cannot contain NUL characters.")
    if any(0xD800 <= ord(c) <= 0xDFFF for c in value):
        raise errors.ValidationError(f"{what} cannot contain lone surrogates.")
    if not allow_data_uri and card_format.has_data_uri(value):
        raise errors.ValidationError(
            f"{what} cannot contain embedded base64 data URIs."
        )


def check_storable(value: object, what: str) -> None:
    """Refuse anything that stored() would alter rather than cutting silently."""

    def walk(node: object) -> None:
        if isinstance(node, str):
            _check_string(node, what)
        elif isinstance(node, list):
            for item in cast(list[object], node):
                walk(item)
        elif isinstance(node, dict):
            for key, item in cast(dict[object, object], node).items():
                if isinstance(key, str):
                    _check_string(key, what, allow_data_uri=True)
                walk(item)

    try:
        walk(value)
    except RecursionError:
        raise errors.ValidationError(f"{what} is nested too deeply.") from None
    if card_format.stored(value) != value:
        raise errors.ValidationError(
            f"{what} contains data that cannot be stored as sent."
        )


def check_note(note: str | None) -> None:
    if note is None:
        return
    _check_string(note, "Notes", allow_data_uri=True)
    if len(note) > 256:
        raise errors.ValidationError("A document note may have at most 256 characters.")


def _sync_creator_tag(
    post: model.Post,
    old_creator: str,
    new_creator: str,
    actor: model.User | None,
) -> None:
    if old_creator == new_creator:
        return
    old_tag = (
        next(
            (
                tag
                for tag in post.tags
                if any(name.name.lower() == old_creator for name in tag.names)
            ),
            None,
        )
        if old_creator
        else None
    )
    new_valid = bool(new_creator) and tags.is_valid_name(new_creator)
    new_on_post = (
        next(
            (
                tag
                for tag in post.tags
                if any(name.name.lower() == new_creator for name in tag.names)
            ),
            None,
        )
        if new_valid
        else None
    )
    if old_tag is not None and new_on_post is old_tag:
        return
    tags_changed = False
    if old_tag is not None and old_tag.category.name == _CREATOR_CATEGORY:
        post.tags.remove(old_tag)
        tags_changed = True
    new_tags: list[model.Tag] = []
    if new_valid and new_on_post is None:
        before_count = len(post.tags)
        new_tags = posts.update_post_auto_tags(
            post, wanted=[(_CREATOR_CATEGORY, new_creator)]
        )
        if len(post.tags) != before_count:
            tags_changed = True
    if tags_changed:
        versions.bump_version(post)
        post.last_edit_time = util.utcnow()
        snapshots.modify(post, actor)
        db.session.flush()
        for tag in new_tags:
            snapshots.create(tag, actor)


def update_card(
    post: model.Post,
    based_on: int,
    user: model.User,
    *,
    card: registry.Payload | None,
    has_card: bool,
    lorebooks: list[int] | None,
    has_lorebooks: bool,
    avatar: int | None,
    has_avatar: bool,
    keep_old_avatar: bool,
    note: str,
) -> tuple[int, bool]:
    check_note(note)
    if post.kind != "card":
        raise replacement.CardNotFoundError(
            "Post %d has no character card." % post.post_id
        )
    try:
        document = documents.get(post, lock=True)
    except documents.DocumentNotFoundError:
        raise replacement.CardNotFoundError(
            "Post %d has no character card." % post.post_id
        ) from None
    db.session.refresh(post, ["kind", "tags", "version"])
    if post.kind != "card" or document.kind != "card":
        raise replacement.CardNotFoundError(
            "Post %d has no character card." % post.post_id
        )
    versions.verify_version(document, based_on)

    new_data = deepcopy(document.data)

    if has_card:
        assert card is not None
        check_storable(card, "Card")
        spec = card_format.kind_of(card)
        if spec is None:
            raise errors.ValidationError("Invalid character card.")
        new_fields = card_format.fields_of(spec, card)
        if not card_format.as_text(new_fields.get("name")).strip():
            raise errors.ValidationError("Card name cannot be empty.")
        if "character_book" in new_fields:
            raise errors.ValidationError(
                "Card documents link their lorebooks separately."
            )
        current_fields = card_format.fields_of(
            document.data["spec"], document.data["card"]
        )
        if new_fields.get("assets", _MISSING) != current_fields.get("assets", _MISSING):
            raise errors.ValidationError("Card assets cannot be changed.")
        new_data["spec"] = spec
        new_data["card"] = card

    if has_lorebooks:
        assert lorebooks is not None
        if len(lorebooks) > 100:
            raise errors.ValidationError("A card may link at most 100 lorebooks.")
        if len(set(lorebooks)) != len(lorebooks):
            raise errors.ValidationError("Lorebooks must be distinct.")
        already_linked = set(document.data["lorebooks"])
        to_check = [i for i in lorebooks if i not in already_linked]
        if to_check:
            if any(not (0 < i <= 2**31 - 1) for i in to_check):
                raise errors.ValidationError(
                    "Lorebooks must name visible lorebook posts."
                )
            visible = set(
                db.session.scalars(
                    sa.select(model.Post.post_id).where(
                        model.Post.post_id.in_(to_check),
                        model.Post.kind == "lorebook",
                    )
                )
            )
            if set(to_check) != visible:
                raise errors.ValidationError(
                    "Lorebooks must name visible lorebook posts."
                )
        new_data["lorebooks"] = list(lorebooks)

    if has_avatar:
        if avatar is not None:
            if not (0 < avatar <= 2**31 - 1):
                raise errors.ValidationError(
                    "Avatar must name a visible media post with a file."
                )
            avatar_post = posts.try_get_post_by_id(avatar)
            if (
                avatar_post is None
                or avatar_post.kind != "media"
                or not posts.has_file(avatar_post)
            ):
                raise errors.ValidationError(
                    "Avatar must name a visible media post with a file."
                )
        new_data["avatar"] = avatar

    old_avatar = document.data.get("avatar")
    if (
        has_avatar
        and isinstance(old_avatar, int)
        and old_avatar != new_data["avatar"]
        and not keep_old_avatar
    ):
        db.session.execute(
            sa.delete(model.PostTypedRelation).where(
                model.PostTypedRelation.from_post_id == old_avatar,
                model.PostTypedRelation.to_post_id == post.post_id,
                model.PostTypedRelation.type == "avatar-of",
            )
        )
        db.session.flush()

    old_creator = card_format.creator_tag(document.data["spec"], document.data["card"])
    new_creator = card_format.creator_tag(new_data["spec"], new_data["card"])
    before = document.version
    actor = None if user.rank == model.User.RANK_ANONYMOUS else user
    documents.write(post, new_data, based_on, actor, note)
    if has_card and document.version != before:
        _sync_creator_tag(post, old_creator, new_creator, actor)
    return document.version, document.version != before


def update_lorebook(
    post: model.Post,
    based_on: int,
    user: model.User,
    *,
    book: registry.Payload,
    note: str,
) -> tuple[int, bool]:
    check_note(note)
    if post.kind != "lorebook":
        raise LorebookNotFoundError("Lorebook not found.")
    try:
        document = documents.get(post, lock=True)
    except documents.DocumentNotFoundError:
        raise LorebookNotFoundError("Lorebook not found.") from None
    db.session.refresh(post, ["kind"])
    if post.kind != "lorebook" or document.kind != "lorebook":
        raise LorebookNotFoundError("Lorebook not found.")
    versions.verify_version(document, based_on)
    check_storable(book, "Lorebook")
    new_data = {"spec": document.data["spec"], "book": book}
    before = document.version
    actor = None if user.rank == model.User.RANK_ANONYMOUS else user
    documents.write(post, new_data, based_on, actor, note)
    return document.version, document.version != before
