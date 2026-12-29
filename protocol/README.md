# Pushikoo HTTP protocol 1.1.0

The contract between the host and its plugins.

| File | Contents |
|---|---|
| [plugin-api.yaml](plugin-api.yaml) | Endpoints implemented by plugins, called by the host |
| [host-api.yaml](host-api.yaml) | Endpoints implemented by the host, called by plugins. Refers to schemas in `plugin-api.yaml`; distribute both files together |
| [markdown.md](markdown.md) | Message body format `pushikoo-md-1` |
| [markdown-tests/](markdown-tests) | Test data for the body format |
| [conformance/](conformance) | Test host that checks a running plugin |

The OpenAPI files are normative. This document explains the behavior they cannot express.

## Transport

Payloads are UTF-8 JSON, except for file uploads (multipart) and downloads (raw bytes). `default` responses in the OpenAPI files stand for all other 4xx and 5xx errors. Receivers ignore unknown protocol fields.

## Versioning

`info.version` in both files is the protocol version. It is independent of the versions of host, SDK, plugins, configuration and body format.

- MAJOR: incompatible change
- MINOR: new optional field, endpoint or capability
- PATCH: wording only

Only MAJOR is compared, and only during registration. Before using a newer feature, check the corresponding capability, or the peer's MINOR if there is none.

## Session

1. On startup the plugin generates a random `nonce` and sends `POST /host/register` with the join secret, `protocol_version`, the nonce, its own base URL and its manifest. The plugin name is the package name, e.g. `pushikoo-weibo-getter`.
2. The host returns a `session_token` and its capabilities. If MAJOR differs, it returns 409 with `code: protocol_incompatible` and its own version; the plugin tries again every five minutes.
3. Both sides send `Authorization: Bearer <session_token>` on every further request, including `/manifest`, `/health` and file downloads. Never send the token to a public address.
4. The plugin sends a heartbeat every 15 seconds with the calls in progress. After three missed heartbeats it is considered offline. The reported calls are informational and do not affect results.
5. The plugin registers again if it receives 401 or the heartbeat returns a different `host_boot_id`. If a plugin answers 401, the host marks its status as unknown until it registers.

A new registration under the same name replaces the previous session.

## Configuration

The manifest contains two JSON Schemas (Draft 2020-12), one for the plugin and one for its instances. `config_version` starts at 1 and covers both.

If a stored configuration is older than the manifest, the host calls `POST /config/migrate` with `{scope, from_version, config}` once per configuration. The plugin returns the complete configuration for its current version. The call must be idempotent and free of side effects. Requests and responses contain credentials; do not log them or quote values in errors.

The host validates the result and stores it as is, without restoring omitted fields. Retryable failures block calls that use the configuration until a later attempt succeeds. Non-retryable failures and invalid results require the user to correct the configuration. For equal or older manifest versions the host only validates.

Plugins receive their configuration with every call and must not store it.

### Display text

Any subschema can carry `x-i18n`, a map from BCP 47 language tags to objects with optional `title` and `description` strings:

```json
{"title": "Password", "x-i18n": {"zh": {"title": "密码"}, "ja": {"title": "パスワード"}}}
```

Each field is resolved separately: exact tag, then primary language, then the plain `title` or `description`. The annotation does not affect validation or `config_version`. Enum values are not translated.

## Calls

A plugin implements one role. Every business call includes a `context` with the call ID, deadline, instance ID, configuration, proxies, time zone and, if there is an input message, its files. All IDs are opaque strings. Timestamps are RFC 3339 with an offset.

| Endpoint | Result |
|---|---|
| `POST /getter/list` | Ordered array of source IDs |
| `POST /getter/fetch` | One result per requested ID |
| `POST /processer/process` | `{"result": "message", "message": …}` or `{"result": "drop", "reason": "…"}` |
| `POST /pusher/push` | `{"result": "ok"}` |

