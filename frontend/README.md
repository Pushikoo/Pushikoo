# Pushikoo Frontend (React + TypeScript + Vite)

Pushikoo WebUI rewrite built with React 19, TypeScript (strict), Vite, Tailwind CSS v4, shadcn/ui style components, TanStack Query, React Router, react-hook-form + zod, and i18next (`zh` / `en` / `ja`).

## Scripts

```bash
pnpm install
pnpm dev         # Dev server on :3000 with proxy to VITE_BACKEND_URL
pnpm typecheck   # tsc --noEmit
pnpm lint        # ESLint
pnpm test        # Vitest unit & component tests
pnpm build       # Production build
```

## Build Configuration

- `VITE_BUILD_OUT_DIR` — Output directory relative to `frontend/` (default: `dist`).
- `VITE_BASE_PATH` — Vite base path for static hosting under a subpath (default: `/`).
- `VITE_API_MODE` — `mock` (default in Phase 1) or `http` (reserved for Phase 2 OpenAPI client).
- `VITE_API_BASE_URL` — Optional backend API origin prefix for Phase 2.
- `VITE_BACKEND_URL` — Dev proxy target for `/api`, `/f`, `/plugins` (default: `http://localhost:8000`).
- `VITE_APP_VERSION` — App version string displayed in the sidebar footer.

## Architecture

- `src/api/` — Centralized data layer. Pages only consume TanStack Query hooks in `src/api/hooks.ts`.
  - `src/api/types.ts` — Domain types aligned with the backend OpenAPI.
  - `src/api/client.ts` — `PushikooApiClient` interface and client factory.
  - `src/api/mock/` — In-memory mock implementation with `writeOnly` backfill/clear/overwrite rules and offline SVG data-URI file previews.
- `src/components/ui/` — shadcn/ui primitives (Radix UI + Tailwind + CVA).
- `src/components/common/` — Shared EmptyState, LoadingState, ErrorState, ConfirmDialog, StatusBadge, PageHeader.
- `src/components/schema-form/` — Recursive JSON Schema form renderer with `writeOnly` Keep / Clear / Overwrite controls.
- `src/components/cron/` — 5/6/7-field cron parser, next-fire calculator with timezone support, human-readable preview, and editor.
- `src/components/pipeline/` — Drag-and-drop free-order pipeline editor and validator.
- `src/components/markdown/` — `pushikoo-md-1` Markdown renderer (CommonMark + tables/strikethrough/task lists, no raw HTML, no bare autolinks, `pushikoo://files/<id>` resolution).
- `src/pages/` — All application views.
- `src/i18n/` — Chinese (`zh`, default), English (`en`) and Japanese (`ja`) translation bundles.
