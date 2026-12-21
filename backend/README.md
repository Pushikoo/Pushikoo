# Pushikoo backend (P3 milestone A)

This is the new PostgreSQL-only, asynchronous host backend. It does not import the old `pushikoo-interface` or dynamically load Python plugins. It owns the stable management API and database boundary; milestone B supplies plugin dispatch, runtime registration, file storage, flow execution, scheduling, alert delivery, cleanup, and UI proxy implementations.

## Run locally

Requirements: Python 3.12, Docker with Compose, and uv.

```sh
uv sync --group dev --locked
# Pick a local or CI-only secret. Never commit .env or database credentials.
export TEST_POSTGRES_PASSWORD="local-test-only"
docker compose -f compose.test.yml up -d --wait
port=$(docker compose -f compose.test.yml port postgres 5432 | awk -F: '{print $NF}')
export DATABASE_URL="postgresql+asyncpg://pushikoo:${TEST_POSTGRES_PASSWORD}@127.0.0.1:${port}/test_host"
uv run alembic upgrade head
uv run uvicorn pushikoo.app:app --host 127.0.0.1 --port 8000 --workers 1
```

Migration, test and teardown with an isolated, randomly named ephemeral Docker Compose project:

```sh
uv run ruff check .
uv run pytest -q
uv run python scripts/export_openapi.py
uv run python scripts/export_openapi.py --check
```

`tests/postgres.py` creates its own PostgreSQL 17 service on a random loopback port and removes only that project's service, volume and network after the suite. It does **not** attach to an existing Postgres container. Do not run the tests with production connection strings.

`uv run alembic upgrade head` and `uv run alembic downgrade base` are explicit deployment operations. Application startup does not silently migrate a database. The initial revision is a complete PostgreSQL baseline, generated from the SQLAlchemy metadata using Alembic's autogenerate and then amended only to insert the default singleton system-settings row. Later model changes must use new Alembic revisions.

The API uses a single Uvicorn worker in the image/entry point. The runtime currently exposes management routes and host-route shapes. Deliberately unimplemented operations return HTTP 501; the response schemas, paths and exported OpenAPI are the frontend contract for the rewrite. They are not evidence that P3 milestone B behavior is already implemented.

## Persistence model and ER

`alembic_version` is maintained by Alembic; the 20 business tables are:

```text
plugins 1 ────── * instances
instances 1 ──── * flow_nodes * ───── 1 flows
flows 1 ──────── * crons
flows 1 ──────── * getter_states 1 ── * source_records
instances 1 ───────────────────────── * getter_states
messages 1 ────────────────────────── * flow_items * ─── 1 flow_runs
flows 0..1 ────────────────────────── * flow_runs 1 ──── * node_executions
flow_runs 0..1 ── parent/retry ──────── flow_runs
flow_items 1 ──────────────────────── * node_snapshots
flow_items 1 ──────────────────────── * push_deliveries (one per pusher node)
file_blobs 1 ───────────────────────── * files 1 ─────── * file_refs
messages 1 ────────────────────────── * file_refs
flow_items 1 ──────────────────────── * file_refs
instances 1 ───────────────────────── 0..1 alert_recipients
alerts 1 ───────────────────────────── * alert_deliveries
```

### Table responsibilities

| Table | Key and intended lifetime |
|---|---|
| `plugins` | Stable package name PK; latest manifest, one role/version/protocol, URL, boot nonce, status/heartbeat, currently reported calls, session-token **hash** and plugin-level config. No raw session token persisted. |
| `instances` | UUID PK, unique `(plugin_name, identifier)`, instance config, redacted-secret paths and config-repair state. Plugin deletion cascades; flow node references restrict deleting an actively configured instance. |
| `system_settings` | Singleton PK `1`: proxies, `public_base_url`, IANA timezone (`Asia/Shanghai` default), article age limit, getter retry policy, startup policy, flow timeout, warning retention/retry policy and **`push_dry_run`**. |
| `flows` | Stable UUID and editable name/image failure mode; ordered membership is in `flow_nodes`. |
| `flow_nodes` | `(flow_id, node_index)` PK; stable instance UUID at each direct-chain position. One or more getters may lead into processers and independent pusher targets. |
| `crons` | Original expression text (not normalized), enabled flag, flow and last execution; DB check accepts 5–7 fields. Runtime validation and timezone scheduling remain milestone B. |
| `getter_states` | `(flow_id, getter_instance_id)` PK and independent baseline timestamp, including one newly added getter in an existing flow. |
| `source_records` | `(flow_id, getter_instance_id, source_id)` PK, read/reason/failure/error bookkeeping. The composite FK enforces that getter state is the dedupe scope. |
| `messages` | Canonical message data, covers including primary ID, source getter instance, immutable instance display label, Markdown, metadata and receive time. `(getter_instance_id, source_id)` unique. |
| `flow_runs` | Durable run and a **frozen ordered node plan** (role/instance ID/label, no config), parent run, cursor, status, baseline and frozen image policy; plugin/instance deletion cannot rewrite historical run identity. |
| `node_executions` | Node-level attempt status, times/duration, counts, result/error/retryable flag; unique `(run_id, node_index, attempt)`. |
| `flow_items` | Item-level current content snapshot, status/cursor, retry link and **snapshot of the push-dry-run mode** chosen when the run started. Not contingent on current system setting. |
| `node_snapshots` | One immutable per-item node/attempt record with outcome, message snapshot, timing and safe error data. |
| `push_deliveries` | One outcome per flow item and pusher node, frozen target, status/attempt/error and actual call ID. `dry_run` stores what would be sent in its payload and explicitly has no call ID or incremented attempt. |
| `file_blobs` | SHA-256 PK, verified MIME/size/dimensions and unique relative storage path. |
| `files` | Logical UUID referenced by `pushikoo://`; blob, original name, upload call, pending/attached lifecycle and unreferenced time. |
| `file_refs` | Reference of exactly one message or FlowItem to one logical file; FK/cascade and uniqueness retain referential accounting. |
| `alerts` | Alert type/title/message, originating plugin/instance, optional action URL and creation time. |
| `alert_recipients` | One configured existing pusher instance per recipient; deletion cascades the active recipient setting. |
| `alert_deliveries` | One delivery record per alert/recipient, frozen display label, durable status, lease ID/until, attempts, next retry, sent time and last error. Recipient UUID is historical, not an FK that erases delivery history on instance deletion. |

