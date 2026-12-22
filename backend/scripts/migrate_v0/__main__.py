"""Offline last-pip to PostgreSQL import. Run from backend with python -m scripts.migrate_v0."""

import argparse
import asyncio
import json
import os
import shutil
import sys
from contextlib import ExitStack, contextmanager
from pathlib import Path
from tempfile import TemporaryDirectory

import sqlalchemy as sa
from alembic.migration import MigrationContext
from alembic.script import ScriptDirectory
from sqlalchemy.ext.asyncio import create_async_engine

from pushikoo import models as m

from .legacy import TABLES, MigrationError, Plan, check_timezone, read_plan

MIGRATIONS = Path(__file__).resolve().parents[2] / "migrations"
WEIBO = "pushikoo-weibo-getter"
STATE = Path(".playwright/weibo_storage_state.json")


def volume_plan(plan, storage, volumes, force):
    if not storage.is_dir():
        raise MigrationError("Expected the old adapters/storage directory")
    source = storage / WEIBO / STATE
    dest = volumes / WEIBO / "plugin" / STATE
    for root, path in ((storage, source), (volumes, dest)):
        if not path.resolve().is_relative_to(root.resolve()) or path.is_symlink():
            raise MigrationError("Unsafe state file path")
    pics = storage / WEIBO / "pics"
    if pics.is_symlink() or not pics.resolve().is_relative_to(storage.resolve()):
        raise MigrationError("Unsafe cache path")
    # The v0 downloader wrote a flat directory keyed by URL basename.
    cached = sum(p.is_file() for p in pics.iterdir()) if pics.is_dir() else 0
    plan.count("weibo_pics", 0, cache=cached)
    if not source.exists():
        plan.count("weibo_state", 0, missing=1)
        return None
    if not source.is_file():
        raise MigrationError("Expected a regular Weibo state file")
    if dest.exists() and (not force or not dest.is_file() or source.samefile(dest)):
        raise MigrationError("Weibo state destination in use; choose a fresh volume directory")
    plan.count("weibo_state", 1)
    return source, dest


@contextmanager
def publish_state(source, dest):
    """Publish before COMMIT; restore the previous file on transaction failure."""
    dest.parent.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory(dir=dest.parent) as work:
        staged = Path(work) / "new"
        previous = Path(work) / "previous"
        shutil.copyfile(source, staged)
        staged.chmod(0o600)
        if dest.exists():
            shutil.copy2(dest, previous)
        staged.replace(dest)
        try:
            yield
        except BaseException:
            if previous.exists():
                previous.replace(dest)
            else:
                dest.unlink(missing_ok=True)
            raise


async def check_target(conn, apply, force):
    tables = m.Base.metadata.sorted_tables
    if not apply:
        await conn.execute(sa.text("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY"))
    scripts = ScriptDirectory(str(MIGRATIONS))
    current = await conn.run_sync(lambda db: MigrationContext.configure(db).get_current_heads())
    if set(current) != set(scripts.get_heads()):
        raise MigrationError("Target schema mismatch; run alembic upgrade head before importing")
    if apply:
        # Prevent a concurrent import or a running host from racing the empty check.
        names = ", ".join(table.name for table in tables)
        await conn.execute(sa.text(f"LOCK TABLE {names} IN SHARE ROW EXCLUSIVE MODE NOWAIT"))
    owned = {model.__tablename__ for model in TABLES}
    counts = {}
    for table in tables:
        if table is m.SystemSettings.__table__:
            continue
        query = (
            sa.select(sa.func.count()).select_from(table)
            if table.name in owned
            else sa.select(sa.exists().select_from(table))
        )
        counts[table.name] = await conn.scalar(query)
    # The baseline migration seeds a singleton. A customized singleton is NOT empty.
    settings = m.SystemSettings.__table__
    changed = []
    for col in settings.c:
        if col.name not in ("id", "updated_at"):
            default = col.server_default.arg
            if isinstance(default, str):
                default = sa.cast(sa.literal(default), col.type)
            changed.append(col.is_distinct_from(default))
    counts[settings.name] = await conn.scalar(
        sa.select(sa.func.count()).select_from(settings).where(sa.or_(*changed))
    )
    if any(counts.values()) and not force:
        raise MigrationError("Target database is not empty; use --force only after review")
    # Deleting getter_states would CASCADE into source_records; deleting flows would
    # SET NULL in flow_runs. Neither historical table belongs to this script.
    if counts["source_records"] or await conn.scalar(
        sa.select(sa.exists().where(m.FlowRun.flow_id.is_not(None)))
    ):
        raise MigrationError(
            "Refusing to alter source_records or linked flow_runs even with --force"
        )
    return {name: counts[name] for name in owned if counts[name]}


