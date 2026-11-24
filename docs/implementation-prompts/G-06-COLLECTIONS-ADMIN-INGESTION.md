# G-06: Collections admin, ingestion and moderation

| Field | Value |
|---|---|
| Track / branch | G / `track-g/g-06-collections-admin-ingestion` |
| Worktree | `/Volumes/Crucial/Tatva/.wt-g-06` |
| Depends on | G-05 |
| Gate | Real provider imports need a named source with a licence on file and a passing dry run (D-EC-05 pattern: written permission first; D-G-03 default for content sources). Without one, build everything and import only through `FixtureProvider` and staff upload of Tatva-owned files |
| Numbers | Reserve at build time from `TATVA-DOCS/30-DIAGNOSIS-AND-TRACKS/RESERVATIONS.md`. Expected: one contracts minor bump; one seed (settings, flag); a migration only if task 7 needs one |
| Flags | `features.design_collections_admin` (new, seeded off; registry id `design_collections_admin`) gates the console Collections group. Public reads stay behind G-05's `features.design_collections` |
| Docs to read | `docs/07_COLLECTIONS.md` sections 3, 8.2, 10, 11, 14, `docs/api/API_PLAN.md` section 2 (admin rows), `docs/database/DATA_MODEL.md` section 2, `docs/14_ADMIN.md`, `docs/13_BACKEND.md` section 8 (audit), `docs/03_PRODUCT_ARCHITECTURE.md` section 6.4, `TATVA-DOCS/34-VISUAL-DISCOVERY/04-DATASET-AND-LICENSING.md`, `docs/testing/TEST_STRATEGY.md` row G-06 |

## 1. Objective
Give staff a console Collections workspace: taxonomy editor (nodes, children, spec fields, retire and replace), collection builder (add, order, pin, schedule, publish with reason), ingestion runs from registered sources through the existing library pipeline, a tagging queue where AI suggestions are only suggestions, and moderation, removal and expiry views. Every staff write is audited with a reason.

## 2. Inspect first
- G-05 record (options note, final table names) and `apps/api/src/modules/collections/`.
- Library pipeline: `apps/api/src/modules/library/` (`library-admin.controller.ts`, `library-import.service.ts`, `library-ops.service.ts`, `library-records.service.ts`, `library.two_person` setting), `apps/worker/src/content/library-import.ts` (`FixtureProvider` only, no network), `library-expiry.ts` (J-35), `licence-review.ts`, `removal-sla.ts`, `removal-purge.ts`, `fingerprint-hold.ts`, `scripts/content/licence-dry-run.mjs` and its test.
- Media: `apps/worker/src/media/process-file.ts` (J-12 sniff, re-encode, EXIF strip), `moderation.ts` (staff review default), `features.ts`; `apps/worker/src/ai/tag-suggest.ts` (`ai-tag-suggest`).
- Console: `apps/web/src/components/admin/nav.ts`, `AdminShell.tsx`, `ReasonDialog.tsx`, `taxonomy.tsx`, `apps/web/src/app/console/(app)/studio/library/` (and `sources`), `ideas/`, `removal-requests/`, `images/`, `styles/`.
- Audit: `apps/api/src/common/audit/audit.service.ts`, `apps/api/test/admin-audit-coverage.e2e.test.ts`, `admin-rbac-matrix.e2e.test.ts`.
- Record: which library screens can be reused as is; whether a real licensed provider exists with a licence row and a passing dry run (expected: none).

## 3. Dependencies and gates
- G-05 DONE. If G-05 stopped at its stop-and-explain point, skip this prompt and list it.
- Real provider adapter: build the adapter interface use only if a named provider with a recorded licence and a passing `licence-dry-run.mjs` exists. Otherwise write "no licensed provider on file: imports limited to FixtureProvider and staff upload" and build the rest.
- AI tag suggestions run only where `ai.capabilities` for tagging is on and a key exists; otherwise the queue shows "Suggestions not set up yet" and staff tag by hand.

## 4. Tasks
1. Admin routes per `API_PLAN.md` section 2: `GET, POST /admin/collections`, `PATCH /admin/collections/:id`, `POST /admin/collections/:id/publish` and `/unpublish` (reason), `POST /admin/collections/:id/items` (refuses `LICENCE_NOT_DISPLAYABLE`), `PATCH, DELETE /admin/collections/:id/items/:itemId`, `POST /admin/collections/:id/items/reorder`, `GET, POST, PATCH /admin/taxonomy/nodes[/:id]`, `GET, PUT /admin/taxonomy/nodes/:id/spec-fields`. Policies `STAFF(['ops'])` (super_admin passes); every write audited with dotted names (`collections.create`, `collections.item.add`, `collections.publish`, `taxonomy.node.retire`) and a reason.
2. Node lifecycle: draft to live only when the node has at least `collections.min_live_items` live items (thin-page rule, target 12); retire requires a replacement node and answers `TAXONOMY_IN_USE` if items would be orphaned without one.
3. Scheduling: `scheduled` collections publish at `published_at` and unpublish at `unpublished_at` through a maintenance job (deterministic job id, claims the row, audit row by the system actor). Seasonal collections use the same path.
4. Ingestion run view: list library import runs (J-36) with counts, failures and source; start a run for a registered source with a reason; dry run first, always.
5. Staff upload path for Tatva editorial images: upload to `library_asset` purpose, J-12 processing and moderation, source `tatva_editorial`, licence row created with the photographer credit and the terms staff type; two-person publish if `library.two_person` is on.
6. Tagging queue: per item, node, children, spec fields (typed per `collection_spec_fields`), style, colour, material; AI suggestions displayed with their confidence and the words "Suggestion", saved only when staff confirm, stored with state `ai_read` then `staff` on confirm (07 section 8.2).
7. If the tagging queue needs a queue table (for example `collection_review_items`), stop and write a short note; prefer a view over existing `library_assets` status plus `collection_items` first. Migration only if the note shows it is needed.
8. Moderation and removal: link the existing `removal-requests` and `images` console pages from the Collections group; removing a library asset unpublishes its collection items (J-35 and removal purge) and the console shows which collections lost items.
9. Expiry view: items whose licence expires in the next 30 days (setting) and items already hidden.
10. Search and sitemap refresh after publish: call the existing search text refresh and enqueue `sitemap-refresh`.
11. Console nav: Collections group (Taxonomy, Collections, Ingestion, Tagging, Expiry), visible to `ops` and `super_admin` when the flag is on.

