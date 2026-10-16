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
| 1.3 | Worker, moderation and staff review (T17b, T17c, T18 to T21) | IMPLEMENTED (this record) |
| 1.4 | Kit components (T22, T23) | IMPLEMENTED (this record) |
| 1.5 | App data layer and upload queue (T24 to T26) | IMPLEMENTED (this record) |
| 1.6 | Screens P-05 and P-13 (T27, T28) | IMPLEMENTED (this record) |
| 1.7 | Screen P-14, then P-07, P-12 and the deep link (T29 to T32) | IMPLEMENTED (this record) |
| 1.8 | End to end on staging and the phone, records (T33 to T35) | IMPLEMENTED (this record); phone test by the founder pending |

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

## Phase 1.3 (16 October 2026): worker, moderation and staff review

T16 (public keys, CDN) and T17 (J-13 converge) are removed by the addendum (A1): Railway has no public bucket.

| Item | Status | Where |
|---|---|---|
| Shared hold rule and completeness SQL: `withholdPortfolioImage` (published project with no other ready photo becomes `held_for_review`, audit `portfolio.project_hold` with actor system, prior status and the file; a draft or hidden project only withholds; optional cover move), `refreshPortfolioCompleteness` (only `portfolio_images`, other items kept in `MISSING_ITEM_ORDER`), `SqlRunner` | IMPLEMENTED | `packages/db/src/portfolio-hold.ts`; API adapter `runnerOf` in `apps/api/src/common/database/transaction.ts` (D-P6-55) |
| T20 J-12 portfolio hook: file update and hook in one transaction; projects locked before the file row; flagged photo: NTF-14 (dedupe `ntf14:{image_id}`) and the hold rule; approved or pending: completeness only; pending is never held or notified | IMPLEMENTED | `apps/worker/src/media/portfolio-hook.ts`, `process-file.ts` (D-P6-56) |
| T20 shared copy: NTF-15 (decision and auto-hide, unused in P6) and NTF-33 ("A photo you posted was hidden.", dedupe `ntf33:file:{file_id}`) beside NTF-14 | IMPLEMENTED | `packages/core/src/notifications.ts` (D-P6-25, D-P6-58) |
| T20 `MODERATION_PROVIDER=dev_marker`: magenta top-left 16 by 16 flags, everything else approves; refused outside local and test; fixture | IMPLEMENTED | `apps/worker/src/media/moderation.ts`, `env.ts`, `test/fixtures/marked.jpg` (D-P6-17, D-P6-61) |
| T17b staff decision hook in `POST /admin/files/{id}/moderation`: projects locked before the file; approve recomputes completeness and publishes nothing (a held project stays held); remove applies the hold rule, moves the stored cover to the next ready photo, writes one NTF-33 without the staff reason, recomputes completeness | IMPLEMENTED | `apps/api/src/modules/admin-files/admin-files.service.ts` (D-P6-24, D-P6-25, D-P6-57) |
| T17c Image review context: `AdminReviewItem.project` `{ id, title, status } \| null`; portfolio photos queued only while attached to a non-deleted project; console list shows "Portfolio photo" over the project title and status pill, the review dialog shows the same line; no link | IMPLEMENTED | `packages/contracts/src/files.ts` (0.15.0), `apps/web/src/app/console/(app)/images/{columns,ReviewActions}.tsx` (D-P6-26, D-P6-62) |
| T18 crop render: `crop-render` consumer on the `media` queue renders `files/{file_id}/crop-{v}-display.jpg` and `-thumb.jpg` from `original`, sets `variants.crop_display`, `crop_thumb`, `crop_version`, deletes the previous version's keys; stale or gone jobs do nothing; a null version clears; a photo still checking is rendered by J-12 | IMPLEMENTED | `apps/worker/src/media/crop-render.ts`, `keys.cropVariant` in `packages/storage/src/storage.ts`, `FileVariants` in `packages/db/src/schema.ts` (D-P6-20, D-P6-59) |
| T19 J-16 `j16-portfolio-purge` daily (`SCHEDULE.daily`): projects deleted more than 30 days ago; image files marked deleted first, then the projects (images cascade) | IMPLEMENTED | `apps/worker/src/media/purge-portfolio.ts`, `queues.ts`, `main.ts` (D-P6-60) |
| T19 J-15 extension: unattached completed portfolio uploads after 24 hours, crop derivative keys, never a file still referenced by an image | IMPLEMENTED | `apps/worker/src/media/purge-files.ts` (D-P6-10, D-P6-60) |
| T21 J-10 portfolio step before the tombstone: image files marked deleted, every project deleted | IMPLEMENTED | `apps/worker/src/jobs/deletion.ts` (D-P6-16, D-P6-63) |
| `docs/deploy.md` worker row lists J-16 and crop render | IMPLEMENTED | `docs/deploy.md` |

### Tests added in 1.3

| Suite | Tests | What |
|---|---|---|
| `apps/worker/test/portfolio.test.ts` (new) | 14 | `dev_marker` flags the fixture, approves a plain photo, refused on staging; J-12 hook: one-photo published project held with audit and exactly one NTF-14 across retries, three-photo project stays published, draft only withholds, pending neither held nor notified, completeness clears at the third approved photo and not for pending, unattached upload untouched; crop: 1:1 gives a square derivative without EXIF or ICC, original byte-identical, same version skipped, stale skipped, new version replaces old keys, null clears, gone image, J-12 renders a crop saved while checking; J-16 at 31 days purged and 29 kept, then J-15 removes the files; J-15 unattached purge with crop keys, young and attached kept, a deleted but referenced file kept; J-10 erasure deletes projects and marks files, the next J-15 run succeeds |
| `apps/api/test/admin-files.e2e.test.ts` | 3 new, 1 changed | Queue carries the project (title, status) for a portfolio photo and null for a profile image; orphans and photos of deleted projects left out; approve: completeness clears at three approved photos, project stays Draft, no notification; remove: published project held with audit, cover moved, one NTF-33 without the reason, completeness back; remove with another ready photo keeps Published and moves the cover; a draft only withholds; a removed photo cannot be attached again |
| `apps/api/src/modules/portfolio/rules.test.ts` | 1 | `MISSING_ITEM_ORDER` equals contracts `MissingItem` |
| `packages/core/src/core.test.ts` | 2 | NTF-15 and NTF-33 copy and dedupe keys |
| `packages/contracts/src/portfolio.test.ts` | 1 | `AdminReviewItem.project` shape |
| `packages/storage/src/jobs.test.ts` | 1 | Crop derivative keys |
| `apps/web/src/app/console/console-screens.test.tsx` | 2 | Project line and pill for every status, none for a profile image, no link; Review control names and the Support rule |
| `apps/web/e2e/images.spec.ts` (Playwright, new) | 3 x 2 viewports | List row with project and status, profile image without; review dialog shows the project line; Support sees the control disabled |

`pnpm check` green: API 219 tests in 28 files, mobile 330, web 99, worker 29, db 19, contracts 18, core 7, storage 5, tokens 4. Web rebuilt and Playwright 65 passed, 1 skipped (as before). The ioredis "Connection is closed" rejection noted in 1.2 did not appear.

### Decisions

