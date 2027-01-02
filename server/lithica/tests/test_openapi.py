import json
import os
import subprocess
import sys
from typing import Any

import pytest

from lithica import openapi, registry
from lithica.api.resources import Resource
from lithica.version import get_version

COMMITTED = os.path.join(
    os.path.dirname(__file__), os.pardir, os.pardir, os.pardir, "doc", "openapi.json"
)

# routes that answer with a file
FILE_DOWNLOADS = {
    "download_card": ("application/octet-stream",),
    "export_card": ("image/png", "application/x-charx", "application/json"),
    "download_card_expressions": ("application/zip",),
    "get_card_file_picture": ("image/*", "video/*"),
}

# requests that take no body
NO_BODY = {
    "set_tag_category_as_default",
    "set_pool_category_as_default",
    "add_post_to_favorites",
    "delete_typed_relation",
    "delete_share_link",
}


@pytest.fixture(scope="module")
def document():
    return openapi.build()


def _operations(document):
    for path, methods in document["paths"].items():
        for method, operation in methods.items():
            yield method, path, operation


def test_committed_document_is_the_generated_one():
    if not os.path.exists(COMMITTED):
        pytest.skip("doc/openapi.json is not part of this checkout (server image)")
    with open(COMMITTED, encoding="utf-8") as handle:
        committed = handle.read()
    assert committed == openapi.dump(), (
        "doc/openapi.json is out of date. Regenerate it from server/ with: "
        "uv run python -m lithica.openapi > ../doc/openapi.json"
    )


def test_document_is_the_same_every_time():
    assert openapi.dump() == openapi.dump()


def test_module_prints_the_document_without_a_configured_database(tmpdir):
    # as in CI and in a fresh checkout: no config.yaml, no database
    server_dir = os.path.join(os.path.dirname(__file__), os.pardir, os.pardir)
    environment = {key: value for key, value in os.environ.items() if key != "API_DOCS"}
    printed = subprocess.run(
        [sys.executable, "-m", "lithica.openapi"],
        cwd=server_dir,
        env=environment,
        capture_output=True,
        timeout=120,
    )
    assert printed.returncode == 0, printed.stderr.decode()
    assert json.loads(printed.stdout)["info"]["title"] == "Lithica"
    assert printed.stdout.endswith(b"}\n")


def test_document_describes_the_whole_api(document):
    assert document["info"]["version"] == get_version()
    assert document["info"]["license"]["identifier"] == "GPL-3.0-only"
    operations = list(_operations(document))
    # the engine's, and those of the modules there are
    engine = [o for o in operations if not o[1].startswith("/modules/")]
    assert len(engine) == 87
    assert len([path for path in document["paths"] if "/modules/" not in path]) == 56
    for path, method, operation_id in (
        ("/user/{user_name}/settings", "get", "get_user_settings"),
        ("/user/{user_name}/settings", "put", "update_user_settings"),
        ("/post/{post_id}/document", "get", "get_post_document"),
        ("/post/{post_id}/document-versions", "get", "get_post_document_versions"),
        (
            "/post/{post_id}/document-version/{number}",
            "get",
            "get_post_document_version",
        ),
        (
            "/post/{post_id}/document-version/{number}/restore",
            "post",
            "restore_post_document_version",
        ),
    ):
        assert document["paths"][path][method]["operationId"] == operation_id
    assert (
        document["paths"]["/modules/cards/lorebook/{post_id}"]["get"]["operationId"]
        == "get_lorebook"
    )
    assert sorted(path for path in document["paths"] if "/modules/" in path) == [
        "/modules/cards/cards",
        "/modules/cards/file-picture",
        "/modules/cards/lorebook/{post_id}",
        "/modules/cards/lorebook/{post_id}/document-version/{number}",
        "/modules/cards/lorebooks",
        "/modules/cards/post/{post_id}",
        "/modules/cards/post/{post_id}/archive",
        "/modules/cards/post/{post_id}/archived-links/log",
        "/modules/cards/post/{post_id}/archived-links/replace",
        "/modules/cards/post/{post_id}/document-version/{number}",
        "/modules/cards/post/{post_id}/download",
        "/modules/cards/post/{post_id}/export",
        "/modules/cards/post/{post_id}/expressions",
        "/modules/cards/post/{post_id}/file",
        "/modules/cards/post/{post_id}/file/compare",
        "/modules/cards/post/{post_id}/file/deletion",
        "/modules/cards/post/{post_id}/image-links",
        "/modules/cards/tag-lookup",
    ]
    for path, method, operation_id in (
        ("/modules/cards/post/{post_id}/archive", "post", "archive_card_images"),
        (
            "/modules/cards/post/{post_id}/archived-links/log",
            "get",
            "get_archived_links_log",
        ),
        ("/modules/cards/post/{post_id}/image-links", "post", "read_image_links"),
        ("/modules/cards/post/{post_id}/export", "post", "export_card"),
        (
            "/modules/cards/post/{post_id}/archived-links/replace",
            "post",
            "replace_archived_links",
        ),
        ("/modules/cards/post/{post_id}/file", "put", "replace_card_file"),
        ("/modules/cards/post/{post_id}/file", "delete", "delete_card_file"),
        ("/modules/cards/post/{post_id}/file/compare", "post", "compare_card_file"),
        (
            "/modules/cards/post/{post_id}/file/deletion",
            "get",
            "get_card_file_deletion",
        ),
        ("/modules/cards/file-picture", "post", "get_card_file_picture"),
        ("/modules/cards/cards", "post", "create_card_from_data"),
        ("/modules/cards/tag-lookup", "post", "look_up_card_tags"),
        ("/modules/cards/lorebooks", "post", "create_lorebook_from_data"),
    ):
        assert document["paths"][path][method]["operationId"] == operation_id
    # the documentation routes themselves are not part of the API
    assert "/docs" not in document["paths"]
    assert "/openapi.json" not in document["paths"]
    # nor are the trailing-slash twins of the routes
    assert not any(path.endswith("/") for path in document["paths"])


