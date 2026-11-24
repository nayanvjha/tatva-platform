# Existing system audit (full, consolidated)

Written 24 Nov 2026 for Track G (`docs/00_MASTER_PLAN.md`). Planning only: no code changed. Summary version: `docs/01_REPOSITORY_AUDIT.md`. Companion files: `CURRENT_FEATURE_INVENTORY.md`, `TECHNICAL_DEBT.md`, `DEPENDENCY_MAP.md` in this folder.

## 0. Scope, method and limits

- Repository: `/Volumes/Crucial/Tatva/tatva-platform`. Five read-only audits were run against `main` at `f8cf4ddf` (API and database, web, phone, worker with AI and infra, design system) plus a survey of planning documents in `TATVA-DOCS` folders 28 to 39. One later commit, `2b77fd8a` (SI-008, "wire the spatial_explain AI capability"), was spot-checked: it adds migration `0070_spatial_explain_capability.sql` (one enum value, no table), seed `061_spatial_explain_ai.sql`, contracts `0.132.0` and `apps/api/src/modules/plans/spatial-explain.service.ts`. Figures below are at `f8cf4ddf` unless a line says "at HEAD".
- Method: file listing, `grep`/`rg`, `wc`, `sed`, two throwaway scripts (route enumeration, table extraction) and `node scripts/lint-tokens.mjs`. No app was launched, no `pnpm check`, no test run, no simulator, no live staging call.
- Evidence words: **code** (read in a file), **test** (a test file exists; not run here), **doc** (a planning or ops document says so), **estimate** (a judgement or a regex count that can be off), **not verified** (could not be checked from the tree).
- Environment variable sections list names only. No secret or identifier values are reproduced.

## 1. Monorepo shape

| Item | Fact | Evidence |
|---|---|---|
| Apps | `api` (NestJS), `worker` (BullMQ), `web` (Next.js, public and console hosts), `mobile` (Expo) | `apps/*/package.json` |
| Packages | `ai`, `contracts`, `core`, `db`, `design`, `pdf`, `storage`, `tokens` | `packages/*/package.json` |
| Versions | `@tatva/contracts` 0.132.0 at HEAD (0.131.0 at `f8cf4ddf`); every other workspace package 0.1.0 except `@tatva/mobile` 0.2.0 in `package.json` (Expo app version 0.3.0 in `app.config.ts`) | `packages/contracts/package.json`, `apps/mobile/app.config.ts` |
| Shared UI package | None. No package contains a `.tsx` file. `@tatva/design` is the deterministic plan engine, not a UI kit | `packages/design/package.json` description; `find packages -name '*.tsx'` returns 0 |
| Build | pnpm workspaces and turbo; `pnpm check` runs lint, typecheck and test across packages | `.github/workflows/ci.yml`, `apps/mobile/package.json` |

## 2. Frontend framework (web)

- `apps/web/package.json`: `next` 16.3.8, `react` and `react-dom` 19.2.3, `three` 0.187.0, `lucide-react` ^1.49.0, `zod` ^4.1.12, `pdf-lib` 1.17.1, `pdfjs-dist` 5.4.394, `qrcode` ^1.5.4, `@fontsource/noto-sans-devanagari` 5.2.8. Dev: Playwright ^1.63.0, Vitest ^3.2.4, jsdom 20.0.3, axe-core 4.13.0.
- `apps/web/next.config.ts`: `output: 'standalone'`, `reactStrictMode: true`, `poweredByHeader: false`, dev-only rewrite of `/api/:path*` to `API_INTERNAL_URL` when `APP_ENV` is `local`; no `images` configuration.
- App Router with two internal segments: `src/app/site/**` (public and member host) and `src/app/console/**` (staff host). `src/app/layout.tsx` reads `headers()` so every page renders per request (CSP nonce); there is no static generation or ISR.
- Size (code, `wc`): 498 `.tsx` and 201 `.ts` files, 88,625 non-test lines, 41 CSS modules (12,522 lines). `src/components/plan-studio/` is 177 files and 40,187 lines, roughly half the app (estimate).
- 231 files carry `'use client'`. Pages are server components that check flags and read the API, then hand data to client views.
- Data fetching: `src/lib/admin-api.ts` (`adminGet`, forwards the staff cookie), `src/lib/public-api.ts` (`publicRead`, forwards the visitor IP under an HMAC), `src/lib/member-api.ts` (`memberFetch`, same-origin, CSRF header on writes), `src/lib/admin-client.ts`. No React Query, SWR, tRPC or GraphQL; every response is parsed with a zod schema from `@tatva/contracts`.
- Styling: CSS modules only. No Tailwind, no CSS-in-JS, no third-party component library (`apps/web/package.json`).
- Tests: 150 Vitest files (1,219 blocks), 74 Playwright specs (295 tests) that run against a stub API (`e2e/stub-api.ts`) on port 4100 (`playwright.config.ts`).

## 3. Backend framework

- `apps/api`: NestJS 11 (`@nestjs/common` ^11.2.7) on Express 5, Drizzle ORM 0.45 over `postgres`, ioredis, BullMQ producers, nestjs-pino, helmet, argon2, Sentry (`apps/api/package.json`).
- Entry `apps/api/src/main.ts`; `app.factory.ts` sets global prefix `api/v1`, helmet with CSP `default-src 'none'`, `Cache-Control: no-store` and `X-Robots-Tag: noindex` on every response, CORS only on `POST /api/v1/leads`, JSON-only body parsing, global `ApiExceptionFilter`.
- `app.module.ts`: `InfraModule`, `LoggerModule`, `SettingsModule`, `CommonModule`, then 41 feature modules in dependency order. `common.module.ts` registers four global guards in order: `RouteTemplateGuard`, `MaintenanceGuard`, `AccessGuard`, `RateLimitGuard`.
- `infra/infra.module.ts` provides `ENV`, `DB`, `VALKEY` (ioredis, `enableOfflineQueue: false`), `STORAGE`, four producer queues (`MEDIA_JOBS`, `MAINTENANCE_JOBS`, `AI_JOBS`, `EXPORT_JOBS`) and `FIELD_CRYPTO`.
- Operator CLIs in `apps/api/src/cli/*.ts`: audit, data, notify-update, safety, settings, staff-bootstrap, staff, verification.
- Tests: 134 `*.e2e.test.ts` plus 35 other files in `apps/api/test/`, 26 unit tests in `src/`; integration suites boot the real `AppModule` against a migrated database, Valkey and SeaweedFS (`apps/api/test/harness.ts`).

## 4. Mobile architecture