D-P6-55 to D-P6-63. D-P6-57 (approval does not release a held project; release is P14) is REVIEW; the rest are engineering choices.

### Where the plan and the code differ

- No J-13, reconcile, CDN or public keys (addendum A1). The worker test "no public object exists" is replaced by the API rule and the owner-only links (1.2).
- J-15 now skips a deleted file still referenced by a portfolio image instead of failing the batch on the RESTRICT key.
- The NTF-33 copy uses content type "photo" and leaves out the reason clause (D-P6-25).

### For phase 1.4

- Kit scope is addendum C2 (the 1.4 prompt list matches it): ImageGrid edit and view, UploadTile with the 11 in-tile states, UploadRow `stopped` and `removed`, PortfolioCard owner and minimal public variants, ImageViewer with 44 Previous and Next buttons, Dialog third action, StatusPill `portfolio.published_not_public`. CropSheet and the publish-blocked list are local to P-14 (1.7), not kit parts.
- Map tiles from `PortfolioImage.file_state.stage` (contracts `ImageStage`): `checking` and `waiting_for_review` both draw "Checking photo"; `held` the dimmed held tile with the owner's thumb; `removed` the image-off placeholder with Remove; `blocked` never reaches a tile (P-05 removes it with the toast); `ready` no strip. Owner links exist for `waiting_for_review`, `held` and `ready` only (null otherwise), so the tile must draw a no-thumbnail form for `checking` and `removed`.
- Owner screens apply the crop at display time from `crop` `{x, y, w, h, aspect}` (0 to 1) on the uncropped owner links; the rendered `variants.crop_*` are for P8 public links and are not in the owner contract.
- Project status pills in the console (`PROJECT_STATUS` in `apps/web/src/app/console/(app)/images/columns.tsx`) mirror the app's `portfolio.*` keys in `apps/mobile/src/components/Display.tsx`; if 1.4 changes a label or tone there, change the console map too. `published_not_public` is app-only.
- To see a held tile on the simulator: run the worker locally with `MODERATION_PROVIDER=dev_marker` and upload a photo with a pure magenta square of at least 32 by 32 pixels in the top-left corner (D-P6-61); staff review flows use `staff_review` and the local console Image review page.
- No new native dependency is needed (D-P6-18).

## Phase 1.4 (16 October 2026): kit components

Scope is addendum C2. CropSheet and the publish-blocked list are local to P-14 and are built in 1.7. No new native dependency (D-P6-18).

| Item | Status | Where |
|---|---|---|
| `ImageGrid` edit mode: Add tile first (disabled with its reason on the line above the grid), photos in their order, dashed "Photo n" placeholders up to a target (P-05), skeleton tiles; square tiles, radius 12, gap 8; 2 columns under 768, 3 from 768, 4 from 1024 (`gridColumns`, F7) | IMPLEMENTED | `apps/mobile/src/components/ImageGrid.tsx` |
| `ImageGrid` view mode: each photo a button named by its caption or "{title}, photo n of m" (A11Y-24), opens `ImageViewer`, focus returns to the tile on close | IMPLEMENTED | same |
| `UploadTile`: the 11 in-tile states (queued, preparing, uploading with percent, checking, ready with Cover, failed, stopped, too large, wrong type, held, removed), the slow-connection caption; status on a raised strip at the foot (A11Y-06); 44 corner actions 8 apart (A11Y-10, A11Y-11); names and polite announcements; no-thumbnail forms for checking without a link, too large, wrong type and removed | IMPLEMENTED | same (D-P6-64 to D-P6-67) |
| `TILE_FOR_STAGE`: `checking` and `waiting_for_review` to Checking, `held`, `removed`, `ready`; `blocked` has no tile | IMPLEMENTED | same |
| `CroppedImage`: display-time crop from `ImageCrop` for tiles and card covers | IMPLEMENTED | same (D-P6-70) |
| `ImageViewer`: dark viewer ground, contained photo, counter, caption never truncated, 44 Close, Previous and Next (hidden at the ends, A11Y-16), swipe by paging, iOS pinch by ScrollView zoom, per-photo failed state with "Try again", no Report for the owner, fade off under reduced motion | IMPLEMENTED | `apps/mobile/src/components/ImageViewer.tsx` (D-P6-69) |
| `PortfolioCard` owner variant: 4:3 cover with one pill on a raised chip, title 2, meta, "{n} photos" with " · {extra}", held and removed lines, "Contact support", held and no-photo marks on the subtle ground (A11Y-07), one card control "{title}, {status}, {n} photos" and a separate 44 "More actions for {title}"; `ownerCardStatus`, `cardMeta` | IMPLEMENTED | `apps/mobile/src/components/PortfolioCard.tsx` (D-P6-68) |
| `PublicPortfolioCard` (minimal): cover, title, meta, count, image-failed ground; no pill | IMPLEMENTED (pressed and loading polish in P8) | same |
| `UploadRow` phases `stopped` ("Upload stopped", Try again, Remove) and `removed` ("Removed by Tatva", no thumbnail, Remove); `IndeterminateBar` exported | IMPLEMENTED | `apps/mobile/src/components/UploadRow.tsx` |
| `Dialog` `secondary` third action ("Hide project", "Save as draft", "Cancel") | IMPLEMENTED | `apps/mobile/src/components/Overlays.tsx` |
| StatusPill `portfolio.published_not_public` (success, circle-check, "Published (not public yet)"); the console map is unchanged because the key is app only | IMPLEMENTED | `apps/mobile/src/components/Display.tsx` |
| Theme: `color.viewerBg`, `viewerText`, `viewerTextSecondary`; `breakpoint` | IMPLEMENTED | `apps/mobile/src/theme/index.ts` |
| `/dev/kit` section "Portfolio": every tile state, P-05 placeholders, disabled Add with reason, view mode with a 1:1 crop, loading, viewer with a broken photo, every owner card status and no photo, public card and failed cover, the three-action dialog; UploadRow gains stopped and removed | IMPLEMENTED | `apps/mobile/src/app/dev/kit.tsx` |
| Design system notes | IMPLEMENTED | `docs/design-system.md` |

### Tests added in 1.4

`apps/mobile/src/components/kit-p6.test.tsx`, 50 tests: every tile state (strip words, the strip is raised at the foot and never over the photo, name, live region, exact actions and their handlers, 44 targets, 8 apart), uploading percent and bar, slow caption, no-thumbnail forms, held dimming, thumbnail failure, ready tile name, Cover and More options, caption as the name, display-time crop; stage map and column rule; grid order, placeholders, rows and padding, disabled Add with its reason, square radius 12 tiles, loading; view mode opening the viewer and returning focus; viewer counter, Previous and Next at the ends, caption not truncated, contained photo, single photo, failed and Try again, Close, no Report; owner card for all six statuses (pill, card name, separate overflow, meta), held mark and line, removed line and Contact support, no photo, the extra caption, disabled overflow, `ownerCardStatus` and `cardMeta`; public card name, no pill, failed cover; UploadRow stopped and removed; the three-action dialog order and handlers; the new pill.

`pnpm check` green: mobile 380 tests in 21 suites (330 before), every other package as in 1.3 (cached). The gallery was not walked on the simulator in this phase; 1.6 sees these parts on real screens.

