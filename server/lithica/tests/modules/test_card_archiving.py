import logging
from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from threading import Event
from time import sleep
from unittest.mock import patch

import pytest

from lithica import config, db, errors, model, registry
from lithica.func import documents, jobs, net, posts, util
from lithica.modules.cards import archived_links, archiving, image_links
from lithica.modules.cards.documents import split_card
from lithica.modules.cards.model import ArchivedLink, Card
from lithica.tests.api.http import assert_error, ok, shipped_config
from lithica.tests.conftest import ApiClient
from lithica.tests.func.test_net_download_guard import (
    PUBLIC_IP,
    _WebServer,
)
from lithica.tests.func.test_net_download_guard import (
    network as network,
)
from lithica.tests.func.test_net_download_guard import (
    web as web,
)
from lithica.tests.modules import cards
from lithica.tests.modules.test_card_data_creation import create, external
from lithica.tests.modules.test_card_file_replace import replace as replace_file
from lithica.tests.modules.test_card_upload_documents import upload


@pytest.fixture
def client(site: Callable[[list[str]], ApiClient]) -> ApiClient:
    config.config["privileges"].update(
        {
            "posts:view": "anonymous",
            "posts:edit:document": "regular",
            "posts:edit:external_ids": "regular",
            "posts:edit:typed_relations": "regular",
            "uploads:create": "regular",
        }
    )
    return site(["cards"])


def _path(post_id: int) -> str:
    return f"/modules/cards/post/{post_id}"


def _card(client: ApiClient, user: model.User, *urls: str, **options: object) -> int:
    raw = cards.v3_card(first_mes=" ".join(f"![private-alt]({url})" for url in urls))
    return ok(create(client, user, raw, **options))["post"]["id"]


def _queue(client: ApiClient, user: model.User, post_id: int, **options: bool) -> bool:
    return ok(client.post(f"{_path(post_id)}/archive", user=user, body=options))[
        "queued"
    ]


def _archive(client: ApiClient, user: model.User | None, post_id: int, **body: object):
    return client.post(f"{_path(post_id)}/archive", user=user, body=body)


def _answer(client: ApiClient, user: model.User | None, post_id: int) -> dict:
    return ok(client.get(_path(post_id), user=user))


def test_archive_downloads_inherits_and_reuses(client, user, web, monkeypatch) -> None:
    monkeypatch.setitem(config.config, "allow_private_downloads", True)
    monkeypatch.setitem(config.config, "max_dl_filesize", 8192)
    monkeypatch.setattr(net, "DOWNLOAD_TIMEOUT", 0.3)
    base = f"http://127.0.0.1:{web.port}"
    png = cards.picture(70)
    web.routes.update(
        {
            "/ok": (200, {}, png),
            "/too-large": (200, {}, b"x" * 8193),
            "/not-media": (200, {}, b"hello"),
            "/missing": (404, {}, b"missing"),
        }
    )
    first = _card(
        client,
        user,
        *(base + suffix for suffix in web.routes),
        safety="unsafe",
        tags=["nsfw"],
    )
    original_hash = db.session.get(Card, first).data_hash
    assert _queue(client, user, first)
    assert not _queue(client, user, first)
    assert _answer(client, user, first)["archiveQueued"] is True
    assert jobs.work_once()
    answer = _answer(client, user, first)
    assert answer["archiveQueued"] is False
    assert [link["status"] for link in answer["links"]] == [
        "archived",
        "failed",
        "failed",
        "failed",
    ]
    assert [link["reason"] for link in answer["links"]] == [
        None,
        "too-large",
        "not-media",
        "failed",
    ]
    assert all(
        link["attempts"] == 1 and link["lastAttemptTime"] for link in answer["links"]
    )
    picture = posts.get_post_by_id(answer["links"][0]["post"]["id"])
    assert (picture.kind, picture.listed, picture.safety, picture.source) == (
        "media",
        False,
        "unsafe",
        base + "/ok",
    )
    assert [tag.first_name for tag in picture.tags] == ["nsfw"]
    assert db.session.get(Card, first).data_hash == original_hash
    assert documents.get(posts.get_post_by_id(first)).version == 0
    assert all(link["post"] is None for link in answer["links"][1:])

    second = _card(client, user, base + "/ok", base + "/another")
    web.routes["/another"] = (200, {}, png)
    web.requests.clear()
    assert _queue(client, user, second)
    assert jobs.work_once()
    assert [path for _, path in web.requests] == ["/another"]
    assert all(
        link["post"]["id"] == picture.post_id
        for link in _answer(client, user, second)["links"]
    )
    assert {
        (relation.to_post_id, relation.type)
        for relation in db.session.query(model.PostTypedRelation).filter_by(
            from_post_id=picture.post_id
        )
    } == {(first, "archived-from"), (second, "archived-from")}