- Expo SDK ~57.0.26, expo-router ~57.0.24, React Native 0.86.3, React 19.2.3, gesture-handler ~2.32.0, react-native-svg 15.15.4, lucide-react-native ^1.49.0, `@sentry/react-native` ~7.11.0, thumbhash, zod (`apps/mobile/package.json`). Not installed: Reanimated, `expo-image`, MMKV, React Query, Redux, Zustand.
- Config in `apps/mobile/app.config.ts` (no `app.json`): portrait, `userInterfaceStyle: 'light'`, `supportsTablet: true`, `experiments.typedRoutes: true`, `runtimeVersion` policy `appVersion`, `updates.url` only when `EAS_PROJECT_ID` is set, Sentry plugin only when `SENTRY_ORG` and `SENTRY_PROJECT` are set, FCM file only when `GOOGLE_SERVICES_JSON` is set. `ios/` and `android/` are git-ignored.
- EAS profiles in `apps/mobile/eas.json`: `development`, `development-simulator`, `preview`, `production`, `testflight` (store distribution, staging API), `android-internal` (sets `APP_ENV=production` but points at the staging API). The TestFlight submit block references an API key file path on the founder's disk, outside the repository.
- Scale: 97 screen route files plus 9 `_layout.tsx` and one `+not-found.tsx` under `src/app`; 302 component files, 76 lib files; 96,371 non-test lines; 137 test files (jest-expo, Testing Library). 28 Maestro flows in `.maestro` are syntax-checked, not run (`docs/decision-log.md` D-P9-30, D-P9-93).
- State: React context for auth and app status (`src/lib/auth.tsx`, `src/lib/app-status.tsx`), module singletons with `useSyncExternalStore` (`src/lib/features.ts`, `connection.ts`, `studio.ts`, `community.ts`), a pure reducer with undo and redo for the board editor (`src/lib/editor/reducer.ts`).
- API client `src/lib/api/client.ts`: bearer token from SecureStore, `X-Request-Id`, version and platform headers, `x-tatva-scene-versions: 1,2`, 12 s timeout, one GET retry after a connection failure, zod validation, normalised `ApiError` and `NetworkError`. About 130 distinct request paths (estimate).
- Offline: NetInfo states and `useOfflineGate` disable writes; nothing is queued (MVP-D-053); 24 hour read cache in `src/lib/offline-cache.ts`; the board canvas document is kept on the device by `src/lib/editor/canvas-store.ts`.
- Root layout `src/app/_layout.tsx`: font loading, optional Sentry, gesture and safe-area roots, `AppStatusGate`, `AuthProvider`, `ToastProvider`, `PushManager`, `OfflineBanner`, and an `ErrorBoundary` drawing `CrashScreen`.

## 5. Database schema

### 5.1 Mechanics

- 70 forward-only SQL migrations at HEAD, `packages/db/migrations/0001_foundation.sql` to `0070_spatial_explain_capability.sql`. Runner `packages/db/src/migrator.ts`: `schema_migrations` with SHA-256 per file, `pg_advisory_lock`, one transaction per file, fails if an applied file changed.
- `packages/db/src/schema.ts` (3,704 lines) is a hand-kept Drizzle mirror for typed queries; SQL is the source of truth; no `drizzle-kit`. Parity test only for 0066 and 0067 (`packages/db/src/ard-engine-schema.test.ts`).
- Totals from migrations (code): 136 tables, 82 enums, 270 `CREATE INDEX`, 364 `REFERENCES`, 66 triggers, 7 views, extensions `citext` and `pg_trgm`. No row-level security, no partitioning, no `pgvector`.
- Seeds: `packages/db/seeds/001` to `061` at HEAD, with `054` absent (held by an unmerged spatial branch, recorded in `seeds/055_ai_engine_routes.sql` line 6).
- Guard triggers include `audit_log_append_only`, `files_source_kind_immutable`, `project_estimates_frozen`, `rate_cards_freeze`, `plan_quotes_snapshot_freeze`, `plan_quote_acceptances_append_only`, `catalogue_permissions_guard`, `content_licences_guard`, `ai_file_is_owned_by_project`.
- CLI `packages/db/src/cli.ts`: `migrate`, `seed`, `roles` (least-privilege login roles, D-RW-05), `library-pilot`, `status`.

### 5.2 Table groups

| Group | Migrations | Tables (key ones) |
|---|---|---|
| Identity, consent, sessions | 0001 to 0004, 0012 | `users`, `user_roles`, `staff`, `staff_sessions`, `sessions`, `otp_challenges`, `legal_notices`, `consents`, `data_requests`, `audit_log`, `settings`, `analytics_events`, `idempotency_keys`, `devices` |
| Notifications | 0012 and later | `notifications`, `notification_deliveries`, `notification_preferences` |
| Taxonomy and professionals | 0005, 0007, 0008, 0013, 0017 | `localities`, `categories`, `services`, `homeowner_profiles`, `professionals` plus three join tables, `portfolio_projects`, `portfolio_images`, `portfolio_project_styles`, `verification_cases`, `verification_documents`, `verification_events` |
| Visual taxonomy | 0017, 0032 | `taxonomy_versions`, `tags`, `tag_synonyms`, `file_tags`, `styles`, `file_features`, `file_colour_families`, `search_chip_pairs` |
| Files | 0006, 0030 | `files` (purpose, visibility, storage key, sniffed mime, variants, scan and moderation status) |
| Leads, messaging, safety | 0009 to 0011, 0023 | `leads`, `conversations`, `messages`, `blocks`, `reports`, `moderation_actions` |
| Boards, ideas, canvas | 0015, 0016, 0019, 0024, 0033 to 0035, 0044 | `boards`, `board_items`, `board_shares`, `board_canvases`, `board_exports`, `idea_views`, `studio_hidden`, `user_interests`, materialised `ideas_feed_order` |
| Studio, library, community | 0018, 0025, 0028, 0031, 0032, 0034, 0038 | `studio_categories`, `studio_designs`, `studio_preferences`, `content_sources`, `content_licences`, `library_assets`, `library_asset_events`, `removal_requests`, `removed_fingerprints` |
| Room designs and plans | 0026, 0036, 0039, 0042, 0043, 0049, 0052 to 0058, 0068, 0069 | `design_projects`, `design_versions`, `design_assistant_sessions`, `home_plans`, `home_plan_versions`, `plan_exports`, `plan_room_links`, `plan_shares`, `plan_members`, `plan_threads`, `plan_comments`, `plan_comment_reads`, `rate_cards`, `rate_card_items`, `plan_quotes`, `plan_quote_acceptances`, `plan_reviews`, `plan_review_comments`, `site_visits`, `site_measurements`, `site_measurement_photos`, `execution_approvals`, `spatial_captures` |
| Rooms, redesigns, AI workspace | 0045 to 0047, 0062, 0063, 0065 to 0067 | `room_photo_sets`, `room_photo_set_files`, `room_findings`, `room_redesigns`, `redesign_versions`, `room_redesign_matches`, `room_redesign_products`, `redesign_exports`, `redesign_shares`, `workspace_specs`, `workspace_references`, `workspace_edits`, `workspace_turns`, `ai_run_events`, `ai_eval_ratings` |
| Projects | 0040, 0041, 0048, 0065 | `projects`, `project_estimates`, `project_estimate_lines`, `project_events`, `home_projects`, `home_project_steps` |
| Catalogue and suppliers | 0050, 0051, 0059 to 0061, 0064 | `catalogue_makers`, `catalogue_products`, `catalogue_variants`, `catalogue_finishes`, `catalogue_variant_finishes`, `catalogue_finish_maps`, `catalogue_prices`, `catalogue_availability`, `catalogue_import_runs`, `catalogue_suppliers`, `catalogue_sources`, `catalogue_source_permissions`, `catalogue_product_events`, `catalogue_product_images`, `catalogue_variant_assets`, five `catalogue_ingest_*` and fetch or provenance tables, `catalogue_supplier_members`, `catalogue_supplier_enquiries`, `catalogue_supplier_enquiry_messages` |
| AI platform | 0020, 0027, 0029, 0042, 0066, 0067, 0070 | `ai_prompts`, `ai_runs`, `ai_run_outputs`, `ai_usage`, `ai_eval_runs`; enum `ai_capability` extended in 0042, 0066 and 0070 |
| Feature flags | none | Rows in `settings` (`features.*`, `ai.capabilities`, `features.flags` overrides); no dedicated table |

