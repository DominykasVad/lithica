"""The log of download attempts, and what it must not tell."""

from collections.abc import Callable
from datetime import datetime, timedelta
from unittest.mock import patch

import pytest

from lithica import config, db, model
from lithica.func import documents, jobs, net, posts, util
from lithica.modules.cards import archived_links, archiving
from lithica.modules.cards.model import ArchivedLink
from lithica.tests.api.http import assert_error, ok
from lithica.tests.conftest import ApiClient
from lithica.tests.func.test_net_download_guard import PUBLIC_IP
from lithica.tests.func.test_net_download_guard import network as network
from lithica.tests.func.test_net_download_guard import web as web
from lithica.tests.modules import cards
from lithica.tests.modules.test_card_data_creation import create

BASE = "http://public-card.test"
RESPONSE = [
    ("address", "ok", None),
    ("connection", "ok", None),
    ("response", "ok", 200),
]


@pytest.fixture
def client(site: Callable[[list[str]], ApiClient]) -> ApiClient:
    config.config["privileges"].update(
        {
            "posts:view": "anonymous",
            "posts:edit:document": "regular",
            "posts:edit:typed_relations": "regular",
            "uploads:create": "regular",
        }
    )
    return site(["cards"])


def _card(
    client: ApiClient, user: model.User, name: str = "Card", **options: object
) -> int:
    return ok(create(client, user, cards.v3_card(name=name), **options))["post"]["id"]


def _download(client, user, post_id: int, *urls: str) -> None:
    path = f"/modules/cards/post/{post_id}/archive"
    assert ok(client.post(path, user=user, body={"urls": list(urls)}))["queued"]
    while jobs.work_once():
        pass


def _path(post_id: int) -> str:
    return f"/modules/cards/post/{post_id}/archived-links/log"


def _log(client, user, post_id: int) -> dict[str, list[dict]]:
    links = ok(client.get(_path(post_id), user=user))["links"]
    assert [link["url"] for link in links] == sorted(link["url"] for link in links)
    return {link["url"]: link["attempts"] for link in links}


def _steps(attempt: dict) -> list[tuple[str, str, int | None]]:
    return [
        (step["name"], step["result"], step["httpStatus"]) for step in attempt["steps"]
    ]


def test_log_of_every_outcome(client, user, web, network, monkeypatch) -> None:
    monkeypatch.setitem(config.config, "max_dl_filesize", 8192)
    monkeypatch.setitem(config.config, "visibility", "nsfw-login")
    network.hosts["public-card.test"] = [PUBLIC_IP]
    web.routes.update(
        {
            "/ok": (200, {}, cards.picture(70)),
            "/page": (200, {}, b"hello"),
            "/big": (200, {}, b"x" * 8193),
            # a picture by its first bytes only
            "/broken": (200, {}, cards.picture(71)[:40]),
        }
    )
    post_id = _card(client, user, tags=["nsfw"])
    names = ("ok", "page", "big", "broken", "missing")
    _download(client, user, post_id, *(f"{BASE}/{name}" for name in names))
    log = _log(client, user, post_id)
    found = {url.rsplit("/", 1)[1]: attempts for url, attempts in log.items()}
    assert {
        name: [(item["downloader"], item["reason"], _steps(item)) for item in attempts]
        for name, attempts in found.items()
    } == {
        "ok": [
            (
                "direct",
                None,
                [
                    *RESPONSE,
                    ("download", "ok", None),
                    ("content", "ok", None),
                    ("saving", "ok", None),
                ],
            )
        ],
        "page": [
            (
                "direct",
                "not-media",
                [*RESPONSE, ("download", "ok", None), ("content", "not-media", None)],
            )
        ],
        "big": [("direct", "too-large", [*RESPONSE, ("download", "too-large", None)])],
        "broken": [
            (
                "direct",
                "not-media",
                [
                    *RESPONSE,
                    ("download", "ok", None),
                    ("content", "ok", None),
                    ("saving", "not-media", None),
                ],
            )
        ],
        "missing": [
            ("direct", "failed", [*RESPONSE[:2], ("response", "http-error", 404)])
        ],
    }

    # another card takes the copy without asking the server again
    web.requests.clear()
    other = _card(client, user, "Other")
    _download(client, user, other, f"{BASE}/ok")
    (attempt,) = _log(client, user, other)[f"{BASE}/ok"]
    assert (attempt["downloader"], attempt["reason"]) == ("reused", None)
    assert attempt["steps"] == [
        {"name": "saving", "result": "ok", "httpStatus": None, "milliseconds": None}
    ]
    assert not web.requests

    # nobody's card cannot see the picture that is already there
    orphan = _card(client, user, "Orphan")
    posts.get_post_by_id(orphan).user = None
    db.session.commit()
    _download(client, user, orphan, f"{BASE}/ok")
    (attempt,) = _log(client, user, orphan)[f"{BASE}/ok"]
    assert (attempt["downloader"], attempt["reason"]) == ("direct", "unavailable")
    assert _steps(attempt)[-1] == ("saving", "unavailable", None)


