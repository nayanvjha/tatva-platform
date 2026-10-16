# Phase 6 (P6 Portfolio): implementation record

Plan: `TATVA-DOCS/17-BUILD-ROADMAP/phases/P6-PLAN.md` (15 Oct 2026) as amended by `P6-PLAN-ADDENDUM.md` (16 Oct 2026, Railway and staff review; the addendum wins where they disagree). Build prompts: `phases/PART-1-PROMPTS.md`, phases 1.0 to 1.8. Specification: SRS §13 portfolio, `07-TATVA-MVP-DATABASE.md` §3.6.2 and §3.6.3, `08-TATVA-MVP-API.md` §2.8, `10-TATVA-MVP-SECURITY.md`, `11` NTF-14 and NTF-15, `13` analytics. Status key as in the P1 record.

## Scope

A professional's portfolio end to end:

- **Professional:** creates a first project during onboarding (P-05), manages all projects (P-13), builds and edits one project (P-14), and publishes, hides, shows and deletes them.
- **Staff:** approve or remove every portfolio photo on the console's Image review page (D-RW-04), with the project it belongs to (D-P6-26).
- **Railway:** one private bucket, no CDN (D-RW-03). Nothing is copied anywhere on publish; the API decides visibility at read time with one shared rule (D-P6-19), and P8 hands out signed links for visible images. P6 serves owners only.
- **Done means:** it runs on staging and on an iPhone (simulator now, TestFlight once Apple is active), with tests for every rule and every designed state.

| Part 1 phase | What | Status |
|---|---|---|
| 1.0 | Plan refresh and design extraction (no code) | IMPLEMENTED (`P6-PLAN-ADDENDUM.md`, `.p6-design-frames.txt`) |
| 1.1 | Data and contracts (T01 to T04, T06) | IMPLEMENTED (this record) |
| 1.2 | Owner API (T05, T07 to T15) | IMPLEMENTED (this record) |
| 1.3 | Worker, moderation and staff review (T17b, T17c, T18 to T21) | PLANNED |
| 1.4 | Kit components (T22, T23) | PLANNED |
| 1.5 | App data layer and upload queue (T24 to T26) | PLANNED |
| 1.6 | Screens P-05 and P-13 (T27, T28) | PLANNED |
| 1.7 | Screen P-14, then P-07, P-12 and the deep link (T29 to T32) | PLANNED |
| 1.8 | End to end on staging and the phone, records (T33 to T35) | PLANNED |

## Phase 1.1 (16 October 2026): data and contracts

