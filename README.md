# tatva-platform

Tatva MVP: a verified network of home professionals in Gurugram. One repository for the NestJS API, the BullMQ worker, the Next.js web host (public profile pages and the staff console) and the Expo app for Android and iOS.

Roadmap: `../TATVA-DOCS/15-SOLO-EXECUTION/TATVA_DEVELOPMENT_SPECIFICATION_v1.1.md`. Current phase and status: [docs/development-phases.md](docs/development-phases.md) (start at "Status since 2 Nov 2026"); the latest work record is [docs/track-a-part-1-implementation.md](docs/track-a-part-1-implementation.md).

## Layout

| Path | What |
|---|---|
| `apps/api` | NestJS modular monolith, `/api/v1` (members) and `/api/v1/admin` (staff) |
| `apps/worker` | BullMQ jobs on Valkey (J-09 purge today) |
| `apps/web` | Next.js 16: public host (`/site`) and admin host (`/console`), chosen by `Host` in `src/proxy.ts` |
| `apps/mobile` | Expo SDK 57 app with expo-router |
| `packages/contracts` | zod schemas, error catalogue, generated OpenAPI 3.1 |
| `packages/db` | SQL migrations (07 DDL), migration runner, seeds, Drizzle schema |
| `packages/core` | Plain TypeScript shared by every client (UUIDs, idempotency keys) |
| `packages/tokens` | Design tokens: JSON source, generated TS theme, reference CSS |
| `infra/local` | PostgreSQL 16 and Valkey for local development, without Docker |
| `infra/compose` | Dockerfiles for the API, worker and web images |
| `infra/railway` | Railway service configs and the edge router (Caddy) (`docs/deploy.md`) |
| `docs` | Phase notes, design system, reuse and decision logs, ADRs |

## Local development

Requirements: Node 22.22 (`.nvmrc`), pnpm 10 (`corepack enable`), Homebrew `postgresql@16` and `valkey`. For the app: Xcode with an iOS simulator or Android Studio with an emulator.

```bash
pnpm install
```

```bash
pnpm local:up
```

```bash
DATABASE_URL=postgres://postgres@127.0.0.1:5433/tatva pnpm db:migrate
```

```bash
DATABASE_URL=postgres://postgres@127.0.0.1:5433/tatva pnpm db:seed
```

```bash
pnpm turbo run build
```

Copy each `apps/*/.env.example` to `.env` (web: `.env.local`), then run the API (`pnpm dev:api`, port 4000), the worker (`pnpm dev:worker`) and the web (`pnpm dev:web`, port 3000). Open `http://localhost:3000` (public host) and `http://admin.localhost:3000` (admin host).

The app: `pnpm --filter @tatva/mobile ios` builds a development build and installs it on the simulator; then `pnpm dev:mobile` serves the JavaScript.

## Checks

```bash
pnpm check
```

Runs Prettier, then build, lint, typecheck and every test suite. Integration tests create throwaway databases on the local PostgreSQL 16 (`TEST_DATABASE_ADMIN_URL`) and use Valkey logical databases 9 to 13. Web smoke tests: `pnpm --filter @tatva/web e2e` after a web build.

## Rules

- Every API route declares an access policy (`@Access`, `@Public`); CI fails otherwise.
- Schema changes are new files in `packages/db/migrations`; applied files are never edited.
- UI code uses tokens only. No secrets in the repository: `.env*`, store credentials and Firebase files are ignored and gitleaks runs in CI.
