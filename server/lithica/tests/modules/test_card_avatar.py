"""Main avatars survive compatible restores and obey post visibility."""

import zlib
from collections.abc import Callable
from copy import deepcopy

from lithica import config, db, model
from lithica.func import documents, posts
from lithica.modules.cards.model import Card
from lithica.tests.api.http import ok
from lithica.tests.conftest import ApiClient
from lithica.tests.modules import cards
from lithica.tests.modules.test_card_file_replace import replace
from lithica.tests.modules.test_card_upload_documents import upload


def test_avatar_schema_restore_delete_and_replace(
    site: Callable[[list[str]], ApiClient], user: model.User
) -> None:
    client = site(["cards"])
    config.config["privileges"]["posts:edit:typed_relations"] = "regular"
    post_id = upload(client, user, cards.v2_card())
    image = ok(
        client.post(
            "/posts",
            user=user,
            body={"safety": "safe"},
            files={"content": cards.picture(40)},
        )
    )["id"]
    post = posts.get_post_by_id(post_id)
    document = documents.get(post)
    assert document.schema_version == 2 and document.data["avatar"] is not None
    data = deepcopy(document.data)
    data["avatar"] = image
    documents.write(post, data, 0, user)
    assert db.session.get(Card, post_id).avatar_post_id == image
    avatar = ok(client.get(f"/modules/cards/post/{post_id}", user=user))["avatar"]
    assert avatar["id"] == image
    assert avatar["mimeType"] == "image/png"
    ok(
        replace(
            client, user, post_id, cards.png_card(cards.v2_card(name="New"), shade=80)
        )
    )
    new_avatar = documents.get(post).data["avatar"]
    assert new_avatar is not None and new_avatar != image
    db.session.delete(posts.get_post_by_id(new_avatar))
    db.session.delete(posts.get_post_by_id(image))
    db.session.flush()
    db.session.expire_all()
    assert db.session.get(Card, post_id).avatar_post_id is None
    restored = documents.restore(post, 1, 2, user)
    assert restored.data["avatar"] is None
    # Restoring a real pre-bump history row goes through the same validator.
    old = deepcopy(data)
    old.pop("avatar")
    legacy = documents.get_version(post, 0)
    legacy.schema_version = 1
    legacy.data = zlib.compress(documents.encode_content(old))
    db.session.flush()
    restored = documents.restore(post, 0, 3, user)
    assert restored.schema_version == 2 and restored.data["avatar"] is None


def test_avatar_hidden_from_card_and_batched_field(
    site: Callable[[list[str]], ApiClient],
    user: model.User,
    user_factory: Callable[..., model.User],
) -> None:
    client = site(["cards"])
    config.config["privileges"]["posts:view"] = "anonymous"
    post_id = upload(client, user, cards.v2_card())
    image = ok(
        client.post(
            "/posts",
            user=user,
            body={"safety": "safe", "tags": ["nsfw"]},
            files={"content": cards.picture(40)},
        )
    )["id"]
    post = posts.get_post_by_id(post_id)
    data = deepcopy(documents.get(post).data)
    data["avatar"] = image
    documents.write(post, data, 0, user)
    config.config["visibility"] = "nsfw-login"
    anonymous = user_factory(rank=model.User.RANK_ANONYMOUS)
    answer = ok(client.get(f"/modules/cards/post/{post_id}", user=anonymous))
    assert answer["avatar"] is None
    answer = ok(
        client.get(f"/post/{post_id}", user=anonymous, query={"fields": "card"})
    )
    assert answer["card"]["avatar"] is None
    card_field = ok(
        client.get(f"/post/{post_id}", user=user, query={"fields": "card"})
    )["card"]
    assert card_field["avatar"]["id"] == image
    assert card_field["avatar"]["mimeType"] == "image/png"
    card_answer = ok(client.get(f"/modules/cards/post/{post_id}", user=user))
    assert card_answer["avatar"]["id"] == image
    assert card_answer["avatar"]["mimeType"] == "image/png"


def test_fileless_card_has_null_format(
    site: Callable[[list[str]], ApiClient], user: model.User
) -> None:
    client = site(["cards"])
    post = posts.create_fileless_post("card", user)
    db.session.flush()
    documents.create(
        post, "card", {"spec": "card_v1", "card": cards.V1_CARD, "lorebooks": []}, user
    )
    answer = ok(client.get(f"/modules/cards/post/{post.post_id}", user=user))
    assert answer["format"] is None
    assert answer["avatar"] is None


def test_avatar_listed_on_card_version_and_list_not_images(
    site: Callable[[list[str]], ApiClient], user: model.User
) -> None:
    client = site(["cards"])
    post_id = upload(client, user, cards.v2_card())

    # Card's file-extracted avatar starts unlisted; images omit listed.
    card_answer = ok(client.get(f"/modules/cards/post/{post_id}", user=user))
    avatar_id = card_answer["avatar"]["id"]
    assert card_answer["avatar"]["listed"] is False
    assert card_answer["images"]
    assert all("listed" not in item["post"] for item in card_answer["images"])

    version_answer = ok(
        client.get(f"/modules/cards/post/{post_id}/document-version/0", user=user)
    )
    assert version_answer["card"]["avatar"]["listed"] is False

    listed_cards = ok(
        client.get(
            "/posts",
            user=user,
            query={"query": f"id:{post_id}", "fields": "id,card"},
        )
    )["results"]
    assert listed_cards[0]["card"]["avatar"]["listed"] is False

    # Listing the avatar post updates listed everywhere CardAvatar appears.
    avatar_post = posts.get_post_by_id(avatar_id)
    avatar_post.listed = True
    db.session.flush()

    card_answer = ok(client.get(f"/modules/cards/post/{post_id}", user=user))
    assert card_answer["avatar"]["listed"] is True
    assert all("listed" not in item["post"] for item in card_answer["images"])

    version_answer = ok(
        client.get(f"/modules/cards/post/{post_id}/document-version/0", user=user)
    )
    assert version_answer["card"]["avatar"]["listed"] is True

    listed_cards = ok(
        client.get(
            "/posts",
            user=user,
            query={"query": f"id:{post_id}", "fields": "id,card"},
        )
    )["results"]
    assert listed_cards[0]["card"]["avatar"]["listed"] is True
