import io
import os
import random
from datetime import datetime
from unittest.mock import patch

import pytest
from PIL import Image as PILImage

from lithica import config, db, errors, model
from lithica.func import (
    comments,
    files,
    image_hash,
    images,
    posts,
    tags,
    users,
    util,
)
from lithica.tests.api.http import enabled_config


@pytest.mark.parametrize(
    "input_mime_type,expected_url",
    [
        ("image/jpeg", "http://example.com/posts/1_244c8840887984c4.jpg"),
        ("image/gif", "http://example.com/posts/1_244c8840887984c4.gif"),
        ("totally/unknown", "http://example.com/posts/1_244c8840887984c4.dat"),
    ],
)
def test_get_post_url(input_mime_type, expected_url, config_injector):
    config_injector(
        enabled_config({"data_url": "http://example.com/", "secret": "test"})
    )
    post = model.Post()
    post.post_id = 1
    post.mime_type = input_mime_type
    assert posts.get_post_content_url(post) == expected_url


@pytest.mark.parametrize("input_mime_type", ["image/jpeg", "image/gif"])
def test_get_post_thumbnail_url(input_mime_type, config_injector):
    config_injector(
        enabled_config({"data_url": "http://example.com/", "secret": "test"})
    )
    post = model.Post()
    post.post_id = 1
    post.mime_type = input_mime_type
    assert (
        posts.get_post_thumbnail_url(post)
        == "http://example.com/generated-thumbnails/1_244c8840887984c4.jpg"
    )


@pytest.mark.parametrize(
    "input_mime_type,expected_path",
    [
        ("image/jpeg", "posts/1_244c8840887984c4.jpg"),
        ("image/gif", "posts/1_244c8840887984c4.gif"),
        ("totally/unknown", "posts/1_244c8840887984c4.dat"),
    ],
)
def test_get_post_content_path(input_mime_type, expected_path, config_injector):
    config_injector(enabled_config({"secret": "test"}))
    post = model.Post()
    post.post_id = 1
    post.mime_type = input_mime_type
    assert posts.get_post_content_path(post) == expected_path


@pytest.mark.parametrize("input_mime_type", ["image/jpeg", "image/gif"])
def test_get_post_thumbnail_path(input_mime_type, config_injector):
    config_injector(enabled_config({"secret": "test"}))
    post = model.Post()
    post.post_id = 1
    post.mime_type = input_mime_type
    assert (
        posts.get_post_thumbnail_path(post)
        == "generated-thumbnails/1_244c8840887984c4.jpg"
    )


@pytest.mark.parametrize("input_mime_type", ["image/jpeg", "image/gif"])
def test_get_post_thumbnail_backup_path(input_mime_type, config_injector):
    config_injector(enabled_config({"secret": "test"}))
    post = model.Post()
    post.post_id = 1
    post.mime_type = input_mime_type
    assert (
        posts.get_post_thumbnail_backup_path(post)
        == "posts/custom-thumbnails/1_244c8840887984c4.dat"
    )


def test_serialize_note():
    note = model.PostNote()
    note.polygon = [[0, 1], [1, 1], [1, 0], [0, 0]]
    note.text = "..."
    assert posts.serialize_note(note) == {
        "polygon": [[0, 1], [1, 1], [1, 0], [0, 0]],
        "text": "...",
    }


def test_serialize_post_when_empty():
    assert posts.serialize_post(None, None) is None  # pyright: ignore[reportArgumentType] - no user needed


def test_serialize_post(
    user_factory,
    comment_factory,
    tag_factory,
    tag_category_factory,
    pool_factory,
    pool_category_factory,
    config_injector,
):
    config_injector(
        enabled_config({"data_url": "http://example.com/", "secret": "test"})
    )
    with (
        patch("lithica.func.comments.serialize_comment"),
        patch("lithica.func.users.serialize_micro_user"),
        patch("lithica.func.posts.files.has"),
    ):
        files.has.return_value = True
        users.serialize_micro_user.side_effect = lambda user, auth_user: user.name
        # the scores of a page of comments come along, loaded at once
        comments.serialize_comment.side_effect = lambda comment, auth_user, **_: (
            comment.user.name
        )

        auth_user = user_factory(name="auth user")
        post = model.Post()
        post.post_id = 1
        post.creation_time = datetime(1997, 1, 1)
        post.last_edit_time = datetime(1998, 1, 1)
        post.tags = [
            tag_factory(
                names=["tag1", "tag2"],
                category=tag_category_factory("test-cat1"),
            ),
            tag_factory(names=["tag3"], category=tag_category_factory("test-cat2")),
        ]
        post.safety = model.Post.SAFETY_SAFE
        post.source = "4gag"
        post.type = model.Post.TYPE_IMAGE
        post.checksum = "deadbeef"
        post.checksum_md5 = "deadbeef"
        post.mime_type = "image/jpeg"
        post.file_size = 100
        post.user = user_factory(name="post author")
        post.canvas_width = 200
        post.canvas_height = 300
        post.flags = ["loop"]
        db.session.add(post)

        db.session.flush()
        db.session.add_all(
            [
                comment_factory(
                    user=user_factory(name="commenter1"),
                    post=post,
                    time=datetime(1999, 1, 1),
                ),
                comment_factory(
                    user=user_factory(name="commenter2"),
                    post=post,
                    time=datetime(1999, 1, 2),
                ),
                model.PostFavorite(
                    post=post,
                    user=user_factory(name="fav1"),
                    time=datetime(1800, 1, 1),
                ),
                model.PostFeature(
                    post=post, user=user_factory(), time=datetime(1999, 1, 1)
                ),
                model.PostScore(
                    post=post,
                    user=auth_user,
                    score=-1,
                    time=datetime(1800, 1, 1),
                ),
                model.PostScore(
                    post=post,
                    user=user_factory(),
                    score=1,
                    time=datetime(1800, 1, 1),
                ),
                model.PostScore(
                    post=post,
                    user=user_factory(),
                    score=1,
                    time=datetime(1800, 1, 1),
                ),
            ]
        )
        db.session.flush()

        pool1 = pool_factory(
            id=1,
            names=["pool1", "pool2"],
            description="desc",
            category=pool_category_factory("test-cat1"),
        )
        pool1.last_edit_time = datetime(1998, 1, 1)
        pool1.posts.append(post)

        pool2 = pool_factory(
            id=2,
            names=["pool3"],
            description="desc2",
            category=pool_category_factory("test-cat2"),
        )
        pool2.last_edit_time = datetime(1998, 1, 1)
        pool2.posts.append(post)

        db.session.add_all([pool1, pool2])
        db.session.flush()

        result = posts.serialize_post(post, auth_user)
        assert result is not None
        result["tags"].sort(key=lambda tag: tag["names"][0])

        assert result == {
            "id": 1,
            "version": 1,
            "creationTime": datetime(1997, 1, 1),
            "lastEditTime": datetime(1998, 1, 1),
            "safety": "safe",
            "source": "4gag",
            "type": "image",
            "checksum": "deadbeef",
            "checksumMD5": "deadbeef",
            "fileSize": 100,
            "canvasWidth": 200,
            "canvasHeight": 300,
            "contentUrl": "http://example.com/posts/1_244c8840887984c4.jpg",
            "thumbnailUrl": "http://example.com/"
            "generated-thumbnails/1_244c8840887984c4.jpg",
            "flags": ["loop"],
            "nsfw": False,
            "tags": [
                {
                    "names": ["tag1", "tag2"],
                    "category": "test-cat1",
                    "usages": 1,
                },
                {
                    "names": ["tag3"],
                    "category": "test-cat2",
                    "usages": 1,
                },
            ],
            "relations": [],
            "externalIds": [],
            "notes": [],
            "pools": [
                {
                    "id": 1,
                    "names": ["pool1", "pool2"],
                    "description": "desc",
                    "category": "test-cat1",
                    "postCount": 1,
                },
                {
                    "id": 2,
                    "names": ["pool3"],
                    "description": "desc2",
                    "category": "test-cat2",
                    "postCount": 1,
                },
            ],
            "user": "post author",
            "score": 1,
            "ownFavorite": False,
            "ownScore": -1,
            "tagCount": 2,
            "favoriteCount": 1,
            "commentCount": 2,
            "noteCount": 0,
            "featureCount": 1,
            "relationCount": 0,
            "lastFeatureTime": datetime(1999, 1, 1),
            "favoritedBy": ["fav1"],
            "hasCustomThumbnail": True,
            "mimeType": "image/jpeg",
            "comments": ["commenter1", "commenter2"],
            "contentKinds": [],
            "kind": "media",
            "listed": True,
        }


