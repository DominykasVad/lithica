"""Card document writes keep avatar-of and text-referenced embedded-in relations."""

from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor
from copy import deepcopy
from datetime import datetime
from pathlib import Path
from threading import Barrier

import pytest
import sqlalchemy as sa

from lithica import config, db, model, registry
from lithica.func import documents, post_metadata, posts, util
from lithica.modules.cards import data_creation, editing
from lithica.modules.cards.model import CardImage
from lithica.tests.api.http import ok, shipped_config
from lithica.tests.conftest import ApiClient
from lithica.tests.modules import cards


@pytest.fixture(autouse=True)
def privileges(site: Callable[[list[str]], ApiClient]) -> None:
    config.config["privileges"].update(
        {
            "posts:edit:document": "regular",
            "posts:edit:typed_relations": "regular",
            "posts:edit:external_ids": "regular",
            "uploads:create": "regular",
        }
    )


def _upload_media(client: ApiClient, user: model.User, size: int = 40) -> int:
    return ok(
        client.post(
            "/posts",
            user=user,
            body={"safety": "safe"},
            files={"content": cards.picture(size)},
        )
    )["id"]


def _relations(card_id: int) -> set[tuple[int, str]]:
    return {
        (row.from_post_id, row.type)
        for row in db.session.scalars(
            sa.select(model.PostTypedRelation).where(
                model.PostTypedRelation.to_post_id == card_id
            )
        )
    }


def test_create_from_data_adds_embedded_in_for_text_references(
    site: Callable[[list[str]], ApiClient], user: model.User
) -> None:
    client = site(["cards"])
    pic1 = _upload_media(client, user, 41)
    pic2 = _upload_media(client, user, 42)
    other_card = ok(
        client.post(
            "/modules/cards/cards",
            user=user,
            body={"card": cards.v3_card(name="Other"), "safety": "safe"},
        )
    )["post"]["id"]

    card_data = cards.v3_card(
        name="With Refs",
        first_mes=(
            f"![one](lithica:post/{pic1}) "
            f"![missing](lithica:post/999999) "
            f"![huge](lithica:post/99999999999999999) "
            f"![not-media](lithica:post/{other_card})"
        ),
    )
    created = ok(
        client.post(
            "/modules/cards/cards",
            user=user,
            body={
                "card": card_data,
                "safety": "safe",
                "images": [{"role": "avatar", "postId": pic2}],
            },
        )
    )
    card_id = created["post"]["id"]
    assert _relations(card_id) == {(pic1, "embedded-in"), (pic2, "avatar-of")}


def test_existing_typed_relation_not_duplicated_as_embedded_in(
    site: Callable[[list[str]], ApiClient], user: model.User
) -> None:
    client = site(["cards"])
    avatar_id = _upload_media(client, user, 43)
    gallery_id = _upload_media(client, user, 44)

    card_data = cards.v3_card(
        name="Already Related",
        description=f"![a](lithica:post/{avatar_id}) ![g](lithica:post/{gallery_id})",
    )
    card_id = ok(
        client.post(
            "/modules/cards/cards",
            user=user,
            body={
                "card": card_data,
                "safety": "safe",
                "images": [
                    {"role": "avatar", "postId": avatar_id},
                    {"role": "gallery", "postId": gallery_id},
                ],
            },
        )
    )["post"]["id"]
    assert _relations(card_id) == {(avatar_id, "avatar-of"), (gallery_id, "gallery-of")}