**Fetching.** `fetch` must work without a preceding `list`. A message can combine several source IDs: its `covers` array lists all of them, including its own `source_id`. The `covers` of all messages and the IDs of all `gone` and `error` results must together contain every requested ID exactly once. A partial failure is a 200 response with `error` results.

**Pushing.** Each pusher has its own result. If a pusher cannot tell whether a message was delivered, it returns `code: push_uncertain`. The host treats a timeout the same way and never resends either automatically. `call_id` identifies a call for tracing and short-term deduplication; it does not guarantee exactly-once delivery.

**Files.** Upload with `POST /host/files`, using the fields `call_id` and `file`, and put the returned `uri` in the message body. A file can be referenced only by the call that uploaded it, or if the input message already refers to it. Download from `internal_url` with the session token. `public_url` is an optional signed link that works without the token.

`Message.details` is a list of additional display strings such as a location. It does not replace `body` or `extra`.

## Errors

Errors have the body `{"code", "message", "retryable", "action_url"}`. `retryable` alone decides whether the host may retry; the HTTP status does not. The SDK returns 502 for retryable errors, 400 for others and 401 for failed authentication.

503 with `code: draining` means that the plugin is about to restart and accepts no new calls.

`code: action_required` asks for user interaction, for example a new login. The host raises an alert. `action_url` can point to a page of the plugin and may be omitted. Plugins cannot raise alerts directly.

## Conformance checker

The checker acts as the host for one plugin. It covers registration, heartbeat, authentication, configuration migration, the role's calls and file transfer, and validates all payloads against the OpenAPI files. It does not cover scheduling, persistence or alerts.

Run its own tests from this directory:

```sh
npx --yes @redocly/cli@2.98.0 lint plugin-api.yaml host-api.yaml
uv run --project conformance --python 3.12 --locked python -m pytest -q conformance
uv run --project conformance --python 3.12 --locked python conformance/check.py --self-test
```

To check a plugin, start the checker, then the plugin with the same three variables:

```sh
export PUSHIKOO_JOIN_SECRET="$(openssl rand -hex 32)"
export PUSHIKOO_URL=http://127.0.0.1:8090
export PUSHIKOO_PLUGIN_URL=http://127.0.0.1:8091
uv run --project conformance --locked python conformance/check.py "$PUSHIKOO_PLUGIN_URL"
```

The checker waits 60 seconds for the registration (`--wait`). A container image is built with `docker build -f conformance/Dockerfile .`; the SDK's `plugin-image.yml` workflow uses it for every plugin.

`--fixture <file>` supplies test input as JSON:

| Key | Meaning |
|---|---|
| `config`, `instance_config` | Configuration for the calls |
| `ids` | Source IDs to fetch before `list` is called. Required if the list may be empty |
| `message` | Input for a processer or pusher. The default is a sample with an attachment |
| `instance_id`, `proxy` | Values for the call context |
| `migrations` | Array of `{scope, from_version, config, expected}` cases; `expected` is optional |

Pushers are called only with `--allow-push`, because the message is really sent. Use a mock service as the target.

## Markdown test data

| File | Contents |
|---|---|
| `commonmark.json` | All examples of the [CommonMark 0.31.2 specification](https://spec.commonmark.org/0.31.2/spec.json) by John MacFarlane and contributors, reformatted |
| `gfm.json` | The table, task list and strikethrough examples of the [GitHub Flavored Markdown specification 0.29-gfm](https://github.github.com/gfm/) by GitHub and contributors, with their original numbers |
| `profile.json` | Cases for `pushikoo-md-1`: allowed files, simulated downloads, and the expected rendering or rejection |

The first two test the parser only. They contain raw HTML and relative image addresses that the body format does not accept. They are licensed under [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/), separately from the code.

In `profile.json`, `allowed` lists existing file IDs and `downloads` maps addresses to new file IDs, or to null for a failed download. Each case has `name`, `markdown`, an optional `strict`, and either `html` or `reject: true`. The SDK runs the parser cases; the host runs all three files (`backend/tests/test_files.py`).