def test_serialize_micro_post(post_factory, user_factory):
    with patch("lithica.func.posts.get_post_thumbnail_url"):
        posts.get_post_thumbnail_url.return_value = "https://example.com/thumb.png"
        auth_user = user_factory()
        post = post_factory()
        db.session.add(post)
        db.session.flush()
        assert posts.serialize_micro_post(post, auth_user) == {
            "id": post.post_id,
            "thumbnailUrl": "https://example.com/thumb.png",
        }


def test_get_post_count(post_factory):
    previous_count = posts.get_post_count()
    db.session.add_all([post_factory(), post_factory()])
    db.session.flush()
    new_count = posts.get_post_count()
    assert previous_count == 0
    assert new_count == 2


def test_try_get_post_by_id(post_factory):
    post = post_factory()
    db.session.add(post)
    db.session.flush()
    assert posts.try_get_post_by_id(post.post_id) == post
    assert posts.try_get_post_by_id(post.post_id + 1) is None


def test_get_post_by_id(post_factory):
    post = post_factory()
    db.session.add(post)
    db.session.flush()
    assert posts.get_post_by_id(post.post_id) == post
    with pytest.raises(posts.PostNotFoundError):
        posts.get_post_by_id(post.post_id + 1)


def test_create_post(user_factory, fake_datetime):
    with (
        patch("lithica.func.posts.update_post_content"),
        patch("lithica.func.posts.update_post_tags"),
        fake_datetime("1997-01-01"),
    ):
        auth_user = user_factory()
        post, _new_tags = posts.create_post("content", ["tag"], auth_user)  # pyright: ignore[reportArgumentType] - content is mocked
        assert post.creation_time == datetime(1997, 1, 1)
        assert post.last_edit_time is None
        posts.update_post_tags.assert_called_once_with(post, ["tag"])
        posts.update_post_content.assert_called_once_with(
            post, "content", as_media=False
        )


@pytest.mark.parametrize(
    "input_safety,expected_safety",
    [
        ("safe", model.Post.SAFETY_SAFE),
        ("sketchy", model.Post.SAFETY_SKETCHY),
        ("unsafe", model.Post.SAFETY_UNSAFE),
    ],
)
def test_update_post_safety(input_safety, expected_safety):
    post = model.Post()
    posts.update_post_safety(post, input_safety)
    assert post.safety == expected_safety


def test_update_post_safety_with_invalid_string():
    post = model.Post()
    with pytest.raises(posts.InvalidPostSafetyError):
        posts.update_post_safety(post, "bad")


def test_update_post_source():
    post = model.Post()
    posts.update_post_source(post, "x")
    assert post.source == "x"


def test_update_post_source_with_too_long_string():
    post = model.Post()
    with pytest.raises(posts.InvalidPostSourceError):
        posts.update_post_source(post, "x" * 3000)


@pytest.mark.parametrize(
    "is_existing,input_file,expected_mime_type,expected_type,output_file_name",
    [
        (
            True,
            "png.png",
            "image/png",
            model.Post.TYPE_IMAGE,
            "1_244c8840887984c4.png",
        ),
        (
            False,
            "png.png",
            "image/png",
            model.Post.TYPE_IMAGE,
            "1_244c8840887984c4.png",
        ),
        (
            False,
            "jpeg.jpg",
            "image/jpeg",
            model.Post.TYPE_IMAGE,
            "1_244c8840887984c4.jpg",
        ),
        (
            False,
            "gif.gif",
            "image/gif",
            model.Post.TYPE_IMAGE,
            "1_244c8840887984c4.gif",
        ),
        (
            False,
            "bmp.bmp",
            "image/bmp",
            model.Post.TYPE_IMAGE,
            "1_244c8840887984c4.bmp",
        ),
        (
            False,
            "avif.avif",
            "image/avif",
            model.Post.TYPE_IMAGE,
            "1_244c8840887984c4.avif",
        ),
        (
            False,
            "avif-avis.avif",
            "image/avif",
            model.Post.TYPE_IMAGE,
            "1_244c8840887984c4.avif",
        ),
        (
            False,
            "heic.heic",
            "image/heic",
            model.Post.TYPE_IMAGE,
            "1_244c8840887984c4.heic",
        ),
        (
            False,
            "heic-heix.heic",
            "image/heic",
            model.Post.TYPE_IMAGE,
            "1_244c8840887984c4.heic",
        ),
        (
            False,
            "heif.heif",
            "image/heif",
            model.Post.TYPE_IMAGE,
            "1_244c8840887984c4.heif",
        ),
        (
            False,
            "gif-animated.gif",
            "image/gif",
            model.Post.TYPE_ANIMATION,
            "1_244c8840887984c4.gif",
        ),
        (
            False,
            "webm.webm",
            "video/webm",
            model.Post.TYPE_VIDEO,
            "1_244c8840887984c4.webm",
        ),
        (
            False,
            "mp4.mp4",
            "video/mp4",
            model.Post.TYPE_VIDEO,
            "1_244c8840887984c4.mp4",
        ),
        (
            False,
            "flash.swf",
            "application/x-shockwave-flash",
            model.Post.TYPE_FLASH,
            "1_244c8840887984c4.swf",
        ),
    ],
)
def test_update_post_content_for_new_post(
    tmpdir,
    config_injector,
    post_factory,
    read_asset,
    is_existing,
    input_file,
    expected_mime_type,
    expected_type,
    output_file_name,
):
    if input_file == "avif-avis.avif":
        pytest.xfail("avif-avis file format not supported in pillow-heif>=1.3.0")

    with patch("lithica.func.util.get_sha1"), patch("lithica.func.util.get_md5"):
        util.get_sha1.return_value = "crc"
        util.get_md5.return_value = "md5"
        config_injector(
            enabled_config(
                {
                    "data_dir": str(tmpdir.mkdir("data")),
                    "thumbnails": {
                        "post_width": 300,
                        "post_height": 300,
                    },
                    "secret": "test",
                    "allow_broken_uploads": False,
                }
            )
        )
        output_file_path = f"{tmpdir}/data/posts/{output_file_name}"
        post = post_factory(id=1)
        db.session.add(post)
        if is_existing:
            db.session.flush()
        assert post.post_id
        assert not os.path.exists(output_file_path)
        content = read_asset(input_file)
        posts.update_post_content(post, content)
        assert not os.path.exists(output_file_path)
        db.session.flush()
        assert post.mime_type == expected_mime_type
        assert post.type == expected_type
        assert post.checksum == "crc"
        assert post.checksum_md5 == "md5"
        assert os.path.exists(output_file_path)
        if post.type in (model.Post.TYPE_IMAGE, model.Post.TYPE_ANIMATION):
            assert db.session.query(model.PostSignature).count() == 1
        else:
            assert db.session.query(model.PostSignature).count() == 0