async def apply_plan(conn, plan, force):
    if force:
        for model in reversed(TABLES):
            await conn.execute(sa.delete(model))
    for model, rows in plan.rows.items():
        if rows:
            await conn.execute(sa.insert(model), rows)
    # Leave host-only settings such as push_dry_run and public_base_url untouched.
    updated = await conn.execute(
        sa.update(m.SystemSettings).where(m.SystemSettings.id == 1).values(**plan.settings)
    )
    if not updated.rowcount:
        await conn.execute(sa.insert(m.SystemSettings).values(id=1, **plan.settings))


async def migrate(args, plan: Plan):
    url = sa.make_url(args.database_url)
    if url.get_backend_name() != "postgresql":
        raise MigrationError("Expected a PostgreSQL URL")
    engine = create_async_engine(url.set(drivername="postgresql+asyncpg"), hide_parameters=True)
    try:
        with ExitStack() as files:
            async with engine.begin() as conn:
                clear = await check_target(conn, args.apply, args.force)
                state = volume_plan(plan, args.storage, args.volumes_out, args.force)
                if args.apply:
                    await apply_plan(conn, plan, args.force)
                    if state:
                        files.enter_context(publish_state(*state))
        return clear
    finally:
        await engine.dispose()


class Parser(argparse.ArgumentParser):
    def error(self, message):
        # argparse may echo an invalid command line including database credentials.
        super().error("Invalid arguments; see --help")


def main(argv=None):
    parser = Parser(prog="python -m scripts.migrate_v0", description=__doc__, allow_abbrev=False)
    parser.add_argument("--sqlite", required=True, type=Path)
    parser.add_argument("--storage", required=True, type=Path)
    parser.add_argument("--volumes-out", required=True, type=Path)
    parser.add_argument(
        "--timezone",
        help="required: IANA time zone of the 0.x server, e.g. Asia/Tokyo "
        "(see timedatectl or /etc/timezone there)",
    )
    parser.add_argument(
        "--database-url", default=os.getenv("DATABASE_URL"), help="defaults to DATABASE_URL"
    )
    parser.add_argument(
        "--apply", action="store_true", help="commit the import (default: preview only)"
    )
    parser.add_argument(
        "--force", action="store_true", help="replace configuration tables and Weibo state"
    )
    parser.add_argument("--report", type=Path, help="new JSON file instead of stdout")
    args = parser.parse_args(argv)
    if not args.database_url:
        parser.error("missing database URL")

    phase = "reading SQLite"
    try:
        check_timezone(args.timezone)
        plan = read_plan(args.sqlite, args.timezone)
        dest = (args.volumes_out / WEIBO / "plugin" / STATE).resolve()
        if dest == args.sqlite.resolve() or dest.is_relative_to(args.storage.resolve()):
            raise MigrationError("Volume output overlaps the legacy export")
        phase = "opening report (choose a new file)"
        with ExitStack() as stack:
            out = sys.stdout
            if args.report:
                report_path = args.report.resolve()
                if report_path == dest or report_path.is_relative_to(args.storage.resolve()):
                    raise MigrationError("Report conflicts with plugin storage")
                out = stack.enter_context(args.report.open("x", encoding="utf-8"))
            phase = "checking target or importing"
            try:
                clear = asyncio.run(migrate(args, plan))
            except Exception:
                if args.report:
                    print(json.dumps({"status": "failed", "phase": phase}), file=out)
                raise
            phase = "writing report after import" if args.apply else "writing preview"
            report = {
                "mode": "apply" if args.apply else "dry-run",
                "clear": clear,
                "objects": plan.counts,
                "system_mapping": plan.setting_keys,
                "dropped_policy": {
                    "skip_first": "replaced by baseline",
                    "perf_merged_details": "plugin decides aggregation",
                },
                "configuration_validation": "deferred until plugin registration",
            }
            print(json.dumps(report, indent=2, sort_keys=True), file=out)
    except MigrationError as exc:
        print(str(exc), file=sys.stderr)
        return 1
    except Exception as exc:
        # Never render driver/validation errors: even SQL details may contain secret values.
        print(f"Failed while {phase} ({type(exc).__name__})", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