def _relation_types(post_id: int) -> set[tuple[int, str]]:
    return {
        (relation.from_post_id, relation.type)
        for relation in db.session.query(model.PostTypedRelation).filter_by(
            to_post_id=post_id
        )
    }


def test_picture_named_only_in_the_character_note(
    client, user, web, monkeypatch
) -> None:
    monkeypatch.setitem(config.config, "allow_private_downloads", True)
    web.routes["/note"] = (200, {}, cards.picture(74))
    url = f"http://127.0.0.1:{web.port}/note"
    raw = cards.v3_card(
        extensions={"depth_prompt": {"prompt": f"See ![it]({url})", "depth": 2}}
    )
    post_id = ok(create(client, user, raw))["post"]["id"]
    assert [link["url"] for link in _answer(client, user, post_id)["links"]] == [url]
    assert _queue(client, user, post_id) and jobs.work_once()
    picture = _answer(client, user, post_id)["links"][0]["post"]["id"]

    export = {"format": "json", "spec": "v3"}
    exported = client.post(f"{_path(post_id)}/export", user=user, body=export).json()
    note = exported["data"]["extensions"]["depth_prompt"]
    assert note["prompt"] == f"See ![it]({url})" and note["depth"] == 2

    path = f"{_path(post_id)}/archived-links/replace"
    assert ok(client.post(path, user=user, body={"version": 0}))["replaced"] == 1
    answer = _answer(client, user, post_id)
    assert answer["characterNote"]["prompt"] == f"See ![it](lithica:post/{picture})"
    assert [item["id"] for item in answer["references"]] == [picture]

    re_exported = client.post(f"{_path(post_id)}/export", user=user, body=export).json()
    assert (
        re_exported["data"]["extensions"]["depth_prompt"]["prompt"]
        == f"See ![it]({url})"
    )

    other = cards.v3_card(
        name="Other",
        extensions={"depth_prompt": {"prompt": f"![it](lithica:post/{picture})"}},
    )
    other["data"].pop("character_book", None)
    other_id = ok(create(client, user, other))["post"]["id"]
    assert _relation_types(other_id) == {(picture, "embedded-in")}
    other["data"]["extensions"]["depth_prompt"]["prompt"] = "Nothing"
    ok(client.put(_path(other_id), user=user, body={"version": 0, "card": other}))
    assert _relation_types(other_id) == set()


def test_job_failure_diagnostics_do_not_expose_card_text(
    client, user, web, network, monkeypatch, caplog
) -> None:
    monkeypatch.setattr(net, "DOWNLOAD_TIMEOUT", 0.1)
    network.hosts.update(
        {
            "private-card.test": ["10.0.0.37"],
            "public-card.test": [PUBLIC_IP],
            "refused-card.test": [PUBLIC_IP],
        }
    )

    def timeout() -> tuple[int, dict[str, str], bytes]:
        sleep(0.4)
        return 200, {}, b""

    web.routes["/secret-timeout"] = timeout
    web.routes["/secret-redirect"] = (
        302,
        {"Location": "http://private-card.test/secret"},
        b"",
    )
    refused = "http://private-card.test/secret"
    post_id = _card(
        client,
        user,
        refused,
        "http://public-card.test/secret-redirect",
        "http://public-card.test/secret-timeout",
    )
    with caplog.at_level(logging.INFO, logger=archiving.__name__):
        assert _queue(client, user, post_id)
        assert jobs.work_once()
    assert network.connections == [PUBLIC_IP, PUBLIC_IP]
    assert [link["reason"] for link in _answer(client, user, post_id)["links"]] == [
        "failed",
        "failed",
        "failed",
    ]
    assert "found=3 archived=0 reused=0 failed=3" in caplog.text

    other = _card(client, user, "http://refused-card.test/secret-connection")
    with (
        caplog.at_level(logging.INFO, logger=archiving.__name__),
        patch.object(
            net.socket,
            "create_connection",
            side_effect=ConnectionRefusedError("10.0.0.38"),
        ),
    ):
        assert _queue(client, user, other)
        assert jobs.work_once()
    assert _answer(client, user, other)["links"][0]["reason"] == "failed"
    for value in ("private-alt", "card.test", "/secret", "10.0.0.37", "10.0.0.38"):
        assert value not in caplog.text

    caplog.clear()
    assert_error(
        client.post("/uploads", user=user, body={"contentUrl": refused}),
        net.DownloadError,
        net.GENERIC_DOWNLOAD_ERROR,
    )
    assert "Download from host 'private-card.test' failed" in caplog.text
    assert "10.0.0.37" in caplog.text