def test_update_post_content_to_existing_content(
    tmpdir, config_injector, post_factory, read_asset
):
    config_injector(
        enabled_config(
            {
                "data_dir": str(tmpdir.mkdir("data")),
                "data_url": "example.com",
                "thumbnails": {
                    "post_width": 300,
                    "post_height": 300,
                },
                "secret": "test",
                "allow_broken_uploads": False,
            }
        )
    )
    post = post_factory()
    another_post = post_factory()
    db.session.add_all([post, another_post])
    posts.update_post_content(post, read_asset("png.png"))
    db.session.flush()
    with pytest.raises(posts.PostAlreadyUploadedError):
        posts.update_post_content(another_post, read_asset("png.png"))


@pytest.mark.parametrize("allow_broken_uploads", [True, False])
def test_update_post_content_with_broken_content(
    tmpdir, config_injector, post_factory, read_asset, allow_broken_uploads
):
    # the rationale behind this behavior is to salvage user upload even if the
    # server software thinks it's broken. chances are the server is wrong,
    # especially about flash movies.
    config_injector(
        enabled_config(
            {
                "data_dir": str(tmpdir.mkdir("data")),
                "thumbnails": {
                    "post_width": 300,
                    "post_height": 300,
                },
                "secret": "test",
                "allow_broken_uploads": allow_broken_uploads,
            }
        )
    )
    post = post_factory()
    another_post = post_factory()
    db.session.add_all([post, another_post])
    if allow_broken_uploads:
        posts.update_post_content(post, read_asset("png-broken.png"))
        db.session.flush()
        assert post.canvas_width is None
        assert post.canvas_height is None
    else:
        with pytest.raises(posts.InvalidPostContentError):
            posts.update_post_content(post, read_asset("png-broken.png"))
        db.session.flush()


@pytest.mark.parametrize("input_content", [None, b"not a media file"])
def test_update_post_content_with_invalid_content(config_injector, input_content):
    config_injector(
        enabled_config(
            {
                "allow_broken_uploads": True,
            }
        )
    )
    post = model.Post()
    # as create_post starts an upload
    post.type = post.checksum = post.mime_type = ""
    with pytest.raises(posts.InvalidPostContentError):
        posts.update_post_content(post, input_content)


def test_update_post_content_refuses_a_post_without_a_file():
    # whoever calls it, and whether or not the post has a kind yet
    for kind in (None, "media"):
        post = model.Post(kind=kind)
        with pytest.raises(errors.ValidationError, match="has no file"):
            posts.update_post_content(post, b"anything")


@pytest.mark.parametrize("is_existing", (True, False))
def test_update_post_thumbnail_to_new_one(
    tmpdir, config_injector, read_asset, post_factory, is_existing
):
    config_injector(
        enabled_config(
            {
                "data_dir": str(tmpdir.mkdir("data")),
                "thumbnails": {
                    "post_width": 300,
                    "post_height": 300,
                },
                "secret": "test",
                "allow_broken_uploads": False,
            }
        )
    )
    post = post_factory(id=1)
    db.session.add(post)
    if is_existing:
        db.session.flush()
    assert post.post_id
    generated_path = f"{tmpdir}/data/generated-thumbnails/" + "1_244c8840887984c4.jpg"
    source_path = f"{tmpdir}/data/posts/custom-thumbnails/" + "1_244c8840887984c4.dat"
    assert not os.path.exists(generated_path)
    assert not os.path.exists(source_path)
    posts.update_post_content(post, read_asset("png.png"))
    posts.update_post_thumbnail(post, read_asset("jpeg.jpg"))
    assert not os.path.exists(generated_path)
    assert not os.path.exists(source_path)
    db.session.flush()
    assert os.path.exists(generated_path)
    assert os.path.exists(source_path)
    with open(source_path, "rb") as handle:
        assert handle.read() == read_asset("jpeg.jpg")


@pytest.mark.parametrize("is_existing", (True, False))
def test_update_post_thumbnail_to_default(
    tmpdir, config_injector, read_asset, post_factory, is_existing
):
    config_injector(
        enabled_config(
            {
                "data_dir": str(tmpdir.mkdir("data")),
                "thumbnails": {
                    "post_width": 300,
                    "post_height": 300,
                },
                "secret": "test",
                "allow_broken_uploads": False,
            }
        )
    )
    post = post_factory(id=1)
    db.session.add(post)
    if is_existing:
        db.session.flush()
    assert post.post_id
    generated_path = f"{tmpdir}/data/generated-thumbnails/" + "1_244c8840887984c4.jpg"
    source_path = f"{tmpdir}/data/posts/custom-thumbnails/" + "1_244c8840887984c4.dat"
    assert not os.path.exists(generated_path)
    assert not os.path.exists(source_path)
    posts.update_post_content(post, read_asset("png.png"))
    posts.update_post_thumbnail(post, read_asset("jpeg.jpg"))
    posts.update_post_thumbnail(post, None)
    assert not os.path.exists(generated_path)
    assert not os.path.exists(source_path)
    db.session.flush()
    assert os.path.exists(generated_path)
    assert not os.path.exists(source_path)