| Item | Status | Where |
|---|---|---|
| Migration 0007 (batch M4 rest): enums `room_type`, `portfolio_status`, `image_pair_role`; `portfolio_projects` and `portfolio_images` with every 07 column, CHECK and index, plus `portfolio_purge_idx` and `portfolio_images_crop_ck`; cover foreign key added after both tables (ON DELETE SET NULL); `updated_at` triggers; grants to `tatva_app`, `tatva_admin`, `tatva_worker`. No `files.visibility` use | IMPLEMENTED | `packages/db/migrations/0007_portfolio.sql` (D-P6-01) |
| Drizzle mirror `roomType`, `portfolioStatus`, `imagePairRole`, `portfolioProjects`, `portfolioImages`; `M4_PORTFOLIO_TABLES` in `ALL_TABLES` | IMPLEMENTED | `packages/db/src/schema.ts` |
| Seed `features.portfolio` `{"pairing":false}` (`limits.portfolio` and `limits.professional` were seeded in 001) | IMPLEMENTED | `packages/db/seeds/004_p6_settings.sql` (D-P6-03) |
| Settings entries `portfolioLimits` and `portfolioFeatures` (`professionalLimits` already existed) | IMPLEMENTED | `apps/api/src/modules/settings/keys.ts` (D-P6-43) |
| Contracts: `portfolio.ts` (every P6-PLAN §5 shape, plus `ImageStage` and `file_state.stage`, D-P6-21), `CATEGORY_NOT_HELD` (422), typed `ProfessionalSelf.projects` and `own_projects`, server event props for the five portfolio events, version 0.14.0 (0.13.0 was taken by the console alignment) with a changelog entry | IMPLEMENTED | `packages/contracts/src/{portfolio,errors,events,professionals,index}.ts`, `CHANGELOG.md` (D-P6-06, D-P6-15, D-P6-42) |
| OpenAPI: the nine owner operations and their components; document regenerated | IMPLEMENTED | `packages/contracts/src/openapi/{portfolio,document}.ts`, `openapi/tatva-api.generated.json` (D-P6-14) |
| Pure rules: `evaluatePublish` (all five reasons together), `imageStage`, `imageReady`, `ownerPublicReason` (moved from `professionals.service.ts`, which now calls it), `projectPublicReason`, `projectPublic`, `imagePublic`, `effectiveCover`, `STAGES_COUNTED_FOR_ONBOARDING`, `STAGES_WITH_OWNER_LINKS` | IMPLEMENTED | `apps/api/src/modules/portfolio/rules.ts` (D-P6-41) |
| The same visibility rule as SQL text: `ownerPublicSql`, `projectPublicSql`, `readyImageSql`, `imagePublicSql` (aliases checked), exported from `@tatva/db` for the worker and P8 | IMPLEMENTED | `packages/db/src/visibility.ts` (D-P6-19) |
| "Ready image" = clean, metadata removed, `approved`, file not deleted, image not hidden by moderation. Pending staff review is not ready | IMPLEMENTED | `rules.ts`, `visibility.ts` |

### Tests added in 1.1

| Layer | Tests | Where |
|---|---|---|
| Database | Version 0007 applied once; table list (drift test over `ALL_TABLES`); seed count and `features.portfolio` value; constraint test: title 3 to 80, publish needs rights and `published_at`, deleted and removed-by-Tatva cannot be published, services at most 20, description at most 600, year from 1980, one file once per project, pair fields together, caption at most 300, crop an object, file in use cannot be deleted, cover set null when its image goes, images cascade with the project | `packages/db/src/migrator.test.ts` |
| Contracts | 10: error statuses, crop bounds, strict create and update, image inputs, stage enum, list, detail and self view, public reasons a superset of the owner reasons, five server events with no free text (every prop refuses a text value), nine OpenAPI operations with tag and security | `packages/contracts/src/portfolio.test.ts`, `contracts.test.ts` |
| Rules (UT-05) | 17: every stage, ready rule, stage sets, each publish reason alone and all together, no image against not ready, title length in characters, owner reasons in order, project and image visibility, effective cover | `apps/api/src/modules/portfolio/rules.test.ts` |
| TypeScript and SQL parity | 4: 36 owners (user status by verification by category shape), every project status with removed and deleted where the database allows, 96 file and image combinations on a public and a non-public project; both forms agree on every row; alias guard. A mutation check (dropping the metadata condition from the SQL) fails the test | `apps/api/test/portfolio-visibility.test.ts` |
| Settings | 9: every `SETTING` key parses as seeded; portfolio limits, pairing off, onboarding minimum | `apps/api/test/settings-keys.test.ts` |

`pnpm check` green (format, lint, typecheck, every test). The mobile Jest suite timed out once under the full parallel run and passed on its own and on the rerun; nothing in 1.1 touches the app.

### Review of the interrupted session's work

The phase was started by an earlier session that stopped before committing. Its migration, Drizzle mirror, seed, `visibility.ts`, contracts, OpenAPI registration and tests were checked against P6-PLAN §4 and §5 and the addendum and kept. Fixed: the constraint test called `temp.unsafe` (now `temp.sql.unsafe`); the two settings schemas were strict and now keep unknown keys like `limits.professional`. Added: `rules.ts` and its tests, the parity test, the settings entries and test, the changelog entry, the decision rows and this record.

### Decisions