@pytest.mark.parametrize("privilege", ["uploads:create", "posts:edit:typed_relations"])
def test_archive_requires_both_privileges(client, user, privilege) -> None:
    post_id = _card(client, user, "https://unused.test/a")
    config.config["privileges"][privilege] = "moderator"
    assert (
        client.post(f"{_path(post_id)}/archive", user=user, body={}).status_code == 403
    )
    assert db.session.query(model.Job).filter_by(type=archiving.JOB).count() == 0


def test_batches_and_only_retries_failures_on_request(
    client, user, web, monkeypatch
) -> None:
    monkeypatch.setitem(config.config, "allow_private_downloads", True)
    urls = [f"http://127.0.0.1:{web.port}/{i}" for i in range(12)]
    post_id = _card(client, user, *urls)
    assert _queue(client, user, post_id)
    assert jobs.work_once()
    assert len(web.requests) == 10
    assert _answer(client, user, post_id)["archiveQueued"]
    assert jobs.work_once()
    assert len(web.requests) == 12
    assert not _answer(client, user, post_id)["archiveQueued"]
    assert _queue(client, user, post_id, retryFailed=False)
    assert jobs.work_once()
    assert len(web.requests) == 12
    assert _queue(client, user, post_id)  # true by default
    assert jobs.work_once() and jobs.work_once()
    assert len(web.requests) == 24
    assert not jobs.work_once()
    assert {row.attempts for row in db.session.query(ArchivedLink)} == {2}


def _chosen_jobs() -> list[list[str]]:
    rows = db.session.query(model.Job).filter_by(type=archiving.JOB)
    return [
        job.payload["urls"]
        for job in rows.order_by(model.Job.id)
        if "urls" in job.payload
    ]


def test_chosen_links_are_downloaded_whether_saved_or_not(
    client, user, web, monkeypatch
) -> None:
    monkeypatch.setitem(config.config, "allow_private_downloads", True)
    base = f"http://127.0.0.1:{web.port}/"
    post_id = _card(client, user, base + "saved", base + "other")
    web.routes["/draft"] = (200, {}, cards.picture(75))

    # twice the same address is one
    urls = [base + "draft", base + "draft"]
    assert ok(_archive(client, user, post_id, urls=urls)) == {"queued": True}
    assert _chosen_jobs() == [[base + "draft"]]
    assert _answer(client, user, post_id)["archiveQueued"]
    assert jobs.work_once() and not jobs.work_once()
    assert [path for _, path in web.requests] == ["/draft"]
    row = db.session.query(ArchivedLink).one()
    assert (row.card_post_id, row.url, row.status) == (
        post_id,
        base + "draft",
        "archived",
    )
    answer = _answer(client, user, post_id)
    assert not answer["archiveQueued"]
    assert [link["status"] for link in answer["links"]] == ["new", "new"]
    assert _relation_types(post_id) == {(row.post_id, "archived-from")}
    assert documents.get(posts.get_post_by_id(post_id)).version == 0

    # one alone is "try again", and only without retryFailed: false
    for retry, attempts in ((True, 1), (False, 1), (True, 2)):
        body = {"urls": [base + "saved"], "retryFailed": retry}
        assert ok(_archive(client, user, post_id, **body))["queued"]
        assert jobs.work_once() and not jobs.work_once()
        links = _answer(client, user, post_id)["links"]
        assert [link["attempts"] for link in links] == [attempts, 0]