## 5. Front end
- Console only, on `@tatva/ui-web` (`DataTable`, `Dialog`, `ReasonDialog`, `Menu`, `Sheet`, `ImageFrame`) and the G-02 icon registry. Reuse `AdminShell`, `PageHeader`, `PageState`.
- Collection builder: drag to reorder plus a keyboard and numeric position alternative (WCAG 2.5.7); pin toggle; schedule fields; preview at 375 and 1280 widths using the G-07 card once it exists (until then a plain preview list).
- No placeholder buttons: "Start import" is absent when no source is registered; "Suggest tags" is absent when suggestions are not set up.
- States: loading, empty ("No collections yet." with Create), error with reference code, permission notice for `support`.

## 6. Back end and database
- Routes in task 1 added to `apps/api/test/route-coverage.test.ts`, `rate-limit-coverage.test.ts`, `admin-audit-coverage.e2e.test.ts` and `admin-rbac-matrix.e2e.test.ts`; OpenAPI register entries.
- Scheduling job on the `maintenance` queue (record that TD-15 notes this queue is crowded; G-26 may move it).
- No member data; J-10 not involved. Staff ids on rows use `ON DELETE` rules from G-05.
- Settings seed: `collections.expiry_warning_days`, `features.design_collections_admin` off.

## 7. AI
- `ai-tag-suggest` only; suggestions never auto-apply. Without a key or with the capability off, the UI says "Suggestions not set up yet". No fake suggestions outside local and test.

## 8. Security and privacy
- Staff realm only; reasons required on publish, unpublish, retire, item removal and import start.
- Licence checks are server-side on every add; the UI cannot bypass them.
- Images in review are signed links with the existing access-reason header where required.
- No scraping: the import code accepts only registered `content_sources`; `content_sources_never_ck` stays.

## 9. Errors and edge cases
- Adding an item twice to a collection: unique constraint answers a clear conflict.
- Publish a collection with no live items: refused with the thin-page rule message.
- Licence expires while a collection is live: items hide; the collection drops below the rule and unpublishes with a system audit row and a console notice.
- Two staff edit the same collection order: last write wins with a version check, or 409 with the current order.
- Import provider returns an image already in `removed_fingerprints`: held and listed, never published.

## 10. Tests
Only one `pnpm check` at a time across all worktrees. If local SeaweedFS is still broken (TD-70), storage-bound suites and the full turbo check cannot run locally: record each skipped suite and why.
- `pnpm --filter @tatva/api test`: `admin-collections.e2e.test.ts` (each route happy path, wrong role, missing reason, licence refusal, thin-page refusal, retire with and without replacement, reorder conflict), RBAC matrix rows, audit coverage rows.
- `pnpm --filter @tatva/worker test`: scheduler publishes and unpublishes on time (fake timers), expiry unpublishes, fingerprint hold.
- `pnpm --filter @tatva/web test`: console Collections screens in each state; reorder keyboard alternative.
- `node --test scripts/content/licence-dry-run.test.mjs` stays green.

## 11. Acceptance
Done when:
1. Staff can create a node, add spec fields, build a collection from live library or Studio items, order, pin, schedule and publish it, and every write has an audit row with a reason.
2. An item without a displayable licence cannot be added (e2e), and an expired licence hides the item from public reads.
3. The tagging queue stores AI suggestions only after staff confirm.
4. The record states whether a real provider import ran; if not, why.
5. Screenshots of the Collections console pages at 768 and 1280 widths (console is not designed for 375; record its state at 375 too).

## 12. Out of scope
Public pages (G-07); phone (G-08); launch content itself (G-09); homepage curation slots (G-25); new real provider contracts.

## 13. Stop-and-explain points
- A new review-queue table (task 7).
- Any provider adapter that would need network access to a source without a licence on file: stop.

## 14. Reporting
1. Technical report: routes, screens, jobs, numbers taken, tests and results, provider status, screenshots.
2. "What happened, in plain words" with every heading in `/Volumes/Crucial/Tatva/CLAUDE.md`.
3. Update the G-06 row in `docs/implementation-prompts/00_RUN_ORDER.md`.
4. Record numbers taken in `TATVA-DOCS/30-DIAGNOSIS-AND-TRACKS/RESERVATIONS.md`.
5. Merge into local `main` only. Never push without the founder's explicit go-ahead: a push to GitHub `main` is a staging deploy once CI passes.
