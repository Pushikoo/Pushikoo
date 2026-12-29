import asyncio
from datetime import timedelta
from types import SimpleNamespace
from uuid import UUID, uuid4
from zoneinfo import ZoneInfo

import httpx
import pytest
from pushikoo_sdk.markdown import parser, to_text
from sqlalchemy import event as sa_event
from sqlalchemy import func, select

from pushikoo import alerts, engine, host_api, rpc, runtime
from pushikoo.models import Alert, AlertDelivery, AlertNotification, Instance, Plugin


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
async def test_notification_preparation_is_serialized(lab, alert_clock):
    await add_recipient(lab)
    async with lab.state.sessions.begin() as db:
        await alerts.issue(db, "action_required", "login", iid=UUID(lab.nodes[0]))
    alert_clock.advance(seconds=60)
    pool = lab.state.engine.pool
    concurrent = []

    @sa_event.listens_for(pool, "checkout")
    def observe(*args):
        concurrent.append(pool.checkedout())

    try:
        await asyncio.gather(*(alerts._prepare_notifications(lab.state) for _ in range(5)))
    finally:
        sa_event.remove(pool, "checkout", observe)
    assert max(concurrent) == 1
    (notice,) = await notifications(lab)
    async with lab.state.sessions() as db:
        assert (await db.scalars(select(AlertDelivery.notification_id))).all() == [notice.id]


@pytest.mark.asyncio
async def test_fourteen_offline_events_batch_escalate_resolve_and_filter(lab, alert_clock):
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
    getters = []
    for n in range(14):
        name = f"plugin-{n}"
        await lab.register("getter", name=name)
        getters.append(await lab.instance(name))
        async with lab.state.sessions.begin() as db:
            (await db.get(Plugin, name)).status = "offline"
            await alerts.issue(db, "plugin_offline", "Three missed heartbeats", plugin=name)
        await alert_clock.tick()
    flow = await lab.make_flow([*getters, critical])
    for _ in range(2):
        assert (await lab.run(flow=flow))["status"] == "failed"
    assert len(await lab.api("alerts")) == 14
    await alert_clock.tick(45)
    assert not await notifications(lab)
    await alert_clock.tick()
    (opened,) = await notifications(lab)
    assert opened.stage == "opened" and opened.title == "14 个插件离线"
    assert opened.message.count("累计 3 次") == 14
    await alert_clock.tick(539)
    for _ in range(60):
        await alert_clock.tick()
    assert len(await notifications(lab)) == 1
    await alert_clock.tick()
    notices = await notifications(lab)
    assert [n.stage for n in notices] == ["opened", "escalated"]
    assert notices[1].title == "【严重】14 个插件离线超过 10 分钟"
    assert "请检查插件容器是否在运行" in notices[1].message
    for n in range(14):
        await lab.register("getter", name=f"plugin-{n}")
        await alerts.reconcile(lab.state)
        await alert_clock.tick()
    await alert_clock.tick(46)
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
            critical: 1,
            critical_no_resolve: 1,
        }


@pytest.mark.asyncio
async def test_short_lived_events_and_severity_subscription(lab, alert_clock):
    await add_recipient(lab, severity="critical")
    async with lab.state.sessions.begin() as db:
        offline = await alerts.issue(db, "plugin_offline", "offline", plugin="p")
        fetched = await alerts.issue(db, "fetch_failed", "fetch failed", plugin="p", iid=uuid4())
        await alerts.resolve(db, offline)
        await alerts.resolve(db, fetched)
    await alert_clock.tick(60)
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
async def test_info_and_one_shot_do_not_create_or_remind(lab, alert_clock):
    await add_recipient(lab)
    async with lab.state.sessions.begin() as db:
        for kind in ("image_degraded", "push_uncertain"):
            await alerts.issue(db, kind, "unavailable", iid=UUID(lab.nodes[1]))
        await alerts.issue(db, "duplicate_instance", "duplicate", plugin="getter")
    await alert_clock.tick(60)
    notices = await notifications(lab)
    assert [n.kind for n in notices] == ["push_uncertain"]
    assert all(n.stage == "opened" for n in notices)
    alert_clock.advance(hours=6)
    await alert_clock.tick(0)
    await alert_clock.tick(60)
    assert len(await notifications(lab)) == 1
    alert_clock.advance(hours=18)
    await alerts.reconcile(lab.state)
    await alert_clock.tick(60)
    assert len(await notifications(lab)) == 1
    assert [a["status"] for a in await lab.api("alerts")] == ["resolved"] * 3


