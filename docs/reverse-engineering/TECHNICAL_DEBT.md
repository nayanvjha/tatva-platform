# Technical debt register

Written 24 Nov 2026 for Track G (`docs/00_MASTER_PLAN.md`). Planning only: no code changed. Every row comes from the audits behind `EXISTING_SYSTEM_AUDIT.md` at `main` `f8cf4ddf` (HEAD `2b77fd8a` spot-checked). Risk words: **High** (can lose data, block a launch or fail silently in production), **Medium** (slows work or degrades a feature), **Low** (tidiness). Risk words are judgements, not measurements. The last column names the Track G prompt that fixes the row, from the master plan section 6, or says "not in Track G".

## 1. Architecture and data

| Id | Area | Issue | Evidence path | Risk | Proposed fix | Fixed by |
|---|---|---|---|---|---|---|
| TD-01 | Data model | Three project concepts (home projects, conversation project record, plan and design projects) with no shared asset table | `packages/db/migrations/0040*`, `0041*`, `0048*`, `0065*`; `home_plans`, `design_projects` | High | Extend the 0065 home projects with a polymorphic `project_assets` table and provenance (D-G-04) | G-10 |
| TD-02 | Data model | Drizzle `schema.ts` (3,704 lines) is mirrored by hand for every migration; parity test covers only 0066 and 0067; header names a `schema.test.ts` that does not exist | `packages/db/src/schema.ts`, `packages/db/src/ard-engine-schema.test.ts` | Medium | Add a generic parity test that compares every table and column in `schema.ts` with a migrated database | G-26 |
| TD-03 | Data model | 142 foreign-key columns without a leading index (heuristic); several hot lookups among them (`ai_runs.parent_run_id`, `redesign_versions.run_id`, `workspace_edits.run_id`, `board_items.file_id`) | `packages/db/migrations/*.sql` (audit script) | Medium | Check live `pg_indexes`, then add concurrent indexes for the confirmed hot ones | G-26 |
| TD-04 | Data model | No row-level security; ownership enforced only in query code | `packages/db/src/visibility.ts`, `apps/api/src/modules/plans/plan-access.ts` | Medium | Keep query ownership; add ownership tests for every new G table; consider RLS later | not in Track G (G-26 adds tests for new tables, inference) |
| TD-05 | Numbering | Seed `054` reserved by an unmerged spatial branch; gaps confuse "next free" readers | `packages/db/seeds/055_ai_engine_routes.sql` line 6 | Low | Always take numbers from `TATVA-DOCS/30-DIAGNOSIS-AND-TRACKS/RESERVATIONS.md` | not in Track G (rule 3 of the master plan covers it) |
| TD-06 | Naming | Flag id `collections` means Boards, which will clash with the new collections engine | `packages/contracts/src/feature-flags.ts` line 232 | Medium | Name the new flag distinctly or rename with an alias in the registry; never reuse the id | G-05 |
| TD-07 | API | Several modules share URL prefixes (`plans`, `rooms`, `admin/studio/catalogue`); collisions prevented only by the exact-surface test | `apps/api/test/route-coverage.test.ts` | Low | Document prefix ownership in the module READMEs; keep the test | not in Track G |
| TD-08 | API | Policy constants (`ALL`, `OPS`, `SUPER`, `HOMEOWNER`, `MEMBER`) copied per file in at least 15 controllers | `apps/api/src/modules/*/*.controller.ts` | Low | One shared policy module in `common/access` | G-26 |
| TD-09 | API | OpenAPI covers a subset of routes (no register file for plans, auth, files, me); estimate about two thirds | `packages/contracts/src/openapi/document.ts` | Medium | Add register files for the missing modules and every new G route | G-26 |
| TD-10 | API | Rate limiting fails open when Valkey is down (OTP fails closed) | `apps/api/src/common/rate-limit/rate-limit.service.ts` | Medium | Fail closed for AI and video creation routes as well; alert on Valkey errors | G-26 |
| TD-11 | Realtime | Every long job is polled, with a separate poller per feature (3 s, 5 s, 2 s doubling, 10 s) | `apps/web/src/components/wall-studio/WallResult.tsx`, `ai-workspace/useWorkspaceProject.ts`, `apps/mobile/src/lib/use-polling.ts`, `thread.ts` | Medium | One shared job-status hook per app now; push updates over the collaboration service when it exists | G-12 (shared hook, inference); G-16 (realtime) |