Three separate project concepts exist: `home_projects` (homeowner containers with people and roles, 0065), `projects` (conversation-bound project record with estimates, 0040 and 0041) and plan or design projects (`home_plans`, `design_projects`, redesign `project_id`). This is the split D-G-04 addresses (`docs/00_MASTER_PLAN.md` section 8).

### 5.3 Index observation

A heuristic script found 142 foreign-key columns with no index led by that column; most are staff attribution columns (estimate). Columns that may matter: `ai_runs.parent_run_id`, `room_redesigns.set_id`, `redesign_versions.run_id`, `redesign_exports.project_id`, `workspace_edits.run_id`, `workspace_turns.run_id`, `board_items.file_id`, `catalogue_ingest_rows.product_id`. Must be checked against live `pg_indexes` (heuristic misses composite indexes).

## 6. Authentication

| Realm | Mechanism | Evidence |
|---|---|---|
| Member, phone | Phone OTP. Phone stored as HMAC (`OTP_HMAC_KEY`); code stored as HMAC of challenge id and code; attempts and lock in `otp_challenges` (0002); step-up OTP. SMS sender by `SMS_PROVIDER`: MSG91, dev log or disabled. Test numbers via `OTP_TEST_NUMBERS` and `OTP_TEST_CODE` (refused in production) | `apps/api/src/modules/auth/auth.controller.ts`, `otp.service.ts`, `auth.module.ts`, `sms/*.sender.ts` |
| Member sessions | Opaque 256-bit bearer token, SHA-256 stored in `sessions.token_hash`, cached in Valkey 300 s, absolute and idle limits from settings, rotation on role change. No JWT anywhere | `modules/auth/session.service.ts` |
| Member, web | DS-008 cookie `__Host-tatva_member` (SameSite=Lax) plus CSRF double-submit cookie and `x-tatva-csrf` header; only routes marked `@WebSession()` accept it, and only while `features.web_member_signin` is on; `Origin` checked against `PUBLIC_ORIGINS` | `modules/auth/web-auth.controller.ts`, `common/access/access.guard.ts` |
| Phone storage | Token in `expo-secure-store` with `WHEN_UNLOCKED_THIS_DEVICE_ONLY`; restored by `GET /me`; logout and logout-all; deletion re-asks for an OTP | `apps/mobile/src/lib/session/store.ts`, `src/lib/auth.tsx`, `src/app/account/delete.tsx` |
| Staff | Argon2id password then TOTP (secret encrypted with `STAFF_SECRET_KEY`), staff cookie, `staff_sessions` with MFA timestamp, lockout counters; non-GET admin requests need an allowed `Origin` or `Sec-Fetch-Site: same-origin` | `modules/staff/staff-auth.service.ts`, `common/totp.ts`, `common/secret-box.ts`, `access.guard.ts` |
| Web staff screens | `requireStaff()` in the console layout; sign-in, 2FA, invite setup and TOTP enrolment pages | `apps/web/src/lib/admin-session.ts`, `src/app/console/(auth)/*` |
| Not present | OAuth, social sign-in, member passwords, NextAuth | `apps/web/src`, `apps/api/src` (grep) |

Supporting controls: token-bucket rate limiting as a Valkey Lua script, fail-open except OTP which fails closed (`common/rate-limit/rate-limit.service.ts`); append-only `audit_log` with redaction and mandatory staff reason (`common/audit/audit.service.ts`); idempotency keys (`common/idempotency/idempotency.service.ts`); maintenance switch (`common/maintenance/maintenance.guard.ts`).

## 7. User roles

| Kind | Values | Where |
|---|---|---|
| Member roles | `homeowner`, `professional`; a member may hold both and switch with `PATCH /me/active-role` | `users.active_role`, `user_roles`; `modules/me` |
| Supplier access | Not a user role: membership rows in `catalogue_supplier_members` (0064) linked by phone | `modules/supplier/*` |
| Account states | `pending_consent`, `active`, `suspended`, `deletion_pending`, `deleted` | `common/access/access.decorator.ts` `UserState` |
| Staff roles | `ops`, `support`, `super_admin` (passes every staff check) | `StaffRole`; `apps/web/src/components/admin/nav.ts` |
| Plan roles | Plan members with role and status, invited by phone hash | `plan_members` |
| Project people | People and roles on home projects | 0065, `modules/home-projects` |

Policy mechanism: `AccessPolicy` union with realms `app` and `admin`; `AccessGuard` fails closed when a route lacks a policy; `apps/api/test/route-coverage.test.ts` pins the exact route surface; `admin-rbac-matrix.e2e.test.ts` and `p11-access-sweep.e2e.test.ts` exercise role matrices. Ownership checks live in queries (`packages/db/src/visibility.ts`, `modules/plans/plan-access.ts`).

## 8. API architecture

