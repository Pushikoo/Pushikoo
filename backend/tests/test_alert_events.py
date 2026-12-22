import asyncio
from datetime import timedelta
from uuid import UUID, uuid4
from zoneinfo import ZoneInfo

import httpx
import pytest
from pushikoo_sdk.markdown import to_text
from sqlalchemy import func, select

from pushikoo import alerts, engine
from pushikoo.models import Alert, AlertDelivery, AlertNotification, Plugin
from pushikoo.rpc import now


async def due(lab):
    async with lab.state.sessions.begin() as db:
        for event in await db.scalars(select(Alert).where(Alert.pending_since.is_not(None))):
            event.pending_since = alerts.now() - alerts.MERGE_WINDOW
    await alerts._prepare_notifications(lab.state)


async def add_recipient(lab, *, severity="normal", resolved=True):
    _, pusher = await lab.setup(("getter", "pusher"))
    await lab.api(
        "alerts/recipients",
        {
            "instance_id": pusher,
            "min_severity": severity,
            "notify_resolved": resolved,
        },
    )
    return pusher


async def notifications(lab):
    async with lab.state.sessions() as db:
        return list(
            await db.scalars(select(AlertNotification).order_by(AlertNotification.created_at))
        )


@pytest.mark.asyncio
async def test_notification_preparation_is_serialized(lab, monkeypatch):
    active = 0
    peak = 0

    async def prepare(_state):
        nonlocal active, peak
        active += 1
        peak = max(peak, active)
        await asyncio.sleep(0)
        active -= 1

    monkeypatch.setattr(alerts, "_prepare_notifications_unlocked", prepare)
    await asyncio.gather(
        alerts._prepare_notifications(lab.state),
        alerts._prepare_notifications(lab.state),
    )
    assert peak == 1


@pytest.mark.asyncio
async def test_fourteen_offline_events_batch_escalate_resolve_and_filter(lab, monkeypatch):
    critical = await add_recipient(lab, severity="critical")
    await lab.register("pusher", name="normal-alerts")
    normal = await lab.instance("normal-alerts")
    await lab.api("alerts/recipients", {"instance_id": normal})
    await lab.register("pusher", name="critical-no-resolve")
    critical_no_resolve = await lab.instance("critical-no-resolve")
    await lab.api(
        "alerts/recipients",
        {
            "instance_id": critical_no_resolve,
            "min_severity": "critical",
            "notify_resolved": False,
        },
    )
    clock = [now()]
    monkeypatch.setattr(alerts, "now", lambda: clock[0])
    async with lab.state.sessions.begin() as db:
        for n in range(14):
            await alerts.issue(
                db, "plugin_offline", "Three missed heartbeats", plugin=f"plugin-{n}"
            )
    await due(lab)
    assert len(await notifications(lab)) == 1
    assert (await notifications(lab))[0].stage == "opened"
    async with lab.state.sessions.begin() as db:
        event = await db.scalar(select(Alert).where(Alert.plugin_name == "plugin-0"))
        event.created_at = clock[0] - timedelta(minutes=10)
    clock[0] += timedelta(minutes=10)
    await due(lab)
    await due(lab)
    notices = await notifications(lab)
    assert [n.stage for n in notices] == ["opened", "escalated"]
    assert notices[1].title == "【严重】14 个插件离线超过 10 分钟"
    assert "请检查插件容器是否在运行" in notices[1].message
    async with lab.state.sessions.begin() as db:
        for event in await db.scalars(select(Alert)):
            await alerts.resolve(db, event)
            event.pending_since = clock[0] - alerts.MERGE_WINDOW
    await due(lab)
    notices = await notifications(lab)
    assert [n.stage for n in notices] == ["opened", "escalated", "resolved"]
    assert notices[2].title == "已恢复：14 个插件离线"
    assert "持续" in notices[2].message
    async with lab.state.sessions() as db:
        counts = {
            str(iid): count
            for iid, count in await db.execute(
                select(
                    AlertDelivery.recipient_instance_id,
                    func.count(AlertDelivery.id),
                ).group_by(AlertDelivery.recipient_instance_id)
            )
        }
        assert counts == {
            normal: 3,
            critical: 2,
            critical_no_resolve: 1,
        }


