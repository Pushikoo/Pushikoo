import asyncio
from datetime import datetime, timedelta
from urllib.parse import quote
from uuid import uuid4

import pytest
import pytest_asyncio
from sqlalchemy import event, select

from pushikoo import alerts
from pushikoo.models import (
    Alert,
    AlertDelivery,
    AlertNotification,
    AlertNotificationEvent,
    File,
    FileBlob,
    FlowItem,
    FlowRun,
    Message,
)
from pushikoo.rpc import now


@pytest_asyncio.fixture(autouse=True)
async def no_background_tasks(lab):
    """The seeded rows are old and name unknown plugins, so host maintenance would remove them."""
    tasks = list(lab.state.tasks)
    for task in tasks:
        task.cancel()
    await asyncio.gather(*tasks, return_exceptions=True)


async def seed_lists(lab, count=5):
    timestamp = datetime(2024, 1, 2, tzinfo=now().tzinfo)
    async with lab.state.sessions.begin() as db:
        runs = []
        for index in range(count):
            run = FlowRun(
                id=uuid4(),
                flow_id=None,
                flow_name=f"page-run-{index}",
                kind="manual",
                status="failed" if index == 0 else "completed",
                nodes=[],
                created_at=timestamp,
            )
            db.add(run)
            runs.append(run)
        await db.flush()
        for index, run in enumerate(runs):
            db.add(
                FlowItem(
                    id=uuid4(),
                    run_id=run.id,
                    status="failed" if index == 0 else "uncertain" if index == 1 else "done",
                    payload={"body": f"item body {index}"},
                    created_at=timestamp,
                )
            )
            db.add(
                Message(
                    id=uuid4(),
                    source_id=f"page-source-{index}",
                    covers=[f"page-source-{index}"],
                    getter_plugin="page-getter",
                    getter_instance_id=uuid4(),
                    getter_instance_label="page",
                    ts=timestamp,
                    title=f"page title {index}",
                    author=None,
                    urls=[],
                    body=f"page body {index}",
                    details=[],
                    extra={},
                    created_at=timestamp,
                )
            )
            digest = f"{index:064x}"
            db.add(
                FileBlob(
                    sha256=digest,
                    size=1,
                    mime="text/plain",
                    width=None,
                    height=None,
                    storage_path=f"files/{index}",
                    created_at=timestamp,
                )
            )
            await db.flush()
            db.add(
                File(
                    id=uuid4(),
                    blob_sha256=digest,
                    filename=f"page-{index}.txt",
                    status="pending",
                    created_at=timestamp,
                )
            )
        for index in range(count):
            await alerts.issue(db, "node_failed", f"failure {index}", plugin=f"page-plugin-{index}")


@pytest.mark.asyncio
async def test_all_growing_lists_page_total_and_stable_ties(lab):
    await seed_lists(lab)
    paths = ["flows/instances", "flows/items", "messages", "files", "alerts"]
    pages = []
    for path in paths:
        first = await lab.page(f"{path}?limit=3&offset=0")
        second = await lab.page(f"{path}?limit=3&offset=3")
        empty = await lab.page(f"{path}?limit=3&offset=99")
        assert first["total"] == second["total"] == empty["total"] == 5
        assert len(first["items"]) == 3 and len(second["items"]) == 2
        assert empty["items"] == []
        ids = [row["id"] for row in first["items"] + second["items"]]
        assert len(ids) == len(set(ids)) == 5
        pages.append(ids)
    assert all(len(page) == 5 for page in pages)


@pytest.mark.asyncio
async def test_pagination_filters_and_validation(lab):
    await seed_lists(lab)
    run = await lab.page("flows/instances?status=failed&limit=2")
    assert run["total"] == 1 and len(run["items"]) == 1
    item = await lab.page("flows/items?status=uncertain&limit=2")
    assert item["total"] == 1 and len(item["items"]) == 1
    run_id = run["items"][0]["id"]
    item_by_run = await lab.page(f"flows/items?run_id={run_id}&limit=2")
    assert item_by_run["total"] == 1 and item_by_run["items"][0]["run_id"] == run_id
    message = await lab.page("messages?search=body%203&limit=2")
    assert message["total"] == 1 and message["items"][0]["body"].endswith("3")
    files = await lab.page("files?search=page-3&limit=2")
    assert files["total"] == 1 and files["items"][0]["filename"] == "page-3.txt"
    alerts_page = await lab.page("alerts?status=open&severity=critical&limit=2")
    assert alerts_page["total"] == 5
    for path in ("flows/instances", "flows/items", "messages", "files", "alerts"):
        for query in ("limit=0", "limit=201", "offset=-1"):
            response = await lab.c.get(f"/api/v1/{path}?{query}")
            assert response.status_code == 422