JSONB schemas/configuration are retained as submitted values. `secret_paths` records where a write-only secret was present at save time; reads must still redact against the latest registered schema, and secret saves merge omitted leaves before validation. Baseline records, message claims, and pusher delivery outcomes are per-flow/getter/item identity; there is no global “seen source ID” that can suppress another flow. File bytes are separate from logical URI identities, and FlowItem references keep files alive independently of the original message.

## Module decisions against `last-pip`

| Old module | Decision | Rationale for this milestone |
|---|---|---|
| `app.py` | Rewrite | Explicit ASGI factory/lifespan, JSON-line log records and one-worker launcher; do not boot legacy code or perform SQLite migrations. |
| `db/__init__.py`, all `model/*.py` | Rewrite | SQLModel/SQLite tables, old enums and JSON serialization cannot represent the PostgreSQL baseline contract. New SQLAlchemy 2 async models cover P7 before execution code is built. |
| `service/adapter.py`, `service/config.py` | Rewrite | Remove pip distribution and `entry_points`; use registered manifest records, independent plugin/instance configs, JSON Schema validation and write-only paths. Host runtime is intentionally 501 in A. |
| `service/pip.py`, `model/pip.py`, `api/v1/pip.py` | Delete | pip installation/index management is explicitly removed from design §9. |
| `service/refresh.py`, `service/warning.py`, `service/image.py` | Rewrite in B | Old scheduler, locks, subprocess runner, dispatch, SQLite CRUD and local file URLs do not implement the new async host or PostgreSQL semantics. Tables/route contracts are frozen now; no shadow executor is carried. |
| `service/message.py`, `model/message.py` | Rewrite | Message contract and templates are markdown message JSON; old `Struct`/template are removed. Markdown operations will use the shared `pushikoo_sdk.markdown` when the separately maintained SDK is available, not a second host renderer. |
| `service/base.py`, `util/db.py`, `util/env.py` | Rewrite | New exception mapping, async session lifecycle and settings replace old SQLite/source-install assumptions. |
| `util/setting.py` | Rebuild around pydantic-settings | Keep the documented environment meaning where it still applies (DB, token, OIDC, host/port) while defining Postgres, session signing, persistent data and frontend-static directory settings. |
| `api/v1/adapter.py`, `instance.py` | Rewrite | New plugin/instance routes are defined; list/create/delete and secret-aware config have initial implementations. |
| `api/v1/flow.py`, `cron.py`, `message.py`, `warning.py`, `file.py`, `system.py` | Rewrite | Define Pydantic I/O schemas and paths aligned to new frontend contract; dispatch/file/warning/prune operations deliberately return 501 until B. System policy reads/writes and push-dry-run are implemented because their schema must be testable here. |
| `api/v1/oauth.py`, `api/security.py`, `util/auth.py` | Carry behavior, change implementation | Preserve static-token login, OIDC, allowlisted identity and safe post-login local redirects; replace JWT powered by the SSO client secret and legacy auth helpers with URL-safe signed host sessions and FastAPI security dependency. Add mocked OIDC integration coverage. |
| `api/spa.py` | Replace with reserved static mount | The final image serves a generated `static/index.html` location; no old frontend is copied or edited. P5 supplies the UI artifact. |
| old tests | Rewrite | Test new database lifecycle, config-redaction rules, model/migration boundaries and OIDC/token authentication against a real ephemeral PostgreSQL service. |
| old migration history | Replace | One Alembic PostgreSQL baseline, generated through the Alembic API from metadata, with upgrade/downgrade checks. Legacy data conversion remains P7. |

## Deferred to milestone B or later

Plugin register/heartbeat state transitions, file byte storage and secure download/signature, Flow CRUD/execution and retries, actual empty-push-run delivery recording, cron scheduling/next-fire validation, alert leases/dispatch and cleanup, messages/files queries, pusher retries/uncertain-state handling, and UI reverse proxy. Their route shapes and schemas exist, but handlers return 501 unless listed above as implemented. The actual host will store per-pusher dry-run results without contacting any pusher and retain each target and would-be message in the corresponding item; changing the system switch while a run is in flight must not change that run's frozen `FlowRun`/`FlowItem` mode.