def test_chosen_links_are_split_over_jobs(client, user, web, monkeypatch) -> None:
    monkeypatch.setitem(config.config, "allow_private_downloads", True)
    base = f"http://127.0.0.1:{web.port}/"
    post_id = _card(client, user, base + "saved")
    urls = [f"{base}{i}" for i in range(23)]
    assert ok(_archive(client, user, post_id, urls=urls))["queued"]
    assert _chosen_jobs() == [urls[:10], urls[10:20], urls[20:]]
    # neither kind of request is dropped for the other
    assert _queue(client, user, post_id)
    assert not _queue(client, user, post_id)
    assert ok(_archive(client, user, post_id, urls=[base + "late"]))["queued"]
    for _ in range(5):
        assert _answer(client, user, post_id)["archiveQueued"]
        assert jobs.work_once()
    assert not _answer(client, user, post_id)["archiveQueued"]
    assert not jobs.work_once()
    assert {path for _, path in web.requests} == {
        "/saved",
        "/late",
        *(f"/{i}" for i in range(23)),
    }


def test_long_chosen_addresses_fit_in_the_payloads(client, user) -> None:
    # each character takes 12 bytes in the payload
    urls = [
        f"https://images.test/{i}/".ljust(image_links.MAX_URL_LENGTH, "\U0001f600")
        for i in range(5)
    ]
    post_id = _card(client, user)
    assert ok(_archive(client, user, post_id, urls=urls))["queued"]
    assert _chosen_jobs() == [urls[:2], urls[2:4], urls[4:]]


def test_chosen_addresses_are_checked(client, user, monkeypatch) -> None:
    saved = "https://images.test/saved"
    unsaved = "https://images.test/unsaved"
    target = "https://images.test/"
    post_id = _card(client, user, saved)
    refused = [
        "ftp://images.test/a",
        "file:///etc/passwd",
        "https://",
        "//images.test/a",
        "images.test/a",
        "",
        f" {unsaved}",
        "http://[bad/",
        "lithica:post/1",
        target.ljust(image_links.MAX_URL_LENGTH + 1, "x"),
        unsaved + "\x00",
    ]
    for url in refused:
        assert_error(
            _archive(client, user, post_id, urls=[saved, url]), errors.ValidationError
        )
    for urls in ([], None, unsaved, [1], [f"{target}{i}" for i in range(501)]):
        assert_error(_archive(client, user, post_id, urls=urls), errors.ValidationError)

    # who may not change the card may download only what it already has
    config.config["privileges"]["posts:edit:document"] = "moderator"
    assert _archive(client, user, post_id, urls=[saved, unsaved]).status_code == 403
    assert db.session.query(model.Job).filter_by(type=archiving.JOB).count() == 0
    assert _archive(client, user, post_id, urls=[saved]).status_code == 200
    for privilege in ("uploads:create", "posts:edit:typed_relations"):
        with monkeypatch.context() as patched:
            patched.setitem(config.config["privileges"], privilege, "moderator")
            assert _archive(client, user, post_id, urls=[saved]).status_code == 403


def test_every_link_of_a_long_card_counts_as_saved(client, user) -> None:
    urls = [f"https://images.test/{i}" for i in range(image_links.MAX_LINKS + 1)]
    post_id = _card(client, user, *urls)
    config.config["privileges"]["posts:edit:document"] = "moderator"
    assert _archive(client, user, post_id, urls=urls[-1:]).status_code == 200


def test_chosen_links_need_a_visible_card(client, user, monkeypatch) -> None:
    urls = ["https://images.test/a"]
    picture = ok(
        client.post(
            "/posts",
            user=user,
            body={"safety": "safe"},
            files={"content": cards.picture(76)},
        )
    )["id"]
    assert_error(
        _archive(client, user, picture, urls=urls), documents.DocumentNotFoundError
    )
    monkeypatch.setitem(config.config, "visibility", "nsfw-login")
    hidden = _card(client, user, tags=["nsfw"])
    config.config["privileges"].update(
        dict.fromkeys(("posts:edit:typed_relations", "uploads:create"), "anonymous")
    )
    assert_error(_archive(client, None, hidden, urls=urls), posts.PostNotFoundError)