@pytest.mark.parametrize("is_existing", (True, False))
def test_update_post_thumbnail_with_broken_thumbnail(
    tmpdir, config_injector, read_asset, post_factory, is_existing
):
    config_injector(
        enabled_config(
            {
                "data_dir": str(tmpdir.mkdir("data")),
                "thumbnails": {
                    "post_width": 300,
                    "post_height": 300,
                },
                "secret": "test",
                "allow_broken_uploads": False,
            }
        )
    )
    post = post_factory(id=1)
    db.session.add(post)
    if is_existing:
        db.session.flush()
    assert post.post_id
    generated_path = f"{tmpdir}/data/generated-thumbnails/" + "1_244c8840887984c4.jpg"
    source_path = f"{tmpdir}/data/posts/custom-thumbnails/" + "1_244c8840887984c4.dat"
    assert not os.path.exists(generated_path)
    assert not os.path.exists(source_path)
    posts.update_post_content(post, read_asset("png.png"))
    posts.update_post_thumbnail(post, read_asset("png-broken.png"))
    assert not os.path.exists(generated_path)
    assert not os.path.exists(source_path)
    db.session.flush()
    assert os.path.exists(generated_path)
    assert os.path.exists(source_path)
    with open(source_path, "rb") as handle:
        assert handle.read() == read_asset("png-broken.png")
    with open(generated_path, "rb") as handle:
        image = images.Image(handle.read())
        assert image.width == 1
        assert image.height == 1


def test_update_post_content_leaving_custom_thumbnail(
    tmpdir, config_injector, read_asset, post_factory
):
    config_injector(
        enabled_config(
            {
                "data_dir": str(tmpdir.mkdir("data")),
                "thumbnails": {
                    "post_width": 300,
                    "post_height": 300,
                },
                "secret": "test",
                "allow_broken_uploads": False,
            }
        )
    )
    post = post_factory(id=1)
    db.session.add(post)
    posts.update_post_content(post, read_asset("png.png"))
    posts.update_post_thumbnail(post, read_asset("jpeg.jpg"))
    posts.update_post_content(post, read_asset("png.png"))
    db.session.flush()
    generated_path = f"{tmpdir}/data/generated-thumbnails/" + "1_244c8840887984c4.jpg"
    source_path = f"{tmpdir}/data/posts/custom-thumbnails/" + "1_244c8840887984c4.dat"
    assert os.path.exists(source_path)
    assert os.path.exists(generated_path)


@pytest.mark.parametrize("filename", ("avif.avif", "heic.heic", "heif.heif"))
def test_update_post_content_convert_heif_to_png_when_processing(
    tmpdir, config_injector, read_asset, post_factory, filename
):
    config_injector(
        enabled_config(
            {
                "data_dir": str(tmpdir.mkdir("data")),
                "thumbnails": {
                    "post_width": 300,
                    "post_height": 300,
                },
                "secret": "test",
                "allow_broken_uploads": False,
            }
        )
    )
    post = post_factory(id=1)
    db.session.add(post)
    posts.update_post_content(post, read_asset(filename))
    posts.update_post_thumbnail(post, read_asset(filename))
    db.session.flush()
    generated_path = f"{tmpdir}/data/generated-thumbnails/" + "1_244c8840887984c4.jpg"
    source_path = f"{tmpdir}/data/posts/custom-thumbnails/" + "1_244c8840887984c4.dat"
    assert os.path.exists(source_path)
    assert os.path.exists(generated_path)


def test_update_post_tags(tag_factory):
    post = model.Post()
    with patch("lithica.func.tags.get_or_create_tags_by_names"):
        tags.get_or_create_tags_by_names.side_effect = lambda tag_names: (
            [tag_factory(names=[name]) for name in tag_names],
            [],
        )
        posts.update_post_tags(post, ["tag1", "tag2"])
    assert len(post.tags) == 2
    assert post.tags[0].names[0].name == "tag1"
    assert post.tags[1].names[0].name == "tag2"


def test_update_post_relations(post_factory):
    relation1 = post_factory()
    relation2 = post_factory()
    db.session.add_all([relation1, relation2])
    db.session.flush()
    post = post_factory()
    posts.update_post_relations(post, [relation1.post_id, relation2.post_id])
    assert len(post.relations) == 2
    assert sorted(r.post_id for r in post.relations) == [
        relation1.post_id,
        relation2.post_id,
    ]


def test_update_post_relations_bidirectionality(post_factory):
    relation1 = post_factory()
    relation2 = post_factory()
    db.session.add_all([relation1, relation2])
    db.session.flush()
    post = post_factory()
    posts.update_post_relations(post, [relation1.post_id, relation2.post_id])
    db.session.flush()
    posts.update_post_relations(relation1, [])
    assert len(post.relations) == 1
    assert post.relations[0].post_id == relation2.post_id


def test_update_post_relations_with_nonexisting_posts():
    post = model.Post()
    with pytest.raises(posts.InvalidPostRelationError):
        posts.update_post_relations(post, [100])


def test_update_post_relations_with_itself(post_factory):
    post = post_factory()
    db.session.add(post)
    db.session.flush()
    with pytest.raises(posts.InvalidPostRelationError):
        posts.update_post_relations(post, [post.post_id])


def test_update_post_notes():
    post = model.Post()
    posts.update_post_notes(
        post,
        [
            {"polygon": [[0, 0], [0, 1], [1, 0], [0, 0]], "text": "text1"},
            {"polygon": [[0, 0], [0, 1], [1, 0], [0, 0]], "text": "text2"},
        ],
    )
    assert len(post.notes) == 2
    assert post.notes[0].polygon == [[0, 0], [0, 1], [1, 0], [0, 0]]
    assert post.notes[0].text == "text1"
    assert post.notes[1].polygon == [[0, 0], [0, 1], [1, 0], [0, 0]]
    assert post.notes[1].text == "text2"


@pytest.mark.parametrize(
    "input",
    [
        [{"text": "..."}],
        [{"polygon": None, "text": "..."}],
        [{"polygon": "trash", "text": "..."}],
        [{"polygon": ["trash", "trash", "trash"], "text": "..."}],
        [{"polygon": {2: "trash", 3: "trash", 4: "trash"}, "text": "..."}],
        [{"polygon": [[0, 0]], "text": "..."}],
        [{"polygon": [[0, 0], [0, 0], None], "text": "..."}],
        [{"polygon": [[0, 0], [0, 0], "surprise"], "text": "..."}],
        [
            {
                "polygon": [[0, 0], [0, 0], {2: "trash", 3: "trash"}],
                "text": "...",
            }
        ],
        [{"polygon": [[0, 0], [0, 0], 5], "text": "..."}],
        [{"polygon": [[0, 0], [0, 0], [0, 2]], "text": "..."}],
        [{"polygon": [[0, 0], [0, 0], [0, "..."]], "text": "..."}],
        [{"polygon": [[0, 0], [0, 0], [0, 0, 0]], "text": "..."}],
        [{"polygon": [[0, 0], [0, 0], [0]], "text": "..."}],
        [{"polygon": [[0, 0], [0, 0], [0, 1]], "text": ""}],
        [{"polygon": [[0, 0], [0, 0], [0, 1]], "text": None}],
        [{"polygon": [[0, 0], [0, 0], [0, 1]]}],
    ],
)
def test_update_post_notes_with_invalid_content(input):
    post = model.Post()
    with pytest.raises(posts.InvalidPostNoteError):
        posts.update_post_notes(post, input)


def test_update_post_flags():
    post = model.Post()
    posts.update_post_flags(post, ["loop"])
    assert post.flags == ["loop"]


def test_update_post_flags_with_invalid_content():
    post = model.Post()
    with pytest.raises(posts.InvalidPostFlagError):
        posts.update_post_flags(post, ["invalid"])


