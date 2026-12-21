"""Protocol 1.0 host integration: SemVer, configuration migration and rendering."""

import httpx
import pytest
from lab import fetched

from pushikoo import rpc
from pushikoo.models import Instance, Plugin


async def test_protocol_minor_is_compatible_and_exact_version_is_recorded(lab):
    registration = await lab.register("getter", protocol="1.27.4-beta.1+build.9")
    assert registration["host"]["protocol_version"] == "1.0.0"
    (plugin,) = await lab.api("plugins")
    assert plugin["protocol_version"] == "1.27.4-beta.1+build.9"
    assert plugin["host_protocol_version"] == "1.0.0"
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
        assert not [path for path, _ in lab.calls if path == "/config/migrate"]


async def _migration_success(data):
    return httpx.Response(200, json={"config": {"current": "migrated"}})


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


async def test_message_details_and_real_and_dry_previews_round_trip(lab):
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
    assert real_delivery["preview"] == [{"type": "text", "text": real_delivery["payload"]["body"]}]

    await lab.dry(True)
    dry_run = await lab.run("real", "dry")
    (dry_item,) = await lab.items(dry_run)
    dry_delivery = dry_item["deliveries"][0]
    assert dry_delivery["dry_run"] and dry_delivery["status"] == "dry_run"
    assert dry_delivery["preview"] and dry_delivery["attempts"] == 0
    dry_call = [data for path, data in lab.calls if path == "/pusher/push"][-1]
    assert dry_call["dry_run"] is True
    assert dry_call["message"] == dry_delivery["payload"]
    assert dry_call["context"]["timezone"] == "Asia/Shanghai"

    await lab.api("system/settings", {"timezone": "UTC"}, "PATCH")
    await lab.run("real", "dry", "timezone")
    latest = [data for path, data in lab.calls if path == "/pusher/push"][-1]
    assert latest["context"]["timezone"] == "UTC"


async def test_dry_run_preview_failure_is_a_failed_delivery(lab):
    await lab.setup(("getter", "pusher"))
    await lab.run()
    await lab.dry(True)

    async def fail_preview(data):
        assert data["dry_run"] is True
        return httpx.Response(
            400,
            json={"code": "render_failed", "message": "cannot render", "retryable": False},
        )

    lab.responses["/pusher/push"] = fail_preview
    run = await lab.run("new")
    (item,) = await lab.items(run)
    (delivery,) = item["deliveries"]
    assert run["status"] == item["status"] == delivery["status"] == "failed"
    assert delivery["dry_run"] and delivery["attempts"] == 0
    assert delivery["preview"] is None and delivery["call_id"]


def test_preview_image_uri_policy():
    response = {
        "result": "ok",
        "preview": [
            {"type": "image", "uri": "https://example.org/a.png", "alt": "a"},
            {"type": "image", "uri": "http://example.org/b.png"},
            {
                "type": "image",
                "uri": "pushikoo://files/11111111-1111-1111-1111-111111111111",
            },
        ],
    }
    assert len(rpc.validate("/pusher/push", response, None)) == 3
    for uri in (
        "https://",
        "pushikoo://files/abc",
        "file:///tmp/a",
        "data:image/png;base64,AA==",
        "ftp://example.org/a",
    ):
        with pytest.raises(ValueError):
            rpc.validate(
                "/pusher/push",
                {"result": "ok", "preview": [{"type": "image", "uri": uri}]},
                None,
            )