def test_failed_job_does_not_keep_the_card_queued(client, user) -> None:
    post_id = _card(client, user, "https://images.test/a")
    assert _queue(client, user, post_id)
    db.session.query(model.Job).update({"status": "failed"})
    db.session.commit()
    assert not _answer(client, user, post_id)["archiveQueued"]
    assert _queue(client, user, post_id)
    assert _answer(client, user, post_id)["archiveQueued"]


@pytest.mark.parametrize("changed", ["checksum", "deleted"])
def test_chosen_links_outlive_the_file_but_not_the_card(
    client, user, web, monkeypatch, changed
) -> None:
    monkeypatch.setitem(config.config, "allow_private_downloads", True)
    url = f"http://127.0.0.1:{web.port}/draft"
    post_id = upload(client, user, cards.v3_card())
    assert ok(_archive(client, user, post_id, urls=[url]))["queued"]
    if changed == "deleted":
        db.session.delete(posts.get_post_by_id(post_id))
        db.session.commit()
    else:
        raw = cards.v3_card(name="Changed")
        ok(replace_file(client, user, post_id, cards.png_card(raw)))
    assert jobs.work_once()
    assert db.session.query(model.Job).filter_by(status="done").count() == 1
    assert len(web.requests) == (1 if changed == "checksum" else 0)
    rows = db.session.query(ArchivedLink).all()
    assert [row.url for row in rows] == ([url] if changed == "checksum" else [])


@pytest.mark.parametrize("changed", ["checksum", "deleted"])
def test_stale_job_leaves_changed_or_deleted_card_alone(
    client, user, web, changed
) -> None:
    url = f"http://127.0.0.1:{web.port}/unused"
    post_id = upload(client, user, cards.v3_card(first_mes=f"![unused]({url})"))
    assert _queue(client, user, post_id)
    if changed == "deleted":
        db.session.delete(posts.get_post_by_id(post_id))
        db.session.commit()
    else:
        raw = cards.v3_card(name="Changed", first_mes=f"![unused]({url})")
        ok(replace_file(client, user, post_id, cards.png_card(raw)))
    assert jobs.work_once()
    assert not web.requests
    assert db.session.query(ArchivedLink).count() == 0
    if changed == "checksum":
        assert not db.session.get(Card, post_id).archive_queued


@pytest.mark.parametrize("change", ["edit", "delete", "record"])
def test_card_can_change_while_archive_download_is_blocked(
    change: str,
    committing_session: None,
    monkeypatch: pytest.MonkeyPatch,
    tmp_path: Path,
    user_factory: Callable[..., model.User],
    tag_category_factory: Callable[..., model.TagCategory],
    web: _WebServer,
) -> None:
    monkeypatch.setattr(
        config,
        "config",
        shipped_config(str(tmp_path), modules=["cards"], allow_private_downloads=True),
    )
    registry.load_configured()
    downloading, release = Event(), Event()

    def image() -> tuple[int, dict[str, str], bytes]:
        downloading.set()
        assert release.wait(10)
        return 200, {}, cards.picture(73)

    web.routes["/image"] = image
    url = f"http://127.0.0.1:{web.port}/image"
    with db.session_scope():
        user = user_factory(rank=model.User.RANK_ADMINISTRATOR)
        db.session.add_all([user, tag_category_factory(name="default", default=True)])
        db.session.flush()
        post = posts.create_fileless_post("card", user)
        data, _ = split_card("card_v3", cards.v3_card(first_mes=f"![image]({url})"))
        documents.create(post, "card", data, user)
        assert archiving.queue(post, True, user)
        post_id = post.post_id
        db.session.commit()

    def change_card() -> None:
        with db.session_scope():
            post = posts.get_post_by_id(post_id)
            if change == "delete":
                posts.delete(post, defer_files=True)
            else:
                document = documents.get(post, lock=True)
                if change == "edit":
                    document.data["card"]["data"]["name"] = "Edited during download"
                    documents.write(post, document.data, document.version, post.user)
                else:
                    db.session.add(
                        ArchivedLink(
                            card_post_id=post_id,
                            url=url,
                            url_hash=archived_links.url_hash(url),
                            status="failed",
                            reason="not-media",
                            attempts=1,
                            last_attempt_time=util.utcnow(),
                        )
                    )
            db.session.commit()

    with ThreadPoolExecutor(max_workers=2) as pool:
        worker = pool.submit(jobs.work_once)
        try:
            assert downloading.wait(5)
            pool.submit(change_card).result(timeout=3)
        finally:
            release.set()
        assert worker.result(timeout=10)

    with db.session_scope():
        assert db.session.query(model.Job).one().status == "done"
        if change == "edit":
            post = posts.get_post_by_id(post_id)
            assert documents.get(post).version == 1
            row = db.session.query(ArchivedLink).one()
            assert row.status == "archived"
            assert posts.get_post_by_id(row.post_id).source == url
        else:
            assert db.session.query(model.Post).filter_by(kind="media").count() == 0
            assert not any(path.is_file() for path in tmp_path.rglob("*"))
            if change == "delete":
                assert db.session.get(model.Post, post_id) is None
                assert db.session.query(ArchivedLink).count() == 0
            else:
                row = db.session.query(ArchivedLink).one()
                assert (row.status, row.reason, row.attempts) == (
                    "failed",
                    "not-media",
                    1,
                )


