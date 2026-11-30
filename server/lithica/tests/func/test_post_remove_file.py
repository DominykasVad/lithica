"""Engine removal of a document-backed post's file."""

from collections.abc import Callable
from pathlib import Path
from unittest.mock import patch

import pytest
import sqlalchemy as sa

from lithica import config, db, errors, model, registry
from lithica.app import create_app
from lithica.func import (
    documents,
    favorites,
    file_uploads,
    files,
    post_import,
    post_metadata,
    posts,
    scores,
    share_links,
    util,
)
from lithica.tests.api.http import assert_error, enabled_config, ok
from lithica.tests.conftest import ApiClient


def _identity(data: registry.Payload) -> registry.Payload:
    return data


def _extract_probe(_mime_type: str, _handle: object) -> list[registry.ExtractedContent]:
    return [registry.ExtractedContent("probe_content", {"read": True})]


@pytest.fixture(autouse=True)
def session(query_logger, postgresql_db):
    """Use actual PostgreSQL transaction isolation so snapshots diff committed rows."""
    db.session = postgresql_db.session
    postgresql_db.create_table(*model.Base.metadata.sorted_tables)
    try:
        yield postgresql_db.session
    finally:
        postgresql_db.reset_db()


def _make_site(
    config_injector: Callable[..., None],
    tmp_path: Path,
    user_factory: Callable[..., model.User],
    tag_category_factory: Callable[..., model.TagCategory],
    *,
    delete_source_files: bool = True,
) -> tuple[ApiClient, model.User]:
    config_injector(
        enabled_config(
            {
                "data_dir": str(tmp_path),
                "delete_source_files": delete_source_files,
                "modules": [],
            }
        )
    )
    registry.use(
        [
            registry.Module(
                name="probe",
                post_kinds=[
                    registry.PostKind("probe_doc", frozenset({"probe_content"}))
                ],
                document_kinds=[registry.DocumentKind("probe_doc", validate=_identity)],
                content_kinds=[registry.ContentKind("probe_content", 1)],
                extractors=[
                    registry.Extractor(frozenset({"image/png"}), _extract_probe)
                ],
                relation_types=[
                    registry.RelationType(
                        "linked-to",
                        frozenset({"media"}),
                        frozenset({"probe_doc"}),
                    )
                ],
            )
        ]
    )
    user = user_factory(rank=model.User.RANK_ADMINISTRATOR)
    db.session.add(tag_category_factory(name="default", default=True))
    db.session.add(user)
    db.session.commit()
    return ApiClient(create_app()), user


def _create_documented_post(
    user: model.User,
    content: bytes,
    thumbnail: bytes,
    *,
    other_media: bytes | None = None,
) -> tuple[model.Post, model.Post | None, str]:
    post, _ = posts.create_post(content, ["alpha", "beta"], user)
    posts.update_post_safety(post, "sketchy")
    posts.update_post_listed(post, False)
    posts.update_post_source(post, "https://example.invalid/source")
    posts.update_post_flags(post, ["loop"])
    posts.update_post_notes(
        post, [{"polygon": [[0, 0], [0, 1], [1, 1]], "text": "a note"}]
    )
    posts.update_post_thumbnail(post, thumbnail)
    db.session.flush()
    documents.create(post, "probe_doc", {"title": "v0"}, user, "initial")
    documents.write(post, {"title": "v1"}, 0, user, "edited")
    post_metadata.replace_external_ids(post, [("host.example", "ext-1")], user)
    favorites.set_favorite(post, user)
    scores.set_score(post, user, 1)
    link = share_links.create(post, user, "for testing", None)
    token = share_links.derive_token(link.salt)

    related: model.Post | None = None
    if other_media is not None:
        related, _ = posts.create_post(other_media, [], user, as_media=True)
        db.session.flush()
        post_metadata.create_typed_relation(
            related.post_id, post.post_id, "linked-to", "pic", user
        )

    db.session.commit()
    return post, related, token


