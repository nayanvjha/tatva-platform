# Repository audit (summary)

Written 24 Nov 2026 for Track G (`docs/00_MASTER_PLAN.md`). Planning only: no code changed. This is the short version. Detail, with a file path for every claim:

- `docs/reverse-engineering/EXISTING_SYSTEM_AUDIT.md` (full audit, 24 sections)
- `docs/reverse-engineering/CURRENT_FEATURE_INVENTORY.md` (every feature with a status)
- `docs/reverse-engineering/TECHNICAL_DEBT.md` (TD-01 to TD-72, each mapped to a G prompt)
- `docs/reverse-engineering/DEPENDENCY_MAP.md` (packages, services, feature dependencies, G graph)

Section numbers 1 to 12 below are the ones the master plan cites.

## 1. Scope and method

- Repository `/Volumes/Crucial/Tatva/tatva-platform`, `main` at `f8cf4ddf` for five read-only audits (API and database, web, phone, worker with AI and infra, design system) and a survey of `TATVA-DOCS` folders 28 to 39. HEAD `2b77fd8a` (SI-008) was spot-checked: it adds migration 0070 (one enum value), seed 061 and contracts 0.132.0.
- Method: file listing, grep, `wc`, two throwaway scripts (routes, tables) and the token lint. No app launched, no `pnpm check`, no tests run, no simulator, no live staging call.
- Evidence words: code, test (file exists, not run), doc, estimate, not verified. Environment variables are named, never valued.
- Strictness: nothing is called phone-confirmed. No founder phone walk is recorded for any Part since 2 Nov 2026 (`TATVA-DOCS/31-STUDIO-EVIDENCE-AND-EXECUTION/06-EXECUTION-PLAN.md`).

## 2. API

- NestJS 11 on Express 5 (`apps/api/package.json`), prefix `/api/v1`, helmet, `no-store`, JSON only (`apps/api/src/app.factory.ts`).
- 41 feature modules (`apps/api/src/app.module.ts`), 528 routes pinned by `apps/api/test/route-coverage.test.ts`: 318 session, 141 staff, 43 optional, 26 none.
- Largest modules: plans 56 routes, ai 51, catalogue 47, boards 27, supplier 26.
- Four global guards: route template, maintenance, access (fails closed), rate limit (`apps/api/src/common/common.module.ts`).
- Zod validation from `@tatva/contracts`; one error envelope; 235 error codes (`packages/contracts/src/errors.ts`).
- OpenAPI generated from zod, covering a subset of routes (estimate: about two thirds; TD-09).
- Feature flags: 56 ids in `packages/contracts/src/feature-flags.ts`; on by default in local and staging, stored switch decides in production; every switch seeded off.
- Tests: 134 e2e files plus gate tests for route policy, rate limits, audit coverage and RBAC.

## 3. Database

- Postgres 16, 70 forward-only migrations at HEAD (`packages/db/migrations/0001` to `0070`), checksummed runner (`packages/db/src/migrator.ts`).
- 136 tables, 82 enums, 270 indexes, 66 triggers, 7 views; `citext` and `pg_trgm`; no RLS, no `pgvector`.
- Drizzle `schema.ts` (3,704 lines) is a hand mirror; parity test only for 0066 and 0067 (TD-02).
- Table groups: identity and consent, notifications, taxonomy and professionals, visual taxonomy, files, messaging and safety, boards and ideas, Studio and licensed library, room designs and plans, rooms and AI workspace, projects, catalogue and suppliers, AI platform.
- Three separate project concepts (home projects 0065, project record 0040 and 0041, plan and design projects). D-G-04 and G-10 address this (TD-01).
- 142 foreign keys without a leading index by heuristic; check live before acting (TD-03).

## 4. Auth and roles

