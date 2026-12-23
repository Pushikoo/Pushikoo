# AGENTS.md

Pushikoo is a message synchronization framework: getter → processer → pusher. The host and every plugin run in separate containers, communicate over HTTP and are deployed with Docker Compose.

## Repositories

| Repository | Contents |
|---|---|
| `Pushikoo` (this one) | `backend/` host, `frontend/` web UI, `protocol/` HTTP protocol, `deploy/` Compose file |
| `pushikoo-sdk-python` | Plugin SDK (PyPI `pushikoo-sdk`), plugin base images, reusable plugin workflow |
| `pushikoo-<role>-<name>` and similar | One plugin, one image each |

All repositories develop on `main`, which only runs checks. They release by pushing a `vX.Y.Z` tag. The tag is the only source of the version. There are no changelog files. The `last-pip` tags mark the last pip-based (0.x) state.

Release in dependency order: protocol (a commit on `main` here) → SDK → plugins → host. The SDK pins the protocol commit in `protocol/REVISION` and in two workflows. The host pins the exact SDK version, and `deploy/compose.yaml` pins the image versions of the host and public plugins. Private plugins are pinned in the private Compose file of each deployment, never in this repository.

## Documentation

| Document | Contents |
|---|---|
| [README.md](README.md) | Concepts, deployment, upgrades, backup |
| [protocol/README.md](protocol/README.md) | Protocol: registration, heartbeat, configuration migration, calls, conformance checker |
| [protocol/plugin-api.yaml](protocol/plugin-api.yaml), [protocol/host-api.yaml](protocol/host-api.yaml) | Normative protocol definition |
| [protocol/markdown.md](protocol/markdown.md) | Message body format `pushikoo-md-1` |
| [backend/README.md](backend/README.md) | Host development, retry, alert and retention behavior, data model |
| [backend/scripts/migrate_v0/README.md](backend/scripts/migrate_v0/README.md) | Import from 0.x |
| [frontend/README.md](frontend/README.md) | Frontend scripts and layout |

## Rules

1. **Ask the user before changing the protocol.** Any change to a field, endpoint or meaning in `plugin-api.yaml`, `host-api.yaml` or `markdown.md` needs approval of that specific change. Versioning follows SemVer: MAJOR for incompatible changes, MINOR for optional fields and endpoints, PATCH for wording. No compatibility layers.
2. **Do not change what plugins deliver.** Body, title, author, time, image order, links and aggregation are covered by golden tests built from real 0.x output. Deviations need a reason and the user's consent.
3. **Pushers build the final text.** The default template is title and blank line, body, images, `author · %H:%M · details…`, then one source link per line. Times use `context.timezone`. A pusher must not modify the flow item snapshot.
4. **Regenerate after API changes.** Run `uv run python scripts/export_openapi.py` in `backend/`, then `pnpm api:generate` in `frontend/`.
5. **Schema changes need an Alembic migration** created with `uv run alembic revision`. Do not invent file names.
6. **Re-read a file before editing it.** The user may have changed it.
7. **No credentials in the repository.** `.env` files, tokens, cookies and plugin configuration must not appear in commits, fixtures or logs. Scan new commits before pushing.
8. **Stay away from production.** Tests use disposable Compose projects with random secrets. Never connect to a production database or push to real recipients.
9. **Documentation is in English**, states current behavior and leaves history to Git.

## Checks

| Directory | Commands |
|---|---|
| `backend/` | `uv run --locked ruff check .`, `uv run --locked ruff format --check .`, `uv run --locked pytest -q -n auto`, `uv run --locked python scripts/export_openapi.py --check` |
| `frontend/` | `pnpm typecheck`, `pnpm lint`, `pnpm test`, `pnpm build`, `pnpm api:check` |
| `protocol/` | See [protocol/README.md](protocol/README.md#conformance-checker) |