### Decisions

D-P6-64 to D-P6-70. D-P6-64 (the Cancel name) and D-P6-69 (no pinch zoom on Android) are REVIEW; the rest follow the sheets and the addendum.

### Where the sheets and the code differ

- Tile actions are corner icon buttons on P-05 too; the main sheet draws text actions on the strip (D-P6-64).
- The held tile uses the strip, not the main sheet's tag on the photo (D-P6-66).
- Too large keeps no thumbnail although media-upload draws one (D-P6-65).

### For phase 1.5

- Build the queue's view model as `GridPhoto[]`: local items carry `key` (a local id), `phase` (queued, preparing, uploading with `progress`, failed, stopped, too_large, wrong_type), `uri` (the local preview) and `slow` (set after 30 seconds of slow progress); attached items come from `PortfolioImage` with `phase = TILE_FOR_STAGE[file_state.stage]`, `uri = thumb_url`, `crop`, `cover = is_cover`, `caption`, and `key = image id`. Drop `blocked` images from the grid and raise the Toast "This file could not be accepted. Choose a different photo." once per image.
- Keep tiles in selection order: a failed tile keeps its place, a cancelled tile disappears without a Toast, a finished upload is replaced in place by its attached image (same position). Make the local id the React key until attach, then switch to the image id at the same index.
- Offline: running uploads become `stopped` (Try again restarts that tile), queued stay `queued`; the Add tile is disabled with "Connect to the internet to upload." (`add.reason`). Rate limit disables Add with the sheet's banner; the 20 photo limit uses "A project can have up to 20 photos. Remove one to add another." on P-14 and "A project can have up to 20 photos." on P-05.
- `UploadRow` now has `stopped` and `removed`; `UploadState` (`lib/upload.ts`) does not, so a split `uploadFile()` should keep its own phases and let the queue map to tile phases.
- Polling (B2): poll the project only while some image's stage is `checking`; `waiting_for_review` draws the same tile but is never polled. The P-14 line "New photos appear on your profile after they are checked." belongs to the screen, not the grid.
- `ownerCardStatus` and `cardMeta` need a room label map (`room_type` enum to words) from the data layer; P-13's extra caption is "{held} photo(s) held for review" or "{checking} being checked" from `held_image_count` and `checking_image_count`.
- ImageViewer takes `images` with `uri = display_url` (owner links expire after 5 minutes: refetch the project, do not cache links).

## Phase 1.5 (16 October 2026): app data layer and upload queue

| Item | Status | Where |
|---|---|---|
| T24 `uploadFile()` split out of `useImageUpload`: prepare (resize, JPEG, SHA-256), `POST /files`, presigned multipart transfer with progress, `POST /files/{id}/complete`; no polling; reports phases, progress, the prepared bytes (`onPrepared` may stop it before anything is sent), the new file record; accepts prepared bytes for a retry; `UploadFailed.kind` (`too_large`, `wrong_type`, `transfer`, `rejected`). The profile photo hook uses it and keeps its own status polling and messages | IMPLEMENTED | `apps/mobile/src/lib/upload.ts` (D-P6-76) |
| T24 `pickImages(limit)`: the system picker in multi-select, `selectionLimit` = free places, ordered selection, no EXIF; extra photos dropped and counted where the picker cannot limit; `PickedImage` now carries `mimeType` and `fileSize`; `refuseOnPhone()` | IMPLEMENTED | same (D-P6-78, D-P6-82) |
| API client option `screenId` (`X-Tatva-Screen-Id`) | IMPLEMENTED | `apps/mobile/src/lib/api/client.ts` (D-P6-80) |
| T25 `UploadQueue`: 3 at a time, queued, selection order kept, cancel without a Toast, failed keeps its place, offline stops running uploads and keeps queued ones, nothing restarts after a drop until Try again or Try all again, app in the background turns a failed transfer into stopped, duplicate checksum skipped with the Toast, attach with its own Idempotency-Key (P-05 can create the draft on the first photo through `ensureProject`), new file record on a transfer retry, same file and key on an attach retry, rate limit holds the queue for the server minutes, 21st photo and blocked file refused with their Toasts, slow caption after 30 s | IMPLEMENTED | `apps/mobile/src/lib/portfolio-uploads.ts` (D-P6-73 to D-P6-77, D-P6-81) |
| `gridPhotos(images, slots)` builds the `GridPhoto[]`: project photos in order (stage through `TILE_FOR_STAGE`, `thumb_url`, `crop`, `is_cover`, `caption`), then this screen's chosen photos in the order chosen, a finished one at the same place keyed by its image id; blocked left out. `newlyBlocked()` announces each blocked photo once per app session | IMPLEMENTED | same |
| `usePortfolioUploads({ projectId, ensureProject, images, onAttached, onBlockedRemoved })`: photos, `attachedCount`, `inFlight`, `notUploaded`, `freeSlots`, `busy`, `paused`, `addBlock` (`offline`, `rate_limited`, `limit`), `rateLimit` copy, `chooseFromLibrary`, `takePhoto` (answers `'denied'`), `cancel`, `retry`, `remove` (false for an attached photo), `retryAll`, `forgetImage`; wired to `useIsOffline` and `AppState`; removes blocked photos from the project | IMPLEMENTED | same (D-P6-77, D-P6-82) |
| T26 `portfolioApi`: the nine owner routes, request bodies parsed with the contracts schemas before sending, answers validated by the client | IMPLEMENTED | `apps/mobile/src/lib/portfolio.ts` |
| T26 `useProjects` (offline cache of the last list) and `useProject(id)` (null id is an empty loaded state for P-05; `notFound`; one poll for the whole project every 3 s while a photo is `checking`, at most 90 s per window, new window on focus, `refresh` and a new checking photo; never for `waiting_for_review`; `mergeImage`, `dropImage`) | IMPLEMENTED | same (D-P6-80) |
| T26 copy: `CANNOT_PUBLISH_COPY` and `CANNOT_PUBLISH_FIX` for every reason, `cannotPublishReasons()` in display order, `onlyWaitingForPhotos()` for P-05 Continue, `portfolioErrorCopy()` for every SRS §13.8 code and more, `portfolioFieldErrors()`, `rateLimitMinutes()` and `rateLimitCopy()`, `PORTFOLIO_COPY` fixed lines, `actionFailed()`, `notUploadedTitle()`, `pickerDropped()`, `RIGHTS_CONFIRMATION` (placeholder, D-P6-40) | IMPLEMENTED | same (D-P6-79) |
| Labels: `ROOM_LABEL`, `projectMeta()` ("Kitchen · Sector 56 · 2026"), `projectExtra()` from `held_image_count` and `checking_image_count` | IMPLEMENTED | same (D-P6-71, D-P6-72) |

### Tests added in 1.5

