"""Protocol 1.1 host integration: SemVer, configuration migration and rendering."""

import asyncio
from types import SimpleNamespace

import httpx
import pytest
from lab import fetched

from pushikoo import migrations, rpc
from pushikoo.models import Instance, Plugin


async def test_protocol_minor_is_compatible_and_exact_version_is_recorded(lab):
    registration = await lab.register("getter", protocol="1.27.4-beta.1+build.9")
    assert registration["host"]["protocol_version"] == "1.1.0"
    (plugin,) = await lab.api("plugins")
    assert plugin["protocol_version"] == "1.27.4-beta.1+build.9"
    assert plugin["host_protocol_version"] == "1.1.0"
    await lab.register("getter", protocol="2.0.0", status=409)
    assert (await lab.api("plugins"))[0]["status"] == "incompatible"


@pytest.mark.parametrize("outcome", ["success", "retryable", "fatal", "invalid"])
async def test_configuration_migration_outcomes(lab, outcome):
    old_schema = {"type": "object", "additionalProperties": True}
    current_schema = {
        "type": "object",
        "required": ["current"],
        "properties": {"current": {"type": "string"}},
        "additionalProperties": False,
    }
    await lab.register("getter", config_version=1, config=old_schema, instance=old_schema)
    marker = f"private-{outcome}-value"
    await lab.api("plugins/getter/config", {"legacy": marker}, "PUT")
    instance_id = await lab.instance("getter")
    await lab.api(f"instances/{instance_id}/config", {"legacy": marker}, "PUT")

    async def migrate(data):
        assert data["from_version"] == 1
        assert data["config"] == {"legacy": marker}
        if outcome == "retryable":
            return httpx.Response(
                502, json={"code": "busy", "message": "retry later", "retryable": True}
            )
        if outcome == "fatal":
            return httpx.Response(
                400, json={"code": "cannot_migrate", "message": "unsupported", "retryable": False}
            )
        if outcome == "invalid":
            return httpx.Response(200, json={"config": {"wrong": True}})
        return httpx.Response(200, json={"config": {"current": "migrated"}})

    lab.responses["/config/migrate"] = migrate
    await lab.register("getter", config_version=2, config=current_schema, instance=current_schema)
    async with lab.state.sessions() as db:
        plugin = await db.get(Plugin, "getter")
        instance = await db.get(Instance, instance_id)
        if outcome == "success":
            assert plugin.config == instance.config == {"current": "migrated"}
            assert plugin.config_version == instance.config_version == 2
            assert not plugin.migration_pending and not instance.migration_pending
            assert not plugin.needs_config_fix and not instance.needs_config_fix
        else:
            assert plugin.config == instance.config == {"legacy": marker}
            assert plugin.config_version == instance.config_version == 1
            assert plugin.migration_pending is (outcome == "retryable")
            assert instance.migration_pending is (outcome == "retryable")
            assert plugin.needs_config_fix is (outcome in ("fatal", "invalid"))
            assert instance.needs_config_fix is (outcome in ("fatal", "invalid"))

    text = str(await lab.api("alerts"))
    assert marker not in text
    if outcome == "retryable":
        lab.responses["/config/migrate"] = lambda data: _migration_success(data)
        await lab.register(
            "getter", config_version=2, config=current_schema, instance=current_schema
        )
        async with lab.state.sessions() as db:
            plugin = await db.get(Plugin, "getter")
            instance = await db.get(Instance, instance_id)
            assert plugin.config_version == instance.config_version == 2
            assert not plugin.migration_pending and not instance.migration_pending
    elif outcome in ("fatal", "invalid"):
        lab.calls.clear()
        await lab.register(
            "getter", config_version=2, config=current_schema, instance=current_schema
        )
        heartbeat = {"nonce": "a", "calls": []}
        assert (
            await lab.c.post("/host/heartbeat", headers=lab.auth("getter"), json=heartbeat)
        ).is_success
        await asyncio.sleep(0)
        assert not [path for path, _ in lab.calls if path == "/config/migrate"]


async def _migration_success(data):
    return httpx.Response(200, json={"config": {"current": "migrated"}})


async def test_migration_retry_runs_from_heartbeat_without_waiting(lab, monkeypatch):
    schema = {
        "type": "object",
        "required": ["current"],
        "properties": {"current": {"type": "string"}},
        "additionalProperties": False,
    }
    old = {"type": "object", "additionalProperties": True}
    await lab.register("getter", config=old, instance=old)
    instance_id = await lab.instance("getter")
    await lab.api("plugins/getter/config", {"legacy": "value"}, "PUT")
    await lab.api(f"instances/{instance_id}/config", {"legacy": "value"}, "PUT")
    calls = 0
    instance_failures = 0

    async def retry(data):
        nonlocal calls, instance_failures
        calls += 1
        if data["scope"] == "instance" and instance_failures == 0:
            instance_failures += 1
            return httpx.Response(502, json={"code": "busy", "message": "retry", "retryable": True})
        return httpx.Response(200, json={"config": {"current": "ok"}})

    lab.responses["/config/migrate"] = retry
    await lab.register("getter", config_version=2, config=schema, instance=schema)
    assert calls == 2
    async with lab.state.sessions() as db:
        plugin = await db.get(Plugin, "getter")
        instance = await db.get(Instance, instance_id)
        assert plugin.config_version == 2 and not plugin.migration_pending
        assert instance.config_version == 1 and instance.migration_pending
    clock = [migrations._clock()]
    monkeypatch.setattr(migrations, "_clock", lambda: clock[0])
    before = sum(path == "/config/migrate" for path, _ in lab.calls)
    assert "getter" not in lab.state.migration_retry_running
    assert lab.state.migration_retry_next["getter"] > clock[0]
    heartbeat = {
        "nonce": "a",
        "calls": [],
    }
    assert (
        await lab.c.post("/host/heartbeat", headers=lab.auth("getter"), json=heartbeat)
    ).is_success
    assert sum(path == "/config/migrate" for path, _ in lab.calls) == before
    clock[0] += 30
    assert (
        await lab.c.post("/host/heartbeat", headers=lab.auth("getter"), json=heartbeat)
    ).is_success
    for _ in range(100):
        if (
            sum(path == "/config/migrate" for path, _ in lab.calls) == before + 1
            and "getter" not in lab.state.migration_retry_running
        ):
            break
        await asyncio.sleep(0.01)
    assert sum(path == "/config/migrate" for path, _ in lab.calls) == before + 1
    async with lab.state.sessions() as db:
        plugin = await db.get(Plugin, "getter")
        instance = await db.get(Instance, instance_id)
        assert plugin.config_version == instance.config_version == 2
        assert not plugin.migration_pending and not instance.migration_pending