## 2. Worker, AI and media

| Id | Area | Issue | Evidence path | Risk | Proposed fix | Fixed by |
|---|---|---|---|---|---|---|
| TD-12 | Worker | All five queues, PDF rendering, AI runs and push share one Node process, one replica, no health check | `apps/worker/src/main.ts`, `docs/deploy.md` service table | High | Add a worker health endpoint and heartbeat; split heavy queues (exports, video) into their own service when D-G-07 lands | G-26 (health); G-18 (video worker) |
| TD-13 | Worker | `exports` queue has no `failed` handler; a failed second attempt is not sent to Sentry and the row stays `preparing` until the 30 minute sweep | `apps/worker/src/main.ts` line 583 onward | High | Add a `failed` handler that reports and marks the row failed | G-26 |
| TD-14 | Worker | No dead-letter queue and no failed-job counts except for push | `apps/worker/src/main.ts`, `jobs/push.ts` | High | Failed-set retention per queue, counts exposed to staff, alert on growth | G-25 (view), G-26 (alerts) |
| TD-15 | Worker | `maintenance` queue concurrency 1 carries catalogue ingest (J-40) and library import (J-36) as well as every purge and sweep | `apps/worker/src/main.ts` lines 123 to 420 | Medium | Move ingestion to its own queue | G-26 |
| TD-16 | Worker | J-23 feed refresh interval read once at boot | `apps/worker/src/main.ts` line 170 | Low | Re-read the setting on a schedule | G-26 |
| TD-17 | AI | J-30 has `attempts: 1`; a worker crash leaves a run `running` until the reaper ends it after 15 minutes | `apps/worker/src/ai/run.ts`, `ai/reaper.ts` | Medium | Shorter heartbeat-based staleness for image and video runs | G-11 (image), G-18 (video) |
| TD-18 | AI | `room_edit` (mask edit) not dispatched by J-30; no mask conversion; composite step referenced but absent; `workspace_edits.mask_file_id` unused | `apps/worker/src/ai/run.ts` line 50, `fit-request.ts` line 14, `packages/contracts/src/ai.ts` line 483 | High | Build mask conversion, dispatch and composite | G-11 |
| TD-19 | AI | Segmentation adapter (fal) trains on inputs, so the registry refuses it for every member photo; no dispatch; mask storage not built | `packages/ai/src/fal.ts`, `registry.ts` | High (feature cannot work) | Choose a non-training segmentation provider or host a model; add dispatch | G-11 |
| TD-20 | AI | No text-to-image, outpaint or upscale path; port requires a base image | `packages/contracts/src/ai.ts` `ImageEditRequest` | Medium | Extend the port with operations and features flags per adapter | G-11 |
| TD-21 | AI | Every real adapter is unverified against a live key; model ids and field names could be wrong | `packages/ai/src/gemini.ts` line 30, `openai-image.ts` line 29, `fal.ts` header | High | First live staging run with a recorded result per adapter before any member sees it | G-11 (gated on D-EC-03) |
| TD-22 | AI | Run cost is an adapter estimate at a hard-coded 95.71 INR per USD in four files; no reconciliation with invoices; a price change needs a deploy | `packages/ai/src/anthropic.ts`, `gemini.ts`, `openai-image.ts`, `fal.ts` | High once credits exist | Price tables and exchange rate in settings; monthly reconciliation query; credits priced from settings | G-24 |
| TD-23 | AI | `data_left_india` is true for every real run (`region: 'global'`); privacy notice and counsel review pending (D-RW-01) | `packages/ai/src/registry.ts` `dataLeavesIndia` | High for production | Keep the label; counsel sign-off before production; record per run | not in Track G (founder and counsel); G-28 lists it |
| TD-24 | AI | Signed input links last 5 minutes while an image call may run 180 s and Anthropic fetches URLs itself | `apps/worker/src/ai/run.ts` line 514, `packages/storage/src/storage.ts` `READ_TTL_S` | Medium | Sign per call with a TTL longer than the call timeout, or send bytes | G-11 |
| TD-25 | AI | Key expiry: the Anthropic staging key expires 20 Dec 2026; no rotation runbook; OpenAI 403 maps silently to `NO_ADAPTER` | `TATVA-DOCS/36-HOME-DESIGN-ECOSYSTEM/01-RUN-ORDER.md` row 009a, `docs/deploy.md`, `apps/worker/src/ai/run.ts` `mapError` | High | Key rotation runbook, expiry reminder, staff-visible provider health | G-25 (provider page), G-26 (runbook) |
| TD-26 | Media | No video type anywhere: storage variants, sniffing and purposes are images only | `packages/storage/src/derivatives.ts`, `sniff.ts` | High for the brief | Add video purposes, sniffing, transcoding and variants | G-18 |
| TD-27 | Media | No antivirus; `scan_status` means sniff and re-encode only; PDFs refused at J-12 | `apps/worker/src/media/process-file.ts`, `packages/storage/src/sniff.ts` | Medium (PDF plan input will need a safe path) | Safe PDF handling for plan input (rasterise in the worker, size caps) | G-21 |
| TD-28 | Media | Rekognition moderation path has no credential variables | `apps/worker/src/media/moderation.ts` | Low (staff review is the default) | Remove or define the variables when chosen | not in Track G |
| TD-29 | Storage | One Railway bucket serves both private and media roles; no object versioning or backup described | `docs/deploy.md` variables table | High for production | Separate buckets in production; backup or versioning policy | G-28 (production checklist) |

