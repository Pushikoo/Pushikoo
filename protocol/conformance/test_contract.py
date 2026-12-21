"""Negative and boundary cases in addition to the real-HTTP self-test."""

import secrets
from uuid import uuid4

import httpx
import pytest
from check import inspect_message, listener, partition, serve
from contract import Violation, check, check_manifest
from host import Host


def manifest():
    return {
        "name": "example",
        "role": "getter",
        "config_version": 1,
        "version": "1",
        "ui": False,
        "default_timeout_seconds": 1,
        "config_schema": {"type": "object"},
        "instance_config_schema": {"type": "object"},
    }


def context():
    return {
        "call_id": "c",
        "instance_id": "i",
        "deadline": "2026-12-21T12:00:00Z",
        "proxy": None,
        "config": {},
        "instance_config": {},
        "public_ui_url": None,
        "timezone": "Asia/Shanghai",
    }


def message():
    return {
        "source_id": "1",
        "ts": "2026-12-21T12:00:00Z",
        "body": "text",
        "future_field": True,
    }


@pytest.mark.parametrize(
    "schema",
    [
        {"type": "array"},
        {"type": "made-up"},
        {"properties": []},
        {
            "properties": {
                "accounts": {
                    "additionalProperties": {"writeOnly": True, "type": "number"}
                }
            }
        },
    ],
)
def test_invalid_manifest(schema):
    with pytest.raises(Violation):
        check_manifest({**manifest(), "config_schema": schema})


def test_nested_secret():
    check_manifest(
        {
            **manifest(),
            "config_schema": {
                "type": "object",
                "properties": {
                    "auth": {
                        "type": "object",
                        "additionalProperties": {
                            "anyOf": [{"type": "string"}, {"type": "null"}],
                            "writeOnly": True,
                        },
                    }
                },
            },
        }
    )


def test_body_and_files():
    data = {"context": context(), "message": message()}
    with pytest.raises(Violation):
        check("plugin", "/pusher/push", data)
    data["context"]["files"] = {}
    data["dry_run"] = True
    check("plugin", "/pusher/push", data)
    data["context"]["files"][str(uuid4())] = {"mime": "image/png"}
    with pytest.raises(Violation):
        check("plugin", "/pusher/push", data)


def test_invalid_responses():
    for path, data, status in [
        ("/getter/list", ["a", "a"], 200),
        ("/getter/fetch", {"results": [{"id": "a", "status": "error"}]}, 200),
        (
            "/getter/fetch",
            {"results": [{"id": "a", "status": "message", "message": message()}]},
            200,
        ),
        ("/processer/process", {"result": "other"}, 200),
        ("/pusher/push", {"result": "ok"}, 200),
        (
            "/pusher/push",
            {"result": "ok", "preview": [{"type": "image", "uri": "file:///bad"}]},
            200,
        ),
        ("/pusher/push", {"result": "ok", "preview": []}, 201),
        ("/health", {"status": "ok"}, 503),
        ("/manifest", {"detail": "bad"}, 401),
    ]:
        with pytest.raises(Violation):
            check("plugin", path, data, status)


def test_push_preview_contract():
    request = {
        "context": {**context(), "files": {}},
        "message": message(),
        "dry_run": True,
    }
    check("plugin", "/pusher/push", request)
    preview = {
        "result": "ok",
        "preview": [
            {"type": "text", "text": "before"},
            {"type": "image", "uri": "https://example.org/a.png", "alt": "a"},
            {"type": "image", "uri": f"pushikoo://files/{uuid4()}"},
            {"type": "text", "text": "after"},
        ],
    }
    check("plugin", "/pusher/push", preview, 200)
    for uri in (
        "https://",
        "pushikoo://files/abc",
        "file:///tmp/a",
        "data:image/png;base64,AA==",
        "ftp://example.org/a",
    ):
        bad = {**preview, "preview": [{"type": "image", "uri": uri}]}
        with pytest.raises(Violation):
            check("plugin", "/pusher/push", bad, 200)


def test_action_required():
    error = {"code": "action_required", "retryable": False, "message": "login"}
    for extra in (
        {},
        {"action_url": None},
        {"action_url": "https://example.org/login"},
    ):
        check("plugin", "/getter/list", {**error, **extra}, 403)
    with pytest.raises(Violation):
        check("plugin", "/getter/list", {**error, "action_url": "invalid"}, 403)