def test_update_and_restore_sync_embedded_in_and_avatar_relations(
    site: Callable[[list[str]], ApiClient], user: model.User
) -> None:
    client = site(["cards"])
    avatar_id = _upload_media(client, user, 45)
    pic_a = _upload_media(client, user, 46)
    pic_b = _upload_media(client, user, 47)
    handmade = _upload_media(client, user, 48)
    file_img = _upload_media(client, user, 49)

    card_v0 = cards.v3_card(
        name="Sync Card",
        first_mes=f"![a](lithica:post/{pic_a}) ![f](lithica:post/{file_img})",
    )
    card_id = ok(
        client.post(
            "/modules/cards/cards",
            user=user,
            body={
                "card": card_v0,
                "safety": "safe",
                "externalIds": [{"host": "test", "id": "sync-1"}],
                "images": [{"role": "avatar", "postId": avatar_id}],
            },
        )
    )["post"]["id"]

    # Add a hand-made embedded-in relation and a cards_card_image record.
    card_post = posts.get_post_by_id(card_id)
    post_metadata.relate_posts(
        posts.get_post_by_id(handmade), card_post, "embedded-in", None, user
    )
    db.session.add(
        CardImage(
            card_post_id=card_id,
            uri="embeded://assets/file.png",
            post_id=file_img,
            type="embedded-in",
            asset_type="x-test",
            label=None,
            position=0,
        )
    )
    db.session.flush()

    assert _relations(card_id) == {
        (avatar_id, "avatar-of"),
        (pic_a, "embedded-in"),
        (file_img, "embedded-in"),
        (handmade, "embedded-in"),
    }

    # Update via data_creation: drop pic_a and file_img from text, add pic_b.
    card_v1 = deepcopy(card_v0)
    card_v1["data"]["first_mes"] = f"![b](lithica:post/{pic_b})"
    ok(
        client.post(
            "/modules/cards/cards",
            user=user,
            body={
                "card": card_v1,
                "safety": "safe",
                "externalIds": [{"host": "test", "id": "sync-1"}],
                "onExisting": "update",
                "version": 0,
            },
        )
    )
    # pic_a removed; file_img (cards_card_image) and handmade stay; pic_b added.
    assert _relations(card_id) == {
        (avatar_id, "avatar-of"),
        (pic_b, "embedded-in"),
        (file_img, "embedded-in"),
        (handmade, "embedded-in"),
    }

    # Delete avatar-of relation manually, then restore version 0.
    db.session.execute(
        sa.delete(model.PostTypedRelation).where(
            model.PostTypedRelation.from_post_id == avatar_id,
            model.PostTypedRelation.to_post_id == card_id,
            model.PostTypedRelation.type == "avatar-of",
        )
    )
    db.session.flush()
    assert (avatar_id, "avatar-of") not in _relations(card_id)

    ok(
        client.post(
            f"/post/{card_id}/document-version/0/restore",
            user=user,
            body={"version": 1},
        )
    )
    # Restoring v0 brings back avatar-of and pic_a, and drops pic_b.
    assert _relations(card_id) == {
        (avatar_id, "avatar-of"),
        (pic_a, "embedded-in"),
        (file_img, "embedded-in"),
        (handmade, "embedded-in"),
    }


