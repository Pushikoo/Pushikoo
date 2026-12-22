"""Async test plugin transport. Registration and management requests use the real ASGI app."""

import asyncio
import json
import secrets
from datetime import timedelta
from types import SimpleNamespace

import httpx
import pytest
from test_auth_and_api import client_for

from pushikoo import alerts, engine, markdown, rpc, runtime
from pushikoo.rpc import now


def message(key="post", body="new article"):
    return {"source_id": key, "body": body, "ts": now().isoformat()}


def fetched(ids, body="new article"):
    return {"id": ids[0], "status": "message", "covers": ids, "message": message(ids[0], body)}


class Lab:
    def __init__(self, c, state, secret):
        self.c = c
        self.state = state
        self.secret = secret
        self.ids = []
        self.calls = []
        self.tokens = {}
        self.responses = {}

    async def transport(self, request):
        path = request.url.path
        data = json.loads(request.content)
        expected = self.state.tokens.get(request.url.host) or self.tokens.get(request.url.host)
        assert request.headers["authorization"] == "Bearer " + expected
        self.calls.append((path, data))
        if path in self.responses:
            return await self.responses[path](data)
        if path == "/config/migrate":
            value = {"config": data["config"]}
        elif path == "/getter/list":
            value = self.ids
        elif path == "/getter/fetch":
            value = {"results": [fetched(data["ids"])]}
        elif path == "/processer/process":
            value = {
                "result": "message",
                "message": {**data["message"], "body": data["message"]["body"] + " processed"},
            }
        else:
            value = {"result": "ok"}
        return httpx.Response(200, json=value)

    def sent(self):
        return [data for path, data in self.calls if path == "/pusher/push"]

    async def api(self, path, data=None, method=None, expect=None):
        response = await self.c.request(
            method or ("POST" if data is not None else "GET"), "/api/v1/" + path, json=data
        )
        if expect:
            assert response.status_code == expect, response.text
        else:
            assert response.is_success, response.text
        if response.content:
            value = response.json()
            if (
                isinstance(value, dict)
                and "items" in value
                and path.split("?", 1)[0]
                in {"flows/instances", "flows/items", "messages", "files", "alerts"}
            ):
                return value["items"]
            return value

    async def page(self, path, data=None, method=None, expect=None):
        response = await self.c.request(
            method or ("POST" if data is not None else "GET"), "/api/v1/" + path, json=data
        )
        if expect:
            assert response.status_code == expect, response.text
        else:
            assert response.is_success, response.text
        return response.json() if response.content else None

    async def register(
        self,
        role,
        name=None,
        *,
        protocol="1.1.0",
        config_version=1,
        nonce="a",
        ui=True,
        config=None,
        instance=None,
        status=200,
    ):
        name = name or role
        res = await self.c.post(
            "/host/register",
            json={
                "protocol_version": protocol,
                "join_secret": self.secret,
                "url": f"http://{name}:8000",
                "nonce": nonce,
                "manifest": {
                    "name": name,
                    "role": role,
                    "version": "1",
                    "config_version": config_version,
                    "ui": ui,
                    "default_timeout_seconds": 2,
                    "config_schema": config or {"type": "object"},
                    "instance_config_schema": instance or {"type": "object"},
                },
            },
        )
        assert res.status_code == status, res.text
        if status == 200:
            self.tokens[name] = res.json()["session_token"]
        return res.json()

    async def instance(self, name, identifier="1"):
        return (await self.api("instances", {"plugin_name": name, "identifier": identifier}))["id"]

    async def setup(self, roles=("getter", "processer", "pusher")):
        self.nodes = []
        for role in roles:
            if role not in self.tokens:
                await self.register(role)
            self.nodes.append(await self.instance(role, str(len(self.nodes))))
        self.flow = await self.make_flow(self.nodes)
        return self.nodes

    async def make_flow(self, ids):
        return (await self.api("flows", {"nodes": ids, "name": "test"}))["id"]

    async def finish(self, key):
        async with asyncio.timeout(12):
            while True:
                run = await self.api(f"flows/instances/{key}/detail")
                if run["status"] not in ("waiting", "running"):
                    return run
                await asyncio.sleep(0.02)

    async def settle(self):
        """Wait until no run is left to execute, including ones just spawned."""
        async with asyncio.timeout(12):
            while True:
                if not self.state.active_runs and not (
                    await self.api("flows/instances?status=waiting")
                    or await self.api("flows/instances?status=running")
                ):
                    return
                await asyncio.sleep(0.02)

    async def run(self, *ids, flow=None, include=None):
        self.ids = list(ids)
        run = await self.api(f"flows/{flow or self.flow}/execute", {"include_nodes": include})
        return await self.finish(run["id"])

    async def items(self, run):
        return await self.api("flows/items?run_id=" + run["id"])

    async def dry(self, enabled):
        return await self.api("system/settings", {"push_dry_run": enabled}, "PATCH")

    def auth(self, name):
        return {"Authorization": "Bearer " + self.tokens[name]}


class AlertClock:
    def __init__(self, state):
        self.state = state
        self.current = now()

    async def pause_periodic_tasks(self):
        # Drive the scheduler explicitly, without wall-clock ticks racing the test.
        tasks = list(self.state.tasks)
        for task in tasks:
            task.cancel()
        await asyncio.gather(*tasks, return_exceptions=True)

    def advance(self, **delta):
        self.current += timedelta(**delta)

    async def tick(self, seconds=1):
        self.advance(seconds=seconds)
        await alerts._prepare_notifications(self.state)


@pytest.fixture
async def alert_clock(lab, monkeypatch):
    clock = AlertClock(lab.state)
    await clock.pause_periodic_tasks()
    monkeypatch.setattr(alerts, "now", lambda: clock.current)
    monkeypatch.setattr(runtime, "now", lambda: clock.current)
    return clock


@pytest.fixture
async def timer(alert_clock, monkeypatch):
    monkeypatch.setattr(engine, "now", lambda: alert_clock.current)
    alert_clock.sleeps = []

    async def sleep(seconds):
        alert_clock.sleeps.append(seconds)
        alert_clock.advance(seconds=seconds)
        await asyncio.sleep(0)

    for module in (engine, rpc, markdown):
        monkeypatch.setattr(
            module,
            "asyncio",
            SimpleNamespace(sleep=sleep, timeout=asyncio.timeout, to_thread=asyncio.to_thread),
        )
    return alert_clock


@pytest.fixture
def clock(monkeypatch):
    """Move the engine clock forward without touching stored timestamps."""
    offset = [timedelta()]
    monkeypatch.setattr(engine, "now", lambda: now() + offset[0])
    return offset


@pytest.fixture
async def lab(migrated_database, tmp_path):
    secret = secrets.token_hex()
    admin = secrets.token_hex()
    async with client_for(
        migrated_database,
        secret_tokens=[admin],
        pushikoo_join_secret=secret,
        pushikoo_data_dir=tmp_path,
        recovery_wait_seconds=1,
    ) as (client, app):
        client.headers["Authorization"] = "Bearer " + admin
        mock = Lab(client, app.state, secret)
        await app.state.http.aclose()
        app.state.http = httpx.AsyncClient(transport=httpx.MockTransport(mock.transport))
        yield mock