- Members sign in by phone OTP; phone and code stored as HMACs; opaque bearer sessions, SHA-256 stored, cached in Valkey (`apps/api/src/modules/auth/*`). No JWT, no OAuth, no member passwords.
- Web members use a `__Host-` cookie with CSRF double submit, only on `@WebSession()` routes while `features.web_member_signin` is on.
- SMS via MSG91, disabled on staging; test numbers only (D-RW-08, MVP-D-018 open).
- Staff use Argon2id plus TOTP with lockout and origin checks (`modules/staff/staff-auth.service.ts`).
- Roles: homeowner and professional (switchable); supplier access through membership rows, not a role; staff `ops`, `support`, `super_admin`; account states pending consent, active, suspended, deletion pending, deleted.
- Append-only audit log, idempotency keys, maintenance switch, token-bucket rate limits that fail open except OTP (TD-10).

## 5. Worker and jobs

- One Node process, BullMQ 5.81.5, five queues (`apps/worker/src/main.ts`):

| Queue | Concurrency | Examples |
|---|---|---|
| maintenance | 1 | purges, sweeps, feed order, catalogue ingest, library import |
| ai | 4 | J-30 AI run, retention, usage reset, tag suggest |
| media | 2 | J-12 file processing, crop render, removal purge |
| notifications | 5 | push, receipts, sweep |
| exports | 1 | board PDF, plan sheets, spatial snapshot, redesign PNG |

- About 40 job types with idempotent job ids and a reaper for stale AI runs (J-42, 15 minutes).
- Gaps: no dead-letter queue, no worker health check, no failed handler on `exports`, no queue metrics, one replica (TD-12 to TD-15).

## 6. AI and media

- Provider port in `packages/contracts/src/ai.ts`; registry and adapters in `packages/ai/src`. The fake adapter runs only in local and test.
- Adapters: Anthropic (text and vision; key on staging, expires 20 Dec 2026 per doc), Gemini and OpenAI image (image to image; never run with a live key, D-EC-03), fal segmentation (refused for member photos because it trains on inputs).
- Gateway (`apps/api/src/modules/ai/gateway.service.ts`): consent, quotas, one active run per capability, monthly envelope of 1,500,000 paise (seed 052).
- Every real run records `data_left_india = true`. Cost is an estimate at a hard-coded exchange rate (TD-22, TD-23).
- Image editing: redesign only. Mask edit (`room_edit`) is not dispatched. Segmentation is broken by policy. Inpaint, outpaint, upscale and text-to-image are missing (TD-18 to TD-20).
- Video: none. No provider, no storage type, no job (TD-26).
- Images: presigned upload to an S3-compatible bucket, magic-byte sniff, sharp re-encode, variants, thumbhash, pHash, colours, staff moderation (`apps/worker/src/media/process-file.ts`).
- AI outputs carry a burned-in "Made with AI" mark and an XMP manifest. No antivirus. One Railway bucket serves both private and media roles.

## 7. Web

- Next.js 16.3.8, React 19.2.3, CSS modules, no UI library (`apps/web/package.json`). Two hosts chosen in `apps/web/src/proxy.ts`. Every page renders per request.
- Public host has 46 pages: profiles, ideas, products, suppliers, supplier area, AI helpers, Wall Studio, AI Redesign workspace, Plan Studio. Console has 49 staff pages.
- The homepage is one sentence (`apps/web/src/app/site/page.tsx`, unchanged since 1 Oct 2026). The shell links to nothing except "Design with AI" when signed in (TD-30).
- Plan Studio is a real browser-side 2D editor (`Editor.tsx`, `Canvas2D.tsx`) with undo, IndexedDB storage, 3D (`View3D.tsx`, three 0.187), Vastu, BOQ, SVG, PNG, DXF and pack exports, and spatial panels. It is off in production.
- The AI workspace canvas is an image viewer only.
- Gaps: no root error boundary, no web Sentry, no `next/image`, no member account page (TD-31, TD-32).
- Tests: 150 unit files and 74 Playwright specs, all against a stub API.

## 8. Phone