- 528 routes under `/api/v1` at `f8cf4ddf`, confirmed by `apps/api/test/route-coverage.test.ts`. By auth: 318 `session`, 141 `staff`, 43 `optional`, 26 `none`; 146 under `/api/v1/admin`. 44 controller files in 42 module folders.
- Largest modules by route count: `plans` 56 (six controllers), `ai` 51, `catalogue` 47, `boards` 27, `supplier` 26, `admin-content` 25, `admin-ops` 20, `library` 19, `studio` 18, `project-record` 18, `design` 17. Full table in the API audit (scratchpad source `audit-api-db.md` section 1.3).
- Prefix sharing: `plans` is used by plans, plan-estimates, plan-reviews and site-visits; `rooms` by ai; `admin/studio/catalogue` by catalogue and supplier. Collisions are prevented only by the exact-surface test.
- Validation: zod schemas from `@tatva/contracts` via `common/validation/zod.pipe.ts`.
- Errors: one `ApiError(code, details)`; envelope `{error: {code, message, details, request_id}}` (`packages/contracts/src/envelope.ts`); 235 codes in `packages/contracts/src/errors.ts`; `Retry-After` on 429 and 503.
- OpenAPI from zod via `@asteasolutions/zod-to-openapi` (`packages/contracts/src/openapi/document.ts`, 26 register files); no register file for plans, auth, files or me, so it covers a subset (estimate: about two thirds). CI runs an OpenAPI drift check (`ci.yml`).
- Feature flag registry: `packages/contracts/src/feature-flags.ts` (56 flag ids at `f8cf4ddf`), read by `apps/api/src/modules/settings/feature-flags.service.ts` and served at `GET /app/features` and `GET /admin/features`. Resolution: not built is off; staff override wins; in `local` and `staging` a backed flag defaults on unless `testingDefault: false`; in production the stored switch decides. Seeds store every `features.*` switch as off and `ai.providers` as `{}`.

## 9. AI integrations

- Port: `packages/contracts/src/ai.ts` lines 635 to 695, `AiProvider` with `analyseImage`, `generateText`, `editImage`, optional `segment`, `estimate`, `health`, and `ProviderFeatures` (mask mode, seed, max refs, aspects, max long edge, `trains_on_inputs`). No tool calling surface by design (line 677 comment).
- Registry: `packages/ai/src/registry.ts` resolves a capability from settings `ai.routes` and `ai.providers`; adapters that train on inputs are refused for photo capabilities. `packages/ai/src/adapters.ts` registers `fake` only in `local` and `test`, and each real adapter only when its key is present.
- HTTP safety: `packages/ai/src/http.ts` `safeFetch` (allowlisted bases, no redirects, timeouts, size caps, TLS); `readSignedInput` for our own signed links.

| Adapter | File | Operations | Default model in code | Live-key run recorded |
|---|---|---|---|---|
| fake | `packages/ai/src/fake.ts` | all | fixtures | n/a (local and test only) |
| anthropic | `anthropic.ts` (`@anthropic-ai/sdk` 1.11.0) | analyse image, generate text | `claude-opus-5-5`; seeded routes use `claude-sonnet-5-5` | Doc: key on staging since 20 Nov 2026, expires 20 Dec 2026; ten text capabilities routed on 22 Nov (`TATVA-DOCS/36-HOME-DESIGN-ECOSYSTEM/30-AI-SWITCH-ON-STAGING.md`) |
| gemini | `gemini.ts` | edit image | `gemini-nano-banana-2.1` | No; code comment line 30 says no key on staging |
| openai-image | `openai-image.ts` | edit image (guidance mask) | `gpt-image-2` | No; code comment line 29 |
| fal | `fal.ts` | segment | `fal-ai/sam-3/image` | No; `trains_on_inputs: true`, so refused for every member photo |

- Gateway: `apps/api/src/modules/ai/gateway.service.ts` checks `features.ai`, kill switch and paused capabilities, consent, one active run per capability, `ai.max_active_runs_per_user`, per-member quota `ai.limits`, and the monthly envelope `ai.envelope_paise_month` (seed 052 sets 1,500,000 paise) with a reservation before the run row exists. Runs are queued as `j30-ai-run`.
- Capabilities in code: room analysis, design brief, moodboard, room redesign, plan brief, interpret, generate, assistant turn, explain, spatial explain (at HEAD), design assistant, pro brief, BOQ draft, client update, reference analysis, design spec, design turn, plan render, tag suggestions.
- Data residency: every real adapter reports `region: 'global'`, so `ai_runs.data_left_india` is true for every real run (`packages/ai/src/registry.ts` `dataLeavesIndia`).
- Cost: adapter `estimate()` price tables at a hard-coded 95.71 INR per USD in four adapter files; `ai_runs.cost_paise` is the estimate, not an invoice.

## 10. Image storage

- `packages/storage`: `@aws-sdk/client-s3` with path style and optional endpoint; separate signer using `S3_PUBLIC_ENDPOINT` for links handed to phones (`storage.ts` lines 62 to 78). Two logical buckets, private and media; on Railway both point at one `files` bucket (`docs/deploy.md`). Local and CI use SeaweedFS S3 on port 9002 (`infra/local/up.sh`, `apps/api/test/harness.ts`).
- Upload: `POST /files` validates purpose and returns a presigned POST with exact key `incoming/{fileId}`, exact type and length, 10 minute TTL; bytes go device to bucket; `POST /files/:id/complete` queues `j12-process-file` (`apps/api/src/modules/files/files.service.ts`).
- Processing J-12 (`apps/worker/src/media/process-file.ts`): 15 MiB cap, SHA-256 check, magic-byte sniff (JPEG, PNG, WebP only; `packages/storage/src/sniff.ts`), sharp decode with a 50 megapixel guard, EXIF rotate, re-encode original, display (2048 px ladder to 1.5 MB), thumb (640), optional WebP sizes, thumbhash, pHash, dominant colours, moderation for public-bound purposes, fingerprint holds.
- Variants: `packages/storage/src/derivatives.ts` (`original`, `display`, `first`, `ladder`, `thumb`, `ai_output`).
- Reads: short-lived signed GET links (default 5 minutes); public portfolio images through `apps/api/src/modules/discovery/public-reads.controller.ts` with `media.public_delivery.mode` `stream` or `redirect`; the web proxies them at `apps/web/src/app/site/images/[fileId]/[variant]/route.ts`.
- AI outputs: private untagged master plus a tagged copy with a burned-in "Made with AI" chip and XMP manifest (`apps/worker/src/media/ai-output.ts`, `ai-tag.ts`).
- No antivirus; `scan_status` means sniff, decode and re-encode. Moderation default `staff_review`; Rekognition class exists without credential variables (`apps/worker/src/media/moderation.ts`).
- Phone side: `expo-image-picker`, `expo-image-manipulator` (long edge 3,000 px, JPEG 0.85, metadata dropped) and multipart upload with progress (`apps/mobile/src/lib/upload.ts`); RN `Image` everywhere, no `expo-image`.
- Web side: 33 plain `<img>` tags, 0 `next/image` imports.

