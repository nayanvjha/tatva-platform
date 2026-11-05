# Track C Part 3 (TC-3): content library, licence records and the rights-first reader

| Field | Value |
|---|---|
| Prompts | `TATVA-DOCS/17-BUILD-ROADMAP/phases/TRACK-C-PART-3/` (community run order step 12, `29-KNOWLEDGE-BASE/03_DESIGN_STUDIO/COMMUNITY/prompts/PHASE-03-CONTENT-LIBRARY-AND-MEDIA.md`) |
| Plan | `TATVA-DOCS/17-BUILD-ROADMAP/phases/TC3-PLAN.md` |
| Branch | `track-c/tc3-content-library` in `/Volumes/Crucial/Tatva/.wt-track-c` (created in TC3.1) |
| Numbers | Migrations `0030` and `0031`; seed `023`; contracts at merge (0.45.0 or later) |
| Decisions | D-TC-37 to D-TC-58 (REVIEW) |
| Gate | `features.licensed_content` stays off everywhere; no external image is loaded; no live import |

## For phase TC3.0 (6 Nov 2026)

Planning only. No application code, migration or seed was written; nothing was committed, pushed or deployed; no `pnpm check` ran.

**Code read:** `main` at `009a156` (community Phase 1 merged; TB-3 merged at `99275f2`).

**What was planned** (`TC3-PLAN.md`):
- Full DDL for `0030_file_purpose_library_asset.sql` (the `library_asset` purpose) and `0031_content_library.sql`: enums `library_asset_status` (thirteen values) and `content_channel`; tables `content_sources`, `content_licences` (allowed-use flags, hotlink flag, expiry, review date; terms immutable by trigger, never deleted), `library_assets`, `library_asset_events` (append-only); the view `library_designs_eligible` (the one reader rule); the "Tatva library" holder user; grants (the worker gains `UPDATE (status, updated_at)` on `studio_designs` for the expiry sweep).
- Seed `023_library_settings.sql`: `library.min_long_edge` (1,200 and 1,600 px, PROPOSED), `library.import` (20 per run, PROPOSED), `library.two_person` (off), `limits.rate.library_import_per_hour` (1, PROPOSED estimate). Settings count 64 to 67.
- The status graph as one pure function in `packages/core`, with an edge table and named missing items; publish creates or updates a `licensed` Studio design.
- Eighteen admin routes under `/admin/studio/library/` and two member routes, `GET /studio/feed` and `GET /studio/library-designs/:id`; a paper proof that `GET /studio/designs`, its detail, `POST /studio/search`, `GET /canvas/feed` and `GET /ideas` do not change.
- Worker jobs J-35 (expiry, hourly), J-34 extension, J-36 (import; refuses production and refuses while the switch is off; fixture adapter only), J-12 minimum size.
- Takedown through existing removal requests; minimal console pages ADM-30 to ADM-32; a staging-only pilot script for one Tatva editorial test design.
- A walk of 12 steps (estimate), tasks T01 to T31, risks and cuts, TC3-Q1 to TC3-Q7.

**Holder-user reader walk:** every non-test reader of `owner_user_id` was checked (`TC3-PLAN.md` section 8). Guards are needed in the deletion service and job, the people lists, account actions and sign-in; the duplicate checks benefit; the other readers use their own tables' owners. Relaxing `files.owner_user_id` was rejected.

**Facts changed since the Part folder was written (5 Nov):** migrations now run to 0029 and seeds to 022 on main; contracts 0.44.0, so TC-3 takes 0.45.0 or later; settings count 64 (`packages/db/src/migrator.test.ts:113`). No other cited file changed. `02-FACTS-DECISIONS-AND-DEFAULTS.md` is updated.

**Settled in planning beyond the first draft:** no `contact` column on sources; `evidence_file_id` restricts deletion; one view for the reader rule; the style filter excludes library designs; no real provider adapter; no separate hotlink error code.

**Numbers:** `0030`, `0031` and seed `023` confirmed in `TATVA-DOCS/30-DIAGNOSIS-AND-TRACKS/RESERVATIONS.md`.

**Waiting on the founder:** TC3-Q1 to TC3-Q7 (defaults built if no answer); counsel and provider gates before any switch-on.

## For phase TC3.1 (6 Nov 2026)

Schema and rights record. Branch `track-c/tc3-content-library` in `.wt-track-c`, cut from `main` at `0fdcdea` (already created before this phase, so step 1's switch was skipped). Nothing pushed, merged or deployed; no `pnpm check` ran (only the touched packages' tests, typecheck and lint).