def test_relation_limit_skips_without_failing_save(
    site: Callable[[list[str]], ApiClient],
    user: model.User,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    client = site(["cards"])
    pic = _upload_media(client, user, 50)
    card_id = ok(
        client.post(
            "/modules/cards/cards",
            user=user,
            body={"card": cards.v3_card(name="Limit"), "safety": "safe"},
        )
    )["post"]["id"]

    def fail_limit(*_args: object, **_kwargs: object) -> None:
        raise post_metadata.InvalidTypedRelationError(
            "A post may have at most 1000 typed relations."
        )

    monkeypatch.setattr(post_metadata, "relate_posts", fail_limit)
    card_post = posts.get_post_by_id(card_id)
    doc = documents.get(card_post)
    updated = deepcopy(doc.data)
    updated["card"]["data"]["description"] = f"![p](lithica:post/{pic})"
    documents.write(card_post, updated, 0, user, "With ref at limit.")
    assert documents.get(card_post).version == 1
    assert _relations(card_id) == set()


def _media_post(checksum: str, now: datetime) -> model.Post:
    post = model.Post()
    post.safety = model.Post.SAFETY_SAFE
    post.type = model.Post.TYPE_IMAGE
    post.mime_type = "image/png"
    post.checksum = checksum
    post.flags = []
    post.creation_time = now
    return post


def test_real_relation_limit_stops_when_card_is_full(
    site: Callable[[list[str]], ApiClient],
    user: model.User,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    client = site(["cards"])
    card_id = ok(
        client.post(
            "/modules/cards/cards",
            user=user,
            body={"card": cards.v3_card(name="Real Limit"), "safety": "safe"},
        )
    )["post"]["id"]

    now = util.utcnow()
    media_rows = [_media_post(f"limit-{i}", now) for i in range(1005)]
    db.session.add_all(media_rows)
    db.session.flush()
    media_ids = [row.post_id for row in media_rows]

    # Pre-fill the card with 998 existing gallery-of relations.
    db.session.add_all(
        [
            model.PostTypedRelation(
                from_post_id=mid,
                to_post_id=card_id,
                type="gallery-of",
                creation_time=now,
                user_id=user.user_id,
            )
            for mid in media_ids[:998]
        ]
    )
    db.session.flush()

    calls = 0
    real_relate = post_metadata.relate_posts

    def counted_relate(
        source: model.Post,
        target: model.Post,
        type_name: str,
        label: str | None,
        actor: model.User | None,
    ) -> model.PostTypedRelation:
        nonlocal calls
        calls += 1
        return real_relate(source, target, type_name, label, actor)

    monkeypatch.setattr(post_metadata, "relate_posts", counted_relate)

    # Save with 7 new references: only 2 fit before 1000, so relate_posts is
    # called exactly twice and the remaining 5 are not even attempted.
    card_post = posts.get_post_by_id(card_id)
    doc = documents.get(card_post)
    updated = deepcopy(doc.data)
    updated["card"]["data"]["description"] = " ".join(
        f"![p](lithica:post/{mid})" for mid in media_ids[998:1005]
    )
    documents.write(card_post, updated, 0, user, "Fill to 1000.")
    assert documents.get(card_post).version == 1
    assert calls == 2
    assert len(_relations(card_id)) == 1000

    # Once already at 1000, another save with new references makes 0 relate calls.
    calls = 0
    updated2 = deepcopy(updated)
    updated2["card"]["data"]["personality"] = " ".join(
        f"![p](lithica:post/{mid})" for mid in media_ids[1000:1005]
    )
    documents.write(card_post, updated2, 1, user, "Already full.")
    assert documents.get(card_post).version == 2
    assert calls == 0
    assert len(_relations(card_id)) == 1000


def test_full_picture_skipped_alone_without_stopping_next_reference(
    site: Callable[[list[str]], ApiClient], user: model.User
) -> None:
    client = site(["cards"])
    card_id = ok(
        client.post(
            "/modules/cards/cards",
            user=user,
            body={"card": cards.v3_card(name="Card With Full Pic"), "safety": "safe"},
        )
    )["post"]["id"]

    now = util.utcnow()
    full_pic = _media_post("full-pic", now)
    free_pic = _media_post("free-pic", now)
    other_cards = [
        model.Post(
            safety=model.Post.SAFETY_SAFE,
            kind="card",
            creation_time=now,
        )
        for _ in range(1000)
    ]
    for p in other_cards:
        p.flags = []
    db.session.add_all([full_pic, free_pic, *other_cards])
    db.session.flush()

    db.session.add_all(
        [
            model.PostTypedRelation(
                from_post_id=full_pic.post_id,
                to_post_id=other.post_id,
                type="gallery-of",
                creation_time=now,
                user_id=user.user_id,
            )
            for other in other_cards
        ]
    )
    db.session.flush()

    card_post = posts.get_post_by_id(card_id)
    doc = documents.get(card_post)
    updated = deepcopy(doc.data)
    updated["card"]["data"]["description"] = (
        f"![full](lithica:post/{full_pic.post_id}) "
        f"![free](lithica:post/{free_pic.post_id})"
    )
    documents.write(card_post, updated, 0, user, "Full pic then free pic.")
    assert documents.get(card_post).version == 1
    assert _relations(card_id) == {(free_pic.post_id, "embedded-in")}


def test_concurrent_opposite_order_references_do_not_deadlock(
    config_injector: Callable[[dict[str, object]], None],
    tmp_path: Path,
    committing_session: object,
) -> None:
    config_injector(shipped_config(str(tmp_path / "data")))
    registry.load(["cards"])
    with db.session_scope():
        category = model.TagCategory("default")
        category.color = "dummy"
        category.order = 1
        category.default = True
        db.session.add(category)
        owner = model.User(
            name="concurrent_editor",
            password_salt="s",
            password_hash="h",
            email="c@example.com",
            rank=model.User.RANK_ADMINISTRATOR,
            creation_time=util.utcnow(),
            avatar_style=model.User.AVATAR_GRAVATAR,
        )
        db.session.add(owner)
        db.session.flush()
        user_id = owner.user_id

        now = util.utcnow()
        pics = [_media_post(f"dl-{i}", now) for i in range(60)]
        db.session.add_all(pics)
        db.session.flush()
        pic_ids = [p.post_id for p in pics]

        base1 = cards.v3_card(name="Card A")
        base1["data"].pop("character_book", None)
        base2 = cards.v3_card(name="Card B")
        base2["data"].pop("character_book", None)
        card1, _, _, _ = data_creation.create_card(
            base1, owner, data_creation.Options(safety="safe"), []
        )
        card2, _, _, _ = data_creation.create_card(
            base2, owner, data_creation.Options(safety="safe"), []
        )
        card1_id, card2_id = card1.post_id, card2.post_id
        db.session.commit()

    barrier = Barrier(2)

    def save_card(card_id: int, ordered_pics: list[int]) -> int:
        with db.session_scope():
            actor = db.session.get(model.User, user_id)
            assert actor is not None
            post = posts.get_post_by_id(card_id)
            doc = documents.get(post)
            edited = deepcopy(doc.data["card"])
            edited["data"]["description"] = " ".join(
                f"![p](lithica:post/{pid})" for pid in ordered_pics
            )
            barrier.wait(10)
            version, changed = editing.update_card(
                post,
                0,
                actor,
                card=edited,
                has_card=True,
                lorebooks=None,
                has_lorebooks=False,
                avatar=None,
                has_avatar=False,
                keep_old_avatar=False,
                note="Concurrent refs.",
            )
            assert changed is True
            db.session.commit()
            return version

    with ThreadPoolExecutor(max_workers=2) as pool:
        f1 = pool.submit(save_card, card1_id, pic_ids)
        f2 = pool.submit(save_card, card2_id, list(reversed(pic_ids)))
        assert f1.result(30) == 1
        assert f2.result(30) == 1

    with db.session_scope():
        assert _relations(card1_id) == {(pid, "embedded-in") for pid in pic_ids}
        assert _relations(card2_id) == {(pid, "embedded-in") for pid in pic_ids}
