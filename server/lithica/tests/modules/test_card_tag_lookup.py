"""Looking up a card's tags before the card is uploaded."""

import pytest
import sqlalchemy as sa
import sqlalchemy.event as sa_event

from lithica import config, db, errors, model
from lithica.func import tags
from lithica.tests.api.http import assert_error, assert_fits, ok
from lithica.tests.api.test_tokens import _app_token, _as

PATH = "/modules/cards/tag-lookup"


@pytest.fixture
def client(site):
    client = site(["cards"])
    config.config["privileges"]["tags:list"] = model.User.RANK_REGULAR
    return client


@pytest.fixture
def make_tag(client, tag_factory):
    def make(*names, implies=()):
        category = db.session.query(model.TagCategory).filter_by(name="default").one()
        tag = tag_factory(names=list(names), category=category)
        tag.implications = list(implies)
        db.session.add(tag)
        db.session.flush()
        return tag

    return make


def _look_up(client, user, *names):
    before = db.session.query(model.Tag).count()
    answer = ok(client.post(PATH, user=user, body={"names": list(names)}))
    assert db.session.query(model.Tag).count() == before
    return answer["results"]


def _micro(*names, usages=0):
    return {"names": list(names), "category": "default", "usages": usages}


def _entry(name, *sources, tag=None, fixed=False):
    return {
        "name": name,
        "sources": list(sources or (name,)),
        "tag": tag,
        "fixed": fixed,
    }


def test_existing_and_new_tags_in_the_order_asked(client, user, make_tag, post_factory):
    post = post_factory()
    post.tags = [make_tag("sea")]
    db.session.add(post)
    db.session.flush()
    db.session.expire_all()
    response = client.post(PATH, user=user, body={"names": ["storm", "sea", "calm"]})
    assert ok(response)["results"] == [
        _entry("storm"),
        _entry("sea", tag=_micro("sea", usages=1)),
        _entry("calm"),
    ]


def test_answer_fits_the_contract(client, user, make_tag):
    from lithica.api import resources
    from lithica.modules.cards import api

    make_tag("sea")
    answer = ok(client.post(PATH, user=user, body={"names": ["sea", "new"]}))
    assert_fits(resources.Unpaged[api.TagLookupResult], answer)


def test_names_of_one_tag_are_one_entry(client, user, make_tag):
    make_tag("Slice_of_Life", "sol")
    assert _look_up(client, user, "SOL", "new", " Slice of\tLife ", "sol", "sol") == [
        _entry(
            "sol",
            "SOL",
            " Slice of\tLife ",
            "sol",
            tag=_micro("Slice_of_Life", "sol"),
        ),
        _entry("new"),
    ]


def test_spellings_of_a_new_tag_are_one_entry(client, user):
    assert _look_up(client, user, "Slice of Life", "slice_of_life") == [
        _entry("slice_of_life", "Slice of Life", "slice_of_life")
    ]


def test_names_that_make_no_tag_are_left_out(client, user):
    config.config["tag_name_regex"] = r"^[a-z_]+$"
    assert _look_up(client, user, "", "  ", "not/fine", "x" * 300, "fine") == [
        _entry("fine")
    ]
    assert _look_up(client, user) == []


def test_text_the_database_cannot_store(client, user, make_tag):
    make_tag("sea")
    # read as an upload reads it
    assert _look_up(client, user, "s\x00ea") == [
        _entry("sea", "s\x00ea", tag=_micro("sea"))
    ]
    # as multipart: the test client writes no lone surrogate as plain JSON
    response = client.post(
        PATH, user=user, body={"names": ["\ud800"]}, files={"unused": b""}
    )
    assert_error(response, errors.ValidationError)


def test_nsfw_tag_is_fixed_before_it_exists(client, user):
    config.config["nsfw_tag"] = "Adult"
    assert _look_up(client, user, "ADULT", "nsfw") == [
        _entry("adult", "ADULT", fixed=True),
        _entry("nsfw"),
    ]


def test_nsfw_tag_and_tags_that_imply_it_are_fixed(client, user, make_tag):
    nsfw = make_tag("nsfw", "not_safe")
    explicit = make_tag("explicit", implies=[nsfw])
    make_tag("very_explicit", implies=[explicit])
    make_tag("sea")
    found = _look_up(client, user, "not safe", "explicit", "Very Explicit", "sea")
    assert {entry["name"]: entry["fixed"] for entry in found} == {
        "not_safe": True,
        "explicit": True,
        "very_explicit": True,
        "sea": False,
    }


def test_limits(client, user):
    assert len(_look_up(client, user, *["n%d" % n for n in range(5000)])) == 5000
    assert _look_up(client, user, "x" * 1000) == []
    for names in (["n"] * 5001, ["x" * 1001], [3], "sea"):
        response = client.post(PATH, user=user, body={"names": names})
        assert_error(response, errors.ValidationError)
    assert_error(
        client.post(PATH, user=user, body={}),
        errors.MissingRequiredParameterError,
    )


def test_needs_the_privilege_to_list_tags(client, user):
    config.config["privileges"]["tags:list"] = model.User.RANK_MODERATOR
    response = client.post(PATH, user=user, body={"names": ["sea"]})
    assert_error(response, errors.AuthError)


@pytest.mark.parametrize("rights,status", [(["read"], 200), (["write"], 403)])
def test_app_token(client, user, rights, status):
    config.config["privileges"]["app_tokens:create:self"] = model.User.RANK_REGULAR
    headers = _as(_app_token(client, user, rights), user)
    response = client.post(PATH, headers=headers, body={"names": ["sea"]})
    assert response.status_code == status, response.text


def test_number_of_queries_does_not_grow_with_the_names(client, user, make_tag):
    for number in range(100):
        make_tag("n%d" % number, "alias%d" % number)

    def queries(count):
        db.session.expire_all()
        statements = []

        def record(_connection, _cursor, statement, *_rest):
            if statement.startswith("SELECT"):
                statements.append(statement)

        sa_event.listen(sa.engine.Engine, "before_cursor_execute", record)
        try:
            body = {"names": ["n%d" % number for number in range(count)]}
            found = ok(client.post(PATH, user=user, body=body))["results"]
        finally:
            sa_event.remove(sa.engine.Engine, "before_cursor_execute", record)
        assert len(found) == count
        assert sum(entry["tag"] is not None for entry in found) == min(count, 100)
        return len(statements)

    assert tags.FIND_BATCH_SIZE >= 1000
    assert queries(1000) == queries(1)