## 3. Web

| Id | Area | Issue | Evidence path | Risk | Proposed fix | Fixed by |
|---|---|---|---|---|---|---|
| TD-30 | Web front door | Homepage is one sentence, unchanged since 1 Oct 2026; no navigation to any feature | `apps/web/src/app/site/page.tsx`, `src/components/public/PublicShell.tsx` | High | Navigation and an editorial home | G-03, G-04 |
| TD-31 | Web errors | No root `error.tsx`, no `global-error.tsx`, no console error boundary, no Sentry on the web | `apps/web/src/app/**`, `apps/web/package.json` | High | Error boundaries per segment and web Sentry | G-03 |
| TD-32 | Web images | 0 `next/image`, 33 plain `<img>`, no `images` config | `apps/web/next.config.ts`, grep | Medium | One image component with sizes, ratios and lazy loading | G-03 |
| TD-33 | Web rendering | Every page is dynamic because the root layout reads `headers()`; no static generation | `apps/web/src/app/layout.tsx` | Medium (marketing pages) | Static or cached rendering for marketing routes with a nonce strategy that allows it | G-04 |
| TD-34 | Web SEO | `robots.ts` names routes that do not exist (`/discover`, `/home`, `/saved`, `/account`) | `apps/web/src/lib/robots.ts` | Low | Align robots with real routes | G-04 |
| TD-35 | Web size | Very large files: `Editor.tsx` 2,588, `Canvas2D.tsx` 2,383, `View3D.tsx` 1,317, `BriefWizard.tsx` 1,314, `Inspector.tsx` 1,308 lines | `apps/web/src/components/plan-studio/` | Medium | Split when touched; do not refactor for its own sake | G-22 (when it touches them) |
| TD-36 | Web duplication | Two `ShareDialog.tsx` and two `ExportDialog.tsx`; three `pages.tsx` bodies; three gate helpers that all mean `WEB_MEMBER_SIGNIN === 'on'` | `apps/web/src/components/{plan-studio,ai-workspace,ai-helpers,wall-studio,supplier}` | Low | One share dialog, one export dialog, one gate helper | G-01 (primitives), G-15 (export and share) |
| TD-37 | Web i18n | 14 copy-deck files with per-feature `t()` helpers rather than one layer | `apps/web/src/components/**/copy.ts` | Low | One copy layer when Hindi is planned | not in Track G |
| TD-38 | Web leftovers | `/console/kit` shipped in the production bundle; `WallStart.tsx` re-export shim; `PLAN_VASTU_ENGINE` flag due for removal; localStorage copies kept after IndexedDB migration | `apps/web/src/app/console/(app)/kit/page.tsx`, `wall-studio/WallStart.tsx`, `vastu-engine.ts`, `store.ts` | Low | Remove after their stated release | G-26 |
| TD-39 | Web env | Twelve flag variables read in code are absent from `.env.example` | `apps/web/src/lib/web-features.ts` `WEB_FLAG_VARS`, `apps/web/.env.example` | Low | Add them to `.env.example` | G-26 |
| TD-40 | Web tests | Playwright runs only against a stub API; no e2e for Wall Studio, AI hub, supplier area, products, ideas or `/shared/room` | `apps/web/playwright.config.ts`, `e2e/stub-api.ts` | Medium | Journey tests against a real API and database | G-27 |
| TD-41 | Web tests | 14 or more Plan Studio Playwright projects run serially; config is long | `apps/web/playwright.config.ts` | Low | Group projects | not in Track G |
| TD-42 | Dependencies | jsdom 20.0.3 in the lockfile; zod 3 and 4 both present | `pnpm-lock.yaml` lines 5528, 7774, 7777 | Low | Upgrade jsdom; find the zod 3 consumer | G-26 |