def test_feature_post(post_factory, user_factory):
    post = post_factory()
    user = user_factory()
    previous_featured_post = posts.try_get_featured_post()
    db.session.flush()
    posts.feature_post(post, user)
    db.session.flush()
    new_featured_post = posts.try_get_featured_post()
    assert previous_featured_post is None
    assert new_featured_post == post


def test_delete(post_factory, config_injector):
    config_injector(enabled_config({"delete_source_files": False}))
    post = post_factory()
    db.session.add(post)
    db.session.flush()
    assert posts.get_post_count() == 1
    posts.delete(post)
    db.session.flush()
    assert posts.get_post_count() == 0


def test_merge_posts_deletes_source_post(post_factory, config_injector):
    config_injector(enabled_config({"delete_source_files": False}))
    source_post = post_factory()
    target_post = post_factory()
    db.session.add_all([source_post, target_post])
    db.session.flush()
    posts.merge_posts(source_post, target_post, False)
    db.session.flush()
    assert posts.try_get_post_by_id(source_post.post_id) is None
    post = posts.get_post_by_id(target_post.post_id)
    assert post is not None


def test_merge_posts_with_itself(post_factory, config_injector):
    config_injector(enabled_config({"delete_source_files": False}))
    source_post = post_factory()
    db.session.add(source_post)
    db.session.flush()
    with pytest.raises(posts.InvalidPostRelationError):
        posts.merge_posts(source_post, source_post, False)


def test_merge_posts_moves_tags(post_factory, tag_factory, config_injector):
    config_injector(enabled_config({"delete_source_files": False}))
    source_post = post_factory()
    target_post = post_factory()
    tag = tag_factory()
    tag.posts = [source_post]
    db.session.add_all([source_post, target_post, tag])
    db.session.commit()
    assert source_post.tag_count == 1
    assert target_post.tag_count == 0
    posts.merge_posts(source_post, target_post, False)
    db.session.commit()
    assert posts.try_get_post_by_id(source_post.post_id) is None
    assert posts.get_post_by_id(target_post.post_id).tag_count == 1


def test_merge_posts_doesnt_duplicate_tags(post_factory, tag_factory, config_injector):
    config_injector(enabled_config({"delete_source_files": False}))
    source_post = post_factory()
    target_post = post_factory()
    tag = tag_factory()
    tag.posts = [source_post, target_post]
    db.session.add_all([source_post, target_post, tag])
    db.session.commit()
    assert source_post.tag_count == 1
    assert target_post.tag_count == 1
    posts.merge_posts(source_post, target_post, False)
    db.session.commit()
    assert posts.try_get_post_by_id(source_post.post_id) is None
    assert posts.get_post_by_id(target_post.post_id).tag_count == 1


def test_merge_posts_moves_comments(post_factory, comment_factory, config_injector):
    config_injector(enabled_config({"delete_source_files": False}))
    source_post = post_factory()
    target_post = post_factory()
    comment = comment_factory(post=source_post)
    db.session.add_all([source_post, target_post, comment])
    db.session.commit()
    assert source_post.comment_count == 1
    assert target_post.comment_count == 0
    posts.merge_posts(source_post, target_post, False)
    db.session.commit()
    assert posts.try_get_post_by_id(source_post.post_id) is None
    assert posts.get_post_by_id(target_post.post_id).comment_count == 1


def test_merge_posts_moves_scores(post_factory, post_score_factory, config_injector):
    config_injector(enabled_config({"delete_source_files": False}))
    source_post = post_factory()
    target_post = post_factory()
    score = post_score_factory(post=source_post, score=1)
    db.session.add_all([source_post, target_post, score])
    db.session.commit()
    assert source_post.score == 1
    assert target_post.score == 0
    posts.merge_posts(source_post, target_post, False)
    db.session.commit()
    assert posts.try_get_post_by_id(source_post.post_id) is None
    assert posts.get_post_by_id(target_post.post_id).score == 1


def test_merge_posts_doesnt_duplicate_scores(
    post_factory, user_factory, post_score_factory, config_injector
):
    config_injector(enabled_config({"delete_source_files": False}))
    source_post = post_factory()
    target_post = post_factory()
    user = user_factory()
    score1 = post_score_factory(post=source_post, score=1, user=user)
    score2 = post_score_factory(post=target_post, score=1, user=user)
    db.session.add_all([source_post, target_post, score1, score2])
    db.session.commit()
    assert source_post.score == 1
    assert target_post.score == 1
    posts.merge_posts(source_post, target_post, False)
    db.session.commit()
    assert posts.try_get_post_by_id(source_post.post_id) is None
    assert posts.get_post_by_id(target_post.post_id).score == 1


def test_merge_posts_moves_favorites(
    post_factory, post_favorite_factory, config_injector
):
    config_injector(enabled_config({"delete_source_files": False}))
    source_post = post_factory()
    target_post = post_factory()
    favorite = post_favorite_factory(post=source_post)
    db.session.add_all([source_post, target_post, favorite])
    db.session.commit()
    assert source_post.favorite_count == 1
    assert target_post.favorite_count == 0
    posts.merge_posts(source_post, target_post, False)
    db.session.commit()
    assert posts.try_get_post_by_id(source_post.post_id) is None
    assert posts.get_post_by_id(target_post.post_id).favorite_count == 1


def test_merge_posts_doesnt_duplicate_favorites(
    post_factory, user_factory, post_favorite_factory, config_injector
):
    config_injector(enabled_config({"delete_source_files": False}))
    source_post = post_factory()
    target_post = post_factory()
    user = user_factory()
    favorite1 = post_favorite_factory(post=source_post, user=user)
    favorite2 = post_favorite_factory(post=target_post, user=user)
    db.session.add_all([source_post, target_post, favorite1, favorite2])
    db.session.commit()
    assert source_post.favorite_count == 1
    assert target_post.favorite_count == 1
    posts.merge_posts(source_post, target_post, False)
    db.session.commit()
    assert posts.try_get_post_by_id(source_post.post_id) is None
    assert posts.get_post_by_id(target_post.post_id).favorite_count == 1


def test_merge_posts_moves_child_relations(post_factory, config_injector):
    config_injector(enabled_config({"delete_source_files": False}))
    source_post = post_factory()
    target_post = post_factory()
    related_post = post_factory()
    source_post.relations = [related_post]
    db.session.add_all([source_post, target_post, related_post])
    db.session.commit()
    assert source_post.relation_count == 1
    assert target_post.relation_count == 0
    posts.merge_posts(source_post, target_post, False)
    db.session.commit()
    assert posts.try_get_post_by_id(source_post.post_id) is None
    assert posts.get_post_by_id(target_post.post_id).relation_count == 1


