# Migrating from 0.x

`migrate_v0` copies the configuration of a 0.x installation from its SQLite database into an empty PostgreSQL database. It runs once, by hand, before the first start of 1.x. Later upgrades migrate the database automatically.

| Imported | Not imported |
|---|---|
| Plugin and instance configuration, for instances used by a flow or as alert recipient | Unused instances, configuration without an instance |
| Flows, crons with their enabled state, alert recipients; IDs are kept | Message, run and alert history, read marks |
| Proxies, retry counts, timeouts, startup policy | Cached images, `skip_first`, `perf_merged_details`, `attempt.getter_timeline` |
| Weibo login state | Bilibili and other browser state |

Because read marks are not imported, the first run of every flow records a baseline without pushing. Messages published between stopping 0.x and that run are not delivered.

## Settings and login

The script does not read the 0.x environment. Fill in `.env` for the [Compose deployment](../../../deploy/compose.yaml) by hand:

| 0.x | 1.x |
|---|---|
| `SECRET_TOKENS` | Same, JSON array |
| `BASE_HOST` | Same; origin only, without path or trailing slash |
| `SSO_CLIENT_ID`, `SSO_CLIENT_SECRET`, `SSO_ISSUER_URL` | Same |
| `ADMIN_USERS` | JSON array only, e.g. `["admin@example.com"]`. The comma-separated form of 0.x stops the host at startup |
| Session key derived from `SSO_CLIENT_SECRET` | `SESSION_SECRET`, a separate random value of at least 32 characters |
| `API_PORT` | The container listens on 8000; publish it with `BIND_ADDRESS` and `HOST_PORT` |
| `CORS_ORIGINS`, `ENVIRONMENT`, `LOCAL_AUTH_DISABLED` | Removed. Only `BASE_HOST` is allowed as origin, and authentication is always on |

For OIDC login, change the redirect URI registered at the identity provider from `<BASE_HOST>/api/v1/oauth/callback` to `<BASE_HOST>/api/v1/auth/oidc/callback`. The requested scopes (`openid email profile`) and the matching of `ADMIN_USERS` against email or subject, ignoring case, are unchanged. Sessions and tokens issued by 0.x are not accepted; everyone signs in again.

## Procedure

The commands use the [Compose deployment](../../../deploy/compose.yaml) with `.env` and the data directories already in place. Do not start the whole stack before the import.

1. Stop 0.x and take a consistent copy of the database. It uses WAL, so copying only the main file can lose data:

   ```sh
   mkdir snapshot
   sqlite3 data/pushikoo.db ".backup 'snapshot/pushikoo.db'"
   cp -r <adapter storage directory> snapshot/storage
   ```

   The storage directory is the one containing `pushikoo-weibo-getter/`. The copy contains credentials.

   Note the time zone of the 0.x server. 0.x ran crons and formatted message times in the server's local time zone, and the import writes it into the system settings. Read it on that server with `timedatectl` (the `Time zone` line) or `cat /etc/timezone`; it is an IANA name such as `Asia/Tokyo`.

2. Create the schema:

   ```sh
   docker compose up -d --wait postgres
   docker compose run --rm --no-deps pushikoo alembic upgrade head
   ```

3. Preview the import. This writes nothing:

   ```sh
   docker compose run --rm --no-deps --user 0 \
     -v "$PWD/snapshot:/snapshot:ro" -v "$DATA_ROOT/plugins:/plugins" \
     pushikoo python -m scripts.migrate_v0 \
     --sqlite /snapshot/pushikoo.db --storage /snapshot/storage --volumes-out /plugins \
     --timezone Asia/Tokyo
   ```

   Replace `Asia/Tokyo` with the time zone noted in step 1. `objects` lists what is imported and why the rest is skipped. `clear` must be empty.

4. Run the same command with `--apply`.

5. Turn on dry run, so that nothing is sent until the result has been checked:

   ```sh
   docker compose exec postgres psql -U pushikoo \
     -c 'UPDATE system_settings SET push_dry_run = TRUE WHERE id = 1'
   ```

   Replace loopback addresses at this point as well. A proxy at `127.0.0.1` is not reachable from the containers; correct it with `UPDATE system_settings SET http_proxy = '…', https_proxy = '…' WHERE id = 1`. Addresses in plugin configuration can be corrected in the web UI.

6. Start everything with `docker compose up -d --wait`. Sign in with an administrator token and, if configured, once through OIDC. In the web UI, check that all plugins are online, no configuration is marked invalid, the crons show the expected next run, and Weibo and Bilibili are logged in. After the baselines are recorded, turn dry run off. Messages that arrive while it is on are marked read and are not sent later.

7. Delete the snapshot.

## Details

- The target schema must be at the Alembic head of the image.
- `--timezone` is required and must be a valid IANA name. The script does not guess it; without it, or with an unknown name, it stops before reading anything.
- The import and the checks run in one transaction. If it fails, the database and the Weibo state file are left as they were. After a crash, check both before running it again.
- A database that already contains plugins, flows or changed settings is rejected. `--force` replaces all plugins, instances, flows, crons and alert recipients; it still refuses once runs or read marks exist.
- Alert recipients of `pushikoo-evative7cloud-aliyunsms-alert` are imported with minimum severity `critical` and without recovery notices, because the SMS text is fixed. Other recipients get the defaults: severity `normal` and above, recovery notices on.
- Unknown adapter packages abort the import. The supported ones are listed in `legacy.py`.
- `--report <file>` writes the JSON report to a new file instead of stdout. Reports and errors contain no configuration values.
- Plugins without an instance may appear as unregistered entries.

Tests: `uv run --locked pytest -q tests/test_migrate_v0.py`. `tests/fixtures/last_pip.sql` is the empty 0.x schema; `tests/v0_export.py` fills it with synthetic data.