@pytest.mark.asyncio
async def test_alert_page_has_bounded_deliveries_and_count(lab):
    await seed_lists(lab, 1)
    async with lab.state.sessions.begin() as db:
        alert = await db.scalar(select(Alert))
        old_delivery_id = None
        for index in range(25):
            notification = AlertNotification(
                id=uuid4(),
                stage="reminder",
                kind=alert.kind,
                severity=alert.severity,
                title="notice",
                message="message",
            )
            db.add(notification)
            await db.flush()
            db.add(AlertNotificationEvent(notification_id=notification.id, alert_id=alert.id))
            delivery_id = uuid4()
            old_delivery_id = old_delivery_id or delivery_id
            db.add(
                AlertDelivery(
                    id=delivery_id,
                    notification_id=notification.id,
                    recipient_instance_id=uuid4(),
                    recipient_label=str(index),
                    status="failed" if index == 0 else "sent",
                    attempts=1,
                    sent_at=now(),
                    created_at=datetime(2024, 1, 2, tzinfo=now().tzinfo) + timedelta(seconds=index),
                )
            )
    page = await lab.page("alerts?limit=1")
    assert page["items"][0]["delivery_count"] == 25
    assert len(page["items"][0]["deliveries"]) == 20
    assert page["items"][0]["deliveries"][-1]["recipient_label"] == "24"
    retried = await lab.api(f"alerts/{alert.id}/deliveries/{old_delivery_id}/retry", {})
    assert retried["delivery_count"] == 25


@pytest.mark.asyncio
async def test_alert_list_query_count_is_constant(lab):
    await seed_lists(lab, 20)
    engine = lab.state.sessions.kw["bind"].sync_engine
    statements = []

    def record(_conn, _cursor, statement, _parameters, _context, _many):
        if statement.lstrip().upper().startswith("SELECT"):
            statements.append(statement)

    event.listen(engine, "before_cursor_execute", record)
    try:
        await lab.page("alerts?limit=2")
        two = len(statements)
        statements.clear()
        await lab.page("alerts?limit=20")
        twenty = len(statements)
    finally:
        event.remove(engine, "before_cursor_execute", record)
    assert two == twenty


@pytest.mark.asyncio
async def test_summary_uses_database_counts_and_requires_auth(lab):
    await seed_lists(lab, 55)
    async with lab.state.sessions.begin() as db:
        first, second = list(await db.scalars(select(Alert).limit(2)))
        notification = AlertNotification(
            id=uuid4(),
            stage="opened",
            kind=first.kind,
            severity=first.severity,
            title="shared",
            message="shared",
        )
        db.add(notification)
        await db.flush()
        db.add_all(
            [
                AlertNotificationEvent(notification_id=notification.id, alert_id=first.id),
                AlertNotificationEvent(notification_id=notification.id, alert_id=second.id),
                AlertDelivery(
                    id=uuid4(),
                    notification_id=notification.id,
                    recipient_instance_id=uuid4(),
                    recipient_label="shared",
                    status="failed",
                ),
            ]
        )
    summary = await lab.api("summary")
    assert summary == {
        "items_failed": 1,
        "items_uncertain": 1,
        "alerts_open": 55,
        "alerts_open_critical": 55,
        "alert_deliveries_failed": 1,
    }
    lab.c.headers.clear()
    assert (await lab.c.get("/api/v1/summary")).status_code == 401


@pytest.mark.asyncio
async def test_message_search_requires_every_word(lab):
    rows = {
        "apart": ("版本说明", "原神 4.0 版本更新公告"),
        "split": ("公告", "原神"),
        "one": (None, "原神 新角色"),
        "literal": ("Pushikoo", "100% 完成_率"),
        "wildcard": (None, "1000 完成率 abc"),
    }
    async with lab.state.sessions.begin() as db:
        for key, (title, body) in rows.items():
            db.add(
                Message(
                    id=uuid4(),
                    source_id=key,
                    covers=[key],
                    getter_plugin="search-getter",
                    getter_instance_id=uuid4(),
                    getter_instance_label="search",
                    ts=now(),
                    title=title,
                    author=None,
                    urls=[],
                    body=body,
                    details=[],
                    extra={},
                )
            )

    async def found(search):
        page = await lab.page("messages?search=" + quote(search))
        return sorted(item["source_id"] for item in page["items"])

    assert await found("原神 公告") == ["apart", "split"]
    assert await found("  公告\t原神  ") == ["apart", "split"]
    assert await found("原神") == ["apart", "one", "split"]
    assert await found("更新公告") == ["apart"]
    assert await found("pushikoo") == ["literal"]
    assert await found("%") == ["literal"]
    assert await found("0%") == ["literal"]
    assert await found("_") == ["literal"]
    assert await found("完成_率") == ["literal"]
    assert await found("a_c") == []
    assert len(await found(" ")) == len(rows)