## 11. Video storage

None. Storage `Variant` type is images only; `sniffImage` accepts images only; no `video`, `mp4` or `webm` in `apps/worker/src`, `packages/ai/src`, `packages/storage/src`, `packages/contracts/src/ai.ts` or `files.ts` (grep). No file purpose, no player component, no transcoding. This is the starting point for G-18.

## 12. Background jobs

- One worker process (`apps/worker/src/main.ts`), one ioredis connection, five BullMQ workers; queue names in `packages/storage/src/jobs.ts`; BullMQ 5.81.5 with `upsertJobScheduler`.

| Queue | Concurrency | Main jobs | Notes |
|---|---|---|---|
| `maintenance` | 1 | J-08 SLA, J-09 purge, J-10 deletion, J-15 file purge, J-16, J-18, J-19, J-23 feed order, J-33 features backfill, J-34, J-35, J-36 library import, J-37, J-38, J-40 catalogue ingest, sweeps, sitemap, analytics retention | Serial; a long ingest delays every sweep |
| `ai` | 4 total, per-capability limit (default 2) | J-30 AI run, J-31 retention, J-32 usage reset, tag suggest | J-30 `attempts: 1` with an internal 5 s, 20 s, 60 s ladder and a fallback adapter |
| `media` | 2 | J-12 process file, crop render, removal purge | API default 5 attempts, exponential |
| `notifications` | 5 | `ntf-push`, receipts, sweep | Woken by Postgres `NOTIFY tatva_push` |
| `exports` | 1 | J-25 board PDF, J-39 plan sheets, SI-006 spatial snapshot, J-41 redesign PNG | No `failed` handler (`main.ts` line 583 onward) |

- J-42 reaper ends stale runs after `ai.reaper.stale_minutes` (15). No dead-letter queue; failed sets are kept by `removeOnFail`. No worker health check. Full job table with idempotency, cancellation and progress: scratchpad source `audit-worker-ai-infra.md` section 1.2.
- Progress: `ai_runs.progress` and `ai_run_events`; `plan_exports.stage`, `progress_total`, `progress_done`; export rows claim `queued` to `preparing`.

## 13. Realtime

None. No WebSocket, SSE or socket.io in any app (grep of `apps/*/src`). Server-internal wake-up only: `NOTIFY tatva_push` from `apps/api/src/modules/notifications/notification.service.ts` line 142 and `sql.listen` in the worker. Clients poll: `GET /ai/runs/:id`, `GET /files/:id/status`, export status routes, `GET /workspace/projects/:id` (one poller per open project, 2 s doubling, stalled after 10 minutes, `apps/web/src/components/ai-workspace/useWorkspaceProject.ts`), messages every 10 s on the phone (`apps/mobile/src/lib/thread.ts`), `usePolling` with backoff (`apps/mobile/src/lib/use-polling.ts`).

## 14. Payments

None. Grep for razorpay, stripe, payu or phonepe over api, db, contracts and core returns no file; no subscription, plan, wallet, order, cart or purchase table in any migration. Money that exists is informational: `project_estimates` and lines (frozen once sent), `rate_card_items` bands, `plan_quotes` snapshots, `catalogue_prices.amount_paise`. AI spend controls (`ai.limits`, `ai.envelope_paise_month`, `ai_usage`, J-32) are internal caps, not member billing. "Credits" in code means attribution lines. Gates: MVP-D-002 payments, D-WS-07 buying, D-EC-0601 prices to homeowners (`TATVA-DOCS/36-HOME-DESIGN-ECOSYSTEM/03-DECISIONS.md`).

## 15. Existing Studio

### 15.1 AI Redesign workspace (ARD 04A web, 04B phone)

- Web: `apps/web/src/components/ai-workspace/` (24 files, 6,555 lines). `WorkspacePages.tsx`, `WorkspaceShell.tsx`, `PhotoIntake.tsx`, `DesignCanvas.tsx` (single image stage, zoom 1x to 4x, pan, compare slider; an image viewer, not an editable canvas), `SettingsPanel.tsx` (room type, style, preservation mode, concept count), `GenerateBar`, `StageIndicator`, `ConceptStrip`, `VersionList` (restore, duplicate, delete), `ShareDialog`, `ExportDialog`. Polling and Generate rules in `workspace-model.ts` (framework-free, unit tested). Routes `/studio/ai/workspace` and `/studio/ai/workspace/[projectId]`, scoped theme `[data-tatva-theme="workspace"]` imported in `apps/web/src/app/site/studio/ai/workspace/layout.tsx`.
- Phone: `apps/mobile/src/app/ai/workspace/*`, `src/components/ai-workspace/WorkspaceScreens.tsx` (1,011 lines) with the same parts, four bundled sample rooms (`samples.ts`), a declared "phone twin" of the web `workspace-model.ts`.
- API: `apps/api/src/modules/workspace/workspace.controller.ts` (projects, generations, keep version, styles, room types) plus `rooms/*` versions, sharing and exports in `modules/ai`.
- Not built (flags `built: false` in `packages/contracts/src/feature-flags.ts`): `ai_workspace_references`, `ai_workspace_edits`, `ai_workspace_chat`, `ai_workspace_segmentation`, `ai_workspace_scene`. Tables for them exist (0067).

### 15.2 Wall Studio

- Not an API module: a web front for the redesign routes enabled by `@WebSession()` (22 Nov 2026), named in comments in `apps/api/src/modules/ai/redesign.controller.ts` and `intake.ts`.
- Web `apps/web/src/components/wall-studio/` (13 files, 2,036 lines): intro, start (shared `PhotoIntake`), design words (`WallDesign.tsx`), result polled every 3 s (`WallResult.tsx`), `CompareSlider.tsx`. Routes `/studio/wall`, `/studio/wall/start`, `/studio/wall/design/[setId]`, `/studio/wall/result/[runId]`. Unit test `wall-studio.test.tsx`; no e2e. Real output needs an image key (`TATVA-DOCS/35-WALL-STUDIO/04-BUILD-RECORD.md`).

### 15.3 Design Studio catalogue and AI helpers

- Design Studio (Track C): `apps/api/src/modules/studio` (18 routes: designs, search, facets, preferences), curation under `admin-content`; phone `apps/mobile/src/app/studio/*` (feed, detail, category, search); no web Studio pages.
- AI helpers on web: `apps/web/src/components/ai-helpers/` (hub, room reader, room reading, brief, moodboard in words and colour values only); phone `apps/mobile/src/app/ai/*`.

## 16. Existing Canvas