D-P6-01 to D-P6-18 as P6-PLAN proposed them, amended by the addendum (D-P6-04, -05, -10, -12, -16, -17 amended; D-P6-08 withdrawn); D-P6-19 to D-P6-33 record P6-N1 to P6-N15; D-P6-34 to D-P6-40 record P6-Q2, P6-Q3, P6-Q6, P6-Q7, P6-Q8, MVP-D-082 and MVP-D-032; D-P6-41 to D-P6-43 are this phase's own. Every open decision is built with its default and marked REVIEW for the founder.

### For phase 1.2

- `ProfessionalSelf.projects` and `own_projects` are typed but still `[]`; the owner API fills them and replaces the `portfolio_images` placeholder in `refreshMissing` with D-P6-09.
- Use `ownerPublicReason`, `projectPublicReason`, `imageStage`, `effectiveCover` and `evaluatePublish` from `rules.ts`; do not restate the rules in the service.
- Owner links per `STAGES_WITH_OWNER_LINKS`; publish has no J-13 effect; a crop change enqueues `crop-render` after commit (job built in 1.3).
- `SERVER_EVENT_PROPS` and `SERVER_EVENT_ENTITY` are ready for the `ServerEventsService` (T05).

## Phase 1.2 (16 October 2026): owner API

| Item | Status | Where |
|---|---|---|
| T05 `ServerEventsService`: one `analytics_events` row in the business transaction (`source = server`, `actor_type = user`, `forward_state = pending`, schema version 1, `entity_id` from `SERVER_EVENT_ENTITY`); props parsed with the strict contracts schema; an unknown name or an extra prop throws and rolls the change back | IMPLEMENTED | `apps/api/src/common/analytics/server-events.service.ts`, registered in `CommonModule` (D-P6-06) |
| Module `PortfolioModule`, controller `professionals/me/portfolio-projects` with the nine routes, `portfolio.service.ts` (projects), `images.service.ts` (photos); reads allow active, suspended and deletion pending, writes need active, role professional; malformed ids are 404 | IMPLEMENTED | `apps/api/src/modules/portfolio/` |
| Read model `PortfolioViews`: cards (`PortfolioProjectOwn`), detail (`PortfolioProjectDetail` with `publishable` and every `unmet_reasons`), one image, `firstProjectState`. Every rule comes from `rules.ts` (`imageStage`, `evaluatePublish`, `projectPublicReason`, `effectiveCover`, `STAGES_WITH_OWNER_LINKS`); none is restated | IMPLEMENTED | `portfolio-views.ts`, provided by `ProfessionalsModule` (D-P6-50) |
| T07 GET list (`sort_order DESC, id DESC`) and detail with fresh 5-minute owner links: `thumb_url` and `display_url` for stages `waiting_for_review`, `held` and `ready` (addendum B3, P6-N14); the card's `cover_image_url` is the thumb of the effective cover (ready photos only) | IMPLEMENTED | D-P6-04, D-P6-32 |
| T08 POST project: Idempotency-Key (scope `POST /professionals/me/portfolio-projects`), category defaults to the primary, `CATEGORY_NOT_HELD`, `CATEGORY_INACTIVE`, `SERVICE_NOT_IN_CATEGORY`, inactive locality and future year (400, D-P6-47), audit `portfolio.project_create` (field names only), event `portfolio_created` with `source_screen_id` from `X-Tatva-Screen-Id` | IMPLEMENTED | D-P6-15 |
| T09 and T10 PATCH in the order of P6-PLAN "PATCH rules" 1 to 10: lock, `PROJECT_HELD`, removed by Tatva (422 `[MODERATION_HIDDEN]` or 409), SRS §13.2 transitions, `PUBLISHING_SUSPENDED`, field checks, cover (ready photo of this project), rights withdrawal only with a move to draft or hidden, `evaluatePublish` with every reason at once, `published_at` set once, `last_portfolio_published_at` only when the owner is public, audits, events, completeness. Nothing is copied or enqueued on a status change (D-P6-19) | IMPLEMENTED | D-P6-37, D-P6-45, D-P6-53 |
| T11 DELETE project (soft delete, `status = draft`, 204 then 404), audit and `portfolio_deleted`; `GET /me/deletion-preview` counts published, non-deleted projects; no work on deletion request (no public copies exist) | IMPLEMENTED | `deletion.service.ts` |
| T12 POST image: project lock then file `FOR SHARE`, publishing suspended 403, own completed portfolio file not blocked, removed or deleted (pending is accepted), `already_attached` and `attached_elsewhere` 409, 20 per project `LIMIT_REACHED`, pairing refused, first photo becomes the stored cover, NTF-14 for an already flagged file (dedupe `ntf14:{image_id}`), `portfolio_image_added`, completeness; `DELETE /files/{id}` answers 409 `FILE_IN_USE` `used_as: portfolio` | IMPLEMENTED | D-P6-38, D-P6-48, D-P6-49 |
| T13 DELETE image: last ready photo of a published project refused without `then_status`; `then_status` applied with the transition rules; image row deleted before the file is marked deleted; cover moves to the next ready photo; audit `portfolio.image_delete`; `portfolio_hidden` on a move to hidden | IMPLEMENTED | D-P6-52 |
| T14 PATCH order (every photo once, else 409 `ORDER_MISMATCH`, order unchanged); PATCH caption and crop (bounds from the contract); a crop change enqueues `crop-render` after commit | IMPLEMENTED | D-P6-44 |
| Crop render producer: `CROP_RENDER_JOB`, `CropRenderData`, `cropVersion()`, `cropRenderJobId()` | IMPLEMENTED (consumer in 1.3) | `packages/storage/src/jobs.ts` |
| NTF-14 copy shared by API and worker | IMPLEMENTED | `packages/core/src/notifications.ts` (D-P6-49) |
| `GET /professionals/me`: `own_projects` and `projects` filled; `profile_missing_items` drops `portfolio_images` at `limits.professional.min_onboarding_images` (3) ready photos across non-deleted projects. **Photos waiting for staff review do not count**, nor held, removed or blocked photos, nor photos of deleted projects. Under staff review (D-RW-04) the item therefore stays missing until ops approve three photos | IMPLEMENTED | `professionals.service.ts`, `readyPortfolioImageCountSql()` in `packages/db/src/visibility.ts` (D-P6-09, D-P6-51) |
| T15 access suite and the route surface | IMPLEMENTED | `apps/api/test/portfolio-access.e2e.test.ts`, `route-coverage.test.ts` |