def test_operation_ids_are_the_handler_names(document: dict[str, Any]) -> None:
    ids = [operation["operationId"] for _m, _p, operation in _operations(document)]
    assert len(set(ids)) == len(ids)
    assert all("_" in operation_id for operation_id in ids)
    assert "create_post" in ids and "get_tag_siblings" in ids
    assert all(id.isidentifier() for id in ids)


def test_every_operation_is_documented(document):
    known_tags = {tag["name"] for tag in document["tags"]}
    for method, path, operation in _operations(document):
        where = "%s %s" % (method.upper(), path)
        assert operation.get("summary"), where
        assert len(operation.get("description", "")) > 20, where
        assert operation["tags"] and set(operation["tags"]) <= known_tags, where
        # the result is described by a model, the errors by the error body
        if path == "/share/{token}":
            assert "content" not in operation["responses"]["200"]
            assert "4XX" in operation["responses"]
            assert operation["security"] == []
            continue
        content = operation["responses"]["200"]["content"]
        if operation["operationId"] in FILE_DOWNLOADS:
            # the one kind of route that does not answer with JSON
            assert content == {
                media_type: {"schema": {"type": "string", "format": "binary"}}
                for media_type in FILE_DOWNLOADS[operation["operationId"]]
            }, where
        else:
            assert content["application/json"]["schema"], where
        assert "4XX" in operation["responses"], where


def test_every_operation_with_input_describes_its_body(document):
    for method, path, operation in _operations(document):
        where = "%s %s" % (method.upper(), path)
        needs_body = method in ("post", "put") or (
            method == "delete" and operation["operationId"].startswith("delete_")
        )
        if operation["operationId"] in NO_BODY or operation["operationId"] in (
            "delete_user_token",
            "delete_app_token",
            "delete_post_score",
            "delete_comment_score",
            "delete_post_from_favorites",
        ):
            needs_body = False
        assert ("requestBody" in operation) == needs_body, where
        if needs_body:
            assert "application/json" in operation["requestBody"]["content"], where


def test_uploads_are_described_as_multipart(document):
    for path, method, files in [
        ("/posts", "post", {"content", "thumbnail"}),
        ("/post/{post_id}", "put", {"content", "thumbnail"}),
        ("/users", "post", {"avatar"}),
        ("/user/{user_name}", "put", {"avatar"}),
        ("/uploads", "post", {"content"}),
        ("/posts/reverse-search", "post", {"content"}),
        ("/modules/cards/post/{post_id}/file", "put", {"content"}),
        ("/modules/cards/post/{post_id}/file/compare", "post", {"content"}),
    ]:
        content = document["paths"][path][method]["requestBody"]["content"]
        parts = content["multipart/form-data"]["schema"]["properties"]
        assert set(parts) == files | {"metadata"}, path
        for name in files:
            assert parts[name] == {"type": "string", "format": "binary"}
        assert parts["metadata"] == content["application/json"]["schema"]


def test_request_bodies_list_their_required_fields(document):
    def required(path, method):
        operation = document["paths"][path][method]
        schema = operation["requestBody"]["content"]["application/json"]["schema"]
        return set(schema.get("required", []))

    assert required("/tags", "post") == {"names", "category"}
    assert required("/tag/{tag_name}", "put") == {"version"}
    assert required("/tag/{tag_name}", "delete") == {"version"}
    assert required("/post-merge", "post") == {
        "remove",
        "mergeTo",
        "removeVersion",
        "mergeToVersion",
        "replaceContent",
    }
    assert required("/posts", "post") == {"safety"}
    assert required("/modules/cards/post/{post_id}/archive", "post") == set()
    assert required("/modules/cards/post/{post_id}/image-links", "post") == {"texts"}
    assert required("/modules/cards/post/{post_id}/export", "post") == set()
    assert required("/modules/cards/post/{post_id}/archived-links/replace", "post") == {
        "version"
    }
    assert required("/modules/cards/post/{post_id}/file", "put") == {"version"}
    assert required("/modules/cards/post/{post_id}/file", "delete") == {
        "version",
        "confirmName",
    }
    assert required("/modules/cards/post/{post_id}/file/compare", "post") == set()
    assert required("/modules/cards/file-picture", "post") == {"contentToken"}
    assert required("/user-token/{user_name}", "post") == set()
    assert required("/user/{user_name}/settings", "put") == {"values"}