## 4. Design system

| Id | Area | Issue | Evidence path | Risk | Proposed fix | Fixed by |
|---|---|---|---|---|---|---|
| TD-43 | Primitives | Five parallel primitive sets (console `ui/`, public shell, Plan Studio private kit, AI workspace kit, marketing site) and ten phone feature kits; Plan Studio imports `@/components/ui` in 0 of 117 files | `apps/web/src/components/ui/`, `plan-studio/studio.module.css`, `apps/mobile/src/components/*/*Kit.tsx` | High | One primitive set per platform from one spec; migrate feature kits | G-01 |
| TD-44 | Primitives | Web lacks `IconButton`, `Sheet`, `Tooltip` (175 `title=` attributes) and `Menu`; pressed state almost absent (2 `:active` rules) | `apps/web/src/components/ui/`, CSS grep | Medium | Add the missing primitives and states | G-01 |
| TD-45 | Tokens | 146 token lint problems on the web, 130 in one file | `apps/web/src/components/plan-studio/spatial-index.module.css` | Medium | Rewrite on `--tv-*` tokens | G-01 |
| TD-46 | Tokens | `tatva-tokens.css` is hand-maintained; only primitive colours are checked against the JSON | `packages/tokens/css/tatva-tokens.css`, `packages/tokens/src/tokens.test.ts` | Medium | Generate the CSS or test every value | G-01 |
| TD-47 | Tokens | No contrast test for the default palette; JSON header still "PROPOSED" | `packages/tokens/src/tatva-tokens.json` header, `workspace-theme.test.ts` (workspace only) | Low | Contrast test for default pairs; record MVP-D-006 | G-01 |
| TD-48 | Tokens | No column grid token, no image ratio tokens, display tops out at 40 px | `packages/tokens/src/tatva-tokens.json` `layout.*`, `type.desktop` | Medium (editorial site) | Add grid, ratio and display-xl tokens | G-01 |
| TD-49 | Tokens | Light only; no dark tokens | `packages/tokens/css/tatva-tokens.css` line 8 | Low | Dark tokens shipped off (D-G-09) | G-01 |
| TD-50 | Fonts | No Devanagari font in either app; `:lang(hi)` block loads nothing | `packages/tokens/css/tatva-tokens.css` lines 307 to 310 | Low | Ship Noto Sans Devanagari (already licensed for PDFs) | G-01 (inference) |
| TD-51 | Icons | 199 Lucide names chosen file by file, six meanings with two glyphs, no registry; web sizes drift to 16 px | `apps/web/src/**`, `apps/mobile/src/**` lucide imports | Medium | Icon registry per app, collapse duplicates | G-02 |
| TD-52 | Brand | Wordmark and symbol exist only as PNG; website icons never ported | `apps/web/src/components/Wordmark.tsx`, `apps/web/public/brand/` | Medium | SVG marks and a small proprietary icon set | G-02 |
| TD-53 | Design docs | `TATVA-DOCS/02-DESIGN/*` and `figma/*` carry superseded palette, type, elevation and radius without a superseded header; `docs/design-system.md` predates the workspace theme and SI panels | `docs/design-system.md` (26 Oct 2026) | Low | Mark superseded; update the system doc | G-01 |