@pytest.mark.asyncio
async def test_short_lived_events_and_severity_subscription(lab, monkeypatch):
    await add_recipient(lab, severity="critical")
    clock = [now()]
    monkeypatch.setattr(alerts, "now", lambda: clock[0])
    async with lab.state.sessions.begin() as db:
        offline = await alerts.issue(db, "plugin_offline", "offline", plugin="p")
        fetched = await alerts.issue(db, "fetch_failed", "fetch failed", plugin="p", iid=uuid4())
        await alerts.resolve(db, offline)
        await alerts.resolve(db, fetched)
    await due(lab)
    notices = await notifications(lab)
    assert len(notices) == 1 and notices[0].stage == "opened"
    assert "已恢复" in notices[0].message


@pytest.mark.asyncio
async def test_concurrent_issue_merges_one_event_twice(lab):
    await lab.setup(("getter", "pusher"))
    sessions = [lab.state.sessions() for _ in range(2)]

    async def one(db):
        async with db.begin():
            await alerts.issue(db, "plugin_offline", "offline", plugin="same")

    await asyncio.gather(*(one(db) for db in sessions))
    async with lab.state.sessions() as db:
        event = await db.scalar(select(Alert).where(Alert.merge_key == "plugin_offline:same"))
        assert event.occurrence_count == 2


@pytest.mark.asyncio
async def test_info_and_one_shot_do_not_create_or_remind(lab, monkeypatch):
    await add_recipient(lab)
    clock = [now()]
    monkeypatch.setattr(alerts, "now", lambda: clock[0])
    async with lab.state.sessions.begin() as db:
        await alerts.issue(db, "image_degraded", "image unavailable", plugin="p")
        one = await alerts.issue(db, "duplicate_instance", "duplicate", plugin="p")
        one.last_notified_at = clock[0] - alerts.REMINDER_AFTER
    await due(lab)
    notices = await notifications(lab)
    assert len(notices) == 1 and notices[0].stage == "opened"
    clock[0] += alerts.REMINDER_AFTER + alerts.MERGE_WINDOW
    await due(lab)
    assert len(await notifications(lab)) == 1


@pytest.mark.asyncio
async def test_reminder_and_recipient_resolved_setting(lab, monkeypatch):
    recipient = await add_recipient(lab)
    clock = [now()]
    monkeypatch.setattr(alerts, "now", lambda: clock[0])
    async with lab.state.sessions.begin() as db:
        event = await alerts.issue(db, "config_invalid", "bad config", plugin="p")
    await due(lab)
    updated = await lab.api(f"alerts/recipients/{recipient}", {"notify_resolved": False}, "PATCH")
    assert updated["notify_resolved"] is False
    clock[0] += alerts.REMINDER_AFTER
    async with lab.state.sessions.begin() as db:
        event = await db.get(Alert, event.id)
        event.last_notified_at = clock[0] - alerts.REMINDER_AFTER
        event.pending_stage = None
    await due(lab)
    await due(lab)
    assert [n.stage for n in await notifications(lab)] == ["opened", "reminder"]
    async with lab.state.sessions.begin() as db:
        await alerts.resolve(db, event)
        event.pending_since = clock[0] - alerts.MERGE_WINDOW
    await due(lab)
    assert [n.stage for n in await notifications(lab)] == ["opened", "reminder"]


@pytest.mark.asyncio
async def test_dry_run_is_checked_before_real_alert_send(lab):
    await add_recipient(lab)
    async with lab.state.sessions.begin() as db:
        await alerts.issue(db, "node_failed", "failed", plugin="p")
    await due(lab)
    await lab.dry(True)
    await alerts.dispatch_due(lab.state)
    assert not lab.sent()
    async with lab.state.sessions() as db:
        assert await db.scalar(select(AlertDelivery.status)) == "dry_run"


