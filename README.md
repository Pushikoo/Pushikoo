# Pushikoo

[![CI](https://github.com/Pushikoo/Pushikoo/actions/workflows/ci.yml/badge.svg)](https://github.com/Pushikoo/Pushikoo/actions/workflows/ci.yml)
[![License](https://img.shields.io/github/license/Pushikoo/Pushikoo)](LICENSE)

Pushikoo polls content sources, processes new messages and delivers them to push targets.

```text
getter ──> processer (optional) ──> pusher
```

The host schedules runs, tracks which messages have been seen, stores files, retries failures and serves the web UI. Sources, processing steps and targets are plugins. Each plugin runs in its own container and talks to the host over HTTP.

## Concepts

| Term | Meaning |
|---|---|
| Plugin | One container with one role: getter, processer or pusher |
| Instance | A named configuration of a plugin |
| Flow | An ordered list of instances, starting with a getter and containing at least one pusher |
| Cron | A schedule for a flow, with 5, 6 (leading seconds) or 7 (trailing year) fields |
| Baseline | The first run of a getter in a flow. It marks everything currently listed as read and pushes nothing |
| Dry run | A system setting that records every push without sending it |

## Repository

| Path | Contents |
|---|---|
| [backend/](backend/README.md) | Host: FastAPI, PostgreSQL, scheduler |
| [frontend/](frontend/README.md) | Web UI: React, TypeScript |
| [protocol/](protocol/README.md) | HTTP protocol between host and plugins, with a conformance checker |
| [deploy/compose.yaml](deploy/compose.yaml) | Compose deployment of the host, database, backups and public plugins |
| [assets/logo/](assets/logo/) | Logo: SVG for light and dark backgrounds, monochrome mark, maskable icon, PNG sizes |

Plugins are written with the [Python SDK](https://github.com/Pushikoo/pushikoo-sdk-python).

## Deployment

Requires Docker with Compose v2. Copy `deploy/compose.yaml` and `deploy/.env.example` to the server, rename the latter to `.env` and fill it in. Remove the plugins you do not need from the Compose file. Plugins that are not public go into a second Compose file next to it and are added with `-f compose.yaml -f <file>` in every `docker compose` command; services there cannot use the anchors of `compose.yaml`.

| Variable | Value |
|---|---|
| `DATA_ROOT` | Absolute path for all persistent data |
| `BASE_HOST` | Origin the browser uses, without a trailing slash |
| `BIND_ADDRESS`, `HOST_PORT` | Published address and port, default `127.0.0.1:8000` |
| `PG_PASSWORD` | PostgreSQL password, URL-safe characters only |
| `PUSHIKOO_JOIN_SECRET` | Shared secret plugins register with |
| `SESSION_SECRET` | At least 32 characters. Changing it ends all sessions and invalidates signed file links |
| `SECRET_TOKENS` | JSON array of administrator tokens |
| `SSO_CLIENT_ID`, `SSO_CLIENT_SECRET`, `SSO_ISSUER_URL`, `ADMIN_USERS` | Optional OIDC login. The callback is `<BASE_HOST>/api/v1/auth/oidc/callback`; `ADMIN_USERS` is a JSON array of allowed subjects or email addresses |

The bind mounts must exist before the first start, including the directories under `plugins/` that plugin services mount. The host runs as UID 10001 and needs write access to `files/`:

```sh
mkdir -p "$DATA_ROOT"/{postgres,files,db-backups}
chown 10001:10001 "$DATA_ROOT/files"
docker compose up -d --wait
```

Open `BASE_HOST` and log in with one of the administrator tokens. Plugins register themselves within a few seconds. Then create instances, a flow and a cron.

Containers do not share the server's loopback interface. A proxy or bot API on the server must be configured with an address reachable from the containers, not `127.0.0.1`.

### Upgrades

Change the image tags in `compose.yaml` and run:

```sh
docker compose pull
docker compose up -d --wait
```

`backup-once` dumps the database before the new host starts. The host then applies schema migrations and does not start if the dump or a migration fails. Plugins migrate their own configuration when they register.

### Backup and restore

The `backup` service writes `daily-<UTC time>.dump` to `$DATA_ROOT/db-backups` every 24 hours and keeps 14. `docker compose up` also writes a `prestart-<UTC time>.dump` before it starts the host and keeps 5. The dumps contain plugin credentials in plain text. Files and plugin volumes are not included.

To restore, replace the database while the host is stopped:

```sh
docker compose stop
docker compose up -d --wait postgres
docker compose exec -T postgres dropdb -U pushikoo --force pushikoo
docker compose exec -T postgres createdb -U pushikoo pushikoo
docker compose exec -T postgres pg_restore -U pushikoo -d pushikoo --no-owner --exit-on-error \
  < "$DATA_ROOT/db-backups/<file>.dump"
docker compose up -d --wait
```

### Migrating from 0.x

Version 1.0 replaces the pip package, the SQLite database and in-process adapters. It does not upgrade a 0.x installation in place. [migrate_v0](backend/scripts/migrate_v0/README.md) imports the configuration once.

## Releases

Pushing a `vX.Y.Z` tag runs all checks, publishes `ghcr.io/pushikoo/pushikoo:X.Y.Z` and creates a GitHub release.

## License

[AGPL-3.0](LICENSE)
