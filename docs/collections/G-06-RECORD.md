# G-06 record: collections admin, ingestion and moderation

Date: 25 Nov 2026. Branch `claude/track-g-06-collections-admin`, cut from `main` `b5426658`, in the single Track G session (founder, 25 Nov 2026).
Prompt: `docs/implementation-prompts/G-06-COLLECTIONS-ADMIN-INGESTION.md`. Numbers taken: seed **069**, contracts **0.140.0**; **no migration**.

## 1. Inspect first

- G-05 tables and the read view are in place; the write guard on `collection_items` is the licence check, so the admin service maps its messages to error codes and the UI cannot bypass it.
- Library pipeline reused as is: sources, licences, assets, staff upload (`POST /admin/studio/library/assets/:id/upload`, J-12 processing and moderation), publish with the existing checklist and `library.two_person`, J-36 import (Super admin, `FixtureProvider` only, refused in production and while `features.licensed_content` is off), J-35 expiry, removal requests and fingerprint holds (J-36 already holds an image whose fingerprint is in `removed_fingerprints`; covered by the existing library job tests). The Collections Ingestion page links to these screens instead of copying them.
- **Real provider: none.** No content source has a licensed provider adapter, and `scripts/content/licence-dry-run.mjs` has no named provider to check. So: "no licensed provider on file: imports limited to FixtureProvider and staff upload". No real provider import ran.
- Tag suggestions: `ai-tag-suggest` writes `file_features.tag_suggestions` only when `ai.tagging.enabled` is true (off, OD-05) and never writes tags. So the queue says "Suggestions not set up yet"; staff tag by hand. Suggestions from a `fake` tagger model are never shown outside local and test.

## 2. Task 7 note (review-queue table): not needed

The tagging queue is a query: collection items with no node, or with a spec value whose state is `ai_read`, joined to `file_features.tag_suggestions` for the image. A confirm is a `PATCH` that turns the value's state to `staff` (audited as `collections.item.confirm`, with the confirmed keys). No `collection_review_items` table and no migration.

## 3. What was built

- **Admin routes** (18, `apps/api/src/modules/collections/collections-admin.controller.ts`): `GET, POST /admin/taxonomy/nodes`, `PATCH /admin/taxonomy/nodes/:id`, `GET, PUT /admin/taxonomy/nodes/:id/spec-fields`, `GET, POST /admin/collections`, `GET, PATCH /admin/collections/:id`, `POST /admin/collections/:id/publish` and `/unpublish`, `POST /admin/collections/:id/items`, `POST /admin/collections/:id/items/reorder`, `PATCH, DELETE /admin/collections/:id/items/:itemId`, `GET /admin/collections/tagging`, `/expiry`, `/ingestion`. Support reads; Operations and Super admin write; every write takes `X-Action-Reason` and writes one audit row in the same transaction (`taxonomy.node.create|update|publish|unpublish|retire`, `taxonomy.spec_fields.update`, `collections.create|update|schedule|publish|unpublish`, `collections.item.add|update|confirm|remove|reorder`). The group answers `404 FEATURE_OFF` while `features.design_collections_admin` is off.
- **Rules**: node draft to live only with at least `collections.min_live_items` live items (`COLLECTION_THIN`); retire needs a live replacement when items are filed (`TAXONOMY_IN_USE`) and moves the items to it; publish needs the same thin-page rule; an item twice answers `COLLECTION_ITEM_EXISTS`; edits and reorders carry the order or time the screen showed and answer `COLLECTION_STALE` with the current state when someone saved first.
- **After a public change**: facet cache cleared, `studio_search_text` rebuilt for the designs, `sitemap-refresh` queued (one per minute at most).
- **J-49 `collections-schedule`** (worker, maintenance queue, every 15 minutes; TD-15 notes this queue is crowded, G-26 may move it): scheduled collections publish at `published_at`, live or scheduled ones unpublish at `unpublished_at`, and a live collection that fell below the thin-page rule (licences expired) comes down; rows claimed with `FOR UPDATE SKIP LOCKED`; a system audit row each.
- **Console** (`/collections`, `/collections/[id]`, `/collections/taxonomy`, `/collections/ingestion`, `/collections/tagging`, `/collections/expiry`): Collections nav group shown only while the switch is on; builder with Move up, Move down and a typed position (the keyboard and single-pointer alternative to dragging, WCAG 2.5.7), pin, remove, add by Studio design id, publish, unpublish, schedule; taxonomy with Make live and Retire with replacement; tagging with Confirm per AI-read value; expiry; ingestion with source counts and links to the library, removal requests and image review. No "Start import" and no "Suggest tags" button (nothing to start them with). Support sees no write control.
- **Seed 069**: `features.design_collections_admin` off; `collections.expiry_warning_days` 30 (a target).

## 4. Tests and checks

| Check | Result |
|---|---|
| `@tatva/api` `admin-collections.e2e.test.ts` (switch, roles, missing reason, node create, spec fields, thin-page refusal on go-live, retire without and with replacement (items move), create, licence refusal, thin-page refusal on publish, duplicate item, publish and public read, reorder with stale order 409, edit with stale time 409, schedule, unpublish, remove, tagging confirm, expiry, ingestion, audit rows with reason) | 8 passed |
| `route-coverage`, `rate-limit-coverage`, `admin-audit-coverage` (new G-06 block: every write route listed with its actions, actions in code and read back, reason on every write handler), `settings-keys` | 148 passed |
| `admin-rbac-matrix` (staff route count now 159; new block: Support reads, only Ops and Super admin write on all 18 routes) | 9 passed |
| `@tatva/worker` `collections-schedule.test.ts` (publish and unpublish on time with the clock passed in, thin-page take-down, seasonal left alone, second run no-op) and `library-jobs.test.ts` | 13 passed |
| `@tatva/web` vitest (full) | 1538 passed, 1 failed: `copy-lint`, the 5 em dashes in Spatial files, **pre-existing** |
| New `collections-screens.test.tsx` (nav only when on, each page in its states, Support without write controls, reorder by buttons and typed position) | 8 passed |
| `e2e/console-collections.spec.ts` (Ops, every page at 375, 768, 1280; no sideways scroll at 768 and 1280) | 3 passed |
| `@tatva/contracts` vitest | 524 passed |
| API, web and worker typecheck | pass |
| `node --test scripts/content/licence-dry-run.test.mjs` | unchanged by G-06 (no edit to the script) |
| `pnpm check` (full) | not run (shared machine) |

Screenshots: `docs/collections/G-06-shots/` (list, builder, taxonomy, ingestion, tagging, expiry at 375, 768 and 1280 px), from the production build against the stub API.

## 5. Gaps

- **Built (26 Nov 2026, gap pass):** drag to reorder in the builder: a handle per row, by pointer (touch too) or keyboard (Space picks up, arrows move, Space drops, Escape cancels, spoken status); the buttons and typed position stay; saved through the existing reorder route with "Save order". Test: `apps/web/src/app/console/collections-screens.test.tsx` (written, not run in this pass).
- Collection preview at 375 and 1280 widths with the G-07 card waits for G-07; the builder shows a plain list.
- **Built (26 Nov 2026, gap pass):** "Edit details" per item: tick the nodes it is filed under and fill the spec fields of those nodes (plus any value it already holds), saved with a reason through the existing `PATCH .../items/:itemId`; only changed values are sent, as staff values, and an emptied value is removed. Test: `apps/web/src/app/console/collections-screens.test.tsx` (written, not run in this pass).
- No real provider import (none on file); no tag suggestions (tagging off).
- Console screens at 375 px are recorded but the console is not designed for phones.