- Expo SDK 57, expo-router, React Native 0.86.3; 97 screens; light only, portrait (`apps/mobile/app.config.ts`).
- Floating tab bar by role: Home, Discover, Ideas (with Ideas, Products and Boards segments), Messages, Account or Portfolio.
- Board canvas editor: fixed A4, items and labels, undo, debounced save with conflict handling, PDF export (`apps/mobile/src/components/editor/*`).
- Also built: room designer (2D and iso), read-only plan viewer, ARD workspace, AI hub, project record, verification and portfolio.
- No Reanimated, no `expo-image`, nothing queued offline, no app links, no in-app OTA check (TD-54, TD-55, TD-60).
- TestFlight builds against staging exist (doc). The Play listing is drafted and not submitted.

## 9. Design system

- One token source, `packages/tokens/src/tatva-tokens.json`: ivory and bronze, Spectral and IBM Plex Sans, two shadows, 4 px base. Light only.
- The web CSS is hand-kept and checked only for primitive colours (TD-46). The token lint passes on the phone and reports 146 problems on the web, 130 of them in one Plan Studio file (TD-45).
- Five parallel primitive sets on the web side, ten feature kits on the phone, and no code shared between web and phone (TD-43). The web lacks IconButton, Sheet, Tooltip and Menu.
- Icons: Lucide only, 199 names, six meanings with two glyphs, no registry, brand marks as PNG only (TD-51, TD-52).
- Visual language in code is flat, border-first, with no gradients and no blur. That matches the editorial direction.

## 10. Collections and discovery today

- Ideas feed, search, trending and related on the phone, plus web Ideas pages behind `features.studio_web`. Feed order is refreshed by J-23.
- Design Studio: feed, detail, category, search, facets and For You on the phone (`apps/api/src/modules/studio`). Staff curation lives in the console. There are no web Studio pages.
- Licensed library with sources, licences (AI and training flags default false), assets, expiry and takedowns (`modules/library`, `content_licences` guard). The dry-run importer exists. The licensed set is small.
- Visual taxonomy (tags, styles, colour families, file features) is present.
- Missing: named Livspace-style collections, 28 categories, style, colour and material collections, spec block, curated filters and sort, visual similarity (D-VD-01, D-VD-02).
- The flag id `collections` already exists and means Boards (TD-06).

## 11. Payments, credits, realtime

- Payments: none. No provider code and no order, cart, wallet or subscription tables. Money fields are informational (estimates, rate cards, quotes, catalogue prices). Gated on MVP-D-002.
- Credits: none for members. Internal AI caps exist (`ai.limits`, monthly envelope, `ai_usage`). D-G-10 and G-24 address this.
- Realtime: none. No WebSocket or SSE in any app. Clients poll AI runs, uploads, exports and messages. The server uses Postgres `NOTIFY` only to wake push delivery. D-G-06 and G-16 address this.

## 12. Deployment and environments

- Railway, Singapore (`docs/deploy.md`): edge and edge-admin (Caddy), api, worker, web, Postgres 16, Redis 8.2 used as Valkey, one bucket. One replica each.
- Staging deploys from `main`. Production has no services (D-RW-14). Terraform is retired.
- CI (`.github/workflows/ci.yml`): gitleaks, lint, typecheck, tests with service containers, OpenAPI drift, fake-adapter AI eval, Playwright. GitHub Actions billing is off by the founder's choice, so checks run locally (TD-69). Local SeaweedFS is broken (TD-70).
- Observability: Sentry on api, worker and phone, not on web; pino logs; no metrics; worker has no health check; PITR not recorded (TD-64, TD-65).
- Env drift: deploy.md names AI variables no code reads (TD-67). The full name lists are in `EXISTING_SYSTEM_AUDIT.md` section 23.

## Classification

Status words as defined in `CURRENT_FEATURE_INVENTORY.md`.

