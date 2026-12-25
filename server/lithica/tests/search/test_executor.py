from datetime import datetime

import pytest

from lithica import db, search


def _query_key(executor, query_text, offset, limit, user=None):
    """
    Identity of a search: the parsed query as the config sees it, plus the
    page. Two searches with the same key ask the database the same thing.
    """
    search_query = executor.parser.parse(query_text)
    executor.config.on_search_query_parsed(search_query, user)
    return (hash(search_query), offset, limit)


def test_results_are_not_cached(post_factory):
    executor = search.Executor(search.configs.PostSearchConfig())
    db.session.add(post_factory())
    db.session.flush()
    assert executor.execute("", 0, 10)[0] == 1
    db.session.add(post_factory())
    db.session.flush()
    # no purge in between: a search always reads the database
    count, posts = executor.execute("", 0, 10)
    assert count == 2
    assert len(posts) == 2


def test_equivalent_queries_are_the_same_search():
    config = search.configs.PostSearchConfig()
    executor = search.Executor(config)
    hashes = []
    hashes.append(_query_key(executor, "safety:safe test", 1, 10))
    hashes.append(_query_key(executor, "safety:safe  test", 1, 10))
    hashes.append(_query_key(executor, "safety:safe test ", 1, 10))
    hashes.append(_query_key(executor, " safety:safe test", 1, 10))
    hashes.append(_query_key(executor, " SAFETY:safe test", 1, 10))
    hashes.append(_query_key(executor, "test safety:safe", 1, 10))
    assert len(hashes) == 6
    assert len(set(hashes)) == 1


def test_non_equivalent_queries_are_different_searches():
    config = search.configs.PostSearchConfig()
    executor = search.Executor(config)
    hashes = []
    args = [
        ("", 1, 10),
        ("creation-time:2016", 1, 10),
        ("creation-time:2015", 1, 10),
        ("creation-time:2016-01", 1, 10),
        ("creation-time:2016-02", 1, 10),
        ("creation-time:2016-01-01", 1, 10),
        ("creation-time:2016-01-02", 1, 10),
        ("tag-count:1,3", 1, 10),
        ("tag-count:1,2", 1, 10),
        ("tag-count:1", 1, 10),
        ("tag-count:1..3", 1, 10),
        ("tag-count:1..4", 1, 10),
        ("tag-count:2..3", 1, 10),
        ("tag-count:1..", 1, 10),
        ("tag-count:2..", 1, 10),
        ("tag-count:..3", 1, 10),
        ("tag-count:..4", 1, 10),
        ("-tag-count:1..3", 1, 10),
        ("-tag-count:1..4", 1, 10),
        ("-tag-count:2..3", 1, 10),
        ("-tag-count:1..", 1, 10),
        ("-tag-count:2..", 1, 10),
        ("-tag-count:..3", 1, 10),
        ("-tag-count:..4", 1, 10),
        ("safety:safe", 1, 10),
        ("safety:safe", 1, 20),
        ("safety:safe", 2, 10),
        ("safety:sketchy", 1, 10),
        ("safety:safe test", 1, 10),
        ("-safety:safe", 1, 10),
        ("-safety:safe", 1, 20),
        ("-safety:safe", 2, 10),
        ("-safety:sketchy", 1, 10),
        ("-safety:safe test", 1, 10),
        ("safety:safe -test", 1, 10),
        ("-test", 1, 10),
    ]
    for arg in args:
        hashes.append(_query_key(executor, *arg))
    assert len(hashes) == len(args)
    assert len(set(hashes)) == len(args)


@pytest.mark.parametrize(
    "input",
    [
        "special:fav",
        "special:liked",
        "special:disliked",
        "-special:fav",
        "-special:liked",
        "-special:disliked",
    ],
)
def test_auth_dependent_queries_differ_by_user(user_factory, input):
    config = search.configs.PostSearchConfig()
    executor = search.Executor(config)
    hashes = []

    first, second = user_factory(), user_factory()
    hashes.append(_query_key(executor, input, 1, 1, first))
    assert len(set(hashes)) == 1

    hashes.append(_query_key(executor, input, 1, 1, second))
    assert len(set(hashes)) == 2

    hashes.append(_query_key(executor, input, 1, 1, second))
    assert len(set(hashes)) == 2


def test_sort_puts_nulls_last_in_both_directions_and_breaks_ties_by_newest(
    post_factory,
):
    executor = search.Executor(search.configs.PostSearchConfig())
    post1 = post_factory(id=1)
    post2 = post_factory(id=2)
    post3 = post_factory(id=3)
    post4 = post_factory(id=4)
    post5 = post_factory(id=5)
    # posts 1 and 5 have no edit time; posts 2 and 4 share the same edit time
    post1.last_edit_time = None
    post2.last_edit_time = datetime(2026, 1, 10)
    post3.last_edit_time = datetime(2026, 1, 20)
    post4.last_edit_time = datetime(2026, 1, 10)
    post5.last_edit_time = None
    db.session.add_all([post1, post2, post3, post4, post5])
    db.session.flush()

    _, desc_posts = executor.execute("sort:edit-date", 0, 10)
    assert desc_posts == [post3, post4, post2, post5, post1]

    _, asc_posts = executor.execute("sort:edit-date,asc", 0, 10)
    assert asc_posts == [post4, post2, post3, post5, post1]

    # file-less posts have no canvas dimensions: area sort puts them last too
    post1.canvas_width, post1.canvas_height = None, None
    post2.canvas_width, post2.canvas_height = 200, 100
    post3.canvas_width, post3.canvas_height = 400, 300
    post4.canvas_width, post4.canvas_height = 100, 200
    post5.canvas_width, post5.canvas_height = None, None
    db.session.flush()

    _, area_desc = executor.execute("sort:area", 0, 10)
    assert area_desc == [post3, post4, post2, post5, post1]

    _, area_asc = executor.execute("sort:area,asc", 0, 10)
    assert area_asc == [post4, post2, post3, post5, post1]
