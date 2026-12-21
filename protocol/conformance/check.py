"""Exercise one plugin over real HTTP against a temporary registration and file service."""

import argparse
import json
import os
import secrets
import socket
import sys
import time
from contextlib import contextmanager
from datetime import UTC, datetime, timedelta
from hashlib import sha256
from pathlib import Path
from threading import Thread
from uuid import uuid4

import httpx
import uvicorn
from contract import Violation, check, check_manifest, validate
from host import Host

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from dialect import parser, references


@contextmanager
def listener(bind="127.0.0.1", port=0):
    with socket.socket() as sock:
        sock.bind((bind, port))
        yield sock, f"http://{bind}:{sock.getsockname()[1]}"


@contextmanager
def serve(app, sock):
    server = uvicorn.Server(
        uvicorn.Config(
            app,
            log_level="error",
            access_log=False,
            ws="none",
            timeout_graceful_shutdown=3,
        )
    )
    thread = Thread(target=server.run, kwargs={"sockets": [sock]}, daemon=True)
    thread.start()
    try:
        for _ in range(1500):
            if server.started:
                break
            if not thread.is_alive():
                raise Violation("HTTP server startup failed")
            time.sleep(0.01)
        else:
            raise Violation("HTTP server startup timed out")
        yield
    finally:
        server.should_exit = True
        thread.join(5)


def partition(ids, results):
    pending = set(ids)
    for result in results:
        key = result["id"]
        covered = {key}
        if result["status"] == "message":
            covered = set(result["covers"])
            if key not in covered or key != result["message"]["source_id"]:
                raise Violation(
                    "Primary ID must match source_id and be included in covers"
                )
        if not covered <= pending:
            raise Violation("Duplicate or unrequested ID")
        pending -= covered
    if pending:
        raise Violation("Incomplete fetch result")


def inspect_message(message, allowed, *, normalized=False):
    try:
        tokens = parser(inspect=True).parse(message["body"])
        return references(tokens, allowed, normalized=normalized)
    except (ValueError, RecursionError):
        raise Violation(
            "Invalid Markdown or unauthorized file/image reference"
        ) from None


class Probe:
    def __init__(self, host, base, client, fixture):
        self.host = host
        self.base = base.rstrip("/")
        self.client = client
        self.fixture = fixture
        self.timeout = host.manifest["default_timeout_seconds"]

    def exchange(self, path, payload=None, *, anonymous=False):
        headers = {} if anonymous else {"Authorization": f"Bearer {self.host.token}"}
        if payload is not None:
            check("plugin", path, payload)
        response = self.client.request(
            "GET" if payload is None else "POST",
            path,
            headers=headers,
            json=payload,
            timeout=self.timeout,
        )
        if (
            response.headers.get("content-type", "").split(";")[0].lower()
            != "application/json"
        ):
            raise Violation(f"{path}: expected application/json")
        try:
            data = response.json()
        except ValueError:
            raise Violation(f"{path}: invalid JSON") from None
        check("plugin", path, data, response.status_code)
        if response.status_code != (401 if anonymous else 200):
            raise Violation(
                f"{path}: HTTP {response.status_code}, cannot certify successful operation"
            )
        print(f"PASS {path} HTTP {response.status_code}")
        return data

    def call(self, path, files=None, **kwargs):
        call_id = str(uuid4())
        context = {
            "call_id": call_id,
            "deadline": (
                datetime.now(UTC) + timedelta(seconds=self.timeout)
            ).isoformat(),
            "instance_id": self.fixture.get(
                "instance_id", "f7306eb6-035c-48e6-b532-569c6a17d9ce"
            ),
            "config": self.fixture.get("config", {}),
            "instance_config": self.fixture.get("instance_config", {}),
            "proxy": self.fixture.get("proxy"),
            "public_ui_url": None,
            "timezone": self.fixture.get("timezone", "Asia/Shanghai"),
        }
        if files is not None:
            context["files"] = files
            refs = inspect_message(kwargs["message"], files, normalized=True)
            if refs != set(files):
                raise Violation("context.files differs from message references")
        self.host.active = call_id
        try:
            data = self.exchange(path, {"context": context, **kwargs})
        finally:
            self.host.active = None
        allowed = {key for key, item in self.host.files.items() if item[0] == call_id}
        allowed.update(files or {})
        if path == "/getter/fetch":
            partition(kwargs["ids"], data["results"])
            for result in data["results"]:
                if result["status"] == "message":
                    inspect_message(result["message"], allowed)
        elif path == "/processer/process" and data["result"] == "message":
            inspect_message(data["message"], allowed)
        return data

    def sample(self):
        key, data = str(uuid4()), b"Pushikoo fixture"
        self.host.files[key] = (None, "text/plain", data)
        message = {
            "source_id": "fixture",
            "ts": "2026-12-21T12:00:00Z",
            "body": f"**Example** [sample.txt](pushikoo://files/{key})\n",
            "author": {"name": "Test"},
            "title": "Example",
            "urls": [],
            "extra": {},
        }
        files = {
            key: {
                "mime": "text/plain",
                "size": len(data),
                "sha256": sha256(data).hexdigest(),
                "internal_url": f"{self.base}/host/files/{key}",
                "public_url": None,
            }
        }
        return message, files

    def check_migration(self, manifest, scope, key):
        revision = manifest["config_version"]
        schema = manifest[key + "_schema"]
        current = self.fixture.get(key, {})
        validate(schema, current, key)
        # Configuration is private. Do not surface values or validation error paths.
        cases = [{"from_version": revision, "config": current}]
        cases.extend(
            c for c in self.fixture.get("migrations", []) if c["scope"] == scope
        )
        for case in cases:
            payload = {
                "scope": scope,
                "from_version": case["from_version"],
                "config": case["config"],
            }
            try:
                migrated = self.exchange("/config/migrate", payload)["config"]
                validate(schema, migrated, key)
                repeated = self.exchange(
                    "/config/migrate", {**payload, "config": migrated}
                )["config"]
                validate(schema, repeated, key)
                if repeated != migrated or (
                    "expected" in case and case["expected"] != migrated
                ):
                    raise Violation("Migration result mismatch")
            except Violation:
                raise Violation(
                    f"{scope} migration: invalid response, configuration or idempotence"
                ) from None

    def run(self, allow_push=False):
        # Registration can finish just before the plugin starts listening.
        for attempt in range(50):
            try:
                self.exchange("/health")
                break
            except httpx.ConnectError:
                if attempt == 49:
                    raise
                time.sleep(0.1)
        self.exchange("/manifest", anonymous=True)
        manifest = self.exchange("/manifest")
        check_manifest(manifest)
        if any(
            manifest[key] != self.host.manifest[key]
            for key in (
                "name",
                "version",
                "role",
                "config_version",
                "config_schema",
                "instance_config_schema",
                "ui",
                "default_timeout_seconds",
            )
        ):
            raise Violation("Registered and inspected manifests differ")
        for scope, key in [("plugin", "config"), ("instance", "instance_config")]:
            self.check_migration(manifest, scope, key)
        role = manifest["role"]
        if role == "getter":
            ids = self.fixture.get("ids")
            if ids:
                self.call("/getter/fetch", ids=ids)  # cold fetch before list
            timeline = self.call("/getter/list")
            if timeline:
                self.call("/getter/fetch", ids=timeline)
            elif not ids:
                raise Violation("Empty timeline: supply fixture.ids to exercise fetch")
        else:
            if "message" in self.fixture:
                message, files = self.fixture["message"], {}
                if not isinstance(message, dict) or not isinstance(
                    message.get("body"), str
                ):
                    raise Violation("Invalid fixture message")
            else:
                message, files = self.sample()
            if role == "processer":
                self.call("/processer/process", files=files, message=message)
            else:
                dry = self.call(
                    "/pusher/push", files=files, message=message, dry_run=True
                )
                if dry["result"] != "ok":
                    raise Violation("Expected a dry-run preview")
                if allow_push:
                    self.call(
                        "/pusher/push", files=files, message=message, dry_run=False
                    )
        if self.host.failures:
            raise Violation(self.host.failures[0])
        print(f"PASS {role} conformance")