def test_merge_posts_doesnt_duplicate_child_relations(post_factory, config_injector):
    config_injector(enabled_config({"delete_source_files": False}))
    source_post = post_factory()
    target_post = post_factory()
    related_post = post_factory()
    source_post.relations = [related_post]
    target_post.relations = [related_post]
    db.session.add_all([source_post, target_post, related_post])
    db.session.commit()
    assert source_post.relation_count == 1
    assert target_post.relation_count == 1
    posts.merge_posts(source_post, target_post, False)
    db.session.commit()
    assert posts.try_get_post_by_id(source_post.post_id) is None
    assert posts.get_post_by_id(target_post.post_id).relation_count == 1


def test_merge_posts_moves_parent_relations(post_factory, config_injector):
    config_injector(enabled_config({"delete_source_files": False}))
    source_post = post_factory()
    target_post = post_factory()
    related_post = post_factory()
    # both ways, as update_post_relations stores a relation
    related_post.relations = [source_post]
    source_post.relations = [related_post]
    db.session.add_all([source_post, target_post, related_post])
    db.session.commit()
    assert source_post.relation_count == 1
    assert target_post.relation_count == 0
    assert related_post.relation_count == 1
    posts.merge_posts(source_post, target_post, False)
    db.session.commit()
    assert posts.try_get_post_by_id(source_post.post_id) is None
    assert posts.get_post_by_id(target_post.post_id).relation_count == 1
    assert posts.get_post_by_id(related_post.post_id).relation_count == 1


def test_merge_posts_doesnt_duplicate_parent_relations(post_factory, config_injector):
    config_injector(enabled_config({"delete_source_files": False}))
    source_post = post_factory()
    target_post = post_factory()
    related_post = post_factory()
    # both ways, as update_post_relations stores a relation
    related_post.relations = [source_post, target_post]
    source_post.relations = [related_post]
    target_post.relations = [related_post]
    db.session.add_all([source_post, target_post, related_post])
    db.session.commit()
    assert source_post.relation_count == 1
    assert target_post.relation_count == 1
    assert related_post.relation_count == 2
    posts.merge_posts(source_post, target_post, False)
    db.session.commit()
    assert posts.try_get_post_by_id(source_post.post_id) is None
    assert posts.get_post_by_id(target_post.post_id).relation_count == 1
    assert posts.get_post_by_id(related_post.post_id).relation_count == 1


def test_merge_posts_doesnt_create_relation_loop_for_children(
    post_factory, config_injector
):
    config_injector(enabled_config({"delete_source_files": False}))
    source_post = post_factory()
    target_post = post_factory()
    # both ways, as update_post_relations stores a relation
    source_post.relations = [target_post]
    target_post.relations = [source_post]
    db.session.add_all([source_post, target_post])
    db.session.commit()
    assert source_post.relation_count == 1
    assert target_post.relation_count == 1
    posts.merge_posts(source_post, target_post, False)
    db.session.commit()
    assert posts.try_get_post_by_id(source_post.post_id) is None
    assert posts.get_post_by_id(target_post.post_id).relation_count == 0


def test_merge_posts_doesnt_create_relation_loop_for_parents(
    post_factory, config_injector
):
    config_injector(enabled_config({"delete_source_files": False}))
    source_post = post_factory()
    target_post = post_factory()
    # both ways, as update_post_relations stores a relation
    target_post.relations = [source_post]
    source_post.relations = [target_post]
    db.session.add_all([source_post, target_post])
    db.session.commit()
    assert source_post.relation_count == 1
    assert target_post.relation_count == 1
    posts.merge_posts(source_post, target_post, False)
    db.session.commit()
    assert posts.try_get_post_by_id(source_post.post_id) is None
    assert posts.get_post_by_id(target_post.post_id).relation_count == 0


def test_merge_posts_replaces_content(
    post_factory, config_injector, tmpdir, read_asset
):
    config_injector(
        enabled_config(
            {
                "data_dir": str(tmpdir.mkdir("data")),
                "data_url": "example.com",
                "delete_source_files": False,
                "thumbnails": {
                    "post_width": 300,
                    "post_height": 300,
                },
                "secret": "test",
            }
        )
    )
    source_post = post_factory(id=1)
    target_post = post_factory(id=2)
    content = read_asset("png.png")
    db.session.add_all([source_post, target_post])
    db.session.commit()
    posts.update_post_content(source_post, content)
    db.session.flush()
    source_path = os.path.join(f"{tmpdir}/data/posts/1_244c8840887984c4.png")
    target_path1 = os.path.join(f"{tmpdir}/data/posts/2_49caeb3ec1643406.png")
    target_path2 = os.path.join(f"{tmpdir}/data/posts/2_49caeb3ec1643406.dat")
    assert os.path.exists(source_path)
    assert not os.path.exists(target_path1)
    assert not os.path.exists(target_path2)
    posts.merge_posts(source_post, target_post, True)
    db.session.flush()
    assert posts.try_get_post_by_id(source_post.post_id) is None
    post = posts.get_post_by_id(target_post.post_id)
    assert post is not None
    assert os.path.exists(source_path)
    assert os.path.exists(target_path1)
    assert not os.path.exists(target_path2)


def test_search_by_image(post_factory, config_injector, read_asset):
    config_injector(enabled_config({"allow_broken_uploads": False}))
    post = post_factory()
    posts.generate_post_signature(post, read_asset("jpeg.jpg"))
    db.session.flush()

    result1 = posts.search_by_image(read_asset("jpeg-similar.jpg"))
    assert len(result1) == 1
    result1_distance, result1_post = result1[0]
    assert abs(result1_distance - 0.19713075553164386) < 1e-8
    assert result1_post.post_id == post.post_id

    result2 = posts.search_by_image(read_asset("png.png"))
    assert not result2


SIGNATURE_ASSETS = [
    "avif-similar.avif",
    "avif.avif",
    "bmp.bmp",
    "gif-animated.gif",
    "gif.gif",
    "heic-heix.heic",
    "heic.heic",
    "heif-similar.heif",
    "heif.heif",
    "jpeg-similar.jpg",
    "jpeg.jpg",
    "png.png",
    "webp.webp",
]


def _expected_similar_signatures(stored_words, query_words):
    """
    Reference for the similarity query: the score of a post is the number of
    positions at which its word equals the query word; posts that share no
    word are left out; best score first.
    """
    scores = {}
    for post_id, words in stored_words.items():
        score = sum(
            word == query_word
            for word, query_word in zip(words, query_words, strict=True)
        )
        if score:
            scores[post_id] = score
    return sorted(scores.items(), key=lambda item: (-item[1], item[0]))


@pytest.fixture
def asset_signatures(post_factory, config_injector, read_asset):
    config_injector(enabled_config({"allow_broken_uploads": False}))
    stored_words = {}
    for asset in SIGNATURE_ASSETS:
        content = read_asset(asset)
        post = post_factory()
        db.session.add(post)
        db.session.flush()
        posts.generate_post_signature(post, content)
        db.session.flush()
        stored_words[post.post_id] = image_hash.generate_words(
            image_hash.generate_signature(content)
        )
    return stored_words


@pytest.mark.parametrize("query_asset", SIGNATURE_ASSETS)
def test_similar_signatures_on_assets(asset_signatures, read_asset, query_asset):
    query_words = image_hash.generate_words(
        image_hash.generate_signature(read_asset(query_asset))
    )
    found = posts._find_similar_signatures(query_words)
    assert found
    # best score first, equal scores by post id
    assert [(row[0], row[2]) for row in found] == _expected_similar_signatures(
        asset_signatures, query_words
    )