@pytest.mark.asyncio
async def test_reminder_and_recipient_resolved_setting(lab, alert_clock):
    recipient = await add_recipient(lab)
    async with lab.state.sessions.begin() as db:
        issue = await alerts.issue(db, "config_invalid", "bad config", plugin="getter")
    await alert_clock.tick(60)
    updated = await lab.api(f"alerts/recipients/{recipient}", {"notify_resolved": False}, "PATCH")
    assert updated["notify_resolved"] is False
    await alert_clock.tick(6 * 3600 - 1)
    await alert_clock.tick()
    await alert_clock.tick(59)
    assert [n.stage for n in await notifications(lab)] == ["opened"]
    await alert_clock.tick()
    assert [n.stage for n in await notifications(lab)] == ["opened", "reminder"]
    async with lab.state.sessions.begin() as db:
        await alerts.resolve(db, await db.get(Alert, issue.id))
    await alert_clock.tick(60)
    assert [n.stage for n in await notifications(lab)] == ["opened", "reminder", "resolved"]
    assert [d["stage"] for d in (await lab.api("alerts"))[0]["deliveries"]] == [
        "opened",
        "reminder",
    ]


async def test_next_window_and_staggered_reminders(lab, alert_clock):
    await add_recipient(lab)
    async with lab.state.sessions.begin() as db:
        await alerts.issue(db, "fetch_failed", "first", iid=UUID(lab.nodes[0]))
    await alert_clock.tick(60)
    await alert_clock.tick(13)
    other = await lab.instance("getter", "other")
    async with lab.state.sessions.begin() as db:
        await alerts.issue(db, "fetch_failed", "second", iid=UUID(other))
    await alert_clock.tick(59)
    (first,) = await notifications(lab)
    assert "first" in first.message and "second" not in first.message
    await alert_clock.tick()
    first, second = await notifications(lab)
    assert first.stage == second.stage == "opened"
    assert "second" in second.message and "first" not in second.message

    # Resume scheduling 60s late for the first reminder, 13s before the second.
    await alert_clock.tick(6 * 3600 - 13)
    for _ in range(59):
        await alert_clock.tick()
    assert len(await notifications(lab)) == 2
    await alert_clock.tick()
    for _ in range(14):
        await alert_clock.tick()
    reminders = [n for n in await notifications(lab) if n.stage == "reminder"]
    assert len(reminders) == 1
    assert "first" in reminders[0].message and "second" in reminders[0].message


@pytest.mark.asyncio
async def test_dry_run_is_checked_before_real_alert_send(lab, alert_clock):
    await add_recipient(lab)
    async with lab.state.sessions.begin() as db:
        await alerts.issue(db, "node_failed", "failed", plugin="p")
    await alert_clock.tick(60)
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
async def test_alert_special_characters_are_literal_and_action_link_is_kept(lab, alert_clock):
    await add_recipient(lab)
    async with lab.state.sessions.begin() as db:
        await alerts.issue(
            db,
            "action_required",
            "<b>& *login*",
            plugin="p<&",
            action_url="https://example.test/a?x=1&y=2",
        )
    await alert_clock.tick(60)
    async with lab.state.sessions() as db:
        notification = await db.scalar(select(AlertNotification))
        plain = to_text(notification.message)
        assert "<b>& *login*" in plain
        assert "https://example.test/a?x=1&y=2" in plain


@pytest.mark.asyncio
async def test_action_severity_flow_name_and_first_occurrence(lab, alert_clock):
    getter, _ = await lab.setup(("getter", "pusher"))
    alert_clock.advance(seconds=59 - alert_clock.current.second)
    async with lab.state.sessions.begin() as db:
        action = await alerts.issue(db, "action_required", "login", iid=UUID(getter))
        flow_event = await alerts.issue(db, "node_failed", "first reason", flow=UUID(lab.flow))
        first_occurred = flow_event.created_at
    await alert_clock.tick(30)
    async with lab.state.sessions.begin() as db:
        await alerts.issue(db, "node_failed", "latest reason", flow=UUID(lab.flow))
    await alert_clock.tick(30)
    notices = await notifications(lab)
    flow_notice = next(n for n in notices if n.kind == "node_failed")
    assert action.severity == "critical"
    assert "流程 test" in to_text(flow_notice.message)
    assert "latest reason" in to_text(flow_notice.message)
    expected = first_occurred.astimezone(ZoneInfo("Asia/Shanghai")).strftime("%m-%d %H:%M")
    assert expected in to_text(flow_notice.message)