def self_test():
    from fake import plugin

    for role in ("getter", "processer", "pusher"):
        with listener() as (hs, base), listener() as (ps, target):
            host = Host(target, secrets.token_urlsafe())
            with (
                serve(host.app, hs),
                serve(plugin(role, target, base, host.secret), ps),
                httpx.Client(base_url=target, trust_env=False) as client,
            ):
                probe = Probe(
                    host,
                    base,
                    client,
                    {
                        "ids": ["a"],
                        "migrations": [
                            {
                                "scope": scope,
                                "from_version": 1,
                                "config": {"legacy": 42},
                                "expected": {"current": 42},
                            }
                            for scope in ("plugin", "instance")
                        ],
                    },
                )
                probe.run(allow_push=True)
                if role == "processer":
                    message, _ = probe.sample()
                    message["body"] = "DROP"
                    result = probe.call("/processer/process", files={}, message=message)
                    if result["result"] != "drop":
                        raise Violation("Expected drop")


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("target", nargs="?", help="expected PUSHIKOO_PLUGIN_URL")
    cli.add_argument("--self-test", action="store_true")
    cli.add_argument("--bind", default="127.0.0.1")
    cli.add_argument("--port", type=int, default=8090)
    cli.add_argument("--host-url", help="mock host base URL as reachable by the plugin")
    cli.add_argument("--fixture", type=Path, help="local JSON test configuration")
    cli.add_argument("--wait", type=float, default=60)
    cli.add_argument("--allow-push", action="store_true")
    args = cli.parse_args()
    if args.self_test:
        return self_test()
    secret = os.getenv("PUSHIKOO_JOIN_SECRET")
    if not args.target or not secret:
        cli.error("target and PUSHIKOO_JOIN_SECRET are required")
    fixture = (
        json.loads(args.fixture.read_text(encoding="utf8")) if args.fixture else {}
    )
    host = Host(args.target, secret)
    with listener(args.bind, args.port) as (sock, local), serve(host.app, sock):
        print("Waiting for plugin registration", flush=True)
        if not host.ready.wait(args.wait):
            raise Violation("Registration failed or timed out")
        with httpx.Client(base_url=args.target, trust_env=False) as client:
            Probe(host, args.host_url or local, client, fixture).run(args.allow_push)


if __name__ == "__main__":
    try:
        main()
    except Violation as exc:
        sys.exit(f"FAIL: {exc}")
    except httpx.HTTPError as exc:
        sys.exit(f"FAIL: {type(exc).__name__}")