@pytest.mark.asyncio
async def test_manual_and_silent_close_then_reopen(lab):
    await lab.setup(("getter", "pusher"))
    async with lab.state.sessions.begin() as db:
        event = await alerts.issue(db, "node_failed", "failed", plugin="p")
        event_id = str(event.id)
    first = await lab.api(f"alerts/{event_id}/resolve", {})
    second = await lab.api(f"alerts/{event_id}/resolve", {})
    assert first["status"] == second["status"] == "resolved"
    async with lab.state.sessions.begin() as db:
        await alerts.issue(db, "node_failed", "failed again", plugin="p")
        silent = await alerts.issue(db, "fetch_failed", "missing instance", iid=uuid4())
        rows = list(await db.scalars(select(Alert).where(Alert.merge_key == event.merge_key)))
        assert len(rows) == 2
    await alerts.reconcile(lab.state)
    async with lab.state.sessions() as db:
        assert (await db.get(Alert, silent.id)).status == "resolved"
        assert (await db.get(Alert, silent.id)).pending_stage is None


@pytest.mark.asyncio
async def test_alert_special_characters_are_literal_and_action_link_is_kept(lab):
    await add_recipient(lab)
    async with lab.state.sessions.begin() as db:
        await alerts.issue(
            db,
            "action_required",
            "<b>& *login*",
            plugin="p<&",
            action_url="https://example.test/a?x=1&y=2",
        )
    await due(lab)
    async with lab.state.sessions() as db:
        notification = await db.scalar(select(AlertNotification))
        plain = to_text(notification.message)
        assert "<b>& *login*" in plain
        assert "https://example.test/a?x=1&y=2" in plain


@pytest.mark.asyncio
async def test_action_severity_flow_name_and_first_occurrence(lab, monkeypatch):
    getter, _ = await lab.setup(("getter", "pusher"))
    clock = [now()]
    monkeypatch.setattr(alerts, "now", lambda: clock[0])
    async with lab.state.sessions.begin() as db:
        action = await alerts.issue(db, "action_required", "login", iid=UUID(getter))
        flow_event = await alerts.issue(db, "node_failed", "first reason", flow=UUID(lab.flow))
        first_occurred = flow_event.created_at
    clock[0] += timedelta(minutes=5)
    async with lab.state.sessions.begin() as db:
        await alerts.issue(db, "node_failed", "latest reason", flow=UUID(lab.flow))
    await due(lab)
    notices = await notifications(lab)
    flow_notice = next(n for n in notices if n.kind == "node_failed")
    assert action.severity == "critical"
    assert "流程 test" in to_text(flow_notice.message)
    assert "latest reason" in to_text(flow_notice.message)
    expected = first_occurred.astimezone(ZoneInfo("Asia/Shanghai")).strftime("%m-%d %H:%M")
    assert expected in to_text(flow_notice.message)


@pytest.mark.asyncio
async def test_reregister_old_offline_event_only_resolves(lab, monkeypatch):
    await add_recipient(lab)
    clock = [now()]
    monkeypatch.setattr(alerts, "now", lambda: clock[0])
    async with lab.state.sessions.begin() as db:
        plugin = await db.get(Plugin, "getter")
        plugin.status = "offline"
        await alerts.issue(db, "plugin_offline", "Three missed heartbeats", plugin="getter")
    await due(lab)
    clock[0] += timedelta(minutes=11)
    await lab.register("getter", nonce="a")
    await alerts.reconcile(lab.state)
    await due(lab)
    assert [notice.stage for notice in await notifications(lab)] == ["opened", "resolved"]