@pytest.mark.asyncio
async def test_reregister_old_offline_event_only_resolves(lab, alert_clock):
    await add_recipient(lab)
    async with lab.state.sessions.begin() as db:
        plugin = await db.get(Plugin, "getter")
        plugin.status = "offline"
        await alerts.issue(db, "plugin_offline", "Three missed heartbeats", plugin="getter")
    await alert_clock.tick(60)
    alert_clock.advance(minutes=11)
    await lab.register("getter", nonce="a")
    await alerts.reconcile(lab.state)
    await alert_clock.tick(60)
    assert [notice.stage for notice in await notifications(lab)] == ["opened", "resolved"]


@pytest.mark.asyncio
async def test_deleted_recipient_makes_pending_delivery_failed(lab, alert_clock):
    recipient = await add_recipient(lab)
    async with lab.state.sessions.begin() as db:
        await alerts.issue(db, "node_failed", "failed", plugin="p")
    await alert_clock.tick(60)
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
async def test_old_notification_delivery_data_survives_restart(lab, alert_clock):
    await add_recipient(lab)
    state = lab.state
    async with state.sessions.begin() as db:
        await alerts.issue(db, "node_failed", "failed", flow=UUID(lab.flow))
    await alert_clock.tick(60)
    async with state.sessions.begin() as db:
        notification = await db.scalar(select(AlertNotification))
        delivery = await db.scalar(select(AlertDelivery))
        assert notification.id == delivery.notification_id
        assert delivery.status == "pending" and delivery.attempts == 0
        await alerts.issue(db, "fetch_failed", "bad source", iid=UUID(lab.nodes[0]))
    await alert_clock.tick(30)
    assert not lab.sent()

    await runtime.stop(state)
    state.tokens.clear()
    state.boot_id = str(uuid4())
    await runtime.start(state)
    await alert_clock.pause_periodic_tasks()
    await state.http.aclose()
    state.http = httpx.AsyncClient(transport=httpx.MockTransport(lab.transport))
    await lab.register("getter")
    await lab.register("pusher")
    for seconds, expected in [(0, 1), (29, 1), (1, 2), (60, 2)]:
        alert_clock.advance(seconds=seconds)
        await alerts.dispatch_due(state)
        await asyncio.gather(*state.tasks)
        assert len(lab.sent()) == expected
    old, new = await notifications(lab)
    assert old.id == notification.id and new.kind == "fetch_failed"
    assert [s["message"]["source_id"] for s in lab.sent()] == [str(old.id), str(new.id)]
    async with state.sessions() as db:
        assert await db.get(AlertNotification, notification.id)
        assert (await db.get(AlertDelivery, delivery.id)).status == "sent"
        rows = list(await db.scalars(select(AlertDelivery)))
        assert len(rows) == 2 and all(d.status == "sent" and d.attempts == 1 for d in rows)


async def test_offline_sweeps_batch_staggered_heartbeats(lab, alert_clock, monkeypatch):
    monkeypatch.setattr(host_api, "datetime", SimpleNamespace(now=lambda tz: alert_clock.current))
    for name in ("a", "b", "c"):
        await lab.register("getter", name=name)
        response = await lab.c.post(
            "/host/heartbeat", headers=lab.auth(name), json={"nonce": "a", "calls": []}
        )
        assert response.status_code == 200
        alert_clock.advance(seconds=6)
    for second in range(18, 120):
        if second % 2 == 0:
            await runtime.offline(lab.state)
        await alert_clock.tick(0)
        if second == 105:
            assert not await notifications(lab)
        alert_clock.advance(seconds=1)
    (notice,) = await notifications(lab)
    assert notice.title == "3 个插件离线"
    rows = await lab.api("alerts")
    assert {r["plugin_name"] for r in rows} == {"a", "b", "c"}
    assert len({r["created_at"] for r in rows}) == 3


async def test_deleted_flow_closes_silently(lab, alert_clock):
    await lab.setup(("getter", "pusher"))
    async with lab.state.sessions.begin() as db:
        await alerts.issue(db, "node_failed", "aborted", flow=UUID(lab.flow))
    await lab.api(f"flows/{lab.flow}", method="DELETE", expect=204)
    await alerts.reconcile(lab.state)
    await alert_clock.tick(60)
    (row,) = await lab.api("alerts")
    assert row["status"] == "resolved" and row["pending_stage"] is None
    assert not await notifications(lab)