| Suite | Tests | What |
|---|---|---|
| `src/lib/portfolio-uploads.test.tsx` (new) | 20 | 6 chosen, 3 run and 3 queue, each finished photo starts the next; one Idempotency-Key per file; finished photo replaced in place by its image id, then drawn from the project read; failure keeps its place, others carry on, Try again makes a new record with the prepared bytes and the abandoned record is deleted; attach retry with the same file and key; offline stops running and keeps queued, nothing restarts on reconnect until Try all again; Try again on one stopped tile; queued wait offline and start on reconnect when nothing stopped; online drop is failed, background drop is stopped; duplicate checksum skipped with the Toast and remembered by a new queue for the same project; cancel without a Toast; too large and wrong type never sent; rate limit holds and resumes after the server minutes; 21st photo and blocked file Toasts; slow caption at 30 s; every stage to its tile with blocked left out; one announcement per blocked photo; the hook: blocked photo dropped once and deleted from the project, Add off offline and at 20, library pick limited to free places with the dropped Toast |
| `src/lib/portfolio.test.tsx` (new) | 17 | Every publish reason's words and Fix step; reasons in display order; P-05 continue rule; every SRS §13.8 code and the extra codes; field errors; rate limit minutes and copy; fixed lines; room labels cover the enum, card meta, extra caption; wrappers: create with key and screen id, a bad body never sent, every route's method, path and body, a bad answer refused; `useProjects` keeps the list offline; `useProject` not available, null id, polls every 3 s while checking and stops within 90 s, focus restarts, never polls for waiting for review, stops once checked and restarts on a new checking photo |
| `src/lib/upload.test.tsx` | 6 new (9 kept) | `uploadFile` phases, progress, checksum, record, no polling; prepared bytes skip preparing, refused transfer is `transfer`; a duplicate at `onPrepared` sends nothing; phone refusals; `pickImages` options and order; dropped extras, cancel, zero places |
| `src/lib/api/__tests__/client.test.ts` | 1 | Idempotency key and screen id headers only when given |

`pnpm check` green: mobile 424 tests in 23 suites (380 before), API 219, web 99, worker 29, db 19, contracts 18, core 7, storage 5, tokens 4. No screen changed, so the app was not run on the simulator in this phase.

### Decisions

D-P6-71 to D-P6-82. D-P6-71, -72, -73, -74, -75, -77 and -79 are REVIEW for the founder (room words, the caption, reconnect behaviour, duplicate scope, rate limit, blocked photo removal, copy); the rest are engineering choices.

### Where the prompt, the sheets and the code differ

- The 1.5 prompt says the queue "stops when offline and resumes"; the main sheet says nothing restarts by itself after a drop. Built to the sheet (D-P6-73): only a queue with nothing stopped resumes by itself.
- The 1.5 prompt says the project polls "while any attached image is checking or waiting for review"; the addendum (B2, P6-N5) and the 1.4 notes say checking only. Built to the addendum.
- `UploadState` in `lib/upload.ts` still has no `stopped` or `removed`; the queue has its own phases and maps them to tile phases (`LOCAL_TILE`), as the 1.4 notes asked.
- Duplicates are detected only for photos prepared in this app session (D-P6-74).

### For phase 1.6

- **Data:** `useProjects()` for P-13 (`projects`, `loading`, `error`, `reload`, `refresh`; offline keeps the last list). Card props: `status = ownerCardStatus(p)`, `meta = projectMeta(p)`, `photoCount = p.image_count`, `extra = projectExtra(p)`, `coverUri = p.cover_image_url` (no crop is in the list contract; pass none). `useProject(id)` for P-05 (null until the draft exists: `project` is null and not loading).
- **P-05 draft:** create with `portfolioApi.create({ title }, key, 'P-05')`, one `uuidV4()` key kept for the screen session (a retry replays). Pass `ensureProject` to `usePortfolioUploads` so the first photo can create the draft when the name is already valid; when the name is not valid yet, keep Add photos usable but have `ensureProject` wait for or refuse without a valid name (decide in 1.6; the sheet makes the draft "on the first valid name (blur or first photo)"). Resume: the oldest non-deleted project (P6-PLAN §7), its title and photos from the server; finished photos come back, unfinished ones are simply absent.
- **Uploads on P-05 and P-14:** `const up = usePortfolioUploads({ projectId, ensureProject, images: project?.images ?? [], onAttached: mergeImage, onBlockedRemoved: dropImage })`. Grid: `photos={up.photos}`, `onCancel={up.cancel}`, `onRetry={up.retry}`, `onRemove={(k) => up.remove(k) || removeAttached(k)}` (an attached removed-by-Tatva photo goes through `portfolioApi.removeImage` with the remove dialog, P6-N15). Add tile: disabled when `up.addBlock` is set; reason `PORTFOLIO_COPY.offlineUpload` (offline), `up.rateLimit.line` (P-05) or title and message (P-14), `PORTFOLIO_COPY.limitOnboarding` (P-05) or `PORTFOLIO_COPY.limit` (P-14). Source sheet: "Choose from photos" calls `up.chooseFromLibrary()`; "Take a photo" calls `up.takePhoto()` and shows the camera notice on `'denied'`.
- **Banners:** after a drop (online again) show `notUploadedTitle(up.notUploaded)` with `PORTFOLIO_COPY.droppedBody`; P-14 adds `PORTFOLIO_COPY.tryAllAgain` calling `up.retryAll()`. Offline uses the OfflineBanner; the queue already stops itself through `useIsOffline`.
- **P-05 counts and Continue:** "{n} of 3 photos ready" counts `file_state.stage === 'ready'` only; photos counted toward the 3 are `STAGES_COUNTED_FOR_ONBOARDING` (checking, waiting for review, ready), so in app terms: tiles `checking` or `ready` that are attached (`up.attachedCount` minus held and removed). The photo reason uses `up.inFlight` for "{n} more photo(s) still uploading" (F18). Continue sends `portfolioApi.update(id, { status: 'published' })`; success or `onlyWaitingForPhotos(err)` both save `P-06` and open P-07 (addendum C1); other refusals list `CANNOT_PUBLISH_COPY`.
- **Leaving with uploads:** when `up.busy`, ask with `PORTFOLIO_COPY.leaveTitle` and `leaveBody`, "Stay" primary, "Leave" tertiary.
- **P-13 actions:** hide and show and delete with `portfolioApi.update` and `portfolioApi.remove`; failures as `actionFailed(title)` Toast with "Try again", delete failure inside the dialog with `deleteFailedTitle` and `deleteFailedBody` (P6-N12); `PUBLISHING_SUSPENDED` and `PROJECT_HELD` words from `portfolioErrorCopy`. Refresh the list on focus (return from P-14).
- **Viewer:** `ImageViewer` images from `display_url`; links last 5 minutes, so call `refresh()` before opening when the read is old rather than keeping links.
- **Tests:** mock `expo-router` (`useFocusEffect`) and `@/lib/api` as `portfolio.test.tsx` does; mock `@/lib/upload` (`uploadFile`, `pickImages`, `pickImage`) as `portfolio-uploads.test.tsx` does; call `resetUploadSession()` in `beforeEach`.

## Phase 1.6 (16 October 2026): screens P-05 and P-13