@pytest.mark.asyncio
async def test_deleted_recipient_makes_pending_delivery_failed(lab):
    recipient = await add_recipient(lab)
    async with lab.state.sessions.begin() as db:
        await alerts.issue(db, "node_failed", "failed", plugin="p")
    await due(lab)
    async with lab.state.sessions() as db:
        delivery_id = await db.scalar(select(AlertDelivery.id))
    await lab.api(f"alerts/recipients/{recipient}", method="DELETE", expect=204)
    await alerts.notify(lab.state, delivery_id)
    async with lab.state.sessions() as db:
        delivery = await db.get(AlertDelivery, delivery_id)
        assert delivery.status == "failed" and delivery.last_error == "Recipient removed"


@pytest.mark.asyncio
async def test_pusher_recovery_rejects_empty_dry_and_partial_success(lab):
    await lab.setup(("getter", "pusher"))
    await lab.run()

    async def rejected(data):
        return httpx.Response(400, json={"code": "invalid", "message": "bad", "retryable": False})

    lab.responses["/pusher/push"] = rejected
    await lab.run("a")
    assert (await lab.api("alerts"))[0]["status"] == "open"
    await lab.run("a")
    assert (await lab.api("alerts"))[0]["status"] == "open"

    await lab.dry(True)
    await lab.run("a", "b")
    assert (await lab.api("alerts"))[0]["status"] == "open"
    await lab.dry(False)

    async def partial(data):
        if data["message"]["source_id"] == "c":
            return await rejected(data)
        return httpx.Response(200, json={"result": "ok"})

    lab.responses["/pusher/push"] = partial
    await lab.run("a", "b", "c", "d")
    assert (await lab.api("alerts"))[0]["status"] == "open"
    lab.responses.clear()
    await lab.run("a", "b", "c", "d", "e")
    assert (await lab.api("alerts"))[0]["status"] == "resolved"


@pytest.mark.asyncio
async def test_fetch_failure_resolves_after_next_successful_getter_execution(lab):
    await lab.setup(("getter", "pusher"))
    await lab.run()

    async def failed(data):
        return httpx.Response(
            200,
            json={
                "results": [
                    {
                        "id": data["ids"][0],
                        "status": "error",
                        "error": {
                            "code": "invalid",
                            "message": "bad source",
                            "retryable": False,
                        },
                    }
                ]
            },
        )

    lab.responses["/getter/fetch"] = failed
    await lab.run("x")
    event = (await lab.api("alerts"))[0]
    assert event["kind"] == "fetch_failed" and event["status"] == "open"
    lab.responses.clear()
    await lab.run("x")
    event = (await lab.api("alerts"))[0]
    assert event["status"] == "resolved"


@pytest.mark.parametrize(
    ("role", "status", "produced", "dry", "expected"),
    [
        ("getter", "success", 0, False, True),
        ("getter", "failed", 1, False, False),
        ("processer", "success", 0, False, False),
        ("processer", "success", 1, False, True),
        ("processer", "failed", 1, False, False),
        ("pusher", "success", 0, False, False),
        ("pusher", "success", 1, False, True),
        ("pusher", "success", 1, True, False),
        ("pusher", "failed", 1, False, False),
    ],
)
async def test_recovery_requires_real_work_and_no_failure(role, status, produced, dry, expected):
    assert engine.did_real_work({"role": role}, status, produced, dry) is expected


@pytest.mark.asyncio
async def test_old_notification_delivery_data_survives_restart(lab):
    await add_recipient(lab)
    async with lab.state.sessions.begin() as db:
        await alerts.issue(db, "node_failed", "failed", plugin="p")
    await due(lab)
    async with lab.state.sessions() as db:
        notification = await db.scalar(select(AlertNotification))
        delivery = await db.scalar(select(AlertDelivery))
        assert notification.id == delivery.notification_id
    await alerts.dispatch_due(lab.state)
    async with lab.state.sessions() as db:
        assert await db.get(AlertNotification, notification.id)
        assert await db.get(AlertDelivery, delivery.id)