async def test_migration_retry_backoff_caps_and_concurrent_heartbeats(monkeypatch):
    clock = [1000.0]
    pending = [True]
    runs = 0

    async def fake_run(state, name, token):
        nonlocal runs
        runs += 1

    async def fake_pending(state, name):
        return pending[0]

    monkeypatch.setattr(migrations, "_clock", lambda: clock[0])
    monkeypatch.setattr(migrations, "run", fake_run)
    monkeypatch.setattr(migrations, "_has_pending", fake_pending)
    state = SimpleNamespace(
        tokens={"getter": "token"},
        migration_retry_running={},
        migration_retry_attempts={},
        migration_retry_next={},
    )
    for delay in (30, 60, 120, 300, 300):
        await migrations.run_tracked(state, "getter", "token")
        assert state.migration_retry_next["getter"] == clock[0] + delay
        clock[0] += delay
    assert runs == 5

    gate = asyncio.Event()

    async def blocked_run(state, name, token):
        nonlocal runs
        runs += 1
        await gate.wait()

    monkeypatch.setattr(migrations, "run", blocked_run)
    state.migration_retry_next["getter"] = clock[0]
    tasks = []
    state.spawn = lambda coroutine: tasks.append(asyncio.create_task(coroutine)) or tasks[-1]
    await asyncio.gather(
        *(migrations.retry_from_heartbeat(state, "getter", "token") for _ in range(10))
    )
    assert len(tasks) == 1 and state.migration_retry_running == {"getter": "token"}
    gate.set()
    await asyncio.gather(*tasks)
    assert runs == 6

    pending[0] = False
    await migrations.run_tracked(state, "getter", "token")
    assert "getter" not in state.migration_retry_attempts
    assert "getter" not in state.migration_retry_next


async def test_configuration_downgrade_only_revalidates(lab):
    schema = {"type": "object", "additionalProperties": True}
    await lab.register("getter", config_version=1, config=schema, instance=schema)
    instance_id = await lab.instance("getter")

    async def upgrade(data):
        return httpx.Response(200, json={"config": {"current": "kept"}})

    lab.responses["/config/migrate"] = upgrade
    await lab.register("getter", config_version=2, config=schema, instance=schema)
    lab.calls.clear()
    await lab.register("getter", config_version=1, config=schema, instance=schema)
    assert not [path for path, _ in lab.calls if path == "/config/migrate"]
    async with lab.state.sessions() as db:
        plugin = await db.get(Plugin, "getter")
        instance = await db.get(Instance, instance_id)
        assert plugin.config_version == instance.config_version == 2
        assert not plugin.needs_config_fix and not instance.needs_config_fix


async def test_message_details_timezone_and_dry_run_round_trip(lab):
    _, _ = await lab.setup(("getter", "pusher"))
    await lab.run()

    async def with_details(data):
        result = fetched(data["ids"])
        result["message"]["details"] = ["地区：北京", "来自 iPhone"]
        return httpx.Response(200, json={"results": [result]})

    lab.responses["/getter/fetch"] = with_details
    real_run = await lab.run("real")
    (real_item,) = await lab.items(real_run)
    (message,) = await lab.api("messages?getter_instance_id=" + lab.nodes[0])
    assert message["details"] == ["地区：北京", "来自 iPhone"]
    assert all(
        snapshot["details"] == ["地区：北京", "来自 iPhone"] for snapshot in real_item["snapshots"]
    )
    real_delivery = real_item["deliveries"][0]
    assert not real_delivery["dry_run"] and real_delivery["status"] == "sent"
    real_call = [data for path, data in lab.calls if path == "/pusher/push"][-1]
    assert real_call["message"] == real_delivery["payload"]
    assert real_call["context"]["timezone"] == "Asia/Shanghai"
    assert "dry_run" not in real_call

    await lab.dry(True)
    pushes_before = sum(path == "/pusher/push" for path, _ in lab.calls)
    dry_run = await lab.run("real", "dry")
    (dry_item,) = await lab.items(dry_run)
    dry_delivery = dry_item["deliveries"][0]
    assert dry_delivery["dry_run"] and dry_delivery["status"] == "dry_run"
    assert dry_delivery["attempts"] == 0 and dry_delivery["call_id"] is None
    assert sum(path == "/pusher/push" for path, _ in lab.calls) == pushes_before

    await lab.dry(False)
    await lab.api("system/settings", {"timezone": "UTC"}, "PATCH")
    await lab.run("timezone")
    latest = [data for path, data in lab.calls if path == "/pusher/push"][-1]
    assert latest["context"]["timezone"] == "UTC"


def test_pushed_response_contract():
    assert rpc.validate("/pusher/push", {"result": "ok"}, None) is None