| Item | Status | Where |
|---|---|---|
| Onboarding order P-04, P-05, P-07: P-04 Continue saves `P-05` and opens P-05; `routeForStep('P-05')` resumes P-05; `P-06` still resumes the preview (D-P6-11) | IMPLEMENTED | `apps/mobile/src/app/onboarding/pro/services.tsx`, `src/lib/professional.ts` |
| T27 P-05 on ProScreen "Step 5 of 7: Your work": head copy, project name (helper, counter, short-name error on blur), ImageGrid with the Add tile and three placeholders, "{n} of 3 photos ready" (ready only) and "{n} photos ready. You can add up to 20.", rights checkbox (placeholder wording, never pre-ticked, the counsel annotation not shown), "Location data is removed from every photo." | IMPLEMENTED | `apps/mobile/src/app/onboarding/pro/portfolio.tsx` |
| P-05 Continue reasons in order: name, photos ("Add {n} more photo(s) to continue" or "{n} more photo(s) still uploading", F18), rights, then offline; held, removed and in-flight photos do not count; checking and waiting for review do | IMPLEMENTED | same |
| P-05 draft: created on the first valid name (blur) or when a finished photo needs it; a photo chosen before the name waits to attach (D-P6-83); one key per body; resume opens the oldest project and restores name, tick and photos in one render; "Loading your project" skeleton | IMPLEMENTED | same (D-P6-83, D-P6-87) |
| P-05 Continue: name and rights PATCH, then publish; success or only `IMAGES_NOT_READY` saves `P-06` and opens P-07; any other refusal lists every reason in a danger banner; session expiry signs in again; role refusal shows the role card | IMPLEMENTED | same (D-P6-84) |
| P-05 states: uploading, queued, checking, held (tile and the "Held for review" note), removed tile through the remove dialog, too large, wrong type, not accepted (Toast, tile removed), failed with Try again and Remove plus "One photo didn't upload", offline (Add off with "Connect to the internet to upload."), rate limit (server minutes), 20 photo limit, duplicate Toast (queue), source sheet ("Choose from photos", "Pick up to {n}", "Take a photo", the note), camera denied notice and its return from Settings, photo library unavailable notice, tile actions sheet ("Set as cover", "Remove"), remove dialog, leave dialog while uploads run (Back, Android back, gesture) | IMPLEMENTED | same (D-P6-85, D-P6-88) |
| T28 P-13 as the professional Portfolio tab: "Portfolio" with "Add project", PortfolioCards newest first (`ownerCardStatus`, `projectMeta`, `projectExtra`, owner cover link), the not verified line and "Published (not public yet)" pill, verification suspended and publishing paused notices with Contact support, filter from 6 projects with no-match "Show all", "Preview profile" | IMPLEMENTED | `apps/mobile/src/app/(tabs)/portfolio.tsx` (D-P6-89, D-P6-92, D-P6-93) |
| P-13 overflow per status (Published and not public: Edit, Hide from profile, Delete; Draft and Held: Edit, Delete; Hidden: Edit, Show on profile, Delete; Removed: View, Delete); hide instant with the toast, "Hide your only published project?" for the last one; show with the toast or the refusal dialog; delete dialog with "Deleting" and the in-dialog failure banner, "Project deleted."; action failed toast with Try again | IMPLEMENTED | same (D-P6-91) |
| P-13 empty ("Show your best work", one Add project), loading (three card skeletons after 300 ms), could not load, offline (reason line, Add project and every overflow off, cached list), project with no photo, waiting for review count, role mismatch card, pull to refresh, refresh on focus | IMPLEMENTED | same (D-P6-90) |
| P-13 name sheet: "Name your project", counter, Continue at 3 characters, "Give the project a name of 3 to 80 characters." on blur, creates the Draft with its key and screen id `P-13`, opens P-14 | IMPLEMENTED | same |
| `/pro/portfolio` redirects to the tab; placeholder `/pro/portfolio/[projectId]` until 1.7 | IMPLEMENTED | `apps/mobile/src/app/pro/portfolio/` (D-P6-86) |
| `resetProjectsCache()` test hook | IMPLEMENTED | `apps/mobile/src/lib/portfolio.ts` |

### Tests added in 1.6

`apps/mobile/src/lib/portfolio-screens.test.tsx` (new), 47 tests. P-05 (22): count line and photo reason rules; step routing; empty first time; short name and the draft created once on blur with key and screen id; loading a saved draft; returning to the oldest draft with an 80 character name, tick and photos; photos still checking continue to P-07 with the rights PATCH then the publish and `P-06`; ready photos publish; other refusals listed; held photo; 20 photo limit; offline; source sheet, in-flight reason and the leave dialog (Stay and Leave); too large, wrong type, failed with Try again and Remove and the not-uploaded banner; rate limit minutes; camera denied; photo library unavailable; a photo chosen before the name waits to attach; tile actions with Set as cover and the remove dialog; not accepted Toast and removal; role card; resume load failure and Try again. P-13 (25): redirect; empty; loading; could not load and Try again; six projects with every status, counts, held and removed lines, filter chips and filtering; no match and Show all; not verified line and pill without filter; suspended and paused notices; being checked count; no photo; overflow rows for five statuses; card opens P-14; hide the only published project; hide failure toast with Try again; show toast; show refused dialog; delete success; delete failure in the dialog; offline; name sheet to P-14; role card. `pro-onboarding.test.tsx`: P-04 Continue now opens P-05.

`pnpm check` green: mobile 471 tests in 24 suites (424 before); every other package as in 1.5 (cached). The screens were not walked on the simulator in this phase (phase 1.8 walks them against staging).

### Frames not built

| Frame | Reason |
|---|---|
| P-05 / Uploads one by one (india-first) | SUPERSEDED by the grid |
| P-05 / Camera, first request, iOS and Android | System dialogs; the purpose string was set in P5 |
| P-13 / First run, Delete project (global-states), trust-safety owner frames, Reversible hide with Undo | SUPERSEDED copy (F2 to F6); their states are built from the main sheet |
| P-13 / Released by staff | LATER P14; renders as the normal card |
| P-13 / motion frames (5) | Timing specs; the kit Dialog and Toast carry the motion |
| P-13 "Tools" link and the AppBar verification chip | No screen yet; P7 owns the chip (D-P6-89) |
| P-13 / Long titles, more loading on scroll (page skeletons) | No pagination in the owner list (D-P6-90); long titles wrap |
| P-13 / Removed by Tatva "Reason: {reason category}." | Omitted until P14 (P6-N11) |

### Decisions

D-P6-83 to D-P6-93. D-P6-83, -85, -87, -88 and -89 are REVIEW for the founder (photo before the name, reason placement, resume failure copy, dialog order, Tools and chip); the rest follow the sheets and the API.

### Where the sheets and the code differ

- Dialog order: the kit puts the restating action first; the sheet says "Keep comes first". Focus starts on Keep (D-P6-88).
- The P-05 offline, rate limit and limit lines sit above the grid (media-upload placement), not under it (D-P6-85).
- The P-05 held note is a warning Banner with a clock under the count line; the sheet draws it as a note in the same place.
- P-05 tile actions on a photo still checking or waiting for review: none (only ready photos have the actions sheet; failed, refused and removed tiles have Remove), as the sheets draw.

### For phase 1.7