| Canvas | Where | What it does | What it is not |
|---|---|---|---|
| Phone board editor (B-04) | `apps/mobile/src/components/editor/BoardEditorScreen.tsx` (1,066 lines), `CanvasViewport.tsx`, `BoardCanvas.tsx`, `src/lib/editor/reducer.ts`, `gestures.ts`, `save.ts`, `canvas-store.ts` | Fixed A4 board (landscape or portrait), item and label placements (`packages/contracts/src/canvas.ts`), move, resize, crop, align, distribute, duplicate, undo and redo, debounced save to `PUT /boards/{id}/canvas` with 409 conflict dialog, offline copy, PDF export via `POST /boards/{id}/exports` (J-25), present mode | Not infinite, no layers panel, no shapes or drawing, no comments, no web editor (38 matrix row 46) |
| Room designer (DS-01 to DS-06) | Phone `apps/mobile/src/components/design/*` (`PlanView.tsx`, `IsoView.tsx`, `Inspector.tsx`, `DesignEditor.tsx`); API `modules/design` (17 routes) | 2D room plan on `react-native-svg`, iso view, finishes, findings, layout candidates, assistant chat, share, export, behind `design_canvas` | Uses View responder props for drags (older pattern); no web room designer |
| Plan Studio canvas | `apps/web/src/components/plan-studio/Canvas2D.tsx` (2,383 lines), `Editor.tsx` (2,588), `SimpleWorkspace.tsx`, `canvas/*` layers | Bounded millimetre plan canvas: walls, nodes, openings, rooms, columns, levels, furniture, annotations, dimensions, wet areas, site and plot, Vastu zones; all edits via `applyPlanCommand` in `@tatva/design`; real undo and redo; IndexedDB storage (`project-db.ts`); exports | Not a free whiteboard; browser-only editing (server save only when signed in) |
| Phone plan viewer | `apps/mobile/src/components/plans/PlanView2D.tsx`, `PlanIso.tsx`, `SpatialPanel.tsx` | Read-only pinch and pan over an SVG plan, rooms, checks, estimate, conversation sheet | Not an editor (`src/lib/plans.ts`: "every call here is a GET") |
| AI workspace stage | Section 15.1 | Image viewer with compare | Not an editable canvas |

## 17. AI generation features

| Feature | State | Evidence |
|---|---|---|
| Room photo reading | Built; real with Claude on staging (doc) | `modules/ai/capabilities/room-analysis.ts`, `room_findings` |
| Design brief, moodboard (words and colours) | Built; Claude on staging (doc) | `capabilities/design-brief.ts`, `moodboard.ts` |
| Room redesign, image to image | Built; no image key, so fake in local and "not set up" on staging | `modules/ai/redesign.*`, `packages/ai/src/gemini.ts`, `openai-image.ts` |
| Product-aware redesign | Built (first stage) | `redesign-products.service.ts`, `room_redesign_products` (0062) |
| Versions, before and after, keep, restore | Built | `redesign_versions` (0047, 0067), `redesign-versions.controller.ts` |
| Export with "Made with AI" mark | Built | J-41 `apps/worker/src/jobs/redesign-export.ts`, `exports/redesign-png.ts` |
| Plan brief, interpret, generate, assistant, explain | Built; generator v1 or v2 by `features.plan_generator_v2` | `modules/plans/plan-ai.service.ts`, `plan-interpret.service.ts`, `plan-engine-default.ts` |
| Spatial explain | Built at HEAD (SI-008), switch seeded off | `modules/plans/spatial-explain.service.ts`, seed 061 |
| Pro tools (brief, BOQ draft, client update) | Built | `modules/pro-tools` |
| Mask edit (room_edit) | Port only; J-30 `OPERATION` list omits it; no mask conversion or composite | `apps/worker/src/ai/run.ts` line 50, `fit-request.ts` line 14 |
| Segmentation | Adapter exists; refused by policy; no dispatch | `packages/ai/src/fal.ts`, `registry.ts` |
| Text to image, outpaint, upscale, background removal | Missing | grep finds no code |
| Video, image to video, 3D render | Missing | section 11 |
| Evaluation | Offline evals with the fake adapter in CI (`ai-eval` job), `scripts/ai-eval.mjs`, `apps/api/test/ai/*-eval.test.ts` | `.github/workflows/ci.yml` |

## 18. Design components

- Tokens: `packages/tokens/src/tatva-tokens.json` (1,776 lines, W3C format, header still "PROPOSED, depends on MVP-D-006"); generated `src/generated.ts` for the phone; hand-maintained `css/tatva-tokens.css` (315 lines) for the web, checked against the JSON for primitive colours only (`tokens.test.ts`); scoped `css/tatva-workspace.css` generated, with WCAG contrast tests (`workspace-theme.test.ts`). Palette ivory and bronze (`brand #7D5D2E`), Spectral 500 display, IBM Plex Sans 400 and 500, two shadows, 4 px spacing base. Light only (`tatva-tokens.css` line 8).
- Lint: `scripts/lint-tokens.mjs` forbids raw colours, px lengths and inline styles. On `apps/web/src` it reports 146 problems today, 130 in `apps/web/src/components/plan-studio/spatial-index.module.css`; `apps/mobile/src` is clean.
- Primitive sets (no code shared between web and phone): web `src/components/ui/` (Button, Dialog on native `<dialog>`, Field family, Tabs, Toast, Skeleton, DataTable, Avatar, Status), `states/` (`EmptyState`, `NotAvailable`), `admin/` (`AdminShell`, `PageHeader`); Plan Studio private kit (own `.btn*`, `Modal`, `ContextMenu`, `SimpleMenu`, `UndoToast`; imports `@/components/ui` in 0 of 117 files); AI workspace scoped kit; public shell; marketing site in a separate repo (`/Volumes/Crucial/Tatva/tatva-website`, Vite and Tailwind, own icons). Phone: 38 root components (`Button`, `IconButton`, `TextField`, `Select`, `BottomSheet`, `Dialog`, `Toast`, `Tabs`, `Card`, `ImageGrid`, `ImageViewer`, `EmptyState`, `ErrorState`, `Skeleton`) plus ten feature `*Kit.tsx` files.
- Missing on web: `IconButton`, `Sheet`, `Tooltip` (175 `title=` attributes instead), `Menu`; pressed state (2 `:active` rules).
- Icons: Lucide on both sides, 199 distinct names (112 web, 151 phone, 64 shared), six meanings with two glyphs, no registry; brand marks PNG only (`apps/web/src/components/Wordmark.tsx`, `apps/web/public/brand/`).
- Galleries: phone `src/app/dev/kit.tsx` (1,013 lines, `__DEV__` only), console `/kit` (local and test only).
- Docs: `docs/design-system.md` (last updated 26 Oct 2026) and `TATVA-DOCS/14-MVP-DEFINITION/06-TATVA-DESIGN-SYSTEM.md` (1,099 lines) are current; `TATVA-DOCS/02-DESIGN/*` and `figma/*` carry superseded palette, type, elevation and radius.

