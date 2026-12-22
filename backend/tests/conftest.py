import asyncio
import os
import sys
from pathlib import Path

import pytest
from alembic import command
from alembic.config import Config
from sqlalchemy.ext.asyncio import create_async_engine

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "tests"))
from postgres import postgres  # noqa: E402

pytest_plugins = ["lab"]


@pytest.fixture(scope="session")
def database_url():
    old = os.environ.get("DATABASE_URL")
    with postgres() as url:
        os.environ["DATABASE_URL"] = url
        yield url
    if old is None:
        os.environ.pop("DATABASE_URL", None)
    else:
        os.environ["DATABASE_URL"] = old


@pytest.fixture
def migrated_database(database_url, monkeypatch):
    monkeypatch.setenv("DATABASE_URL", database_url)
    config = Config(str(ROOT / "alembic.ini"))
    command.upgrade(config, "head")
    yield database_url

    # Fully disposable Compose DB. Earlier revisions cannot represent an unregistered
    # plugin or two distinct aggregates with the same primary ID. Never coerce user data.
    async def empty():
        engine = create_async_engine(database_url)
        try:
            async with engine.begin() as conn:
                await conn.exec_driver_sql(
                    "TRUNCATE plugins, messages, alert_deliveries, alerts CASCADE"
                )
        finally:
            await engine.dispose()

    asyncio.run(empty())
    command.downgrade(config, "base")
