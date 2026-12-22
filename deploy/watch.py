"""Read-only P8 monitor. Reports counts, never raw errors, credentials or content."""

import argparse
import json
import os
import subprocess
import sys
import time
from datetime import UTC, datetime
from pathlib import Path

from compare import COMPOSE, query_db

STATS = """
BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY;
SELECT json_build_object(
 'online', (SELECT count(*) FROM plugins WHERE status='online'),
 'invalid', (SELECT count(*) FROM instances WHERE needs_config_fix),
 'unregistered', (SELECT count(*) FROM plugins WHERE manifest IS NULL),
 'dry', (SELECT push_dry_run FROM system_settings WHERE id=1),
 'baselines', (SELECT count(*) FROM getter_states WHERE baseline_at IS NOT NULL),
 'expected_baselines', (SELECT count(*) FROM getter_states),
 'weibo_login_required', EXISTS(SELECT 1 FROM alerts WHERE plugin_name='pushikoo-weibo-getter'
     AND kind='action_required' AND last_occurred_at >= '{start}'::timestamptz),
 'scheduled', (SELECT count(*) FROM flow_runs WHERE kind='scheduled'),
 'scheduled_complete', (SELECT count(*) FROM flow_runs WHERE kind='scheduled' AND status='completed'),
 'scheduled_failed', (SELECT count(*) FROM flow_runs WHERE kind='scheduled' AND status='failed'),
 'scheduled_flows', (SELECT count(DISTINCT flow_id) FROM flow_runs WHERE kind='scheduled'),
 'failed_nodes', (SELECT count(*) FROM node_executions WHERE status='failed'),
 'messages', (SELECT count(*) FROM messages),
 'dry_pushes', (SELECT count(*) FROM push_deliveries WHERE status='dry_run'),
 'dry_alerts', (SELECT count(*) FROM alert_deliveries WHERE status='dry_run'),
 'non_dry', (SELECT count(*) FROM push_deliveries WHERE status<>'dry_run') +
            (SELECT count(*) FROM alert_deliveries WHERE status<>'dry_run'),
 'dropped', (SELECT count(*) FROM flow_items WHERE status='dropped'),
 'uncertain', (SELECT count(*) FROM flow_items WHERE status='uncertain'));
COMMIT;
"""


def containers(args):
    command = [
        "docker",
        "compose",
        "--env-file",
        str(args.env_file.resolve()),
        "-p",
        args.project,
        "-f",
        str(COMPOSE),
        "ps",
        "--quiet",
        "--status",
        "running",
    ]
    ids = subprocess.run(
        command, capture_output=True, text=True, check=True, timeout=30
    ).stdout.split()
    if not ids:
        return ()
    # An unchanged count alone would hide container replacement and restarts.
    result = subprocess.run(
        ["docker", "inspect", "--format", "{{.Id}} {{.State.StartedAt}}", *ids],
        capture_output=True,
        text=True,
        check=True,
        timeout=30,
        env={**os.environ, "MSYS_NO_PATHCONV": "1"},
    )
    return tuple(sorted(result.stdout.splitlines()))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--env-file", type=Path, required=True)
    parser.add_argument("--project", default="pushikoo-p8")
    parser.add_argument("--hours", type=float, default=24)
    parser.add_argument("--interval", type=int, default=120)
    parser.add_argument(
        "--report", type=Path, help="New local JSONL report, required for continuous checks"
    )
    parser.add_argument("--once", action="store_true")
    args = parser.parse_args()
    if args.hours <= 0 or args.interval < 5 or (not args.once and not args.report):
        parser.error("Provide a positive duration, interval >=5 and a new report path")
    start = datetime.now(UTC)
    previous = start
    initial = None
    gaps = samples = 0
    initial_scheduled = None
    first_scheduled_checked = midpoint = False
    output = args.report.open("x", encoding="utf8") if args.report else None
    try:
        while True:
            now = datetime.now(UTC)
            elapsed = (now - start).total_seconds()
            final = args.once or elapsed >= args.hours * 3600
            sample = {"utc": now.isoformat(timespec="seconds"), "elapsed_s": int(elapsed)}
            gap = (now - previous).total_seconds() > args.interval + 60
            previous = now
            try:
                current = containers(args)
                if initial is None:
                    initial = current
                sample.update(containers=len(current), unchanged=current == initial)
                sample.update(json.loads(query_db(args, STATS.format(start=start.isoformat()))))
                gap |= len(current) != 17 or current != initial or sample["online"] != 14
            except (OSError, RuntimeError, subprocess.SubprocessError, ValueError):
                sample["unavailable"] = True
                gap = True
            gaps += int(gap)
            samples += 1
            sample.update(samples=samples, gaps=gaps)
            line = json.dumps(sample, sort_keys=True)
            if output:
                print(line, file=output, flush=True)
            if sample.get("weibo_login_required"):
                print("WEIBO_LOGIN_REQUIRED", line, flush=True)
                return 2
            if sample.get("dry") is False or sample.get("non_dry"):
                print("DRY_RUN_GUARD_FAILED", line, flush=True)
                return 2
            if "scheduled_complete" in sample:
                finished = sample["scheduled_complete"] + sample["scheduled_failed"]
                if initial_scheduled is None:
                    initial_scheduled = finished
                elif not first_scheduled_checked and finished >= initial_scheduled + 2:
                    first_scheduled_checked = True
                    print("SCHEDULE_CHECK", line, flush=True)
                if not midpoint and elapsed >= 3 * 3600:
                    midpoint = True
                    print("THREE_HOURS", line, flush=True)
            if samples == 1 or final or gap or samples % 30 == 0:
                print("FINAL" if final else "SAMPLE", line, flush=True)
            if final:
                return int(
                    bool(
                        gaps
                        or sample.get("invalid")
                        or sample.get("scheduled_failed")
                        or sample.get("baselines") != sample.get("expected_baselines")
                        or (not args.once and sample.get("scheduled_flows") != 2)
                    )
                )
            time.sleep(min(args.interval, args.hours * 3600 - elapsed))
    finally:
        if output:
            output.close()


if __name__ == "__main__":
    sys.exit(main())
