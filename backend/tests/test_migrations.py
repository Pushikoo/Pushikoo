from pathlib import Path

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
                } <= tables
                result = await conn.execute(
                    text(
                        "SELECT timezone, article_max_days, getter_list_retry_delays, push_dry_run "
                        "FROM system_settings WHERE id=1"
                    )
                )
                assert result.one() == ("Asia/Shanghai", 180, [5, 10, 50], False)
        finally:
            await engine.dispose()

    asyncio.run(read_defaults())
    command.check(config)
    command.downgrade(config, "base")
    command.upgrade(config, "head")
    command.check(config)
    command.downgrade(config, "base")