### Tests added in 1.2

| Suite | Tests | What |
|---|---|---|
| `src/common/analytics/server-events.test.ts` | 3 | Row shape and entity id; unknown name refused; extra prop, free text and missing prop refused |
| `test/portfolio.e2e.test.ts` (Valkey 9) | 12 | Create and replay by key, key reuse, key missing, one event with the screen id, audit without text; category, services, locality, year checks; list order and counts and a fetchable cover link; 404 for another owner, deleted, malformed and no profile; every field and audit redaction, held project editable; cover rules; rights withdrawal; every `CANNOT_PUBLISH` reason together, refused publish saves nothing, unverified `public: false`, re-show keeps `published_at`, event and audit sequence; transitions refused, removed by Tatva, `PUBLISHING_SUSPENDED`; verified owner public with the recency stamp; delete then 404 and the deletion preview; completeness at three ready photos only |
| `test/portfolio-images.e2e.test.ts` (Valkey 0) | 10 | Real presigned uploads: pending photo accepted, first photo is the cover, replay, signed links after processing; every `FILE_NOT_READY` case; one file once, 20 per project, pairing refused; one NTF-14 for a flagged file, publishing suspended; `FILE_IN_USE`; last ready photo rule with and without `then_status`, file marked deleted, events and audits; cover moves, held project; order and `ORDER_MISMATCH`; caption, crop bounds, pairing, crop render jobs on change, clear and attach |
| `test/portfolio-access.e2e.test.ts` (Valkey 1) | 5 | Nine routes for another owner (404, nothing changed), an image under another project (404), homeowner (403 `ROLE_REQUIRED`), signed out (401), suspended and deletion pending (reads 200, writes 403); a stranger cannot read a portfolio photo through `GET /files/{id}` |
| `packages/storage/src/jobs.test.ts` | 2 | Crop version stable across key order; job ids without a colon |
| `packages/core/src/core.test.ts` | 1 | NTF-14 copy and dedupe key |

