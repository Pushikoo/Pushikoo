"""Compare delivered v0 events to v1 simulated deliveries, without reading message bodies."""

import argparse
import json
import os
import subprocess
import sys
from collections import Counter, defaultdict
from datetime import UTC, datetime
from pathlib import Path
from uuid import UUID

COMPOSE = Path(__file__).resolve().with_name("compose.yaml")


def instant(text):
    value = datetime.fromisoformat(text)
    if value.tzinfo is None:
        raise ValueError("Timestamp requires an offset")
    return value.astimezone(UTC)


def read_new(args):
    # No DSN, secrets or identifiers from the export appear on the command line.
    # start/end have already been parsed and are rendered by datetime, never raw SQL input.
    kinds = "'scheduled','manual','retry'" if args.all_runs else "'scheduled'"
    query = f"""
    BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY;
    SET LOCAL TIME ZONE 'UTC';
    SELECT json_build_object('flow_id', r.flow_id, 'getter_plugin', m.getter_plugin,
           'source_id', m.source_id, 'covers', m.covers, 'pusher_instance_id', d.instance_id,
           'sent_at', d.finished_at, 'event_id', d.id)
      FROM push_deliveries d
      JOIN flow_items i ON i.id = d.item_id
      JOIN flow_runs r ON r.id = i.run_id
      LEFT JOIN messages m ON m.id = i.message_id
     WHERE d.status = 'dry_run' AND r.kind IN ({kinds})
       AND d.finished_at >= '{args.start.isoformat()}'::timestamptz
       AND d.finished_at < '{args.end.isoformat()}'::timestamptz
     ORDER BY d.finished_at, d.id;
    COMMIT;
    """
    return query_db(args, query).splitlines()


def query_db(args, query):
    command = [
        "docker",
        "compose",
        "--env-file",
        str(args.env_file.resolve()),
        "-p",
        args.project,
        "-f",
        str(COMPOSE),
        "exec",
        "-T",
        "postgres",
        "psql",
        "-XAtq",
        "-v",
        "ON_ERROR_STOP=1",
        "-U",
        "pushikoo",
        "-d",
        "pushikoo",
    ]
    result = subprocess.run(
        command,
        input=query,
        capture_output=True,
        encoding="utf-8",
        timeout=90,
        env={**os.environ, "MSYS_NO_PATHCONV": "1"},
    )
    if result.returncode:
        raise RuntimeError("PostgreSQL read failed; check Compose project and running service")
    return result.stdout


def events(lines, start, end, side):
    for number, line in enumerate(lines, 1):
        if not line.strip():
            continue
        try:
            data = json.loads(line)
            timestamp = instant(data["sent_at"])
            if not start <= timestamp < end:
                continue
            primary = data["source_id"]
            package = data["getter_plugin"]
            covers = data.get("covers", [primary])
            if not (
                isinstance(package, str)
                and package
                and isinstance(covers, list)
                and all(isinstance(item, str) and item for item in covers)
                and primary in covers
                and len(set(covers)) == len(covers)
            ):
                raise ValueError
            flow = str(UUID(data["flow_id"])) if data["flow_id"] is not None else None
            target = str(UUID(data["pusher_instance_id"]))
        except (ValueError, KeyError, AttributeError, TypeError, OverflowError):
            raise ValueError(
                f"Invalid {side} event at line {number} (see deploy/README.md)"
            ) from None
        yield (
            (flow, package, target),
            primary,
            tuple(sorted(covers)),
            {"at": timestamp.isoformat(), "event": number if side == "old" else data["event_id"]},
        )


def compare(old, new):
    # Preserve multiplicity: pairing a set of IDs would silently hide duplicate pushes.
    groups = defaultdict(lambda: [[], []])
    individual = defaultdict(lambda: [[], []])
    totals = [0, 0]
    for side, records in enumerate((old, new)):
        for scope, primary, covers, event in records:
            totals[side] += 1
            groups[(*scope, primary, covers)][side].append(event)
            for source in covers:
                individual[(*scope, source)][side].append(event)
    summary = Counter(
        old=totals[0],
        new=totals[1],
        matched=0,
        missing=0,
        extra=0,
        old_duplicates=0,
        new_duplicates=0,
    )
    matched = []
    differences = []
    for (flow, package, target, primary, covers), (before, after) in groups.items():
        before.sort(key=lambda e: e["at"])
        after.sort(key=lambda e: e["at"])
        paired = min(len(before), len(after))
        summary["matched"] += paired
        matched.extend(
            {"old": left, "new": right}
            for left, right in zip(before[:paired], after[:paired], strict=True)
        )
        summary["missing"] += len(before) - paired
        summary["extra"] += len(after) - paired
        if len(before) != 1 or len(after) != 1:
            differences.append(
                dict(
                    flow_id=flow,
                    getter_plugin=package,
                    pusher_instance_id=target,
                    source_id=primary,
                    covers=list(covers),
                    old=before,
                    new=after,
                    missing=before[paired:],
                    extra=after[paired:],
                )
            )
    sources = []
    for (flow, package, target, source), (before, after) in individual.items():
        summary["old_duplicates"] += max(0, len(before) - 1)
        summary["new_duplicates"] += max(0, len(after) - 1)
        if len(before) != 1 or len(after) != 1:
            sources.append(
                dict(
                    flow_id=flow,
                    getter_plugin=package,
                    pusher_instance_id=target,
                    source_id=source,
                    old_count=len(before),
                    new_count=len(after),
                )
            )
    return {
        "summary": dict(summary),
        "matched_pairs": matched,
        "delivery_differences": differences,
        "source_differences": sources,
    }


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("old", type=Path, help="One JSON object per successful old push")
    cli.add_argument("--env-file", type=Path, required=True)
    cli.add_argument("--project", default="pushikoo-p8")
    cli.add_argument("--start", type=instant, required=True)
    cli.add_argument("--end", type=instant, required=True)
    cli.add_argument("--all-runs", action="store_true", help="Include manual and retry runs too")
    cli.add_argument("--report", type=Path, help="Write metadata differences to a NEW private file")
    args = cli.parse_args()
    if args.end <= args.start:
        cli.error("Expected start < end")
    try:
        with args.old.open(encoding="utf-8-sig") as stream:
            result = compare(
                events(stream, args.start, args.end, "old"),
                events(read_new(args), args.start, args.end, "new"),
            )
        result.update(
            start=args.start.isoformat(), end=args.end.isoformat(), all_runs=args.all_runs
        )
        if args.report:
            with args.report.open("x", encoding="utf8") as out:
                json.dump(result, out, ensure_ascii=False, indent=2)
        print(json.dumps(result["summary"], sort_keys=True))
        if not any(result["summary"].values()):
            print("No deliveries on either side: inconclusive.", file=sys.stderr)
            return 3
        return int(bool(result["delivery_differences"] or result["source_differences"]))
    except (ValueError, RuntimeError) as error:
        print(
            str(error) if not isinstance(error, UnicodeError) else "Invalid UTF-8", file=sys.stderr
        )
    except (OSError, subprocess.SubprocessError):
        print("Could not read input, run Compose, or exclusively create report.", file=sys.stderr)
    return 2


if __name__ == "__main__":
    sys.exit(main())