**Migrations and seed**
- `packages/db/migrations/0030_file_purpose_library_asset.sql`: the one `ALTER TYPE file_purpose ADD VALUE IF NOT EXISTS 'library_asset'`, nothing else.
- `packages/db/migrations/0031_content_library.sql`: enums `library_asset_status` (thirteen values) and `content_channel`; tables `content_sources`, `content_licences`, `library_assets`, `library_asset_events`; the licence guard trigger (terms immutable, `expires_at` only earlier, never deleted); the view `library_designs_eligible`; the "Tatva library" holder user `7a7e11b0-0000-4000-8000-000000000001` (`+910000099999`, suspended, reason `other`); grants as the plan, including the worker's `UPDATE (status, updated_at)` on `studio_designs`.
- `packages/db/seeds/023_library_settings.sql`: `library.min_long_edge` (1,200 feed and 1,600 editorial px, PROPOSED), `library.import` (`max_per_run` 20, PROPOSED), `library.two_person` (off), and `limits.rate.library_import_per_hour` 1 (PROPOSED estimate). **Settings count after seed 023: 67** (64 on main plus three new keys; the `limits.rate` addition is a key inside an existing row).

**Tables added (four):** `content_sources`, `content_licences`, `library_assets`, `library_asset_events`. `ALL_TABLES` gains them as `M14_LIBRARY_TABLES`; the Drizzle mirror in `packages/db/src/schema.ts` has the two enums, four tables, the `library_asset` purpose and `LIBRARY_HOLDER_USER_ID` (also exported from `@tatva/db`). The view is read with raw SQL and has no mirror.

**Contracts:** `FilePurpose` and `SERVER_ONLY_PURPOSES` gain `library_asset`; `LicenceId` gains the four agreement names; `RightsRecord` gains `allowed_ai_features`, `allowed_ai_training`, `hotlink_only`, `licence_record_id`; `library.ts` gains the four row shapes and three small enums; the `LibraryStatus.licensed_content` comment is reworded (X-14). CHANGELOG under "Unreleased (track C, part 3)". The generated OpenAPI document is unchanged.

**Core:** `rightsCompleteness` checks a `licensed` file under an agreement licence against a new list (`licence_id`, `licence_record_id`, `author`, `attribution_text`, `review_due_at`); `RIGHTS_REQUIRED` is unchanged, so provider and Tatva-owned verdicts, `SAMPLE_RIGHTS` and the MB-6 fixtures keep their results. New exports `AGREEMENT_LICENCES`, `AGREEMENT_RIGHTS_REQUIRED`.

**Tests (touched packages):** `@tatva/db` 131 (main 117), `@tatva/core` 214 (main 208), `@tatva/contracts` 165 (main 159); typecheck and lint clean in all three. The db cases cover each schema invariant: source and URL never-list, the thirteen licence names and NC, ND and never-list refusals, attribution required, licence terms immutable with expiry only earlier, no licence delete (no grant for `tatva_admin`, trigger refuses everyone), each status CHECK on `library_assets`, title and summary lengths, one asset per file, events append-only for every role, the exact grant matrix, the view's gates (asset or licence expired, file not approved, design hidden, takedown, external file only with the switch on), and the holder user.

**Holder-user trigger check (open in the plan):** the only non-internal trigger on `users` is `users_set_updated_at` (BEFORE UPDATE, 0001); there is no rule on `users`. A test lists every foreign key that references `users(id)` and confirms no row in any of those tables points at the holder after the migration. Inserting the holder creates no other rows.

**Where the build departs from the plan**
- `content_licences.created_by_staff` is `ON DELETE RESTRICT`, not `SET NULL`. It is one of the guarded columns, so a `SET NULL` cascade would be refused by the guard trigger, the same reason the plan gives for `evidence_file_id`. No code deletes staff rows (grep, 6 Nov 2026).
- The plan's separate `GRANT SELECT ON library_asset_events ... TO tatva_admin` repeated a grant already given; it is folded into one line. Grants are otherwise as written.
- The phase file says "a file is required from licensed onward"; the plan's DDL (`library_assets_file_ck`) and graph allow `licensed` without a file (an asset is created in `licensed`, then uploaded). The DDL was kept; the test proves a file is required from `uploaded` onward.