## 19. Routing

- Web host routing (`apps/web/src/proxy.ts`, `src/lib/hosts.ts`): picks the surface from the `Host` header using `PUBLIC_HOST` and `ADMIN_HOST`, 404 for unknown hosts, 301 to the canonical lower-case path (share tokens keep their case), rewrites to `/site/...` or `/console/...`, sets the CSP nonce, `X-Frame-Options: DENY`, `X-Robots-Tag` (index only with `PUBLIC_INDEXING=on`), HSTS on staging and production.
- Public host: 46 `page.tsx` plus 5 route handlers: `/`, `/help`, `/sign-in`, `/ideas`, `/ideas/[id]`, `/products/*` (6), `/studio/ai/*` (8), `/studio/wall/*` (4), `/studio/plan/*` (8 including shared, received, review, approve), `/shared/room/[token]`, `/rooms/received/...`, `/professionals/[slug]` and work pages, `/supplier/*` (10), `/suppliers/[slug]`, image proxy, robots, sitemaps.
- Console host: 49 `page.tsx`: login and 2FA, Today, verifications, images, ideas, removal requests, reports, AI runs, people, projects, categories, areas, styles, Studio categories, library, catalogue (10 pages), rate cards, features (read only), suppliers, Vastu rules (read only), spatial calibration (super admin), `/kit` (local and test only). Audit, data requests, staff and settings are CLI only (`(app)/[...section]/page.tsx` comment).
- `src/lib/robots.ts` names paths that do not exist (`/discover`, `/home`, `/pro`, `/messages`, `/saved`, `/account` and others).
- Phone (expo-router, `apps/mobile/src/app`): groups `(tabs)`, `ai`, `design`, `products`, `plans`, `studio`, `onboarding`, `sign-in`, `boards`, `record`, `pro`, `account`, `messages`; `ai` is registered only while `features.ai` is on (`Stack.Protected`); `boards/[id]/canvas` is a full-screen modal. Deep links from push via `routeForLink` in `@tatva/core`. No universal links or app links (`app.config.ts` has no `associatedDomains` or `intentFilters`; `apps/web/well-known-templates/README.md` marks them BLOCKED).
- API routing: section 8.

## 20. Navigation

- Web public: `apps/web/src/components/public/PublicShell.tsx` shows the wordmark PNG and, only when `WEB_MEMBER_SIGNIN=on` and the CSRF cookie exists, one "Design with AI" link. No link to Ideas, Products, Professionals, Plan Studio, Wall Studio, Suppliers or Help from the shell or homepage (`rg` over `src/components/public` and `src/app/site/page.tsx`). Footer links only when `WEBSITE_URL` is set.
- Web console: `apps/web/src/components/admin/nav.ts` groups "Waiting on us", "Records", "Platform", "Ecosystem" with role filters; `AdminShell` 240 px rail and drawer under 1024 px.
- Plan Studio and AI workspace: private top bars (`SimpleTopBar`, `WorkspaceShell`), no shared breadcrumb.
- Phone: floating pill tab bar (`apps/mobile/src/components/TabBar.tsx`, `docs/floating-tab-bar.md` D-TB-01 to 05). Tabs by role: guest Discover, Ideas, Sign in; homeowner Home, Discover, Ideas, Messages, Account; professional Home, Discover, Ideas, Messages, Portfolio. The Ideas tab holds segments Ideas, Products, Boards (D-EC-11). Redirect rules for signed out, consent pending, suspended and deletion pending in `(tabs)/_layout.tsx`.

## 21. Error handling

| Layer | Mechanism | Evidence |
|---|---|---|
| API | One `ApiError`, global `ApiExceptionFilter`, 235 codes, details carry rule names not values, `request_id` | `apps/api/src/common/errors/api-error.ts`, `packages/contracts/src/errors.ts`, `envelope.ts` |
| API reporting | Sentry for 5xx only, scrubbed, no tracing; pino JSON logs with route template | `apps/api/src/instrument.ts`, `common/logging/logger.ts` |
| Worker | `failed` handlers with Sentry on `ai`, `media`, `maintenance`; none on `exports`; AI error kinds mapped to codes | `apps/worker/src/main.ts`, `ai/run.ts` `mapError` lines 169 to 197 |
| Web | 2 `error.tsx` (both under `site/professionals/`), no root `error.tsx` or `global-error.tsx`, no console error boundary, 5 `not-found.tsx`, `NotAvailable` for switched-off features; no Sentry dependency | `apps/web/src/app/**`, `apps/web/package.json` |
| Phone | Root `ErrorBoundary` drawing `CrashScreen`, `ErrorState`, `NotAvailable`, `NotSetUp`, `ForceUpdateScreen`, maintenance and suspended listeners on the API client; Sentry when DSN is set | `apps/mobile/src/app/_layout.tsx`, `src/components/*`, `src/lib/api/index.ts` |

## 22. Deployment configuration

- Railway project `tatva`, environments `staging` and `production`, Singapore region (`docs/deploy.md`). Services: `edge` and `edge-admin` (Caddy 2.10, `infra/railway/Dockerfile.edge`, `Caddyfile`: `/api/*` to `API_UPSTREAM`, else `WEB_UPSTREAM`), `api` and `worker` (`infra/compose/Dockerfile.node`, Node 22.22.0 slim, non-root), `web` (`infra/compose/Dockerfile.web`, Next standalone), `Postgres` (`postgres-ssl:16` with volume), Redis 8.2 template used as Valkey, one `files` bucket. One replica each; worker has no health check and restarts up to 10 times.
- Staging rebuilt 24 Oct 2026 on the Hobby plan, deploys from `main` with "Wait for CI"; production "has no services" (`docs/decision-log.md` D-RW-12, D-RW-14). Doc also records manual `railway up` deploys while GitHub Actions billing is off (`TATVA-DOCS/36-HOME-DESIGN-ECOSYSTEM/29-PROMPT-022-RELEASE.md` section 10). Not verified live.
- `infra/terraform/` holds only provider binaries; the AWS design was retired 15 Oct 2026. `infra/local/up.sh` runs SeaweedFS; `infra/load/` load tests and `sql/ai-cost.sql`.
- CI (`.github/workflows/ci.yml`): gitleaks, actionlint, install, prettier, turbo build, lint and typecheck, SeaweedFS stand-in, tests against Postgres 16 and Valkey 8, OpenAPI drift, AI eval with the fake adapter, Playwright smoke and Plan Studio beginner suite. `images.yml` builds and boots api, worker and web images without pushing. `eas-build.yml` is manual and gated on `EAS_ENABLED`. No deploy workflow.
- Observability: Sentry on api, worker and phone; none on web; no metrics endpoint, no queue dashboard (grep for `bull-board`, `getJobCounts` finds none); API readiness `GET /api/v1/health/ready`; web `/healthz`; worker none. PITR status not recorded; no object storage backup described.
- Runbooks: nine files in `docs/runbooks` (395 lines); none for queues, provider outage, key rotation or storage restore.
- Phone: EAS builds and updates (section 4); `expo-updates` installed with no in-app update check (`rg "Updates\." src` empty).

