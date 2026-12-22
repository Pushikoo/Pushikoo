from pathlib import Path

import pytest
from alembic import command
from alembic.config import Config
from sqlalchemy import text
from sqlalchemy.ext.asyncio import create_async_engine

ROOT = Path(__file__).resolve().parents[1]


def alembic():
    return Config(str(ROOT / "alembic.ini"))


def test_baseline_upgrade_defaults_and_downgrade(database_url, monkeypatch):
    import asyncio

    monkeypatch.setenv("DATABASE_URL", database_url)
    config = alembic()
    command.upgrade(config, "head")

    async def read_defaults():
        engine = create_async_engine(database_url)
        try:
            async with engine.connect() as conn:
                tables = await conn.run_sync(
                    lambda sync: set(__import__("sqlalchemy").inspect(sync).get_table_names())
                )
                assert {
                    "plugins",
                    "instances",
                    "flows",
                    "flow_nodes",
                    "crons",
                    "system_settings",
                    "getter_states",
                    "source_records",
                    "messages",
                    "flow_runs",
                    "flow_items",
                    "node_executions",
                    "node_snapshots",
                    "push_deliveries",
                    "file_blobs",
                    "files",
                    "file_refs",
                    "alerts",
                    "alert_recipients",
                    "alert_deliveries",
                    "alert_notifications",
                    "alert_notification_events",
                } <= tables
                result = await conn.execute(
                    text(
                        "SELECT timezone, article_max_days, push_dry_run "
                        "FROM system_settings WHERE id=1"
                    )
                )
                assert result.one() == ("Asia/Shanghai", 180, False)
        finally:
            await engine.dispose()

    asyncio.run(read_defaults())
    command.check(config)
    command.downgrade(config, "base")
    command.upgrade(config, "head")
    command.check(config)
    command.downgrade(config, "base")


def test_alert_event_upgrade_preserves_legacy_deliveries(database_url, monkeypatch):
    import asyncio
    from datetime import UTC, datetime, timedelta
    from uuid import uuid4

    monkeypatch.setenv("DATABASE_URL", database_url)
    config = alembic()
    command.upgrade(config, "d16460ae2209")
    alert_id = uuid4()
    statuses = ["pending", "sent", "failed", "dry_run"]
    created = datetime(2024, 1, 2, 3, 4, tzinfo=UTC)
    updated = created + timedelta(minutes=1)

    async def seed_and_read(seed):
        engine = create_async_engine(database_url)
        try:
            async with engine.begin() as conn:
                if seed:
                    await conn.execute(
                        text(
                            "INSERT INTO alerts (id, kind, title, message) "
                            "VALUES (:id, 'node_failed', 'Legacy', 'legacy body')"
                        ),
                        {"id": alert_id},
                    )
                    for status in statuses:
                        await conn.execute(
                            text(
                                "INSERT INTO alert_deliveries "
                                "(id, alert_id, recipient_instance_id, recipient_label, status, attempts, "
                                "next_retry_at, sent_at, last_error, dry_run, created_at, updated_at) "
                                "VALUES (:id, :alert_id, :recipient, :label, :status, 2, :next_retry, "
                                ":sent_at, :last_error, :dry, :created, :updated)"
                            ),
                            {
                                "id": uuid4(),
                                "alert_id": alert_id,
                                "recipient": uuid4(),
                                "label": f"legacy-{status}",
                                "status": status,
                                "next_retry": created if status == "pending" else None,
                                "sent_at": created if status == "sent" else None,
                                "last_error": "legacy failure" if status == "failed" else None,
                                "dry": status == "dry_run",
                                "created": created,
                                "updated": updated,
                            },
                        )
                    return None
                return (
                    await conn.execute(
                        text(
                            "SELECT d.status, d.attempts, d.dry_run, n.stage, a.status, "
                            "d.next_retry_at, d.sent_at, d.last_error, d.created_at, d.updated_at "
                            "FROM alert_deliveries d "
                            "JOIN alert_notifications n ON n.id=d.notification_id "
                            "JOIN alert_notification_events e ON e.notification_id=n.id "
                            "JOIN alerts a ON a.id=e.alert_id ORDER BY d.status"
                        )
                    )
                ).all()
        finally:
            await engine.dispose()

    try:
        asyncio.run(seed_and_read(True))
        command.upgrade(config, "head")
        rows = asyncio.run(seed_and_read(False))
        assert [row[0] for row in rows] == sorted(statuses)
        assert all(row[1] == 2 and row[3:5] == ("opened", "resolved") for row in rows)
        by_status = {row[0]: row for row in rows}
        assert by_status["dry_run"][2] is True
        assert by_status["pending"][5] == created
        assert by_status["sent"][6] == created
        assert by_status["failed"][7] == "legacy failure"
        assert all(row[8:] == (created, updated) for row in rows)
    finally:

        async def empty():
            engine = create_async_engine(database_url)
            try:
                async with engine.begin() as conn:
                    await conn.exec_driver_sql("TRUNCATE alert_deliveries, alerts CASCADE")
            finally:
                await engine.dispose()

        asyncio.run(empty())
        command.downgrade(config, "base")