def test_hidden_duplicate_is_unavailable_and_visible_posts_are_filtered(
    client, user, web, monkeypatch
) -> None:
    monkeypatch.setitem(config.config, "visibility", "nsfw-login")
    monkeypatch.setitem(config.config, "allow_private_downloads", True)
    web.routes["/image"] = (200, {}, cards.picture(72))
    url = f"http://127.0.0.1:{web.port}/image"
    source = _card(client, user, url, tags=["nsfw"])
    assert _queue(client, user, source) and jobs.work_once()
    hidden = _answer(client, user, source)["links"][0]["post"]["id"]
    public = _card(client, user, url, f"lithica:post/{hidden}")
    assert _queue(client, user, public) and jobs.work_once()
    guest = _answer(client, None, public)
    assert guest["links"][0]["status"] == "archived"
    assert guest["links"][0]["post"] is None
    assert guest["references"] == [{"id": hidden, "post": None, "originalUrls": []}]
    reference = _answer(client, user, public)["references"][0]
    assert reference["post"]["id"] == hidden
    assert reference["originalUrls"] == [url]

    orphan = _card(client, user, url, f"lithica:post/{hidden + 999}")
    posts.get_post_by_id(orphan).user = None
    db.session.commit()
    assert _queue(client, user, orphan) and jobs.work_once()
    failed = _answer(client, user, orphan)["links"][0]
    assert (failed["status"], failed["reason"], failed["post"]) == (
        "failed",
        "unavailable",
        None,
    )
    assert [path for _, path in web.requests] == ["/image", "/image"]

    db.session.delete(posts.get_post_by_id(hidden))
    db.session.commit()
    assert _answer(client, user, public)["links"][0]["status"] == "new"


def test_automatic_rules_and_document_write_triggers(
    client, user, web, monkeypatch
) -> None:
    monkeypatch.setitem(config.config, "allow_private_downloads", True)
    settings = config.config["cards"]
    settings["archive_mode"] = "automatic"
    url = f"http://127.0.0.1:{web.port}/missing"
    no_rule = _card(client, user, url)
    assert not _answer(client, user, no_rule)["archiveQueued"]
    settings["archive_creators"] = ["  SOMEBODY "]
    settings["archive_tags"] = ["ARCHIVE_TAG"]

    raw = cards.v3_card(first_mes=f"![image]({url})")
    upload_id = upload(client, user, raw)
    assert _answer(client, user, upload_id)["archiveQueued"]
    assert jobs.work_once()
    assert _answer(client, user, upload_id)["links"][0]["attempts"] == 1

    next_raw = cards.v3_card(
        name="Replacement", first_mes=f"![image]({url}) ![x]({url}/x)"
    )
    ok(replace_file(client, user, upload_id, cards.png_card(next_raw)))
    assert _answer(client, user, upload_id)["archiveQueued"]
    assert jobs.work_once()
    assert [link["attempts"] for link in _answer(client, user, upload_id)["links"]] == [
        1,
        1,
    ]

    tag_raw = cards.v3_card(
        name="Tagged data", creator="unmatched", first_mes=f"![a]({url})"
    )
    post_id = ok(
        create(client, user, tag_raw, tags=["archive_tag"], externalIds=external(7))
    )["post"]["id"]
    assert _answer(client, user, post_id)["archiveQueued"]
    assert jobs.work_once()
    tag_raw["data"]["first_mes"] = "No links"
    ok(create(client, user, tag_raw, externalIds=external(7), onExisting="update"))
    assert _answer(client, user, post_id)["archiveQueued"]
    assert jobs.work_once()
    assert not _answer(client, user, post_id)["links"]

    ok(
        client.post(
            f"/post/{post_id}/document-version/0/restore",
            user=user,
            body={"version": 1},
        )
    )
    assert _answer(client, user, post_id)["archiveQueued"]
    assert jobs.work_once()
    assert _answer(client, user, post_id)["links"][0]["attempts"] == 1
    assert len(web.requests) == 3