## 5. Phone

| Id | Area | Issue | Evidence path | Risk | Proposed fix | Fixed by |
|---|---|---|---|---|---|---|
| TD-54 | Images | RN `Image` only, no `expo-image`; private images refetched per mount | `apps/mobile/src/components/ai/PrivateImage.tsx` | Medium | Adopt `expo-image` with cache keys for collections and canvas | G-08 (inference) |
| TD-55 | Gestures | No Reanimated; gestures run with `runOnJS(true)` on the JS thread | `apps/mobile/src/components/ai-workspace/DesignCanvas.tsx` header, `src/lib/editor/gestures.ts` | Medium (large canvases) | Spike Reanimated for the phone canvas | G-17 |
| TD-56 | Room designer | `PlanView.tsx` uses View responder props for drags (older than the gesture-handler editor) | `apps/mobile/src/components/design/PlanView.tsx` lines 148 to 190 | Low | Move to gesture handler when touched | not in Track G |
| TD-57 | Duplication | `workspace-model.ts` and `photo-intake.ts` duplicated between web and phone; 25 copy files; sample photos copied byte for byte | `apps/mobile/src/components/ai-workspace/workspace-model.ts`, `src/lib/photo-intake.ts` | Medium | Move framework-free models into `@tatva/core` | G-12 |
| TD-58 | Flags | Legacy `useAppFlags` coexists with registry `useFeatures`, mapped in `boards.ts` | `apps/mobile/src/lib/boards.ts` lines 433 to 475 | Low | Remove the legacy path | G-26 |
| TD-59 | Build config | `android-internal` EAS profile sets production `APP_ENV` against the staging API and inlines values other profiles take from EAS; TestFlight key path is an absolute path on one machine | `apps/mobile/eas.json` | Medium | Profiles read EAS environments; document the key location outside the repo | G-28 |
| TD-60 | Release | No in-app OTA check; Sentry, FCM and store id need EAS variables none of which are committed; no app links | `apps/mobile/app.config.ts`, `src/lib/version.ts` | Medium | Release checklist items | G-28 |
| TD-61 | Leftovers | `dev/kit.tsx` (1,013 lines) and `*Kit.tsx` galleries in the release bundle; stale comment in `theme/workspace.ts` | `apps/mobile/src/app/dev/kit.tsx`, `src/theme/workspace.ts` | Low | Exclude from release builds; fix the comment | G-26 |
| TD-62 | Tests | Maestro flows syntax-checked but never run; no device E2E in CI by house rule | `apps/mobile/.maestro`, D-P9-30 | Medium | Scripted founder phone walks per prompt; journey test on web and API | G-27 |

## 6. Operations and documentation