@pytest.mark.parametrize("kind", ["plugin_offline", "config_invalid", "duplicate_instance"])
async def test_plugin_event_outlives_instance(lab, kind):
    await lab.register("getter")
    getter = await lab.instance("getter")
    async with lab.state.sessions.begin() as db:
        plugin = await db.get(Plugin, "getter")
        plugin.status = "offline"
        plugin.needs_config_fix = True
        plugin.duplicate_instance = True
        issued = await alerts.issue(db, kind, "failed", iid=UUID(getter))
        assert issued.plugin_name == "getter" and issued.instance_id is None
    await lab.api(f"instances/{getter}", method="DELETE", expect=204)
    await alerts.reconcile(lab.state)
    (row,) = await lab.api("alerts")
    assert row["status"] == "open"
    assert row["plugin_name"] == "getter" and row["instance_id"] is None


async def test_flow_abort_repeats_then_resolves_despite_failed_node(lab):
    await lab.setup(("getter", "pusher"))

    async def abort(data):
        raise RuntimeError("transport crashed")

    lab.responses["/getter/list"] = abort
    for count in (1, 2):
        assert (await lab.run())["status"] == "failed"
        (row,) = await lab.api("alerts")
        assert row["kind"] == "node_failed" and row["flow_id"] == lab.flow
        assert row["status"] == "open" and row["occurrence_count"] == count

    async def failed(data):
        return httpx.Response(400, json={"code": "invalid", "message": "bad", "retryable": False})

    lab.responses["/getter/list"] = failed
    async with lab.state.sessions.begin() as db:
        getter = await db.get(Instance, UUID(lab.nodes[0]))
        getter.failed_rounds, getter.failing_since = 2, rpc.now() - timedelta(hours=1)
    assert (await lab.run())["status"] == "failed"
    rows = {a["kind"]: a for a in await lab.api("alerts")}
    assert rows["node_failed"]["status"] == "resolved"
    assert rows["fetch_failed"]["status"] == "open"


@pytest.mark.parametrize(
    "kind", ["action_required", "fetch_failed", "node_failed", "plugin_offline", "config_invalid"]
)
@pytest.mark.parametrize("early", [False, True])
async def test_recovery_text_and_links(lab, alert_clock, kind, early):
    getter, _ = await lab.setup(("getter", "pusher"))
    link = "https://example.test/login"
    async with lab.state.sessions.begin() as db:
        row = await alerts.issue(db, kind, "problem", iid=UUID(getter), action_url=link)
    await alert_clock.tick(30 if early else 60)
    if not early:
        (opened,) = await notifications(lab)
        assert link in to_text(opened.message) and opened.message.endswith(alerts.SUGGESTIONS[kind])
    async with lab.state.sessions.begin() as db:
        await alerts.resolve(db, await db.get(Alert, row.id))
    await alert_clock.tick(60)
    notices = await notifications(lab)
    if early and kind in ("plugin_offline", "config_invalid"):
        assert not notices
        return
    assert [n.stage for n in notices] == (["opened"] if early else ["opened", "resolved"])
    message = notices[-1].message
    assert "已恢复" in message and "持续" in message
    assert link not in to_text(message) and "请" not in message
    if kind in ("action_required", "fetch_failed", "node_failed"):
        assert message.endswith("已放弃的内容不会自动补发。")
    else:
        assert len(message.splitlines()) == 1


async def test_partially_recovered_batch_keeps_advice(lab, alert_clock):
    await lab.register("getter")
    for name in ("recovered", "active"):
        iid = await lab.instance("getter", name)
        async with lab.state.sessions.begin() as db:
            row = await alerts.issue(
                db,
                "action_required",
                "login",
                iid=UUID(iid),
                action_url=f"https://example.test/{name}",
            )
            if name == "recovered":
                await alerts.resolve(db, row)
    await alert_clock.tick(60)
    (notice,) = await notifications(lab)
    assert notice.message.count("已恢复") == 1
    assert "https://example.test/active" in to_text(notice.message)
    assert notice.message.endswith("请按链接完成人工处理。")