def test_identical_document_file_replace_can_trigger_automatic_archiving(
    client, user, web, monkeypatch
) -> None:
    monkeypatch.setitem(config.config, "allow_private_downloads", True)
    settings = config.config["cards"]
    settings["archive_mode"] = "automatic"
    settings["archive_tags"] = ["archive_tag"]
    url = f"http://127.0.0.1:{web.port}/missing"
    raw = cards.v3_card(first_mes=f"![image]({url})")
    post_id = upload(client, user, raw)
    post = posts.get_post_by_id(post_id)
    posts.update_post_tags(post, ["archive_tag"])
    db.session.commit()
    assert not _answer(client, user, post_id)["archiveQueued"]

    carrier = cards.png_with(cards.compressed_text_chunk(b"chara", cards.encoded(raw)))
    ok(replace_file(client, user, post_id, carrier))
    assert documents.get(post).version == 0
    assert _answer(client, user, post_id)["archiveQueued"]
    assert jobs.work_once()
    assert len(web.requests) == 1


def test_archive_and_swap_unencoded_address_in_card(client, user, web, network) -> None:
    network.hosts["public.example"] = [PUBLIC_IP]
    non_ascii_url = "http://public.example/ą.png"
    space_url = "http://public.example/a b.png"
    web.routes["/%C4%85.png"] = (200, {}, cards.picture(71))
    web.routes["/a%20b.png"] = (200, {}, cards.picture(72))

    raw = cards.v3_card(first_mes=f'![one]({non_ascii_url}) <img src="{space_url}">')
    post_id = ok(create(client, user, raw))["post"]["id"]
    assert [link["url"] for link in _answer(client, user, post_id)["links"]] == [
        non_ascii_url,
        space_url,
    ]
    assert _queue(client, user, post_id) and jobs.work_once()
    assert web.requests == [
        ("public.example", "/%C4%85.png"),
        ("public.example", "/a%20b.png"),
    ]

    answer = _answer(client, user, post_id)
    assert [(link["url"], link["status"]) for link in answer["links"]] == [
        (non_ascii_url, "archived"),
        (space_url, "archived"),
    ]
    first_media = posts.get_post_by_id(answer["links"][0]["post"]["id"])
    second_media = posts.get_post_by_id(answer["links"][1]["post"]["id"])
    assert first_media.source == non_ascii_url
    assert second_media.source == space_url
    stored_urls = {
        row.url
        for row in db.session.query(ArchivedLink).filter_by(card_post_id=post_id)
    }
    assert stored_urls == {non_ascii_url, space_url}

    log = ok(client.get(f"{_path(post_id)}/archived-links/log", user=user))
    assert [entry["url"] for entry in log["links"]] == sorted(
        [non_ascii_url, space_url]
    )

    swapped = ok(
        client.post(
            f"{_path(post_id)}/archived-links/replace",
            user=user,
            body={"version": 0},
        )
    )
    assert swapped["replaced"] == 2
    after = _answer(client, user, post_id)
    assert after["firstMessage"] == (
        f"![one](lithica:post/{first_media.post_id}) "
        f'<img src="lithica:post/{second_media.post_id}">'
    )
    assert [(ref["id"], ref["originalUrls"]) for ref in after["references"]] == [
        (first_media.post_id, [non_ascii_url]),
        (second_media.post_id, [space_url]),
    ]