| Id | Area | Issue | Evidence path | Risk | Proposed fix | Fixed by |
|---|---|---|---|---|---|---|
| TD-63 | Deploy | Production has no services; staging is the only environment; Terraform retired | `docs/deploy.md`, D-RW-14, `infra/terraform/` | High for launch | Production checklist; founder go-ahead | G-28 |
| TD-64 | Deploy | Single Postgres and single Redis, one replica each, no `maxmemory`, Redis persistence not stated, PITR status not recorded | `docs/deploy.md` | High | Record PITR, set Redis policy, restore drill | G-26 (record and drill), G-28 |
| TD-65 | Observability | No metrics, no queue visibility, no worker health check, web has no Sentry | grep for `prom-client`, `bull-board`, `getJobCounts`; `apps/web/package.json` | High | Health, counts, alerts, web Sentry | G-03 (web Sentry), G-25, G-26 |
| TD-66 | Runbooks | Nine runbooks, none for queues, provider outage, key rotation or storage restore | `docs/runbooks/` | Medium | Add the four runbooks | G-26 |
| TD-67 | Env docs | `docs/deploy.md` and `apps/worker/.env.example` name `AI_ANTHROPIC_API_KEY` and three `AI_GEMINI_*` variables that no code reads; deploy.md says the api holds no provider key, but `feature-flags.service.ts` reads all four | `docs/deploy.md`, `apps/worker/.env.example`, `apps/api/src/modules/settings/feature-flags.service.ts` | Medium | Correct both documents | G-26 |
| TD-68 | Hard-coded hosts | Staging edge host hard-coded in two scripts and the library-pilot guard; worker `PUBLIC_WEB_URL` defaults to an undecided domain | `scripts/plan-beginner-staging-smoke.mjs`, `scripts/staging-act.mjs`, `apps/worker/src/env.ts` | Low | Read from one config; decide the domain (D-RW-10) | G-28 |
| TD-69 | CI | GitHub Actions billing is off by the founder's choice, so CI-only checks run locally before a manual deploy | `TATVA-DOCS/36-HOME-DESIGN-ECOSYSTEM/29-PROMPT-022-RELEASE.md` section 10 | High | Founder decision; until then a written local check list per prompt | not in Track G (founder); G-26 writes the list |
| TD-70 | Local env | Local SeaweedFS is broken, so storage-bound API suites and the full turbo check cannot run locally | `TATVA-DOCS/36-HOME-DESIGN-ECOSYSTEM/29-PROMPT-022-RELEASE.md` section 2; master plan rule 10 | High | Repair `infra/local/up.sh` or pin a working SeaweedFS version | G-26 |
| TD-71 | Plans | Stale status headers in earlier plan indexes (32 DS index, 29 AI index, 37 audit row 1) | `TATVA-DOCS/32-AI-DESIGN-STUDIO/IMPLEMENTATION-PROMPTS/00-MASTER-INDEX.md` and others | Low | Mark superseded where Track G takes over | G-28 (26 Nov 2026: header added to the 32 DS index; the 29 AI index and 37 audit row still to mark) |
| TD-72 | Phone checks | No founder phone walk recorded for any Part since 2 Nov 2026 | `TATVA-DOCS/31-STUDIO-EVIDENCE-AND-EXECUTION/06-EXECUTION-PLAN.md` | High | Walk steps in every G prompt report; G-27 scripted staging run | G-27 |

## 7. Count by fixing prompt

| Prompt | Rows |
|---|---|
| G-01 | TD-36 (part), TD-43 to TD-50, TD-53 |
| G-02 | TD-51, TD-52 |
| G-03 | TD-30, TD-31, TD-32, TD-65 (web Sentry) |
| G-04 | TD-30, TD-33, TD-34 |
| G-05 | TD-06 |
| G-08 | TD-54 (inference) |
| G-10 | TD-01 |
| G-11 | TD-17, TD-18 to TD-21, TD-24 |
| G-12 | TD-11 (shared hook, inference), TD-57 |
| G-15 | TD-36 (part) |
| G-16 | TD-11 |
| G-17 | TD-55 |
| G-18 | TD-12 (video worker), TD-17, TD-26 |
| G-21 | TD-27 |
| G-22 | TD-35 |
| G-24 | TD-22 |
| G-25 | TD-14, TD-25, TD-65 |
| G-26 | TD-02, TD-03, TD-08, TD-09, TD-10, TD-12, TD-13 to TD-16, TD-25, TD-38, TD-39, TD-42, TD-58, TD-61, TD-64 to TD-67, TD-69 (list), TD-70 |
| G-27 | TD-40, TD-62, TD-72 |
| G-28 | TD-23 (listed), TD-29, TD-59, TD-60, TD-63, TD-64, TD-68, TD-71 |
| not in Track G | TD-04, TD-05, TD-07, TD-23 (counsel), TD-28, TD-37, TD-41, TD-56, TD-69 (founder) |