def _random_signatures(post_factory, count, seed):
    """
    Store signatures whose words are a base list with a random number of
    positions changed, so that every score from 0 to the maximum occurs.
    """
    rng = random.Random(seed)
    base_words = [rng.randrange(3**16) for _ in range(image_hash.MAX_WORDS)]
    stored_words = {}
    for _ in range(count):
        words = list(base_words)
        changed = rng.sample(range(len(words)), rng.randrange(0, len(words) + 1))
        for position in changed:
            # sometimes move a word to another position: it must not count
            words[position] = (
                base_words[(position + 1) % len(words)]
                if rng.random() < 0.3
                else rng.randrange(3**16)
            )
        post = post_factory()
        db.session.add(post)
        db.session.flush()
        signature = model.PostSignature(
            post=post, signature=b"signature-%d" % post.post_id, words=words
        )
        db.session.add(signature)
        stored_words[post.post_id] = words
    db.session.flush()
    return base_words, stored_words


@pytest.mark.parametrize("seed", [1, 2, 3])
def test_similar_signatures_on_random_data(post_factory, seed):
    query_words, stored_words = _random_signatures(post_factory, 60, seed)
    found = posts._find_similar_signatures(query_words)
    assert len(found) > 30
    assert [(row[0], row[2]) for row in found] == _expected_similar_signatures(
        stored_words, query_words
    )
    assert {row[0]: bytes(row[1]) for row in found} == {
        post_id: b"signature-%d" % post_id for post_id, _signature, _score in found
    }


def test_similar_signatures_limit(post_factory):
    count = posts.SIMILAR_SIGNATURE_LIMIT + 80
    query_words, stored_words = _random_signatures(post_factory, count, 4)
    found = posts._find_similar_signatures(query_words)
    expected = _expected_similar_signatures(stored_words, query_words)
    assert len(expected) > posts.SIMILAR_SIGNATURE_LIMIT
    assert [(row[0], row[2]) for row in found] == expected[
        : posts.SIMILAR_SIGNATURE_LIMIT
    ]


def test_similar_signatures_ignores_words_at_other_positions(post_factory):
    words = list(range(1000, 1000 + image_hash.MAX_WORDS))
    post = post_factory()
    db.session.add(post)
    db.session.flush()
    db.session.add(model.PostSignature(post=post, signature=b"signature", words=words))
    db.session.flush()
    shifted = words[1:] + words[:1]
    assert posts._find_similar_signatures(shifted) == []
    assert posts._find_similar_signatures(words) == [
        (post.post_id, b"signature", image_hash.MAX_WORDS)
    ]


# The two GIF assets are a single flat colour: their signature is all zeroes,
# for which no distance is defined, so the search has never returned them.
@pytest.mark.parametrize(
    "query_asset", [asset for asset in SIGNATURE_ASSETS if not asset.endswith(".gif")]
)
def test_search_by_image_finds_the_asset_itself(
    asset_signatures, read_asset, query_asset
):
    results = posts.search_by_image(read_asset(query_asset))
    distances = [distance for distance, _post in results]
    assert min(distances) < 1e-8
    assert all(distance < image_hash.DISTANCE_CUTOFF for distance in distances)


def test_updating_content_replaces_signature_words(
    post_factory, config_injector, read_asset
):
    config_injector(enabled_config({"allow_broken_uploads": False}))
    post = post_factory()
    db.session.add(post)
    db.session.flush()
    posts.generate_post_signature(post, read_asset("jpeg.jpg"))
    db.session.flush()
    posts.purge_post_signature(post)
    posts.generate_post_signature(post, read_asset("png.png"))
    db.session.flush()
    expected = image_hash.generate_words(
        image_hash.generate_signature(read_asset("png.png"))
    )
    rows = (
        db.session.query(model.PostSignatureWord)
        .order_by(model.PostSignatureWord.position)
        .all()
    )
    assert [(row.post_id, row.position, row.word) for row in rows] == [
        (post.post_id, position, word) for position, word in enumerate(expected)
    ]


def test_deleting_post_deletes_signature_words(
    post_factory, config_injector, read_asset
):
    config_injector(
        enabled_config({"allow_broken_uploads": False, "delete_source_files": False})
    )
    post = post_factory()
    db.session.add(post)
    db.session.flush()
    posts.generate_post_signature(post, read_asset("jpeg.jpg"))
    db.session.commit()
    assert db.session.query(model.PostSignatureWord).count() == image_hash.MAX_WORDS
    db.session.delete(post)
    db.session.commit()
    assert db.session.query(model.PostSignature).count() == 0
    assert db.session.query(model.PostSignatureWord).count() == 0


@pytest.fixture
def backfill_posts(tmpdir, config_injector, post_factory, read_asset):
    """
    Posts as an old installation has them: files on disk, but no signature
    and no MD5 checksum. One image has lost its file.
    """
    config_injector(
        enabled_config(
            {
                "data_dir": str(tmpdir.mkdir("data")),
                "secret": "test",
                "allow_broken_uploads": False,
                "delete_source_files": False,
            }
        )
    )
    specs = [
        ("png", model.Post.TYPE_IMAGE, "png.png"),
        ("jpeg", model.Post.TYPE_IMAGE, "jpeg.jpg"),
        ("gif", model.Post.TYPE_ANIMATION, "gif-animated.gif"),
        ("video", model.Post.TYPE_VIDEO, "mp4.mp4"),
        ("lost", model.Post.TYPE_IMAGE, None),
    ]
    result = {}
    for name, post_type, asset in specs:
        post = post_factory(type=post_type, checksum=name)
        db.session.add(post)
        db.session.flush()
        if asset:
            files.save(posts.get_post_content_path(post), read_asset(asset))
        result[name] = post.post_id
    db.session.commit()
    return result


def test_count_posts_without_signature(backfill_posts):
    # the video does not get a signature
    assert posts.count_posts_without_signature() == 4
    assert posts.count_posts_without_md5_checksum() == 5


def test_update_all_post_signatures(backfill_posts, read_asset):
    assert posts.update_all_post_signatures() == (3, 1)
    assert posts.count_posts_without_signature() == 1
    signed = {
        signature.post_id: signature
        for signature in db.session.query(model.PostSignature).all()
    }
    assert set(signed) == {
        backfill_posts["png"],
        backfill_posts["jpeg"],
        backfill_posts["gif"],
    }
    expected = image_hash.generate_signature(read_asset("jpeg.jpg"))
    jpeg_signature = signed[backfill_posts["jpeg"]]
    assert jpeg_signature.signature == image_hash.pack_signature(expected)
    assert jpeg_signature.words == image_hash.generate_words(expected)
    # the backfilled post is found by the search
    found = posts.search_by_image(read_asset("jpeg-similar.jpg"))
    assert [post.post_id for _distance, post in found] == [backfill_posts["jpeg"]]