Shared helpers: `apps/api/test/uploads.ts` (presigned upload, complete, and the J-12 end state, moved out of `files.e2e.test.ts`) and `apps/api/test/portfolio.ts` (professional, project, photo, published project).

`pnpm check` green: API 215 tests in 28 files, mobile 330, web 97, worker 15, db 19, contracts 17, core 5, storage 4, tokens 4. One earlier full run had an unhandled ioredis "Connection is closed" rejection reported during `route-coverage.test.ts` with every test passing; it did not recur in two further full runs of the API suite. It looks like a connection closed while still opening at harness shutdown; noted for 1.3, no app code changed for it.

### Decisions

D-P6-44 to D-P6-54 (crop render producer, owner transitions, pairing switch, field errors, file checks and locks, NTF-14 copy, read model placement, completeness SQL, `then_status`, audit rows, `firstProjectState`). D-P6-46 and D-P6-54 are REVIEW for the founder; the rest are engineering choices.

### Where the plan and the code differ

- `VALIDATION_FAILED` is 400 in the error catalogue; P6-PLAN wrote 422 for an inactive locality (D-P6-47).
- `POST /me/deletion-request` and status changes enqueue nothing: there are no public copies on Railway (addendum A1).
- With the pairing switch on, pairing is still refused (`pairing_not_built`, D-P6-46).

### For phase 1.3

- The API now enqueues `crop-render` (`CROP_RENDER_JOB`, data `{ imageId, version }`, id `crop-{image_id}-{v}` or `-none`). The worker's media processor still throws on unknown job names, so until 1.3 adds the consumer these jobs fail; nothing is deployed before 1.8. The consumer must ignore a job whose `version` no longer equals `cropVersion(image.crop)` (or whose image is gone) and clear the three variant fields when `version` is null.
- Lock order: the API takes the project row `FOR UPDATE`, then the file row `FOR SHARE`. The J-12 hook should lock the image's project before it updates the file row (or accept a deadlock retry through BullMQ attempts).
- Use `readyPortfolioImageCountSql()` and `limits.professional.min_onboarding_images` to recompute `portfolio_images` in the worker and the staff decision hook; add or remove only that item, or reuse the API's full recompute from the staff hook (`ProfessionalsService.refreshMissing` is public).
- NTF-14 copy and dedupe key: `ntf14PortfolioImageHeld`, `ntf14DedupeKey` in `@tatva/core`; add NTF-15 and NTF-33 beside them. The API's hold rule for a removed image (staff hook) can reuse `imageReady` over the loaded project (`PortfolioViews.load`).
- Image review context (B5): `PortfolioViews` has no admin method; the review list needs a join from `portfolio_images` to `portfolio_projects` (title, status, `deleted_at IS NULL`).
- `ServerEventsService` is global (`CommonModule`); the worker has no equivalent and P6 sends no server event from the worker (addendum B4).

## Rollback

Staging runs migrations on deploy, so after 0007 reaches staging a rollback is a new forward migration. Manual down script, kept here and never run automatically: `ALTER TABLE portfolio_projects DROP CONSTRAINT portfolio_projects_cover_image_id_fkey; DROP TABLE portfolio_images; DROP TABLE portfolio_projects; DROP TYPE image_pair_role; DROP TYPE portfolio_status; DROP TYPE room_type; DELETE FROM settings WHERE key = 'features.portfolio';`. No public objects exist to clean up (D-P6-19).