| Area | Status | Main reason |
|---|---|---|
| Platform auth, sessions, staff sign-in, consent, deletion | Working (code and tests), not phone-confirmed | SMS disabled on staging |
| Web member sign-in | Partially working | Behind `features.web_member_signin` |
| Files, image processing, delivery | Working (code and tests), not confirmed live | No CDN, no antivirus |
| Job queue | Working (code and tests) | No health check, no dead letter |
| Ideas, Design Studio, community | Partially working | Flags; no web Studio |
| Collections (Livspace depth) | Missing | G-05 to G-09 |
| AI text and vision (Claude) | Partially working | Staging only, key expires 20 Dec 2026 |
| AI redesign, Wall Studio, AI workspace | Partially working | No image key (D-EC-03) |
| AI image editing (mask, outpaint, upscale) | Missing | G-11 |
| Segmentation | Broken | Provider trains on inputs |
| Boards and A4 board canvas (phone) | Partially working | Flags; no web editor |
| Infinite creative canvas | Missing | G-13 to G-17 |
| Animation and video | Missing | G-18 to G-20 |
| Plan Studio editor, 3D, Vastu, BOQ, exports | Partially working | `PLAN_STUDIO` off in production; browser-only editing |
| Plan input from PDF or photo with confidence | Missing | G-21 |
| IFC4 and BOQ spreadsheet | Missing | G-23 |
| Phone 3D, 3D editor, rendered walkthrough | Missing | F-7, F-8, G-20, G-22 |
| Catalogue, suppliers, enquiries | Partially working | 0 products on staging; no prices by decision |
| Professional onboarding, portfolio, verification | Working (code and tests), not phone-confirmed | |
| Project record, home projects | Partially working | Flags; no shared project spine |
| Homepage and marketing website | UI-only | One sentence; site lives in a separate repo |
| Web errors, web Sentry | Partially working | Two error pages only |
| Web images, phone image cache | Technically outdated | Plain `<img>`; RN `Image` |
| Payments, member credits, realtime | Missing | MVP-D-002, D-G-10, D-G-06 |
| Production environment | Missing | Founder go-ahead |

## What to keep, what to extend, what is missing

Keep (working foundations; do not rebuild):

1. The fail-closed access guard, route surface test, audit log, idempotency and rate limiting (`apps/api/src/common`).
2. Forward-only checksummed migrations and the reservations ledger.
3. The AI port, registry, safe fetch, consent, quotas, envelope and run provenance (`packages/ai`, `gateway.service.ts`, `ai_runs`).
4. The upload pipeline and variant ladder (`packages/storage`, J-12), and the "Made with AI" labelling.
5. The deterministic plan engine `@tatva/design` and `PlanScene` as the home's record (D-EC-04, ADR 0009).
6. Licence enforcement in the database (`content_licences`, source exclusions).
7. Tokens, the token lint, and the editorial visual baseline.
8. The phone primitives, tab bar and board editor reducer and save machine.

Extend (built, needs the next stage):

1. Tokens and primitives into one system per platform, with an icon registry (G-01, G-02).
2. The web public host into a front door and an editorial website (G-03, G-04).
3. The library, taxonomy and Studio into a collections engine (G-05 to G-09).
4. `home_projects` into the project spine with `project_assets` (G-10).
5. The AI image path with mask edit, segmentation, outpaint, upscale and text-to-image (G-11).
6. The AI workspace into a professional Studio (G-12).
7. A4 boards into frames on the new canvas (G-13 to G-17).
8. Plan upload, editor, 3D and exporters (G-21 to G-23).
9. AI cost records into credits (G-24).
10. Console read-only pages into an admin workspace (G-25).
11. Worker and operations hardening (G-26).

Missing (new work):

1. Named collections with spec blocks, filters and sort.
2. An infinite creative canvas with layers, comments and versions.
3. Realtime collaboration.
4. A video engine, conventional animations and 3D camera-path renders.
5. Plan recognition from a PDF or photo with confidence per element.
6. IFC4 export and a BOQ spreadsheet.
7. Member credits and payments (payments gated).
8. Web error reporting, queue metrics and a worker health check.
9. A web member account page, app links and dark mode (tokens only, shipped off).
10. A production environment.