def test_update_all_post_signatures_is_repeatable(backfill_posts):
    assert posts.update_all_post_signatures() == (3, 1)
    # nothing is left but the post without a file, which fails again
    assert posts.update_all_post_signatures() == (0, 1)
    assert db.session.query(model.PostSignature).count() == 3


def test_update_all_md5_checksums(backfill_posts, read_asset):
    assert posts.update_all_md5_checksums() == (4, 1)
    assert posts.count_posts_without_md5_checksum() == 1
    checksums = {
        post.post_id: post.checksum_md5 for post in db.session.query(model.Post).all()
    }
    assert checksums[backfill_posts["png"]] == util.get_md5(read_asset("png.png"))
    assert checksums[backfill_posts["video"]] == util.get_md5(read_asset("mp4.mp4"))
    assert checksums[backfill_posts["lost"]] is None
    assert posts.update_all_md5_checksums() == (0, 1)


def test_backfill_goes_through_every_batch(backfill_posts, monkeypatch):
    monkeypatch.setattr(posts, "BACKFILL_BATCH_SIZE", 2)
    assert posts.update_all_md5_checksums() == (4, 1)
    assert posts.update_all_post_signatures() == (3, 1)


def test_backfill_does_nothing_when_complete(backfill_posts):
    posts.update_all_md5_checksums()
    db.session.delete(posts.get_post_by_id(backfill_posts["lost"]))
    db.session.commit()
    with patch("lithica.func.files.get") as get:
        assert posts.update_all_md5_checksums() == (0, 0)
        get.assert_not_called()


def test_warn_about_pending_backfills(backfill_posts, caplog):
    with caplog.at_level("WARNING", logger="lithica.func.posts"):
        posts.warn_about_pending_backfills()
    messages = [record.getMessage() for record in caplog.records]
    assert messages == [
        "4 posts have no image signature, so similar-image search does not "
        "find them. Run 'lithica-admin backfill signatures'.",
        "5 posts have no MD5 checksum, so they cannot be found by MD5. "
        "Run 'lithica-admin backfill md5'.",
    ]


def test_warn_about_pending_backfills_is_silent_when_complete(caplog):
    with caplog.at_level("WARNING", logger="lithica.func.posts"):
        posts.warn_about_pending_backfills()
    assert not caplog.records


def test_backfill_continues_after_an_error(backfill_posts):
    real_get_md5 = util.get_md5
    calls = []

    def failing_once(content):
        calls.append(content)
        if len(calls) == 2:
            raise RuntimeError("disk error")
        return real_get_md5(content)

    with patch("lithica.func.util.get_md5", side_effect=failing_once):
        # second post fails, the two after it are still processed; the post
        # without a file never reaches the checksum
        assert posts.update_all_md5_checksums() == (3, 2)
    assert posts.count_posts_without_md5_checksum() == 2
    assert posts.update_all_md5_checksums() == (1, 1)


def _make_png(width: int, height: int) -> bytes:
    buf = io.BytesIO()
    PILImage.new("RGB", (width, height), (40, 120, 180)).save(buf, format="PNG")
    return buf.getvalue()


def _thumbnail_size(data_dir: str, post: model.Post) -> tuple[int, int]:
    path = os.path.join(data_dir, posts.get_post_thumbnail_path(post))
    with PILImage.open(path) as thumb:
        assert thumb.format == "JPEG"
        return thumb.size


@pytest.mark.parametrize(
    "source_size,expected_size",
    [
        ((2000, 3000), (600, 900)),
        ((3840, 2160), (1067, 600)),
        ((1000, 1000), (600, 600)),
        ((1000, 6000), (200, 1200)),
        ((6000, 1000), (1200, 200)),
        ((400, 600), (400, 600)),
    ],
)
def test_post_thumbnail_sizes_with_defaults(
    tmpdir, config_injector, post_factory, source_size, expected_size
):
    data_dir = str(tmpdir.mkdir("data"))
    defaults = config._file_config("config.yaml.dist")["thumbnails"]
    config_injector(
        enabled_config(
            {
                "data_dir": data_dir,
                "thumbnails": dict(defaults),
                "secret": "test",
                "allow_broken_uploads": False,
            }
        )
    )
    post = post_factory(id=1)
    db.session.add(post)
    posts.update_post_content(post, _make_png(*source_size))
    db.session.flush()
    assert _thumbnail_size(data_dir, post) == expected_size


@pytest.mark.parametrize(
    "custom_size,expected_size",
    [
        ((1200, 800), (900, 600)),
        ((400, 300), (400, 300)),
        ((400, 2400), (200, 1200)),
    ],
)
def test_custom_post_thumbnail_follows_limits(
    tmpdir, config_injector, post_factory, custom_size, expected_size
):
    data_dir = str(tmpdir.mkdir("data"))
    defaults = config._file_config("config.yaml.dist")["thumbnails"]
    config_injector(
        enabled_config(
            {
                "data_dir": data_dir,
                "thumbnails": dict(defaults),
                "secret": "test",
                "allow_broken_uploads": False,
            }
        )
    )
    post = post_factory(id=1)
    db.session.add(post)
    posts.update_post_content(post, _make_png(100, 100))
    posts.update_post_thumbnail(post, _make_png(*custom_size))
    db.session.flush()
    assert _thumbnail_size(data_dir, post) == expected_size


def test_video_post_thumbnail_follows_limits(
    tmpdir, config_injector, post_factory, read_asset
):
    data_dir = str(tmpdir.mkdir("data"))
    defaults = config._file_config("config.yaml.dist")["thumbnails"]
    config_injector(
        enabled_config(
            {
                "data_dir": data_dir,
                "thumbnails": dict(defaults),
                "secret": "test",
                "allow_broken_uploads": False,
            }
        )
    )
    small_video = post_factory(id=1)
    db.session.add(small_video)
    posts.update_post_content(small_video, read_asset("mp4.mp4"))
    db.session.flush()
    assert _thumbnail_size(data_dir, small_video) == (8, 8)

    large_video = post_factory(id=2)
    db.session.add(large_video)
    posts.update_post_content(large_video, images.Image(_make_png(1280, 720)).to_mp4())
    db.session.flush()
    assert _thumbnail_size(data_dir, large_video) == (1067, 600)


def test_create_post_stores_canvas_size_as_shown(
    tmpdir, config_injector, user_factory, tag_category_factory
):
    config_injector(
        enabled_config(
            {
                "data_dir": str(tmpdir.mkdir("data")),
                "thumbnails": {"post_width": 300, "post_height": 300},
                "secret": "test",
                "allow_broken_uploads": False,
            }
        )
    )
    user = user_factory()
    db.session.add_all([user, tag_category_factory(name="default", default=True)])
    photo = PILImage.new("RGB", (800, 400), (30, 80, 140))
    exif = photo.getexif()
    exif[0x0112] = 6
    buf = io.BytesIO()
    photo.save(buf, format="JPEG", exif=exif.tobytes())
    post, _new_tags = posts.create_post(buf.getvalue(), [], user)
    db.session.flush()
    assert (post.canvas_width, post.canvas_height) == (400, 800)