## 23. Environment variables (names only)

| Service | Names | Source |
|---|---|---|
| api | ADMIN_ORIGINS, ANTHROPIC_API_KEY, APP_ENV, DATABASE_POOL_MAX, DATABASE_URL, DISCOVERY_CURSOR_KEY, FAL_KEY, GEMINI_API_KEY, LOG_LEVEL, MSG91_AUTH_KEY, MSG91_OTP_TEMPLATE_ID, MSG91_STEP_UP_TEMPLATE_ID, OPENAI_API_KEY, OTP_HMAC_KEY, OTP_TEST_CODE, OTP_TEST_NUMBERS, PORT, PUBLIC_ORIGINS, PUBLIC_WEB_URL, RELEASE, SENTRY_DSN, SETTINGS_CACHE_MS, SMS_PROVIDER, STAFF_SECRET_KEY, STAFF_SECRET_KEY_VERSION, TRUST_PROXY_HOPS, VALKEY_URL, VERIFICATION_ENC_KEY, VERIFICATION_ENC_KEY_PREVIOUS, VERIFICATION_ENC_KEY_VERSION, VERIFICATION_HMAC_KEY, WEBSITE_ORIGINS, WEB_FORWARD_SECRET | `apps/api/src/config/env.ts` |
| storage (api and worker) | S3_PROVIDER, S3_REGION, S3_ENDPOINT, S3_PUBLIC_ENDPOINT, S3_FORCE_PATH_STYLE, S3_PRIVATE_BUCKET, S3_MEDIA_BUCKET, S3_ACCESS_KEY_ID, S3_SECRET_ACCESS_KEY | `packages/storage/src/config.ts` |
| deploy only | MIGRATE_DATABASE_URL, TATVA_API_DB_PASSWORD, TATVA_WORKER_DB_PASSWORD, STAGING_FEATURES, SAMPLE_CONTENT | `docs/deploy.md` |
| worker | APP_ENV, DATABASE_URL, DATABASE_URL_AI, ANTHROPIC_API_KEY, GEMINI_API_KEY, OPENAI_API_KEY, FAL_KEY, VALKEY_URL, PUBLIC_WEB_URL, LOG_LEVEL, SENTRY_DSN, RELEASE, MODERATION_PROVIDER, REKOGNITION_REGION, PUSH_PROVIDER, EXPO_ACCESS_TOKEN | `apps/worker/src/env.ts` |
| web (in `.env.example`) | PUBLIC_HOST, ADMIN_HOST, APP_ENV, PUBLIC_INDEXING, API_INTERNAL_URL, IMAGE_ORIGINS, WEB_FORWARD_SECRET, PUBLIC_WEB_URL, WEBSITE_URL, APP_STORE_URL, PLAY_STORE_URL, PLAN_GENERATOR_V2 | `apps/web/.env.example` |
| web (read in code, not in `.env.example`) | PLAN_STUDIO, PLAN_STUDIO_SIMPLE, PLAN_STUDIO_FURNITURE, PLAN_STUDIO_MODEL_PATH, PLAN_VASTU_ENGINE, WEB_MEMBER_SIGNIN, SPATIAL_INDEX, SPATIAL_FINDINGS, SPATIAL_RECOMMENDATIONS, SPATIAL_REPORT, SPATIAL_SIMULATION, SPATIAL_CAPTURE, UPDATE_PLAN_BEHAVIOUR, PLAN_COST_* (perf tests), NODE_ENV; runtime PORT, HOSTNAME | `apps/web/src/lib/web-features.ts` `WEB_FLAG_VARS`, grep |
| edge | PORT, API_UPSTREAM, WEB_UPSTREAM | `infra/railway/Caddyfile` |
| mobile (build time) | APP_ENV, EAS_OWNER, EAS_PROJECT_ID, EXPO_PUBLIC_API_BASE_URL, EXPO_PUBLIC_SENTRY_DSN, EXPO_PUBLIC_PUBLIC_WEB_URL, EXPO_PUBLIC_SITE_URL, EXPO_PUBLIC_SUPPORT_EMAIL, EXPO_PUBLIC_IOS_APP_STORE_ID, GOOGLE_SERVICES_JSON, SENTRY_ORG, SENTRY_PROJECT | `apps/mobile/app.config.ts`, `src/lib/config.ts`, `src/lib/links.ts` |
| scripts | PIXABAY_API_KEY, OPENVERSE_TOKEN (licence dry run), STAGING_HOST constant | `scripts/content/licence-dry-run.mjs`, `scripts/plan-beginner-staging-smoke.mjs` |

Drift: `docs/deploy.md` and `apps/worker/.env.example` name `AI_ANTHROPIC_API_KEY`, `AI_GEMINI_PROJECT`, `AI_GEMINI_LOCATION`, `AI_GEMINI_CREDENTIALS`, which no code reads. Rekognition would need AWS credential names that no file defines. Only `.env.example` files are tracked; `.gitignore` excludes `.env*`; gitleaks runs in CI with `.gitleaks.toml`.

## 24. Conflicts found between sources

| Topic | Conflict | Resolution used here |
|---|---|---|
| Migration count | API audit at `f8cf4ddf` counts 69; master plan says 70 | 70 at HEAD (`0070` is enum only; 136 tables unchanged) |
| Gemini model | Planning survey quotes `gemini-2.5-flash-image`; code default is `gemini-nano-banana-2.1` and seed 055 routes away from the deprecated model | Code wins (`packages/ai/src/gemini.ts`, `seeds/055_ai_engine_routes.sql`) |
| Share links | Doc 38 says share links "probably broken by path lower-casing"; `apps/web/src/proxy.ts` keeps share token case | Not verified live; G-03 checks it |
| Provider keys in api | `docs/deploy.md` says the api never holds a provider key; `feature-flags.service.ts` reads the four keys for presence reporting | Code wins; record in G-26 |
| Design docs | `TATVA-DOCS/02-DESIGN/*` palette, type, elevation, radius versus shipped tokens | Tokens win (D-P1-12 in `docs/design-system.md`) |