def test_credentials_are_optional_and_of_two_kinds(document):
    schemes = document["components"]["securitySchemes"]
    assert set(schemes) == {"basicAuth", "tokenAuth"}
    for _method, _path, operation in _operations(document):
        expected = (
            []
            if _path == "/share/{token}"
            else [{"basicAuth": []}, {"tokenAuth": []}, {}]
        )
        assert operation["security"] == expected


def test_common_parameters_are_described(document):
    def names(path, method):
        return {p["name"] for p in document["paths"][path][method]["parameters"]}

    assert names("/posts", "get") == {
        "bump-login",
        "fields",
        "query",
        "offset",
        "limit",
    }
    assert names("/post/{post_id}", "get") == {"post_id", "bump-login", "fields"}
    assert names("/post/{post_id}/around", "get") == {
        "post_id",
        "bump-login",
        "fields",
        "query",
    }
    limit = next(
        p
        for p in document["paths"]["/posts"]["get"]["parameters"]
        if p["name"] == "limit"
    )
    assert limit["schema"]["minimum"] == 1 and limit["schema"]["maximum"] == 100


def test_no_response_field_is_required(document):
    for name, schema in document["components"]["schemas"].items():
        if name != "ErrorResponse":
            assert "required" not in schema, name


def test_server_is_relative_to_the_document(document):
    assert document["servers"] == [{"url": "./", "description": "This server."}]


def test_module_post_fields_are_part_of_the_post(document):
    post = document["components"]["schemas"]["Post"]["properties"]
    assert post["card"]["anyOf"] == [
        {"$ref": "#/components/schemas/CardSummary"},
        {"type": "null"},
    ]
    assert "module `cards`" in post["card"]["description"]
    assert "only when asked for in `fields`" in post["card"]["description"]
    summary = document["components"]["schemas"]["CardSummary"]
    assert list(summary["properties"]) == [
        "name",
        "creator",
        "spec",
        "format",
        "avatar",
        "greetingCount",
        "lorebookEntryCount",
    ]
    assert "required" not in summary


class _Inner(Resource):
    word: str


class _Outer(Resource):
    inner: _Inner


def _bare_document() -> dict[str, Any]:
    return {"components": {"schemas": {"Post": {"properties": {"id": {}}}}}}


def test_module_post_fields_take_any_type_or_none():
    document = _bare_document()
    openapi.add_module_post_fields(
        document,
        [
            registry.Module(
                name="a",
                post_fields={"plain": lambda p, u: 1, "loose": lambda p, u: 1},
                requested_post_fields={"nested": lambda p, u: 1},
                post_field_schemas={"plain": list[str], "nested": _Outer},
            )
        ],
    )
    schemas = document["components"]["schemas"]
    post = schemas["Post"]["properties"]
    assert list(post) == ["id", "plain", "loose", "nested"]
    assert post["plain"]["anyOf"] == [
        {"items": {"type": "string"}, "type": "array"},
        {"type": "null"},
    ]
    assert "only when the module is enabled" in post["plain"]["description"]
    assert "`fields`" not in post["plain"]["description"]
    # without a schema: any value
    assert list(post["loose"]) == ["description"]
    # a model and the models it holds are components of their own
    assert post["nested"]["anyOf"][0] == {"$ref": "#/components/schemas/_Outer"}
    assert schemas["_Outer"]["properties"]["inner"] == {
        "$ref": "#/components/schemas/_Inner"
    }
    assert set(schemas["_Inner"]["properties"]) == {"word"}


def test_module_post_field_cannot_replace_a_schema():
    document = _bare_document()
    document["components"]["schemas"]["_Inner"] = {"type": "string"}
    with pytest.raises(ValueError, match="already another one"):
        openapi.add_module_post_fields(
            document,
            [
                registry.Module(
                    name="a",
                    post_fields={"mine": lambda p, u: 1},
                    post_field_schemas={"mine": _Inner},
                )
            ],
        )


def test_card_data_images_describe_nested_input(document: dict[str, Any]) -> None:
    schema = document["paths"]["/modules/cards/cards"]["post"]["requestBody"][
        "content"
    ]["application/json"]["schema"]
    images = schema["properties"]["images"]
    assert images["maxItems"] == 200
    item = images["items"]
    assert item["required"] == ["role"]
    assert item["properties"]["role"]["enum"] == [
        "avatar",
        "alternate-avatar",
        "gallery",
        "expression",
    ]
    assert "postId" in item["properties"] and "token" in item["properties"]
    assert "#/$defs/" not in json.dumps(schema)