**Left for TC3.2:** the status graph function, services and routes; the setting keys for the new settings in `apps/api/src/modules/settings/keys.ts`; holder guards in deletion, people lists, account actions and sign-in; API and worker test suites that truncate or count `users` should be checked against the holder row when the full check runs.

## For phase TC3.2 (6 Nov 2026)

Library service and the status graph, on `track-c/tc3-content-library`. Nothing pushed, merged or deployed; no `pnpm check` ran (touched packages and the named api and worker suites only).

**Core:** `packages/core/src/content/library-graph.ts`: `libraryTransition(from, to, facts, actor)` and `LIBRARY_EDGES`, the 21 edges of `TC3-PLAN.md` section 5.1 (two of them creates). Refusals: `final` from `removed` or `rejected`, `edge_not_allowed`, `system_only`, else the named missing items.

**Routes added (14, all under `/api/v1/admin/studio/library/`, staff realm; every staff role reads, `ops` and `super_admin` write; reason R unless marked):**

| Method | Path |
|---|---|
| GET, POST | `sources` |
| PATCH | `sources/:id` |
| GET, POST | `licences` |
| PATCH | `licences/:id` |
| GET, POST | `assets` |
| GET, PATCH | `assets/:id` |
| POST | `assets/:id/relink` (C1) |
| POST | `assets/:id/upload` |
| POST | `assets/:id/upload/complete` |
| POST | `assets/:id/transition` (C1) |

Staff routes 67 to 81 (`admin-rbac-matrix.e2e.test.ts`); the route surface and the OpenAPI path list carry them. `bulk`, `duplicates` and `import` wait for TC3.4 and TC3.5.

**API:** `apps/api/src/modules/library`: `library-records.service.ts` (sources, licences), `library-assets.service.ts` (assets, upload, relink, transitions; one transaction per move that locks the asset, reads the facts, asks the graph, then writes the asset, the Studio design, the `library_asset_events` row, one audit row and the `library_asset_transitioned` server event), `library-shared.ts`, the controller and module. `FilesService.createLibraryFile` and `completeLibraryFile` make and complete a holder-owned `library_asset` file with the licence snapshot in `files.rights`. Audit actions: `library.source_create`, `library.source_update`, `library.licence_create`, `library.licence_update`, `library.asset_create`, `library.asset_update`, `library.asset_relink`, `library.upload`, `library.transition`. Setting keys `library.min_long_edge`, `library.import`, `library.two_person` registered.

**Holder guards (D-TC-52):** OTP request for `+910000099999` answers `VALIDATION_FAILED`; the people list, search, person record and reveal leave the holder out; suspend, reinstate and revoke answer 404; the deletion request route refuses it; J-10 sets a holder deletion request to `exception` and never erases it.

**Contracts:** request and result shapes, five error codes, OpenAPI paths (generated file updated), CHANGELOG under "Unreleased (track C, part 3)". `library_asset_transitioned` now has an emitter (removed from `NO_EMITTER_YET`).

**Tests:** core 227 (main 208); contracts 170 (main 159); api `library.e2e.test.ts` 17 new, so api 1,088 against main's 1,071 (estimate by addition; the full suite was not run). These ran green: route-coverage, rbac matrix, event-coverage, settings-keys, admin-people, admin-account-actions, auth, otp-test-numbers, deletion, files and admin-audit-coverage. Worker `deletion.test.ts` gained one case (holder never erased). `purge.test.ts` listed every user row and now expects the holder too (the holder-row issue TC3.1 flagged). db 131, no change.

**Where the build departs from the plan**
- `PATCH assets/:id` also takes `source_id` and `licence_id` while the asset is before `licensed`, so a research reference can gain its source and licence. Afterwards new terms go through re-link.
- `uploaded` to `metadata_pending` is a system edge with no caller yet; the e2e test calls `LibraryAssetsService.systemTransition` as the J-12 stand-in. TC3.4 wires J-12.
- `licence_evidence` is met by the licence's evidence file or the source's agreement reference (the same pair `consent_ref` reads).
- The licence checks (hotlink, display, commercial, expiry, start) also run on `licensed` to `uploaded` and at publish. `content_kind_refused` also runs at approve. New missing items: `removal_not_rejected`, `relink_or_review_due`, and for re-link `licence_source_mismatch` and `licence_kind_mismatch`.
- Never-list source names and licence URLs answer `LIBRARY_CHANNEL_REFUSED` with `details.reason = 'never_list'`. NC, ND or never-list licence types fail validation (400).
- Upload complete before the bytes arrive answers the existing `UPLOAD_MISSING`, not `FILE_NOT_READY`.
- A metadata patch on a published asset also updates its live design's title, summary, category and search text.
- The asset detail has no duplicate hints yet (TC3.5 duplicates route).
- `ADMIN_OPS_ROUTES` is unchanged: no Studio route has ever been in it.

