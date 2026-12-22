import io
import json
import logging
import re
import socket
import sys
import threading
import time
from pathlib import Path

import httpx
import uvicorn
from fastapi import FastAPI
from pydantic import SecretStr

from pushikoo.app import JSONFormatter, configure_logging, create_app, uvicorn_options
from pushikoo.settings import Settings


def format_exception(exc):
    record = logging.LogRecord(
        "test",
        logging.ERROR,
        __file__,
        1,
        "failed",
        (),
        (type(exc), exc, exc.__traceback__),
    )
    return JSONFormatter().format(record)


def test_nested_exception_log_has_frames_without_secrets_or_source():
    def inner():
        local_secret = "local-locals-marker"
        raise ValueError("KEY=secret-message-marker " + local_secret)

    def outer():
        try:
            inner()
        except ValueError as exc:
            raise RuntimeError("KEY=outer-message-marker") from exc

    try:
        outer()
    except RuntimeError as exc:
        line = format_exception(exc)

    assert "\n" not in line
    payload = json.loads(line)
    assert set(payload) == {"timestamp", "level", "logger", "message", "exception"}
    exception = payload["exception"]
    assert "RuntimeError" in exception
    assert "ValueError" in exception
    assert re.search(r"test_logging\.py:\d+ inner", exception)
    assert re.search(r"test_logging\.py:\d+ outer", exception)
    for secret in (
        "secret-message-marker",
        "outer-message-marker",
        "local-locals-marker",
        "raise ValueError",
    ):
        assert secret not in line


def test_exception_chains_and_groups_stay_sanitized():
    def suppressed():
        try:
            raise ValueError("KEY=suppressed-context")
        except ValueError:
            raise RuntimeError("KEY=suppressed-outer") from None

    try:
        suppressed()
    except RuntimeError as exc:
        text = format_exception(exc)
    assert "RuntimeError" in text
    assert "ValueError" not in text
    assert "suppressed-context" not in text

    def implicit():
        try:
            raise KeyError("KEY=implicit-context")
        except KeyError:
            raise RuntimeError("KEY=implicit-outer")  # noqa: B904

    try:
        implicit()
    except RuntimeError as exc:
        text = format_exception(exc)
    assert "RuntimeError" in text
    assert "KeyError" in text
    assert "implicit-context" not in text
    assert "implicit-outer" not in text

    try:
        raise ExceptionGroup("KEY=group-message", [ValueError("KEY=child-message")])
    except ExceptionGroup as exc:
        text = format_exception(exc)
    assert "ExceptionGroup" in text
    assert "ValueError" in text
    for secret in ("group-message", "child-message"):
        assert secret not in text


def test_exception_frames_capped_to_innermost():
    def innermost():
        raise RuntimeError("KEY=deep-message")

    def deep(depth):
        if depth == 0:
            innermost()
        else:
            deep(depth - 1)

    try:
        deep(80)
    except RuntimeError as exc:
        exception = json.loads(format_exception(exc))["exception"]

    frames = [line for line in exception.splitlines() if line.startswith("  ")]
    assert len(frames) == 50
    assert any(" innermost" in frame for frame in frames)
    assert "test_exception_frames_capped_to_innermost" not in exception
    assert "deep-message" not in exception


def test_real_uvicorn_logging_is_json_and_redacted():
    secret = "KEY=uvicorn-secret-marker"
    test_app = FastAPI()

    @test_app.get("/boom")
    async def boom():
        raise RuntimeError(secret)

    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
    settings = Settings(
        _env_file=None,
        api_host="127.0.0.1",
        api_port=port,
        database_url=SecretStr("postgresql+asyncpg://pushikoo@127.0.0.1:1/pushikoo"),
        session_secret=SecretStr("test-only-signing-key-with-more-than-32-chars"),
        base_host="http://test",
        static_dir=Path("/nonexistent-static"),
    )
    out = io.StringIO()
    err = io.StringIO()
    old_out, old_err = sys.stdout, sys.stderr
    root = logging.getLogger()
    old_handlers = root.handlers[:]
    old_level = root.level
    sys.stdout = out
    sys.stderr = err
    try:
        configure_logging()
        server = uvicorn.Server(uvicorn.Config(test_app, **uvicorn_options(settings)))
        thread = threading.Thread(target=server.run, daemon=True)
        thread.start()
        try:
            deadline = time.monotonic() + 5
            while not server.started:
                if time.monotonic() > deadline:
                    raise RuntimeError("uvicorn did not start")
                time.sleep(0.01)
            with httpx.Client(base_url=f"http://127.0.0.1:{port}", trust_env=False) as client:
                response = client.get("/boom")
            assert response.status_code == 500
        finally:
            server.should_exit = True
            thread.join(timeout=5)
            assert not thread.is_alive()
    finally:
        sys.stdout, sys.stderr = old_out, old_err
        root.handlers[:] = old_handlers
        root.setLevel(old_level)

    output = out.getvalue() + err.getvalue()
    lines = [line for line in output.splitlines() if line.strip()]
    assert lines
    records = [json.loads(line) for line in lines]
    errors = [
        record
        for record in records
        if record["logger"] == "uvicorn.error" and "exception" in record
    ]
    assert len(errors) == 1
    error = errors[0]
    assert error["message"].strip() == "Exception in ASGI application"
    assert "RuntimeError" in error["exception"]
    assert "test_logging.py" in error["exception"]
    assert " boom" in error["exception"]
    assert "uvicorn-secret-marker" not in output
    assert "raise RuntimeError" not in output
    assert any("Started server process" in record["message"] for record in records)
    assert any("Shutting down" in record["message"] for record in records)