def test_exact_partition():
    result = {
        "id": "1",
        "status": "message",
        "covers": ["1", "2"],
        "message": message(),
    }
    partition(["1", "2"], [result])
    for bad in [
        [],
        [result, {"id": "2", "status": "gone"}],
        [{**result, "id": "2"}],
        [{**result, "covers": ["2"]}],
        [{**result, "covers": ["1", "2", "3"]}],
    ]:
        with pytest.raises(Violation):
            partition(["1", "2"], bad)


@pytest.mark.parametrize(
    "src",
    [
        "![x](file:///a)",
        "![x](data:image/png;base64,AA==)",
        "[![x][r]](https://example.org)\n\n[r]: FILE:///tmp/test",
        "![x](file&#58;///tmp/a)",
        "![x](foo.png)",
        f"[x](pushikoo://files/{uuid4()})",
        "![x](pushikoo://files/1)",
    ],
)
def test_bad_media(src):
    with pytest.raises(Violation):
        inspect_message({"body": src}, set())


def test_scoped_files():
    file_id = str(uuid4())
    body = {"body": f"[x](pushikoo://files/{file_id}) and `![x](file:///a)`"}
    assert inspect_message(body, {file_id}) == {file_id}
    with pytest.raises(Violation):
        inspect_message(body, set())
    with pytest.raises(Violation):
        inspect_message({"body": "![a](https://example.org/a)"}, set(), normalized=True)


@pytest.mark.parametrize("bad", [0, -1, None, "1", True])
def test_config_version_required_positive(bad):
    with pytest.raises(Violation):
        check_manifest({**manifest(), "config_version": bad})
    data = manifest()
    data.pop("config_version")
    with pytest.raises(Violation):
        check_manifest(data)


def test_migrate_contract():
    path = "/config/migrate"
    for scope in ("instance", "plugin"):
        check(
            "plugin",
            path,
            {"scope": scope, "from_version": 1, "config": {}, "extra_future": True},
        )
    for scope, version in [("bad", 1), ("plugin", 0)]:
        with pytest.raises(Violation):
            check(
                "plugin", path, {"scope": scope, "from_version": version, "config": {}}
            )
    with pytest.raises(Violation):
        check("plugin", path, {"config": []}, 200)
    check("plugin", path, {"code": "busy", "message": "wait", "retryable": True}, 502)


def test_registration_and_files():
    host = Host("http://plugin:8000", secrets.token_urlsafe())
    body = {
        "join_secret": host.secret,
        "manifest": manifest(),
        "protocol_version": "1.17.2-beta.2+build.1",
        "nonce": "n",
        "url": host.target,
    }
    with (
        listener() as (sock, base),
        serve(host.app, sock),
        httpx.Client(base_url=base, trust_env=False) as client,
    ):

        def register(**kwargs):
            return client.post("/host/register", json={**body, **kwargs})

        assert register(join_secret="").status_code == 401
        incompatible = register(protocol_version="2.0.0")
        assert incompatible.status_code == 409
        assert incompatible.json()["code"] == "protocol_incompatible"
        assert register(manifest={}).status_code == 422
        assert incompatible.json()["protocol_version"] == "1.0.0"
        for invalid in (1, "1", "01.0.0", "1.0.0-01", "1.2", "1.0.0+a..b"):
            assert register(protocol_version=invalid).status_code == 422
        legacy = {**body, "protocol": 1}
        legacy.pop("protocol_version")
        assert client.post("/host/register", json=legacy).status_code == 422
        first = register().json()
        assert (
            first["host"]["protocol_version"] == "1.0.0"
            and "protocol" not in first["host"]
        )
        second = register().json()
        client.headers["Authorization"] = "Bearer " + first["session_token"]
        beat = {"nonce": "n", "calls": []}
        assert client.post("/host/heartbeat", json=beat).status_code == 401
        client.headers["Authorization"] = "Bearer " + second["session_token"]
        beat["calls"].append(
            {
                "call_id": "c",
                "instance_id": "i",
                "operation": "/getter/fetch",
                "deadline": context()["deadline"],
            }
        )
        assert (
            client.post("/host/heartbeat", json=beat).json()["host_boot_id"]
            == host.boot
        )
        assert host.calls == beat["calls"]
        upload = {
            "files": {"file": ("test.txt", b"hello", "text/plain")},
            "data": {"call_id": "c"},
        }
        assert client.post("/host/files", **upload).status_code == 403
        host.active = "c"
        result = client.post("/host/files", **upload)
        assert result.status_code == 201
        file = result.json()
        assert file["uri"] == "pushikoo://files/" + file["id"]
        assert client.get("/host/files/" + file["id"]).content == b"hello"
        assert client.get("/host/files/" + str(uuid4())).status_code == 404
