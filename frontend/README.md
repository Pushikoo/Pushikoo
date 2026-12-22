# Pushikoo frontend

Web UI built with React 19, TypeScript, Vite, Tailwind CSS v4, shadcn/ui, TanStack Query, React Router and i18next. The host image serves the production build.

## Scripts

```sh
corepack enable
pnpm install
pnpm dev           # http://localhost:3000, proxies API requests to the backend
pnpm typecheck
pnpm lint
pnpm test
pnpm build
pnpm api:generate  # regenerate src/api/generated from ../backend/openapi.json
pnpm api:check     # fail if the generated types are stale
```

## Environment

| Variable | Default | Meaning |
|---|---|---|
| `VITE_BACKEND_URL` | `http://localhost:8000` | Proxy target of the dev server |
| `VITE_API_MODE` | `http` | `mock` runs the UI on in-memory data without a backend |
| `VITE_API_BASE_URL` | empty | Backend origin if it differs from the page origin |
| `VITE_BASE_PATH` | `/` | Base path for hosting under a subpath |
| `VITE_BUILD_OUT_DIR` | `dist` | Build output directory |
| `VITE_APP_VERSION` | `dev` | Version shown in the sidebar; the image build sets it from the release tag |

## Layout

| Path | Contents |
|---|---|
| `src/api/` | API client. Pages use the hooks in `hooks.ts`; `client.ts` selects the HTTP or mock implementation |
| `src/components/ui/` | shadcn/ui primitives |
| `src/components/common/` | Shared states, dialogs, badges and page headers |
| `src/components/schema-form/` | Forms generated from plugin JSON Schemas, including `writeOnly` secrets and `x-i18n` labels |
| `src/components/cron/` | Cron editor, preview and next run calculation |
| `src/components/pipeline/` | Flow editor |
| `src/components/markdown/` | `pushikoo-md-1` renderer |
| `src/pages/` | Routes |
| `src/i18n/` | `zh` (default), `en` and `ja` translations |