- **Route:** replace the placeholder `apps/mobile/src/app/pro/portfolio/[projectId].tsx` with P-14 (keep the file name: P-13 pushes `/pro/portfolio/{id}`, the name sheet pushes the same, the Show-refused dialog's "Edit project" too). Accept `?step=` if a Fix action needs it; P-13 does not pass one, so default to step 1 Photos for a Draft with no photo and step 4 otherwise, or as the sheet says.
- **Data and uploads:** reuse the P-05 wiring: `useProject(id)` (`setProject` after each PATCH, `mergeImage`, `dropImage`), `usePortfolioUploads({ projectId: id, images: project?.images ?? [], onAttached: mergeImage, onBlockedRemoved: dropImage })`, grid `onRemove={(k) => { if (!up.remove(k)) openRemoveDialog(k) }}`, `onMore` opens the photo actions. P-14 uses `PORTFOLIO_COPY.limit` (with "Remove one to add another.") and `up.rateLimit` title and message; add the "New photos appear on your profile after they are checked." line when any image is `waiting_for_review`; add `PORTFOLIO_COPY.tryAllAgain` to the dropped banner.
- **Patterns to copy from P-05:** leave confirmation through `navigation.addListener('beforeRemove', ...)` with refs synced in effects (the react-hooks lint refuses ref writes during render); seed form state during render (`if (project && !seeded)`) so the first render with data never shows stale reasons; source sheet, camera and library notices. Consider moving the source sheet and notices into a shared `components/pro/PhotoSource.tsx` when P-14 needs them.
- **Publish:** a refused publish rolls back the whole PATCH, so save fields first, then send the status alone (D-P6-84). `cannotPublishReasons(err)` lists every reason; `CANNOT_PUBLISH_FIX` gives the step for each Fix.
- **Lists after P-14:** P-13 re-reads on focus, so P-14 needs no callback. P-13 local patches use `setProjects`; the list re-read wins.
- **P-07 and P-12 (T32):** P-07 Work from `pro.own_projects` with `PublicPortfolioCard` for published projects, "1 draft is not shown. Homeowners see published projects only." and the held count, "Open portfolio" to `/onboarding/pro/portfolio` during onboarding and `/portfolio` after; P-12 row 6 to `/portfolio` and remove `MISSING_LATER.portfolio_images` (and update D-DA-P-14, D-DA-P-17).
- **Deep link:** NTF-14 and NTF-33 use `/pro/portfolio/[projectId]`, which already resolves (to the placeholder now); the route test can render the route with `useLocalSearchParams` mocked.
- **Tests:** copy the mocks at the top of `portfolio-screens.test.tsx` (expo-router with a capturing `useNavigation`, `@/lib/api`, `@/lib/upload`, `expo-image-picker`, `@/lib/auth`); call `resetUploadSession()` and `resetProjectsCache()` in `beforeEach`; use `findByText` for anything that appears after the first read.

## Phase 1.7 (16 October 2026): P-14, then P-07, P-12 and the deep link

| Item | Status | Where |
|---|---|---|
| T29 P-14 replaces the placeholder at the same path `/pro/portfolio/[projectId]` (P-13 cards, Edit, the name sheet and the Show-refused "Edit project" all push it). Pushed screen on ProScreen: AppBar with the project title, the status pill (five canonical labels) and "More actions for {title}"; "Step n of 4: {name}" and the four steps as tabs; opens on Photos for a Draft, Details otherwise, `?step=` overrides | IMPLEMENTED | `apps/mobile/src/app/pro/portfolio/[projectId].tsx` (D-P6-94) |
| Header states: Draft, Published, Hidden, Held for review (warning banner, no Publish, overflow Delete only), Removed by Tatva (read only, no steps or tabs, "Contact support", Delete project), loading (real tabs, skeleton grid, Next and Save draft off), not available ("Back to portfolio"), could not load (Try again) | IMPLEMENTED | same (D-P6-106) |
| Step 1 Photos: count "{n} of 20", intro on an empty project, ImageGrid with UploadTiles and the P-05 upload wiring (`useProject`, `usePortfolioUploads`), every in-tile state, "New photos appear on your profile after they are checked." while a photo waits for review, the held caption, "Location data is removed from every photo.", Add reasons (offline, publishing paused, the P-14 limit line), the rate limit banner (title and server minutes), the dropped banner with "Try all again", source sheet, camera and photo library notices | IMPLEMENTED | same, `components/pro/PhotoSource.tsx` (D-P6-96) |
| Step 2 Arrange: "{n} photos", the helper, More options on ready, checking and held photos; photo actions "Photo n of m": Set as cover, Edit caption (sheet, 300 counter, "Save caption"), Move earlier and Move later (order saved, "Moved to position n of m" announced, a refused order reloads with "We couldn't save the new order. Try again."), Crop (sheet), Remove (dialog, P6-N15); the last-visible-photo dialog ("Hide project", "Save as draft", "Cancel"); no photos ("Add photos first.", "Go to Photos") | IMPLEMENTED | same, `components/pro/CropSheet.tsx`, kit `ImageGrid` `morePhases` (D-P6-99, D-P6-100, D-P6-105) |
| Step 3 Details: name (counter, short-name error on blur), category from the owner's categories (removed category: "Choose" with its error), services in the category as chips (row absent when none), room type, locality (searchable Select over `GET /locations`), year, description (counter turns danger past 600), rights confirmation (placeholder wording); field errors from the server inline | IMPLEMENTED | same (D-P6-98, D-P6-110, D-P6-111) |
| Step 4 Preview and publish: "Preview: this is what homeowners see", "Only you can see this until you're verified." when not verified, ready photos only with the cover first, meta, owner and VerifiedBadge, description, services; Publish ("Publishing" on the button) saves fields then sends the status alone; every `CANNOT_PUBLISH` reason listed with "Fix" (step 1 or 3) and "Close"; publish failed banner; success toasts (live, not verified, held); "Save changes" on a published or held project; "Show on profile" on a hidden one; offline reason "Connect to the internet to publish." | IMPLEMENTED | same (D-P6-97, D-P6-101, D-P6-102, D-P6-103, D-P6-108) |
| Overflow and dialogs: Hide from profile (with the only-published question), Show on profile, Delete project (P-13 dialog, "Deleting", failure banner, "Project deleted." and back); leave guard for uploads and for unsaved Details; session expiry signs in again; unsaved Details registered for the role switch | IMPLEMENTED | same (D-P6-104, D-P6-107) |
| Kit: Dialog `hideCancel` (publish-blocked "Close"), ImageGrid and UploadTile `morePhases` | IMPLEMENTED | `components/Overlays.tsx`, `components/ImageGrid.tsx`, `docs/design-system.md` |
| T32 P-07 Work from `own_projects`: published projects as `PublicPortfolioCard`s (ready photo count), drafts and held counted, the dashed box only while none is published, "Open portfolio" and Work Edit to P-05 during onboarding and P-13 after, "Still to add" row "Publish your first project" while none is published | IMPLEMENTED | `apps/mobile/src/app/onboarding/pro/preview.tsx` (D-P6-109, D-DA-P-14 updated) |
| T32 P-12 "Finish your profile" row "Add at least 3 project photos" opens P-13; `MISSING_LATER.portfolio_images` removed (P-07 uses the same row, to P-05 while onboarding) | IMPLEMENTED | `apps/mobile/src/lib/professional.ts` (D-P6-95, D-DA-P-17 updated) |
| NTF-14 and NTF-33 deep link `/pro/portfolio/[projectId]` (`portfolioProjectLink` in `@tatva/core`) opens P-14 | IMPLEMENTED | route test in `portfolio-editor.test.tsx` |

### Tests added in 1.7

| Suite | Tests | What |
|---|---|---|
| `src/lib/portfolio-editor.test.tsx` (new) | 61 | Rules (first step, Photos reason, move order, form changes, crop maths); frame: loading, not available, could not load, removed read only, the deep link route and its file, no id; Photos: new project, default, tabs, source sheet with uploading, queued and checking tiles, waiting for review line, failed and too large, connection lost then "Try all again", 20 of 20, rate limit, publishing paused, camera denied, library unavailable, one held photo, removed photo with the dialog, leave with uploads; Arrange: default, waiting photo arrangeable, actions sheet and Move later with the announcement and order body, first photo rows, order refused, set cover, caption, crop 1:1 with a nudge, no photos, last visible photo (phone and server); Details: default, no services, invalid name with Next saving the rest, category removed and the 600 counter, locality search and Save draft, server field error, published editing with Save changes, leave with changes, session expired; Preview: verified, not verified, waiting line, publish (status alone), publish after a field change (field then status), held toast, publish blocked with Fix, publish failed, offline, hidden Show on profile, held project; overflow: draft, published hide, hidden, delete with failure then success |
| `src/lib/pro-profile.test.tsx` | 4 new | P-07 Work cards, order, drafts and held lines, Open portfolio and Edit to P-05 in onboarding; no published project: dashed box, "Publish your first project" and the photos row to P-05; after onboarding Open portfolio to P-13; P-12 photos row to P-13 without the "later build" line |
| `src/components/kit-p6.test.tsx` | 3 new | Dialog with one action; `morePhases` on checking and held, none on removed; default More options on ready only |

`pnpm check` green: mobile 539 tests in 25 suites (471 before); every other package as in 1.6 (cached). The screens were not walked on the simulator in this phase (phase 1.8 walks them against staging). Some screen tests print React "not wrapped in act" warnings, as the P-05, P-13 and P-12 suites already did; every test passes.

### Frames not built or not tested on their own (P-14, 90 frames)

| Frame | Reason |
|---|---|
| Arrange, before and after pairing (GATED) | NOT BUILT: pairing is gated (D-P6-03) |
| Asking in context (global-states) | SUPERSEDED by the main source sheet |
| Full-screen modal anatomy, Camera pre-prompt, Photos pre-prompt (mobile-foundations) | PROPOSED-only, superseded: P-14 is pushed; no pre-prompt (F13, F15) |
| Limited photo access (global-states) | NOT APPLICABLE: the system picker needs no library permission (F16) |
| Grid tiles motion, Live press Play, Reduced motion end state | MOTION specs; the kit tiles carry the timings |
| Older single-form frames (Camera denied, Photos denied, Both denied, 5 Held, Failed upload, Remove photo, Some uploads ready) | Built as states inside the four-step layout with main-sheet copy; "Both denied" shows the two notices one after the other, there is no combined notice |
| Small Android 360, Large iPhone 430, Arrange photo actions at 360 | Layout only: the responsive grid (kit tests for `gridColumns`) and the sticky action bar; no width-specific code |
| 1 Slot limit fallback Toast, 4 Cancel, 5 Duplicate skipped, Slow connection after 30 seconds, Background on return, Upload link expired after "Try again" | Built by the queue (phase 1.5) and tested in `portfolio-uploads.test.tsx`; P-14 uses the same hook |
| App closed by the system on reopening, Session expired after sign-in | The normal load: attached photos come from the server read, unfinished ones are absent; covered by the default load and the session-expiry test |
| 6 Held photo was the last approved one (media-upload banner "This project is held for review") | SUPERSEDED copy: the main sheet's held banner is used (F5) |

### Decisions

D-P6-94 to D-P6-111. D-P6-96, -97, -101, -109 and -110 are REVIEW for the founder (Next under staff review, the action set per status and Save changes without a toast, publish toast copy for owners hidden for other reasons, P-07 plural captions, the locality load copy); the rest follow the sheets and the API. D-DA-P-14 and D-DA-P-17 are updated in place.

### Where the sheets and the code differ

- Next on Photos and Arrange is on with a photo still checking or waiting for review, not only with a ready photo (D-P6-96).
- The project name is a one-line field; the sheet draws an 80-character name wrapping (D-P6-111).
- The Arrange helper "Tap a photo to set the cover, ..." is kept as drawn although the corner button is the target (A11Y-10, P6-N13, listed for the copy review).
- P-07 cards are not pressable until H-34 exists (P8); the cover stays the placeholder (D-DA-P-14).

### For phase 1.8

- **What to walk:** P-13 "Add project", the name sheet, P-14 Photos with three photos (tiles "Checking photo", then the line "New photos appear on your profile after they are checked." once the worker has finished), Arrange (caption, move, crop), Details, Preview, Publish. Under staff review Publish answers "This project can't be published yet" with "Add at least one photo that has finished checking." until ops approve on Image review. P-14 does not poll for photos waiting for review (P6-N5): after approving, go back to P-13 and open the project again (or leave and return to the app) so P-14 reads the project again; then Publish shows "Saved. It will go live when you're verified." and the P-13 card reads "Published (not public yet)".
- **Maestro:** the editor's controls have stable names: tabs "Photos", "Arrange", "Details", "Preview"; buttons "Add photos", "Choose from photos", "Next", "Save draft", "Publish", "Back to edit", "More actions for {title}", "More options for photo n"; dialogs "Close", "Keep", "Remove". The system photo picker needs photos in the simulator library first (`xcrun simctl addmedia booted <files>`); with `MODERATION_PROVIDER=dev_approve` locally photos become ready within seconds and P-14 polls while they are checking.
- **Phone build:** phase 1.7 added no native module (`Image.getSize`, `AccessibilityInfo` and the picker are already in the binary), so an EAS Update to the preview channel carries P-14, unless something else changed native code since the last build.
- **Deep link:** NTF-14 and NTF-33 rows carry `/pro/portfolio/{projectId}`; the notifications list (M-06) is a placeholder until P11, so on the phone the link can only be tried with `xcrun simctl openurl booted tatva://pro/portfolio/{id}`.
- **Records still open:** `docs/deploy.md` line 70 (addendum A2.4), `docs/development-phases.md` P6 status, `05-STATUS-AND-SEQUENCE.md`, `PART-1-TEST-SCRIPT.md`. Founder REVIEW rows from 1.7: D-P6-96, -97, -101, -109, -110.
- **Bypasses:** none added in 1.7.

## Phase 1.8 (16 October 2026): end to end on staging and the phone, records

| Item | Status | Where |
|---|---|---|
| T33 Maestro flow: sign in with a test number, consent, name, professional, P-01 to P-04, P-05 with three photos from the system picker, P-07 with the Work card. Ran green on the iOS simulator (iPhone 16 Pro, iOS 18.6, development build 0c8804af) against the local API and worker (`dev_approve`), test number 9000000006, 69 steps | IMPLEMENTED | `apps/mobile/.maestro/onboarding-with-photo.yaml` (D-P6-113) |
| Simulator fix: the system picker and the camera never opened from the source sheet on P-05 and P-14 | IMPLEMENTED | `onboarding/pro/portfolio.tsx`, `pro/portfolio/[projectId].tsx` (D-P6-112) |
| Simulator fix: the P-13 name sheet sat under the keyboard | IMPLEMENTED | `components/Overlays.tsx` `BottomSheet` (D-P6-115) |
| Full check: `pnpm check` green; web rebuilt and Playwright 65 passed, 1 skipped | IMPLEMENTED | counts below |
| Push `main`; deploy staging api, worker and web with `railway up`; all SUCCESS; api pre-deploy applied 0007, ensured the roles, seeded 001 to 004 | IMPLEMENTED | deploy ids below |
| Staging smoke: `/api/v1/health/ready` ready (database, valkey up); the nine owner routes and `GET /admin/files/review` answer 401 signed out; `POST /admin/files/{id}/moderation` 403 (D-P6-119); the console `/console/images` sends a signed-out visitor to `/login?next=/console/images` | IMPLEMENTED | |
| T34 simulator walk on staging as 9000000001 (code passed to Maestro from `railway variables`, never printed): onboarding to P-05, three photos uploaded and processed by the staging worker as `pending`, P-05 Continue to P-07 ("Publish your first project" still to add), P-13 card, P-14 Photos with "New photos appear on your profile after they are checked.", Publish refused with "This project can't be published yet" / "Add at least one photo that has finished checking." | IMPLEMENTED up to the staff step | screenshots `staging-*` |
| Staff approval on staging Image review | BLOCKED: no staff account on staging (D-P6-116) | founder step in `PART-1-TEST-SCRIPT.md` |
| The approve-then-publish half walked locally instead: worker on `staff_review`; P-13 "Add project", name sheet, P-14 with three photos waiting for review; an ops account invited with `staff:cli` approved the three photos through the Image review API; P-14 reopened, Publish listed "Confirm you have the right to publish these photos." with Fix to Details; after the tick, Publish showed "Saved. It will go live when you're verified." and P-13 shows "Published (not public yet)" | IMPLEMENTED | screenshots `local-*` |
| Deep link: `xcrun simctl openurl booted tatva://pro/portfolio/{id}` opens P-14 for the project | IMPLEMENTED | `local-deeplink-p14.png` |
| The phone: no EAS Update published, nothing to land on (only development-simulator builds); TestFlight waits for Apple | NOT DONE (D-P6-117) | |
| T35 records: this section, decision rows, `docs/deploy.md` images line (addendum A2.4), `docs/development-phases.md`, `05-STATUS-AND-SEQUENCE.md`, `PART-1-TEST-SCRIPT.md` | IMPLEMENTED | |

Screenshots of the walks are in `TATVA-DOCS/17-BUILD-ROADMAP/phases/part1-screens/` (16 files). Compared with `tatva-pro-portfolio.html` and `tatva-pro-onboarding.html`: copy and states match the sheets as built in 1.6 and 1.7; P-14's header pill reads "Published" while the P-13 card reads "Published (not public yet)", as the sheet draws (the long pill is for P-13 cards only).

### Tests and suites at the end of Part 1

| Suite | Count |
|---|---|
| `@tatva/api` (vitest, real Postgres and SeaweedFS) | 219 tests, 28 files |
| `@tatva/worker` | 29 tests, 4 files |
| `@tatva/mobile` (jest) | 541 tests, 25 suites (539 before 1.8; 2 added) |
| `@tatva/web` (vitest) | 99 tests, 6 files |
| `@tatva/db` | 19 |
| `@tatva/contracts` | 18 |
| `@tatva/core` | 7 |
| `@tatva/storage` | 5 |
| `@tatva/tokens` | 4 |
| Web Playwright (`apps/web` e2e, production build) | 65 passed, 1 skipped |
| Maestro `onboarding-with-photo.yaml` (iOS simulator, local) | 1 flow, passed |

`pnpm check`: 32 of 32 tasks green.

### Staging deploys (16 Oct 2026, from `34e0ba0`)

| Service | Deployment | Status |
|---|---|---|
| api | `10fa953a-85c5-4d9b-93f1-5a239fcd9e41` | SUCCESS (pre-deploy: `applied: 0007`, roles, seeds 001 to 004) |
| worker | `ac634395-1671-45a1-9107-65aa6d4cd71b` | SUCCESS (`MODERATION_PROVIDER=staff_review`) |
| web | `1fc83fe0-80c9-4c05-86ac-3a07247e9a38` | SUCCESS |

The 1.8 commits after `34e0ba0` change only the app (picker order, sheet keyboard, Maestro flow), so the staging services are current; the app reaches staging through a development build pointed at the staging API (`EXPO_PUBLIC_API_BASE_URL`) until a preview build exists.

### Bypasses still on (staging)

- Test sign-in: `OTP_TEST_NUMBERS` 9000000001 to 9000000003 with `OTP_TEST_CODE` (D-P0-01); production refuses it.
- `SMS_PROVIDER=disabled` until MSG91 DLT templates exist (D-RW-08): only the test numbers can sign in.
- `SENTRY_DSN` unset on staging.
- Rekognition off; every image waits for staff review (D-RW-04). No other bypass was added in Part 1.

### Frames not built (Part 1 total)

As listed in the 1.6 and 1.7 sections (P-05 and P-13 in 1.6, P-14's 90 frames in 1.7); 1.8 built no new frames.

### Open decisions for the founder

REVIEW rows from Part 1 that need an answer: D-P6-09, -11, -25, -39 (first project rule, MVP-D-082), -96, -97, -101, -109, -110, and from 1.8 D-P6-114 (attach order), -116 (staging staff account), -117 (Apple, TestFlight), -118 (Home copy).

### For Part 2 (P7 Verification)

- P7 needs a staff account on staging for ADM-03 as well; the same founder step (SSH key, `staff:bootstrap`) unblocks both.
- `firstProjectState(professionalId)` is ready for the MVP-D-082 rule (D-P6-39). Under staff review a first project stays a Draft until ops approve and the owner publishes.
- The Maestro flow is the pattern for "Maestro onboarding with photo and verification submit": extend it after P-07 rather than starting a new one; keep the Tools button step.
- Locally, run the worker with `MODERATION_PROVIDER=staff_review` and invite an ops account with `pnpm --filter @tatva/api staff:cli invite` to walk staff steps without the console UI.

## Rollback

Staging runs migrations on deploy, so after 0007 reaches staging a rollback is a new forward migration. Manual down script, kept here and never run automatically: `ALTER TABLE portfolio_projects DROP CONSTRAINT portfolio_projects_cover_image_id_fkey; DROP TABLE portfolio_images; DROP TABLE portfolio_projects; DROP TYPE image_pair_role; DROP TYPE portfolio_status; DROP TYPE room_type; DELETE FROM settings WHERE key = 'features.portfolio';`. No public objects exist to clean up (D-P6-19).
