import io
import json
import logging
import re
from pathlib import Path

import httpx
from pydantic import SecretStr

from pushikoo.app import JSONFormatter, create_app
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