def test_remove_file_state_snapshot_and_deferred_deletion(
    config_injector: Callable[..., None],
    tmp_path: Path,
    user_factory: Callable[..., model.User],
    tag_category_factory: Callable[..., model.TagCategory],
    read_asset: Callable[[str], bytes],
) -> None:
    _client, user = _make_site(
        config_injector, tmp_path, user_factory, tag_category_factory
    )
    content = read_asset("png.png")
    thumb = read_asset("jpeg.jpg")
    other = read_asset("gif.gif")
    post, related, share_token = _create_documented_post(
        user, content, thumb, other_media=other
    )
    assert related is not None

    content_path = posts.get_post_content_path(post)
    thumb_path = posts.get_post_thumbnail_path(post)
    backup_path = posts.get_post_thumbnail_backup_path(post)
    original_checksum = post.checksum
    assert original_checksum is not None
    assert files.has(content_path)
    assert files.has(thumb_path)
    assert files.has(backup_path)
    assert post.signature is not None
    assert (
        db.session.query(model.PostSignatureWord)
        .filter_by(post_id=post.post_id)
        .count()
        > 0
    )

    with patch("lithica.func.snapshots._post_to_webhooks"):
        posts.remove_file(post, user)

    # Deferred: files are still on disk before commit.
    assert files.has(content_path)
    assert files.has(thumb_path)
    assert files.has(backup_path)

    db.session.commit()

    # Files are removed after commit.
    assert not files.has(content_path)
    assert not files.has(thumb_path)
    assert not files.has(backup_path)

    db.session.refresh(post)
    # Every file field is null and flags empty; check constraint holds.
    assert post.type is None
    assert post.mime_type is None
    assert post.checksum is None
    assert post.checksum_md5 is None
    assert post.file_size is None
    assert post.canvas_width is None
    assert post.canvas_height is None
    assert post.flags == []
    assert not posts.has_file(post)

    # Checksum retired with reason "deleted".
    retired = db.session.get(model.PostRetiredChecksum, original_checksum)
    assert retired is not None
    assert retired.post_id == post.post_id
    assert retired.reason == "deleted"

    # Signature (and its words), notes, and share links are gone.
    assert post.signature is None
    assert (
        db.session.query(model.PostSignature).filter_by(post_id=post.post_id).count()
        == 0
    )
    assert (
        db.session.query(model.PostSignatureWord)
        .filter_by(post_id=post.post_id)
        .count()
        == 0
    )
    assert post.notes == []
    assert db.session.query(model.PostNote).filter_by(post_id=post.post_id).count() == 0
    assert (
        db.session.query(model.ShareLink).filter_by(post_id=post.post_id).count() == 0
    )
    with pytest.raises(errors.NotFoundError):
        share_links.delivery(share_token)

    # Kept: post, kind, document + all versions, post_content, typed relations,
    # external IDs, tags, safety, listed, source, favourites and scores.
    assert post.kind == "probe_doc"
    doc = documents.get(post)
    assert doc.version == 1
    assert doc.data == {"title": "v1"}
    assert (
        db.session.query(model.PostDocumentVersion)
        .filter_by(post_id=post.post_id)
        .count()
        == 2
    )
    assert [row.kind for row in post.contents] == ["probe_content"]
    assert (
        db.session.query(model.PostTypedRelation)
        .filter_by(from_post_id=related.post_id, to_post_id=post.post_id)
        .count()
        == 1
    )
    assert [(e.host, e.external_id) for e in post.external_ids] == [
        ("host.example", "ext-1")
    ]
    assert sorted(t.first_name for t in post.tags) == ["alpha", "beta"]
    assert post.safety == model.Post.SAFETY_SKETCHY
    assert post.listed is False
    assert post.source == "https://example.invalid/source"
    assert post.favorite_count == 1
    assert post.score == 1

    # Version bumped, last_edit_time set, and post snapshot written.
    assert post.version == 2
    assert post.last_edit_time is not None
    snapshot = (
        db.session.query(model.Snapshot)
        .filter_by(
            resource_type="post",
            resource_pkey=post.post_id,
            operation=model.Snapshot.OPERATION_MODIFIED,
        )
        .order_by(model.Snapshot.snapshot_id.desc())
        .first()
    )
    assert snapshot is not None
    assert snapshot.user_id == user.user_id
    assert snapshot.data["value"]["checksum"] == {
        "type": "primitive change",
        "old-value": original_checksum,
        "new-value": None,
    }
    assert snapshot.data["value"]["flags"]["removed"] == ["loop"]
    assert len(snapshot.data["value"]["notes"]["removed"]) == 1