async def test_http_500_log_matches_request_id_header():
    settings = Settings(
        _env_file=None,
        database_url=SecretStr("postgresql+asyncpg://pushikoo@127.0.0.1:1/pushikoo"),
        session_secret=SecretStr("test-only-signing-key-with-more-than-32-chars"),
        base_host="http://test",
        static_dir=Path("/nonexistent-static"),
    )
    app = create_app(settings)

    @app.get("/api/v1/boom")
    async def boom():
        raise RuntimeError("KEY=response-secret-marker")

    buffer = io.StringIO()
    handler = logging.StreamHandler(buffer)
    handler.setFormatter(JSONFormatter())
    root = logging.getLogger()
    old_handlers = root.handlers[:]
    old_level = root.level
    root.handlers[:] = [handler]
    root.setLevel(logging.INFO)
    try:
        transport = httpx.ASGITransport(app=app, raise_app_exceptions=False)
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
            response = await client.get("/api/v1/boom?token=query-secret-marker")
    finally:
        root.handlers[:] = old_handlers
        root.setLevel(old_level)

    assert response.status_code == 500
    request_id = response.headers["X-Request-ID"]
    lines = [line for line in buffer.getvalue().splitlines() if line.strip()]
    records = [json.loads(line) for line in lines]
    errors = [record for record in records if record["logger"] == "pushikoo.error"]
    assert len(errors) == 1
    error = errors[0]
    assert f"request_id={request_id}" in error["message"]
    assert "method=GET" in error["message"]
    assert "path=/api/v1/boom" in error["message"]
    assert "query-secret-marker" not in buffer.getvalue()
    assert "response-secret-marker" not in buffer.getvalue()
    assert "RuntimeError" in error["exception"]
    assert "test_logging.py" in error["exception"]
    assert " boom" in error["exception"]


async def test_probe_and_heartbeat_requests_are_logged_only_when_they_fail(caplog):
    settings = Settings(
        _env_file=None,
        database_url=SecretStr("postgresql+asyncpg://pushikoo@127.0.0.1:1/pushikoo"),
        session_secret=SecretStr("test-only-signing-key-with-more-than-32-chars"),
        base_host="http://test",
        static_dir=Path("/nonexistent-static"),
    )
    app = create_app(settings)
    app.state.boot_id = "boot"
    # Creating the app replaces the root handlers.
    logging.getLogger().addHandler(caplog.handler)
    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
        assert (await client.get("/healthz")).status_code == 200
        assert not [r for r in caplog.records if r.name == "pushikoo.http"]
        assert (await client.get("/host/heartbeat")).status_code == 405
        assert (await client.get("/api/v1/missing")).status_code == 404
    messages = [r.getMessage() for r in caplog.records if r.name == "pushikoo.http"]
    assert [m.rsplit(" ", 1)[0] for m in messages] == [
        "GET /host/heartbeat 405",
        "GET /api/v1/missing 404",
    ]


async def test_failed_plugin_call_is_logged_with_its_call_id(lab, caplog):
    logging.getLogger().addHandler(caplog.handler)
    await lab.setup()

    async def fail(data):
        fail.key = data["context"]["call_id"]
        error = {"code": "busy", "message": "KEY=upstream-secret", "retryable": False}
        return httpx.Response(400, json=error)

    lab.responses["/getter/list"] = fail
    await lab.run("x")
    lines = [r.getMessage() for r in caplog.records if r.name == "pushikoo.rpc"]
    assert lines and f"call_id={fail.key} code=busy cause=-" in lines[-1]
    assert "operation=/getter/list" in lines[-1] and "upstream-secret" not in lines[-1]