def test_paginated_index_migration_round_trip(database_url, monkeypatch):
    import asyncio

    from sqlalchemy import inspect

    monkeypatch.setenv("DATABASE_URL", database_url)
    config = alembic()
    command.upgrade(config, "ba0534420293")

    async def indexes():
        engine = create_async_engine(database_url)
        try:
            async with engine.connect() as conn:
                return await conn.run_sync(
                    lambda sync: {
                        table: {index["name"] for index in inspect(sync).get_indexes(table)}
                        for table in ("flow_runs", "flow_items", "files")
                    }
                )
        finally:
            await engine.dispose()

    expected = {
        "flow_runs": "ix_flow_runs_created_at_id",
        "flow_items": "ix_flow_items_created_at_id",
        "files": "ix_files_created_at_id",
    }
    try:
        command.upgrade(config, "head")
        assert all(name in asyncio.run(indexes())[table] for table, name in expected.items())
        command.check(config)
        command.downgrade(config, "ba0534420293")
        assert all(name not in asyncio.run(indexes())[table] for table, name in expected.items())
        command.upgrade(config, "head")
        command.check(config)
    finally:
        command.downgrade(config, "base")


def test_auto_retry_migration_round_trip(database_url, monkeypatch):
    import asyncio

    from sqlalchemy import inspect

    monkeypatch.setenv("DATABASE_URL", database_url)
    config = alembic()
    command.upgrade(config, "25b454d77661")

    async def columns():
        engine = create_async_engine(database_url)
        try:
            async with engine.connect() as conn:
                return await conn.run_sync(
                    lambda sync: {
                        (table, column["name"])
                        for table in ("flow_items", "push_deliveries")
                        for column in inspect(sync).get_columns(table)
                    }
                )
        finally:
            await engine.dispose()

    added = {("flow_items", "error_code"), ("push_deliveries", "error_code")} | {
        ("flow_items", name) for name in ("auto_retries", "auto_retry_at", "auto_retry_since")
    }
    try:
        assert not added & asyncio.run(columns())
        command.upgrade(config, "head")
        assert added <= asyncio.run(columns())
        command.check(config)
        command.downgrade(config, "25b454d77661")
        assert not added & asyncio.run(columns())
        command.upgrade(config, "head")
        command.check(config)
    finally:
        command.downgrade(config, "base")


@pytest.mark.parametrize(
    ("delays", "expected"), [("2,4", [2, 4]), ("0,30", [5, 10, 50]), ("", [5, 10, 50])]
)
def test_list_delays_become_alert_counts(database_url, monkeypatch, delays, expected):
    import asyncio

    monkeypatch.setenv("DATABASE_URL", database_url)
    config = alembic()
    command.upgrade(config, "c3d9c38d815c")

    async def run(statement):
        engine = create_async_engine(database_url)
        try:
            async with engine.begin() as conn:
                result = await conn.execute(text(statement))
                return result.scalar() if result.returns_rows else None
        finally:
            await engine.dispose()

    asyncio.run(run(f"UPDATE system_settings SET getter_list_retry_delays = '{{{delays}}}'"))
    command.upgrade(config, "246fb2935b1c")
    query = "SELECT getter_failure_alert_after FROM system_settings"
    assert asyncio.run(run(query)) == expected
    command.upgrade(config, "head")
    command.check(config)
    command.downgrade(config, "246fb2935b1c")
    assert asyncio.run(run(query)) == [5, 10, 50]
    command.downgrade(config, "c3d9c38d815c")
    query = "SELECT getter_list_retry_delays FROM system_settings"
    assert asyncio.run(run(query)) == [5, 10, 50]
    command.downgrade(config, "base")