def test_remove_file_rollback_and_delete_source_files_off(
    config_injector: Callable[..., None],
    tmp_path: Path,
    user_factory: Callable[..., model.User],
    tag_category_factory: Callable[..., model.TagCategory],
    read_asset: Callable[[str], bytes],
) -> None:
    _client, user = _make_site(
        config_injector,
        tmp_path,
        user_factory,
        tag_category_factory,
        delete_source_files=True,
    )
    content = read_asset("png.png")
    thumb = read_asset("jpeg.jpg")
    post, _, _ = _create_documented_post(user, content, thumb)
    paths = (
        posts.get_post_content_path(post),
        posts.get_post_thumbnail_path(post),
        posts.get_post_thumbnail_backup_path(post),
    )

    # Top-level rollback keeps files and DB state intact.
    with patch("lithica.func.snapshots._post_to_webhooks"):
        posts.remove_file(post, user)
    db.session.rollback()
    for path in paths:
        assert files.has(path)
    db.session.refresh(post)
    assert posts.has_file(post)
    assert post.version == 1
    assert db.session.query(model.PostRetiredChecksum).count() == 0

    # With delete_source_files off, commit drops DB links but keeps files on disk.
    config.config["delete_source_files"] = False
    with patch("lithica.func.snapshots._post_to_webhooks"):
        posts.remove_file(post, user)
    db.session.commit()
    for path in paths:
        assert files.has(path)
    db.session.refresh(post)
    assert not posts.has_file(post)


def test_remove_file_refuses_without_document_and_fileless(
    config_injector: Callable[..., None],
    tmp_path: Path,
    user_factory: Callable[..., model.User],
    tag_category_factory: Callable[..., model.TagCategory],
    read_asset: Callable[[str], bytes],
) -> None:
    _client, user = _make_site(
        config_injector, tmp_path, user_factory, tag_category_factory
    )
    media, _ = posts.create_post(read_asset("jpeg.jpg"), [], user)
    db.session.commit()
    media_path = posts.get_post_content_path(media)
    with pytest.raises(
        errors.ValidationError, match="Only posts with a document can lose their file."
    ):
        posts.remove_file(media, user)
    assert files.has(media_path)
    assert posts.has_file(media)
    assert media.version == 1

    # File-less post with a document is refused with require_file's error.
    documented, _, _ = _create_documented_post(
        user, read_asset("png.png"), read_asset("jpeg.jpg")
    )
    with patch("lithica.func.snapshots._post_to_webhooks"):
        posts.remove_file(documented, user)
    db.session.commit()
    with pytest.raises(errors.ValidationError, match="This post has no file."):
        posts.remove_file(documented, user)


def test_remove_file_retired_checksum_blocks_all_doors(
    config_injector: Callable[..., None],
    tmp_path: Path,
    user_factory: Callable[..., model.User],
    tag_category_factory: Callable[..., model.TagCategory],
    read_asset: Callable[[str], bytes],
) -> None:
    client, user = _make_site(
        config_injector, tmp_path, user_factory, tag_category_factory
    )
    content = read_asset("png.png")
    post, _, _ = _create_documented_post(user, content, read_asset("jpeg.jpg"))
    checksum = util.get_sha1(content)
    with patch("lithica.func.snapshots._post_to_webhooks"):
        posts.remove_file(post, user)
    db.session.commit()

    retired = db.session.get(model.PostRetiredChecksum, checksum)
    assert retired is not None and retired.reason == "deleted"

    # 1. Multipart upload
    body = assert_error(
        client.post(
            "/posts", user=user, body={"safety": "safe"}, files={"content": content}
        ),
        posts.PostAlreadyUploadedError,
    )
    assert body["otherPostId"] == post.post_id

    # 2. contentToken upload
    token = file_uploads.save(content)
    body = assert_error(
        client.post(
            "/posts",
            user=user,
            body={"safety": "safe", "contentToken": token},
        ),
        posts.PostAlreadyUploadedError,
    )
    assert body["otherPostId"] == post.post_id

    # 3. contentUrl upload
    with patch("lithica.func.net.download", return_value=content):
        body = assert_error(
            client.post(
                "/posts",
                user=user,
                body={
                    "safety": "safe",
                    "contentUrl": "https://example.invalid/reupload.png",
                },
            ),
            posts.PostAlreadyUploadedError,
        )
    assert body["otherPostId"] == post.post_id

    # 4. Import (both dry run and real)
    folder = tmp_path / "import"
    folder.mkdir()
    (folder / "again.png").write_bytes(content)
    for dry_run in (True, False):
        result = post_import.import_folder(
            str(folder), user.name, "safe", [], dry_run=dry_run
        )
        assert result.count(post_import.SKIPPED) == 1
        assert str(post.post_id) in result.outcomes[0].detail

    # 5. Reverse search exact match
    answer = ok(
        client.post(
            "/posts/reverse-search",
            user=user,
            query={"fields": "id"},
            files={"content": content},
        )
    )
    assert answer["exactPost"] == {"id": post.post_id}
    assert answer["similarPosts"] == []

    # Only the original post exists.
    assert db.session.scalar(sa.select(sa.func.count(model.Post.post_id))) == 1