def test_log_keeps_the_last_five_attempts(client, user, web, network) -> None:
    network.hosts["public-card.test"] = [PUBLIC_IP]
    url = f"{BASE}/image"
    post_id = _card(client, user)
    start = util.utcnow() - timedelta(days=1)
    for number in range(6):
        web.routes["/image"] = (500 + number, {}, b"")
        with patch.object(
            util, "utcnow", return_value=start + timedelta(minutes=number)
        ):
            _download(client, user, post_id, url)
    attempts = _log(client, user, post_id)[url]
    assert [_steps(item)[-1][2] for item in attempts] == [505, 504, 503, 502, 501]
    times = [datetime.fromisoformat(item["time"].rstrip("Z")) for item in attempts]
    assert times == [start + timedelta(minutes=number) for number in (5, 4, 3, 2, 1)]
    row = db.session.query(ArchivedLink).one()
    assert (row.attempts, len(row.log)) == (6, archiving.LOGGED_ATTEMPTS)


@pytest.mark.parametrize("allowed", [False, True])
def test_log_does_not_tell_what_is_in_the_network(
    client, user, web, network, monkeypatch, caplog, allowed
) -> None:
    monkeypatch.setitem(config.config, "allow_private_downloads", allowed)
    network.hosts.update(
        {
            "public-card.test": [PUBLIC_IP],
            "internal-card.test": ["10.0.0.37"],
        }
    )
    targets = {
        "unknown": "http://unknown-card.test/x",
        "name": "http://internal-card.test/x",
        "address": "http://10.0.0.38/x",
    }
    web.routes["/x"] = (200, {}, b"not a picture")
    for name, target in targets.items():
        web.routes[f"/to-{name}"] = (302, {"Location": target}, b"")
    urls = {
        **targets,
        **{f"to-{name}": f"{BASE}/to-{name}" for name in targets},
    }
    post_id = _card(client, user)
    _download(client, user, post_id, *urls.values())

    log = _log(client, user, post_id)
    seen = {name: log[url] for name, url in urls.items()}
    assert all(len(attempts) == 1 for attempts in seen.values())
    assert {item["reason"] for (item,) in seen.values()} == {"failed"}
    refused = {
        "name": "address",
        "result": "not-allowed",
        "httpStatus": None,
        "milliseconds": None,
    }
    moved = [*RESPONSE[:2], ("response", "ok", 302)]
    for name in targets:
        steps = seen[name][0]["steps"]
        after = seen[f"to-{name}"][0]
        if allowed and name != "unknown":
            assert steps == after["steps"] == []
        else:
            assert steps == [refused]
            assert after["steps"][-1] == refused
            assert _steps(after)[:-1] == moved

    # Beside the addresses the card itself names, nothing of the network.
    told = str([[item["steps"] for item in attempts] for attempts in log.values()])
    told += "".join(str(job.last_error) for job in db.session.query(model.Job))
    for value in ("card.test", "10.0.0", PUBLIC_IP, "resolve", "Error", "Location"):
        assert value not in told
        assert value not in caplog.text


def test_card_answer_has_no_log(client, user, web, network) -> None:
    network.hosts["public-card.test"] = [PUBLIC_IP]
    url = f"{BASE}/missing"
    raw = cards.v3_card(first_mes=f"![a]({url})")
    post_id = ok(create(client, user, raw))["post"]["id"]
    _download(client, user, post_id, url)
    link = ok(client.get(f"/modules/cards/post/{post_id}"))["links"][0]
    assert set(link) == {
        "url",
        "status",
        "reason",
        "attempts",
        "lastAttemptTime",
        "post",
    }


def test_old_rows_and_failed_jobs(client, user, monkeypatch) -> None:
    post_id = _card(client, user)
    assert _log(client, user, post_id) == {}
    db.session.add(
        ArchivedLink(
            card_post_id=post_id,
            url=BASE,
            url_hash=archived_links.url_hash(BASE),
            status="failed",
            reason="failed",
            attempts=3,
            last_attempt_time=util.utcnow(),
        )
    )
    db.session.commit()
    assert _log(client, user, post_id) == {BASE: []}

    # whatever goes wrong, the job's error does not quote it
    monkeypatch.setattr(net, "download", lambda *a, **k: 1 / 0)
    _download(client, user, post_id, f"{BASE}/secret")
    job = db.session.query(model.Job).one()
    assert job.last_error == "ArchiveJobError: Card image archive could not complete."


def test_log_needs_a_visible_card_and_the_privilege(client, user, monkeypatch) -> None:
    monkeypatch.setitem(config.config, "visibility", "nsfw-login")
    monkeypatch.setitem(
        config.config["privileges"], "posts:edit:typed_relations", "anonymous"
    )
    hidden = _card(client, user, tags=["nsfw"])
    assert_error(client.get(_path(hidden)), posts.PostNotFoundError)
    ok(client.get(_path(hidden), user=user))
    picture = ok(
        client.post(
            "/posts",
            user=user,
            body={"safety": "safe"},
            files={"content": cards.picture(77)},
        )
    )["id"]
    assert_error(client.get(_path(picture)), documents.DocumentNotFoundError)
    monkeypatch.setitem(
        config.config["privileges"], "posts:edit:typed_relations", "moderator"
    )
    assert client.get(_path(hidden), user=user).status_code == 403