**Left for TC3.3 and later:** the member reader routes and `publicFile` branch (TC3.3); J-12 calling the `uploaded` to `metadata_pending` move, J-35, J-34, J-36 and `LIBRARY_IMPORT_REFUSED` (TC3.4); removal hooks, bulk, duplicates, console and pilot (TC3.5).

## For phase TC3.3 (6 Nov 2026)

The rights-first reader and the app labels, on `track-c/tc3-content-library`. Nothing pushed, merged or deployed; no `pnpm check` ran (touched packages and the named suites only). No migration, seed or setting changed.

**Routes added (2, member realm, optional sign-in, 404 while `features.studio` is off):**

| Method | Path | Answer |
|---|---|---|
| GET | `/studio/feed` | `StudioFeedList`: idea and library designs in one published order; query as `GET /studio/designs`; cursor scope `studio_feed`; limits L-STUDIO and the guest bucket |
| GET | `/studio/library-designs/:id` | `LibraryDesignDetail`: the design, source name, kind tag, attribution, colours, related of both kinds; 404 `STUDIO_DESIGN_NOT_FOUND`; limit L-STUDIO-D |

**API:** `library/library-reader.ts` (`LibraryReader`, exported by the library module) is the only reader of library designs: `candidates(filters)` (the keyset branch), `designs(ids)` and `one(id)`, all over `library_designs_eligible`, plus an active Studio category and a display derivative. `studio.query.ts` gains `studioMixedPageQuery` (a `UNION ALL` of `candidates()` as it stands and the reader's branch, keyset `(published_at, id)` descending) and `studioIdeaDesignsQuery` (idea rows by id, shaped by `decorate()`); nothing above them was edited, so `candidates()`, `decorate()`, `studioFeedQuery`, `studioDetailQuery`, `studioSearchQuery` and `designsForPhotosQuery` and their `source_kind = 'idea'` predicates are unchanged. `studio.service.ts` gains `feed` and `libraryDetail`; `studio.controller.ts` the two routes; the Studio module imports the library module. `labelFor` moved to `library-shared.ts` so the publish write and the reader share one rule. `publicFile` (`discovery/public.service.ts`) gains a third branch: a file in `library_designs_eligible` while `features.studio` is on; variants stay `display`, `thumb`, `w400`, `w800`. `studio_feed_served` fires per feed page with its existing props.

**Contracts:** `LibraryDesignLabel`, `LibraryDesign`, `StudioFeedItem`, `StudioFeedList`, `LibraryDesignDetail` (appended to `studio.ts`); `StudioContentLabel` gains `tatva_editorial`; two OpenAPI paths (generated file updated); CHANGELOG under "Unreleased (track C, part 3)".

**Mobile:** `lib/studio.ts` (`studioFeedPath`, `studioItemHref`, `studioApi.feed`, `studioApi.libraryDetail`, cache key `studio-feed:first`; the old `studio:first` key is no longer read). `StudioFeed.tsx` reads `GET /studio/feed`. `DesignTile.tsx` gains `libraryItem` and `feedItem`. `IdeaTile` gains an optional `tag` (drawn where "Sample" goes; "Sample" wins) and reads a tagged, unsaveable tile by its name alone. New `LibraryDesignScreen.tsx`, `ContentKindLine.tsx`, `AttributionFooter.tsx` (caption role, secondary tone, link only when given, opened with `Linking`), route `app/studio/library/[id].tsx`, screen map `studio/library/[id]` to ST-02. Copy in `components/studio/copy.ts`. Theme tokens only (token lint clean).

**Tests:** api `studio-library.e2e.test.ts` 19 new (mixed order, deep-equal idea items for five filter sets, cursor scopes both ways, studio off, event props, detail fields, kinds on their own routes, seven gates each alone plus the external switch, frozen routes, public images). Ran green: studio-library, route-coverage, event-coverage, studio, studio-search, canvas-feed, library, discovery-public, studio-admin, mb2-foundation, verified-only-sweep, `public.service.test.ts`. api 1,107 (1,088 plus 19, estimate by addition). contracts 172 (170 plus 2). mobile `studio-library.test.tsx` 12 new; `tc2-app`, `studio-screens`, `screen-ids` and the canvas and ideas suites that draw `IdeaTile` green; mobile 1,904 (1,892 plus 12, estimate by addition). Typecheck and lint clean in api, contracts and mobile.

**How the frozen routes were proven unchanged:** the suite records the raw bodies of `GET /studio/designs` (three filter sets, every page), two `GET /studio/designs/:id` (guest and member), three `POST /studio/search` and two `GET /canvas/feed` walks before any library row exists, then again after fourteen library designs exist (some later hidden by the gate tests) in the same categories and words, with `features.licensed_content` off and on. The bodies are equal byte for byte except each cursor's `exp` stamp and signature (issue time); the cursor position and filter hash are compared. No body contains a library design id. The existing frozen-route suites pass untouched.

**Where the build departs from the plan**
- The existing ST-01 tests in `studio-screens.test.tsx` (feed helper and two path assertions) and `tc2-app.test.tsx` (the "ST-01 additions" block) now mock `/studio/feed` with each design as an `idea_design` item, because ST-01 reads the new route. Their assertions are otherwise unchanged; ST-02 idea tests are untouched.
- The public image branch also needs `features.studio` on, so a library image is never served while the Studio is off (the plan's branch read only the view).
- The reader also requires an active Studio category and a display derivative, which the view does not check; `publicFile` does not require the category.
- A library tile is read as "{title}, from {source}" with no "saved" or "not saved", as it cannot be saved.
- Share on ST-02 for a library design sends `{public web origin}/studio/library/{id}`; the website has no Studio page yet, so the link opens nothing on the web until one exists (TC3-Q note for TC3.6).
- The "no longer available" state keeps its title and button and uses a library line ("withdrawn by its source") instead of "removed by its professional".

**Left for TC3.4 and later:** J-12 calling `uploaded` to `metadata_pending`, J-35, J-34, J-36 (TC3.4); takedown hooks, bulk, duplicates, console and the pilot (TC3.5); a website page for a shared library design link; library designs in search (Phase 4) and the Canvas feed (TC3-Q2).

## For phase TC3.4 (6 Nov 2026)

Worker jobs for expiry, review and import, on `track-c/tc3-content-library`. Nothing pushed, merged or deployed; no `pnpm check` ran. No migration, seed or setting changed.

**Worker:**
- `content/library-moves.ts`: the worker's system moves. It reads the graph facts the way the API reads them, with the asset locked, asks `libraryTransition`, and writes the asset, the design hidden when leaving `published`, the library event, a system audit row and `library_asset_transitioned` (never forwarded; a create writes no server event, as in the API).
- `content/library-expiry.ts`: J-35 `library-expiry-sweep`, hourly on `maintenance`. It runs whatever the switch says and uses one transaction per asset.
- `content/licence-review.ts`: J-34, extended. Off, it still returns `{ skipped: 'disabled', held: 0 }`. On, it also sends `approved` and `published` assets on a licence past `review_due_at` to `under_review` (result `reviewed`).
- `content/library-import.ts`: J-36 `j36-library-import`, on demand, one attempt. It has the `LibraryProvider` and `ProviderItem` interfaces and `FixtureProvider`, the only adapter. The deployed registry is empty, so a run passing every other gate ends `no_adapter`; no provider key is read.
- `content/fingerprint-hold.ts`: `libraryTooSmall` (reason `too_small`) and `libraryDuplicates`.
- `media/process-file.ts`: a `library_asset` file now ends `pending`, not `not_applicable`. Before this phase J-12 would have broken `files_not_moderated_ck` on any library file. Holds make it `flagged`, and after processing the asset moves `uploaded` to `metadata_pending` when the graph allows.
- `main.ts`: J-35 is scheduled hourly, and J-35 and J-36 are handled with a media producer for J-12.
- `@tatva/storage`: `LIBRARY_IMPORT_JOB`, `LibraryImportData`, `libraryImportJobId`.

**API:** `library-import.service.ts` and `POST /admin/studio/library/import` (super admin, reason R, 202 `{ run_id }`). It refuses with 409 `LIBRARY_IMPORT_REFUSED` `details.reason` for production, the switch off, and an unusable source or licence. It writes `library.import_start` and queues J-36 with `attempts: 1`. Staff routes: 82.

**Contracts:** `LibraryImportRequest`, `LibraryImportStarted`, `LibraryImportRefusal`, `LIBRARY_IMPORT_LICENCES`, error `LIBRARY_IMPORT_REFUSED`, the OpenAPI path (generated file updated) and the CHANGELOG.

**Docs:** `docs/deploy.md` has the J-35, J-34 and J-36 lines, and lists `PIXABAY_API_KEY` and `OPENVERSE_TOKEN` as staging and local only, and not set.

**Tests:**
- **Worker:** `test/library-jobs.test.ts` adds 8. A socket guard fails the suite on any connection to a host other than this machine, and `fetch` is stubbed to fail, so neither a page URL nor any provider is reached. The full worker suite passes: 122 tests in 16 files.
- **API:** 2 new route cases in `library.e2e.test.ts`. These pass: `library`, `route-coverage`, `event-coverage`, `admin-rbac-matrix` (count now 82) and `admin-audit-coverage`. API total 1,109, by addition.
- **Contracts and storage:** contracts 174 (2 new); storage 7 (1 new).
- Typecheck and lint are clean in worker, api, contracts and storage.

**Where the build departs from the plan**
- The item refusals the plan gives as "skip a known provider id" are counted as `duplicates`. A same-id repeat in one run or across runs is not stored. A sha256 match with a library or portfolio file, or a removed fingerprint, is stored with `quality.duplicate_of` (`removed:{id}` for a fingerprint), so the approve move refuses it until staff decide.
- A pHash match is found by J-12 after processing, not by the import, because the import never decodes the image. It sets `quality.duplicate_of` the same way and writes `library.duplicate_suspected`.
- An item whose stated licence differs from the licence row is skipped (`skipped`), never stored.
- Imported assets take `content_kind` `editorial`, so they need the editorial minimum edge (1,600 px, PROPOSED).
- The route also checks the source and licence before queueing, so most refusals reach staff at once. The worker checks every gate again, plus the adapter and the pace.
- J-34 sends `approved` and `published` assets back to review. `expired` assets are left alone.
- The pace counts the runs in the last hour that were not refused.

**Left for TC3.5:** the removal hooks (`takedown_requested`, `removed`, rejection restore), bulk, the duplicates route (and a way for staff to clear `quality.duplicate_of`), the console pages ADM-30 to ADM-32 with the import form, and the staging pilot.

## For phase TC3.5 (6 Nov 2026)

Remaining admin routes, takedown, the lean console and the staging pilot, on `track-c/tc3-content-library`. Nothing pushed, merged or deployed. No migration, seed or setting changed. **The full `pnpm check` (step 3) was not run in this session: the founder runs it.** Only the touched packages' tests, typecheck and lint ran, plus the named api suites.

**Routes added (3; staff routes now 85):**

| Method | Path | Roles, reason |
|---|---|---|
| POST | `/admin/studio/library/assets/bulk` | ops, super_admin; C1 |
| POST | `/admin/studio/library/assets/:id/clear-duplicate` | ops, super_admin; C1 |
| GET | `/admin/studio/library/duplicates` | every staff role |

The `assets` list filters (status, channel, source, category, expiring within n days) and paging were already built in TC3.2; the list now also answers `counts` per status. Audit actions added: `library.bulk`, `library.duplicate_clear`.

**Takedown (D-TC-53):** `api/src/modules/library/library-ops.service.ts` holds the hooks, called by `admin-content/content-ops.service.ts` inside its own transactions. Opening a removal request on a published library file moves the asset to `takedown_requested` (system move) and hides its design at once, so it leaves the feed, detail, related and the public image route. Resolving `removed` moves the asset to `removed` (with `removed_at`) before the existing `killFile`, which marks the file removed, fingerprints it and queues the purge; the original stays private. A rejection or withdrawal puts it back to `published` when every publish rule holds. The asset's moves show in the `removal.create` and `removal.resolve` audit rows.

**Console (apps/web):** ADM-30 `/studio/library` (assets with 14 status tabs and counts, a Duplicates view, skeleton rows, per-tab empty lines, load failure with retry, Add asset); ADM-31 `/studio/library/[id]` (photo behind an audited signed link, or a reference URL as plain text; rights panel; details form; upload; the moves `LIBRARY_EDGES` allows, with refusals item by item; re-link; clear the duplicate mark; history); ADM-32 `/studio/library/sources` (sources and licences tables, create forms, licence date edits, the Super admin import form). Nav: "Library" after "Studio" in Platform, screen ADM-30; the rail now marks only the deepest matching section. Screen ids come from `COMMUNITY_SCREENS`.

**Pilot:** `packages/db/src/sample-content/library-pilot.ts`, CLI `cli.js library-pilot` (command in `docs/deploy.md`).

**Tests (by addition against the TC3.4 counts; the full suites were not run except where named):**
- api: new `test/library-takedown.e2e.test.ts` (13), so 1,122 against 1,109. Ran green: library-takedown, library, studio-library, route-coverage, admin-rbac-matrix (85), event-coverage, admin-audit-coverage, mb6-content (existing removal tests unchanged), admin-files, ai-intake.
- contracts 177 (174 plus 3); OpenAPI regenerated.
- db 151 (131 plus 20); full db suite ran.
- worker 123 (122 plus 1); full worker suite ran.
- web vitest 296 (276 plus 20); Playwright `e2e/library.spec.ts` 6 cases on desktop and mobile (12 runs) and `studio.spec.ts` green against a local production build and the stub API.
- Typecheck and lint clean in api, worker, web, contracts and db; token lint clean.

**Where the build departs from the plan**
- Bulk takes `category_slug` (as `PATCH assets/:id`), not `category`, and answers `{data, done, refused}`. Any `under_review` move except from `metadata_pending` is refused per id as `licence_change`; approve is refused as `checklist`.
- New route `clear-duplicate` (not in the plan) so staff can clear a duplicate mark; the old mark is kept as `quality.duplicate_cleared`.
- `LibraryAssetList` gains `counts` (admin shape, unreleased) for the status tabs.
- A removal resolved `removed` on an asset still `under_review` or `approved` moves it to `rejected`; earlier statuses are left (the file is removed, so publish refuses `file_removed`).
- A rejection that cannot restore (for example the licence ended meanwhile) leaves the asset in `takedown_requested`; the missing items go into the audit row.
- Restoring after a rejection sets a new `published_at`, so the design returns at the top of the feed.
- J-12 gap fixed: a library re-upload matching a removed fingerprint was flagged but still moved on, and staff approval would have approved the file. J-12 now also marks the asset `quality.duplicate_of = 'removed:{fingerprint id}'` (the import's form), so approve refuses `duplicate`.
- Every staff role may view a library file through `GET /admin/files/:id` (audited with the access reason); before, only held files were viewable, so ADM-31 could not show an approved photo.
- Bulk select, scheduled publishing and analytics stay for Phase 12; bulk is API only.
- The pilot guard checks the console and public hosts (`ADMIN_ORIGINS`, `PUBLIC_WEB_URL`) and `RAILWAY_ENVIRONMENT_NAME` as well as `APP_ENV`. It copies the sample photo `balcony-plants-view` (1,600 px long edge, the editorial minimum) from the repo, not from a staging sample file.

**Left for TC3.6:** run `pnpm check` alone and record each package's count; confirm the staging `ADMIN_ORIGINS` and `PUBLIC_WEB_URL` hosts match the pilot guard before running the pilot; rebase, version (0.45.0 or later), merge, deploy, the pilot run, smoke, EAS update and the walk.

## For phase TC3.6: merge, deploy, update and the walk (6 Nov 2026)

- **Rebase** on main `52a2d1f` (TB-6 merged first with 0.45.0): changelog conflicts only, both sides
  kept; no migration, seed or count of TB-6 overlaps (settings 67, staff routes 85). Contracts
  **0.46.0** (`9368ea5`).
- **Check after the rebase**, alone: format, lint and typecheck clean; contracts 177, core 227, db
  151, worker 123, web 296, ai 43, design 31, storage 7, tokens 4; app 1,907 of 1,909 with
  `discover-screens` and `portfolio-editor` timing out under load (90 of 90 alone); the API suite,
  stopped by that failure, then ran alone: 1,128 tests in 106 files; scripts 22; app lint clean.
- **Merge** `a1a30f5` (`--no-ff`, main checkout), pushed. CI green on `a1a30f5` (lint, typecheck,
  test, build; web smoke; AI evaluation; secret scan; workflows); images green.
- **Staging:** api, worker, web, edge and edge-admin SUCCESS; the api deploy logged `applied: 0030,
  0031` and seeded `023_library_settings.sql`; `/healthz` 200; `STAGING_FEATURES` does not hold
  `features.licensed_content`, so it stays off.
- **Pilot:** `library-pilot` run once as the migration owner: asset
  `5c1c1960-25c3-47a3-b819-45ce7040b63a` published, design `d7187e90-cdad-4a12-94b0-7d4ef5d4bdc1`, 5
  moves. Found: the documented `sh -c '...'` form loses its command through `railway ssh` and exits 0
  with no output; `docs/deploy.md` and the `cli.ts` comment now pass one quoted string.
- **Smoke** (guest, then test number 9000000004 signed in once; code and token never printed):
  `GET /studio/feed` 78 items, 77 idea designs and the pilot (`tatva_editorial`, seed, source "Tatva
  editorial"); `GET /studio/library-designs/:id` 200 with the attribution "Photo for Tatva (staging
  test image)"; the display, w800 and thumb images answer (302 to storage), the original 404; `GET
  /studio/designs` (77), `GET /canvas/feed` (105) and `POST /studio/search` hold no library design
  and keep their keys; `/admin/studio/library/assets` 401 for a guest and for a member; the import
  route was not called; sign out 204. No staff account created.
- **EAS Update** on channel preview, runtime 0.3.0, Android and iOS, from `e3f88ca` (main, which
  also carries TB-7's merge): update group `b76aebe3-06e0-4a47-815f-1e77cf34da94`. No simulator.
- **Walk:** `TATVA-DOCS/17-BUILD-ROADMAP/phases/WALK-TC3.md`, 12 steps (F-001 to F-012), F-009 to
  F-012 "Needs your staff sign-in", tracker "Tatva content library walk",
  https://claude.ai/artifact/PKLLzS9Qh7eZHFsydve81x (db, user, assets), probe mark round trip passed.
  F-004 notes that the shared link has no web page yet.

## For phase TC3.7: records (6 Nov 2026)

Records only. No code, migration, seed or setting changed; nothing was committed, pushed or deployed; no check ran. The worktree `.wt-track-c` was not touched. The `RUN_ORDER.md` tick for step 12 is left to the founder.

**Platform docs:**
- `docs/development-phases.md`: row "Content library and rights-first reader (Track C, TC-3)".
- `docs/content/licensed-ingestion.md`: update note; the strategy section 7 corrections (Pexels out while key issuance is paused; Pixabay written confirmation; tier 1b for contributor, manufacturer and creator agreements; Unsplash and TC3-Q7); the new rights fields; new section 10 with what TC-3 built and the switch-on gates.
- `docs/deploy.md`: unchanged. TC3.4 already lists `PIXABAY_API_KEY` and `OPENVERSE_TOKEN` as staging and local only, and not set.
- `docs/runbooks/studio-curation.md` (new, X-13) with a rights section (4), takedown (5), the switch-on gates in one place (6) and the pilot (7); linked from `docs/runbooks/README.md`.
- `docs/community-conventions.md` section 5: "Licensed" and "Tatva editorial" rows and the as-built label rule.

**Knowledge base and status:** `17-BUILD-ROADMAP/05-STATUS-AND-SEQUENCE.md` (TC-3 row), `30-DIAGNOSIS-AND-TRACKS/report/07-TRACK-C-COMMUNITY.md` (TC-3 done and what Phases 4, 6, 11 and 12 inherit), `30-DIAGNOSIS-AND-TRACKS/RESERVATIONS.md` (0030, 0031, 023 and 0.46.0 MERGED in `a1a30f5`), and in `29-KNOWLEDGE-BASE`: `03_DESIGN_STUDIO/IMAGE_CONTENT_PIPELINE.md` (sections 2, 3, 5), `04_DATA_AND_TRAINING/DATA_GOVERNANCE.md` (AI flags), `01_PRODUCT_VISION/FEATURE_MAP.md`, `00_MASTER_INDEX/DECISION_REGISTER.md` (KB-D-313 to KB-D-334 for D-TC-37 to D-TC-58), `00_MASTER_INDEX/CHANGELOG.md`, `03_DESIGN_STUDIO/COMMUNITY/CONTENT_INGESTION_PIPELINE.md` (statuses) and `OPEN_QUESTIONS_AND_DECISIONS.md` (CP-04, CP-14, CP-18).

**Open:** TC3-Q1 to TC3-Q7 (defaults built); the counsel and provider gates (`docs/runbooks/studio-curation.md` section 6); the founder walk (`WALK-TC3.md`). Next in the run order: step 13, community Phase 4 (search and discovery), plan first.
