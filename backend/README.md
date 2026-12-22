# Pushikoo asynchronous host

Run **one replica and one worker**. Plugin tokens, per-instance locks, active file grants and the scheduler are local to this process. PostgreSQL 17, the file volume and each stateful plugin's volume must persist independently. This branch is for local acceptance, not a production cutover.

## Local development

From this directory use Python 3.12, uv and Docker Compose. Set DATABASE_URL to a dedicated PostgreSQL database (asyncpg), PUSHIKOO_JOIN_SECRET to a random shared join secret and SECRET_TOKENS to a JSON array of high-entropy strings. See [.env.example](.env.example). Keep .env out of source control. Set SESSION_SECRET (at least 32 random characters) to retain signed sessions and file links across restarts. BASE_HOST is the browser origin for OIDC/Origin checks. INTERNAL_URL must match the plugins' PUSHIKOO_URL; it is **not** the optional public_base_url in system settings.

```sh
uv sync --locked
uv run alembic upgrade head
uv run pushikoo
```

The image runs Alembic before the single worker. From the repository root build with `docker build -f backend/Dockerfile .`. BUILD_FRONTEND=auto builds the React workspace when present, false forces the placeholder, true requires a working frontend build. Mount the writable files volume at /data. Use the current rewrite branch, not a release image.

## Integration and verification

```sh
uv run --locked ruff check .
uv run --locked ruff format --check .
uv run --locked pytest -q
uv run --locked python scripts/export_openapi.py --check
uv run --locked python e2e/run.py
```

Run `uv run python scripts/export_openapi.py` after any API change. Tests use disposable Compose projects with random secrets and loopback ports. E2E uses the three published example images, exercises actual file transfers and stdout receipts, pauses the processer during a host restart and waits for three missed heartbeats. The tests remove only their own project resources. Do not point them at production.

## API and operational notes