async def test_duplicate_needs_an_old_process_to_return(lab, alert_clock):
    await add_recipient(lab)

    async def flagged():
        rows = {p["name"]: p["duplicate_instance"] for p in await lab.api("plugins")}
        return rows["getter"]

    for nonce in ("a", "b", "c"):
        await lab.register("getter", nonce=nonce)
        assert not await flagged()
    for nonce in ("b", "c"):
        await lab.register("getter", nonce=nonce)
        assert await flagged()
    (event,) = await lab.api("alerts")
    assert event["kind"] == "duplicate_instance" and event["severity"] == "info"
    assert event["occurrence_count"] == 2
    for quiet, open_ in ((119, True), (120, False)):
        async with lab.state.sessions.begin() as db:
            plugin = await db.get(Plugin, "getter")
            plugin.registered_at = alert_clock.current - timedelta(seconds=quiet)
        await alerts.reconcile(lab.state)
        (event,) = await lab.api("alerts")
        assert (event["status"] == "open") is open_ and await flagged() is open_
    await alert_clock.tick(60)
    assert not await notifications(lab)


@pytest.mark.parametrize("lost", [False, True])
async def test_early_recovery_is_normal_unless_something_was_lost(lab, alert_clock, lost):
    await add_recipient(lab, severity="critical")
    message = alerts.ABANDONED + "bad" if lost else "login"
    async with lab.state.sessions.begin() as db:
        row = await alerts.issue(db, "action_required", message, iid=UUID(lab.nodes[0]))
        await alerts.resolve(db, row)
    await alert_clock.tick(60)
    (notice,) = await notifications(lab)
    assert notice.severity == ("critical" if lost else "normal")
    async with lab.state.sessions() as db:
        assert await db.scalar(select(func.count(AlertDelivery.id))) == int(lost)


async def test_severity_by_failure(lab):
    getter, pusher = await lab.setup(("getter", "pusher"))
    async with lab.state.sessions.begin() as db:
        for kind, iid in (("fetch_failed", getter), ("node_failed", pusher)):
            assert (await alerts.issue(db, kind, "x", iid=UUID(iid))).severity == "critical"
        aborted = await alerts.issue(db, "node_failed", "x", flow=UUID(lab.flow))
        assert aborted.severity == "normal"


@pytest.mark.asyncio
async def test_recovery_and_reminder_reach_recipients_by_settings(lab, alert_clock):
    """Default recipients get every stage; critical-only without recovery still get reminders."""
    getter, default = await lab.setup(("getter", "pusher"))
    await lab.api("alerts/recipients", {"instance_id": default})
    await lab.register("pusher", name="pushikoo-evative7cloud-aliyunsms-alert")
    sms = await lab.instance("pushikoo-evative7cloud-aliyunsms-alert")
    await lab.api(
        "alerts/recipients",
        {"instance_id": sms, "min_severity": "critical", "notify_resolved": False},
    )

    async def deliver():
        await alerts.dispatch_due(lab.state)
        await asyncio.gather(*lab.state.tasks)
        received = {default: [], sms: []}
        for data in lab.sent():
            received[data["context"]["instance_id"]].append(data["message"]["title"])
        lab.calls.clear()
        return {key: sorted(titles) for key, titles in received.items()}

    async with lab.state.sessions.begin() as db:
        critical = await alerts.issue(db, "fetch_failed", "bad source", iid=UUID(getter))
        normal = await alerts.issue(db, "node_failed", "aborted", flow=UUID(lab.flow))
    assert (critical.severity, normal.severity) == ("critical", "normal")
    await alert_clock.tick(60)
    failed, aborted = "抓取失败（getter.0）", "流程执行失败（流程 test）"
    assert await deliver() == {default: [failed, aborted], sms: [failed]}
    alert_clock.advance(hours=6)
    await alert_clock.tick(0)
    await alert_clock.tick(60)
    reminders = await deliver()
    assert reminders[default] == [f"仍未恢复：{failed}", f"仍未恢复：{aborted}"]
    # notify_resolved=False does not suppress the 6-hour reminder of a critical alert.
    assert reminders[sms] == [f"仍未恢复：{failed}"]
    async with lab.state.sessions.begin() as db:
        await alerts.resolve(db, await db.get(Alert, critical.id))
        await alerts.resolve(db, await db.get(Alert, normal.id))
    await alert_clock.tick(60)
    assert await deliver() == {
        default: [f"已恢复：{failed}", f"已恢复：{aborted}"],
        sms: [],
    }


def test_alert_links_are_clickable():
    link = alerts._autolink("https://pushikoo.example/flows/1?x=2")
    assert link == "<https://pushikoo.example/flows/1?x=2>"
    html = parser().render(f"原因 {link}")
    assert '<a href="https://pushikoo.example/flows/1?x=2">' in html
    assert to_text(alerts._autolink("not a <url>")) == "not a <url>"
