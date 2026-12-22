# Pushikoo host

FastAPI application that owns the management API, the plugin-facing host API, the scheduler and the run engine. Data lives in PostgreSQL 17 and in a file volume.

Run exactly one replica with one worker. Plugin sessions, per-instance locks and the scheduler are held in process memory.

## Development

Requires Python 3.12, uv and Docker.

```sh
cp .env.example .env        # set DATABASE_URL, PUSHIKOO_JOIN_SECRET, SECRET_TOKENS
uv sync --locked
uv run alembic upgrade head
uv run pushikoo
```

| Command | Purpose |
|---|---|
| `uv run --locked ruff check .` | Lint |
| `uv run --locked ruff format --check .` | Formatting |
| `uv run --locked pytest -q -n auto` | Tests, against disposable PostgreSQL containers |
| `uv run --locked python scripts/export_openapi.py [--check]` | Write or verify `openapi.json`, the source of the frontend types |
| `uv run --locked python e2e/run.py` | Host image and three example plugins in a temporary Compose project |

Build the image from the repository root with `docker build -f backend/Dockerfile --build-arg VERSION=X.Y.Z .`. It includes the frontend and runs `alembic upgrade head` before starting the server.

## Configuration

Process settings come from the environment; [.env.example](.env.example) lists all of them with their defaults. Notes on the less obvious ones:

- `BASE_HOST` is the browser origin. It is used for OIDC redirects, CORS and secure cookies.
- `INTERNAL_URL` is the address plugins use for file downloads. It must match their `PUSHIKOO_URL`.
- `SESSION_SECRET` signs sessions and file links. If it is unset, a random value is used until the next restart.
- `SIGNED_URL_SECONDS` is the lifetime of public file links. `FILE_GRACE_SECONDS` only controls when unreferenced uploads are deleted.

Everything else is stored in the database and edited in the web UI: proxies, `public_base_url`, time zone, retry policy, flow timeout, dry run. Public file links are disabled while `public_base_url` is empty.

Plugin configuration is stored in plain text. The API never returns `writeOnly` values. Restrict access to the database and its backups.

## Runs and retries

The first run of a getter in a flow records a baseline and pushes nothing. Later runs fetch IDs that the flow has not read yet. Read marks are kept per flow and getter instance.

A fetched message older than `article_max_days` is marked read and not pushed, without an alert. The getter's node log counts these messages together with the limit in force.

A plugin error is retried only if the plugin sets `retryable: true`.

| Failure | Handling |
|---|---|
| Listing IDs | Retried after 5, 10 and 50 seconds within the run |
| Fetching a batch | Retried `getter_fetch_retries` times with capped exponential delays |
| Fetching one ID | Retried by later runs, 5 minutes to 6 hours apart (30 minutes after login errors), for 3 days. IDs that left the list are included |
| Processing or pushing | The item is retried from the failed position, 30 seconds to 1 hour apart, for 24 hours. Completed targets are not repeated |
| Uncertain push | Never retried automatically |

A push is uncertain if the call timed out, the response was lost or the plugin returned `push_uncertain`. The user decides in the web UI whether to resend it.

Items also qualify for automatic retry if the plugin was offline, unreachable, draining or waiting for a configuration migration. An item is retried only if all its failures qualify. Automatic retries pause while dry run is on.

After a restart, unfinished runs resume once the plugins have registered, or after `RECOVERY_WAIT_SECONDS`. A push that was in progress becomes uncertain. Runs left `waiting` or `running` without a task are picked up every 30 seconds; a run that is orphaned twice fails.

**Dry run** (`push_dry_run`) stops all pushes, including manual resends and alerts. The record keeps the payload that would have been sent. Turning it off does not send them later. A run that was active while dry run was on stays in dry run until it ends.

## Files and images

Message bodies refer to files as `pushikoo://files/<uuid>`. The host downloads external images, stores them once per SHA-256 and rewrites the links. It accepts public addresses only and rechecks each redirect. If a proxy is configured, the proxy resolves and connects instead.

Connection errors, timeouts and HTTP 408, 425, 429 and 5xx are retried after 1 and 2 seconds. An image that still fails becomes a link and raises an `image_degraded` alert. In strict mode, a per-flow option, the node fails instead.

## Alerts

| Severity | Events |
|---|---|
| Critical | `action_required`, `fetch_failed`, `node_failed`, plugin offline for 10 minutes |
| Normal | Aborted run, `config_invalid`, `push_uncertain`, recovery |
| Info | `duplicate_instance`, `image_degraded`; shown in the UI, never sent |

- Repeated occurrences update one open alert. Notifications are batched for 60 seconds and repeated every 6 hours while the alert is open. Recovery is announced only if the alert was.
- Login errors and permanent failures alert at once. Retryable failures alert if they persist for an hour.
- A getter that cannot list IDs alerts after three consecutive failures spanning at least an hour.
- `duplicate_instance` means two processes registered under the same plugin name. It clears after two minutes without another conflict.

## Retention

| Data | Kept for |
|---|---|
| Runs with their items, node logs and deliveries | 30 days |
| Message images | 1 year; the body then shows `（图片已过期）` |
| Messages, read marks, other attachments | Indefinitely |
| Unreferenced uploads | `FILE_GRACE_SECONDS`, 24 hours by default |

## Logs

Containers write one JSON object per line. Every plugin call has a `call_id`. It appears in the run details, in the host log if the call fails, and on each line the plugin logs during the call:

```sh
docker compose logs | grep <call_id>
```

Exceptions are logged as type and code location without the message. Successful health checks and heartbeats are not logged.

## API

[openapi.json](openapi.json) describes the management API under `/api/v1`. Authenticate with an administrator token as Bearer token, or with the session cookie set by the login endpoints. Growing lists take `limit` (default 50, maximum 200) and `offset` and return `{items, total}`.

Plugins use `/host/*` with their own session tokens, as defined by the [protocol](../protocol/README.md).

## Data model

```text
plugins 1 ─── * instances 1 ─── * flow_nodes * ─── 1 flows 1 ─── * crons
flows 1 ─── * getter_states 1 ─── * source_records
flows 0..1 ─── * flow_runs 1 ─── * node_executions
flow_runs 1 ─── * flow_items * ─── 1 messages
flow_items 1 ─── * node_snapshots, * push_deliveries
file_blobs 1 ─── * files 1 ─── * file_refs ─── messages | flow_items
instances 1 ─── 0..1 alert_recipients
alerts * ─── * alert_notifications 1 ─── * alert_deliveries
```

| Table | Contents |
|---|---|
| `plugins` | Latest manifest, address, status, configuration, session token hash. Imported plugins without a manifest have never registered |
| `instances` | Configuration and its version; unique per plugin and identifier |
| `system_settings` | Single row with the settings edited in the web UI |
| `flows`, `flow_nodes`, `crons` | Flow definitions and schedules |
| `getter_states`, `source_records` | Baseline time and read, retry and error state of each source ID, per flow and getter |
| `messages` | Normalized messages. The same source ID can occur more than once because flows may aggregate differently |
| `flow_runs`, `node_executions` | Runs with a frozen copy of the node list, and each node attempt |
| `flow_items`, `node_snapshots` | Progress of one message through a run, and its content after each node |
| `push_deliveries` | One result per item and pusher position |
| `file_blobs`, `files`, `file_refs` | Stored bytes by SHA-256, logical file IDs and their references |
| `alerts`, `alert_notifications`, `alert_recipients`, `alert_deliveries` | Alert state, outgoing notifications and their delivery |

Some downgrades abort instead of deleting data the older schema cannot represent. Restore a backup to go back to an earlier release.