- [openapi.json](openapi.json) is the management client source. [Plugin protocol](../protocol/README.md) defines the two HTTP directions. Admin and plugin credentials are separate. GET /api/v1/auth/session returns 200 null when anonymous; its token string is deliberately empty when authenticated. Browser clients use the HttpOnly cookie. OIDC callback redirects without a token in the URL.
- Growing management lists (`flows/instances`, `flows/items`, `messages`, `files`, and `alerts`) use `limit`/`offset` pagination and return `{items,total}`; the default page is 50 and the maximum is 200. `GET /api/v1/summary` returns database-aggregated failed/uncertain item and open/critical alert counts plus failed alert-delivery count.
- Unregistered plugin rows require only name and role plus any migrated config. They and their instances remain listable (registered=false), but config and schemas return 409 plugin_not_registered until a real manifest arrives. Registration validates both levels. Secret paths are dot-separated with backslash escaping. Invalid configs block dispatch. The database contains plaintext plugin config; protect database access and backups accordingly.
- A failed item is replayed only if **every** failure is safe to retry: an explicit retryable error, host-detected unavailability (offline plugin, connection not established or migration pending), or HTTP 503 with `draining`. A matching code alone from a plugin is not sufficient. Automatic replay never includes an uncertain delivery, a dry run or work interrupted by a run abort. Only failed and unvisited positions are replayed, never successful targets. Delays start at 30 seconds and double up to one hour, stopping 24 hours after the original item. Every 15 seconds up to 20 due items are retried once their plugins are online and migrated; nothing is replayed while push_dry_run is on. Existing failed items without a scheduled retry stay manual.
- Enabling push_dry_run suppresses **all** pusher paths, including manual sends and alert retries. Dry-run records retain the intended payload, use zero attempts and have no call ID. They are terminal and never scheduled for catch-up. Already dispatched calls cannot be recalled. A dry resend of an uncertain delivery creates a separate simulation and does not resolve the original uncertainty.
- Only explicitly retryable plugin errors are retried automatically. Drain is a transient restart, not an ID failure. List calls retry after 5, 10 and 50 seconds; batch fetch retries use the configured count with capped exponential delays. Retryable per-ID failures (including message normalization) back off from 5 minutes to 6 hours, or 30 minutes for login errors, with a three-day deadline. Each successful list poll includes due failures even when those IDs have left the list (30 seconds of scheduling tolerance). Login errors skip immediate retries. A pusher timeout, lost response or explicit `push_uncertain` is uncertain, never a safe rejection. A restart resumes waiting runs and unfinished items after registration (up to 120 seconds); a persisted sending attempt is never replayed automatically.
- Alert severity: `action_required`, `fetch_failed` and `node_failed` of an instance are critical, as is a plugin offline for 10 minutes. Aborted runs, `config_invalid` and `push_uncertain` are normal. `duplicate_instance` and `image_degraded` are info: shown in the UI, never sent. Recovery notifications are always normal, so critical-only recipients do not get them.
- A getter poll that fails as a whole alerts once polls have failed at least three times in a row over an hour, then follows the six-hour reminder like other events. Polls stopped by a login error, invalid config or an offline plugin raise their own alert at once and neither add to nor reset the streak. Any poll that gets through, or closing the alert by hand, resets it.
- Container logs are one JSON object per line. Successful health probes and heartbeats are left out; exceptions show types and code locations, never messages. A failed plugin call is logged with its `call_id`, which the plugin writes on every line of that call.
- An image the host cannot download becomes a link and raises an `image_degraded` notice naming the host and the reason, without the URL. A getter that fails to download an image itself should leave `![alt](https://…)` in the body so the host tries again.
- Finished runs, with their items, node logs and deliveries, are deleted 30 days after creation whatever their result. Messages and read marks are kept, so nothing is pushed again.
- Images of a message are deleted one year after the message arrived, and public links to them stop working. The message stays: its body then reads `（图片已过期）` in their place, so it can still be viewed and sent. Other attachments are kept.
- A plugin is flagged `duplicate_instance` when a boot nonce that was already replaced registers again; a normal restart never does that. The flag and its alert clear after two minutes without another registration.
- A run can be orphaned as `waiting` or `running`, for example when the database drops while its failure is being written. Every 30 seconds the host looks for such runs older than 60 seconds that no task in this process is executing. It recovers each one once with the restart rules above; a run found orphaned again is failed and alerted.
- The SDK owns Markdown syntax. The host downloads public images only, checks every redirect and pins the validated addresses on direct connections. Both image modes retry transient failures (connection, timeout, HTTP 408/425/429 or 5xx) after 1 and 2 seconds. A configured proxy controls its own egress. Global URL signing is disabled while public_base_url is empty. `SIGNED_URL_SECONDS` defaults to `157680000` seconds (5 × 365 days); changing `FILE_GRACE_SECONDS` only controls cleanup of unreferenced files and does not cap attached-file links. Keep the proxy and plugin endpoints on trusted networks. Cleaning files uses a post-commit unlink of a generation-specific physical path.
- Revisions after the original baseline: d7c773a529e6 (nullable registration metadata) and 5e1c379054bf (independent messages and simulated alerts). Later revisions add alert events, list indexes and the auto-retry columns. Revision c3d9c38d815c adds nullable detail deadlines without backfilling: unread IDs with earlier failures are due at the next successful list poll. Revisions 246fb2935b1c and 9a6d830d41ce replace `getter_list_retry_delays` with a per-instance failure streak. Before downgrading, export and reconcile placeholder plugins and duplicate aggregates: the earlier schema cannot represent them and the downgrade intentionally fails rather than deleting data. Simulated alerts downgrade to failed, never pending.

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
alerts * ───────────────── * alert_notifications (alert_notification_events)
alert_notifications 1 ─────────────── * alert_deliveries
```

### Table responsibilities

| Table | Key and intended lifetime |
|---|---|
| `plugins` | Stable package name PK; latest manifest, one role/software/protocol SemVer, URL, boot nonce, status/heartbeat, currently reported calls, session-token **hash**, plugin-level config version and migration state. No raw session token persisted. A SQL NULL manifest means never registered; registration metadata may be NULL. |
| `instances` | UUID PK, unique `(plugin_name, identifier)`, instance config/version, migration state, redacted-secret paths and config-repair state. Plugin deletion cascades; flow node references restrict deleting an actively configured instance. |
| `system_settings` | Singleton PK `1`: proxies, `public_base_url`, IANA timezone (`Asia/Shanghai` default), article age limit, getter retry policy, startup policy, flow timeout, warning retention/retry policy and **`push_dry_run`**. |
| `flows` | Stable UUID and editable name/image failure mode; ordered membership is in `flow_nodes`. |
| `flow_nodes` | `(flow_id, node_index)` PK; stable instance UUID at each direct-chain position. The first node must be a getter and at least one pusher is required. Each getter introduces items at its own position, processers affect only subsequent nodes, and each pusher occurrence delivers its own snapshot. A drop stops only that item; prior deliveries remain recorded. |
| `crons` | Original expression text (not normalized), enabled flag, flow and last execution; DB check accepts 5–7 fields. Validated with APScheduler CronTrigger and the configured IANA timezone. |
| `getter_states` | `(flow_id, getter_instance_id)` PK and independent baseline timestamp, including one newly added getter in an existing flow. |
| `source_records` | `(flow_id, getter_instance_id, source_id)` PK, read/reason/failure/error bookkeeping, first failure and next attempt times. The composite FK enforces that getter state is the dedupe scope. |
| `messages` | Canonical message data, covers including primary ID, source getter instance, immutable instance display label, Markdown, ordered display-only details, metadata and receive time. `(getter_instance_id, source_id)` is an ordinary index, not unique. Different flows can aggregate the same primary ID differently. |
| `flow_runs` | Durable run and a **frozen ordered node plan** (role/instance ID/label, no config), parent run, cursor, status, baseline and frozen image policy; plugin/instance deletion cannot rewrite historical run identity. |
| `node_executions` | Node-level attempt status, times/duration, counts, result/error/retryable flag; unique `(run_id, node_index, attempt)`. |
| `flow_items` | Item-level current content snapshot, status/cursor, retry link and **snapshot of the push-dry-run mode** chosen when the run started. Turning the switch on latches all active runs; turning it off never clears that latch. |
| `node_snapshots` | One immutable per-item node/attempt record with outcome, message snapshot, timing and safe error data. |
| `push_deliveries` | One outcome per flow item and pusher node, frozen target/message, real-vs-dry mode, status/attempt/error and actual call ID. A `dry_run` has zero attempts and no call ID. |
| `file_blobs` | SHA-256 PK, verified MIME/size/dimensions and unique relative storage path. |
| `files` | Logical UUID referenced by `pushikoo://`; blob, original name, upload call, pending/attached lifecycle and unreferenced time. |
| `file_refs` | Reference of exactly one message or FlowItem to one logical file; FK/cascade and uniqueness retain referential accounting. |
| `alerts` | Merged event keyed by kind and affected plugin/instance/flow; severity, open/resolved lifecycle, occurrence count, first/latest/recovery/notification times, latest reason/action and durable pending notification stage. |
| `alert_notifications` | Immutable opened/escalated/reminder/resolved notification containing a Chinese title/body for one merged batch. `alert_notification_events` preserves its many-to-many event membership. |
| `alert_recipients` | One configured existing pusher instance per recipient, with minimum normal/critical severity and whether to receive recovery notifications; deletion cascades the active recipient setting. |
| `alert_deliveries` | One delivery per notification/recipient, frozen display label, real-vs-dry mode, durable status, lease ID/until, attempts, next retry, sent time and last error. Recipient UUID is historical, not an FK that erases delivery history on instance deletion. |

JSONB schemas/configuration are retained as submitted values. `secret_paths` records where a write-only secret was present at save time; reads must still redact against the latest registered schema, and secret saves merge omitted leaves before validation. Baseline records, message claims, and pusher delivery outcomes are per-flow/getter/item identity; there is no global “seen source ID” that can suppress another flow. File bytes are separate from logical URI identities, and FlowItem references keep files alive independently of the original message.

Login errors and permanent losses alert immediately. A retryable detail, processer or push failure alerts when the same ID or node position fails again at least one hour after its first failure. Exhausting the retry window marks the loss and can schedule an extra reminder if no notification is pending and the last one was at least an hour ago. A successful poll cannot clear getter failure or login alerts while unresolved failed IDs remain.

Alerts are event based: repeated occurrences update one open event, notifications batch for 60 seconds, plugin-offline events escalate after 10 minutes, and unresolved continuous events remind every 6 hours. Recovery is notified only after an earlier notification; short-lived plugin/config events remain silent. Delivery leasing, retry and `push_dry_run` checks apply at notification creation, claim and immediately before sending, so dry-run mode never performs a real alert push.
