# Phase 8 (P8 Discovery and public web): implementation record

Plan: `TATVA-DOCS/17-BUILD-ROADMAP/phases/P8-PLAN.md` (21 Oct 2026, written in phase 3.0; it wins over `02-MASTER-ROADMAP.md` "## P8 Discovery and public web" where they disagree) and the frame list `phases/.p8-design-frames.txt` (318 frames, 269 in scope). Build prompts: `phases/PART-3/`, phases 3.0 to 3.10. Specification: SRS §15 DISCOVERY-001 to 022 and §35 SEO-001 to 011, `07-TATVA-MVP-DATABASE.md` §3.14.4 and J-18, `08-TATVA-MVP-API.md` §1.11, §2.5 and §2.16, `13-TATVA-MVP-ANALYTICS.md` §1.3 and §2.3.4. Status key as in the P1 record.

## Scope

Discovery in the app and the public web profile:

- **Homeowner and guest:** browse and search verified professionals (H-30, H-31), open a profile (H-32), read what Tatva checked (H-33), walk through a project (H-34), and see a basic home (H-10).
- **Professional:** sees Discover too; "View public page" opens their real page.
- **Web:** every verified profile is a server-rendered, shareable page (WEB-PROFILE), `noindex` until launch.
- **Result:** a homeowner finds a verified professional. Part 4 (P9 enquiries) starts from H-32.

| Part 3 phase | What | Status |
|---|---|---|
| 3.0 | Detailed plan and design extraction (no code) | IMPLEMENTED (`P8-PLAN.md`, `.p8-design-frames.txt`) |
| 3.1 | Data, contracts and pure rules (T01 to T08) | IMPLEMENTED (this record) |
| 3.2 | Discovery API: list, search, suggestions, limits, events (T09 to T14) | NOT STARTED |
| 3.3 | Profile, project and home API, public photo serving (T15 to T19) | NOT STARTED |
| 3.4 | Sitemap backend, leads, erasure, sizes (T20 to T24) | NOT STARTED |
| 3.5 | Kit additions, native and web (T25, T26) | NOT STARTED |
| 3.6 | Screens H-30 and H-31, tab sets (T27 to T30) | NOT STARTED |
| 3.7 | Screens H-32, H-33, H-34, guest return, routes (T31 to T36) | NOT STARTED |
| 3.8 | Screen H-10 basic (T37) | NOT STARTED |
| 3.9 | Public web (T38 to T45) | NOT STARTED |
| 3.10 | Load, end to end, staging, records (T46 to T51) | NOT STARTED |

## Phase 3.1 (21 October 2026): data, contracts and pure rules

| Item | Status | Where |
|---|---|---|
| T01 Starting state: the 21 Oct derivative module and the external repository research committed on `poc/native-image-derivatives` (`e81af80`), merged into `main` with `--no-ff` (`eff19f9`) | IMPLEMENTED | D-P8-01 |
| T02 Migration 0009 (batch M6): enums `lead_kind`, `lead_status`; table `leads` exactly as 07 §3.14.4 with checks `leads_contact_ck`, `leads_erased_ck`, `leads_phone_ck`, `leads_name_ck` (80, 08 §2.16), `leads_email_ck` (254), `leads_message_ck` (1,000), `leads_source_ck` (08 token), `leads_utm_ck`; indexes `leads_queue_idx`, `leads_created_idx`, `leads_erasure_idx`; `updated_at` trigger; grants (API insert and read; admin and worker read and update; no delete); `files.variants_meta` with `files_variants_meta_ck`. No search index: every DISCOVERY-017 index exists (0001, 0005, `portfolio_feed_idx` in 0007) | IMPLEMENTED | `packages/db/migrations/0009_discovery_leads.sql`, Drizzle mirror `leads`, `M6_DISCOVERY_TABLES`, `FileVariantsMeta` |
| Seed 006: `discovery.launch` `{"min_public_per_category":1}` and `discovery.timeouts` `{"statement_ms":2000}` (estimate) | IMPLEMENTED | `packages/db/seeds/006_p8_settings.sql`; settings keys `discoverySearch`, `discoveryLaunch`, `discoveryTimeouts` |
| T03 Listed-category rule (D-P8-07): `categoryListedSql` and its TypeScript twin `categoryListed`, parity test across thresholds 0 to 3 | IMPLEMENTED | `packages/db/src/visibility.ts`, `apps/api/src/modules/discovery/rules.ts`, `apps/api/test/category-listed.test.ts` |
| T04 Signed cursor (D-P8-08) and env keys `DISCOVERY_CURSOR_KEY`, `WEB_FORWARD_SECRET`, `WEBSITE_ORIGINS` (D-P8-54) | IMPLEMENTED | `apps/api/src/common/pagination/cursor.ts`, `apps/api/src/config/env.ts`, `.env.example`, test harness |
| T05 The discovery query: public scope, filters, text match and the DISCOVERY-004 order with keyset paging (D-P8-09, D-P8-53); ordering text `ORDERING_EXPLAINED` from the main sheet | IMPLEMENTED | `apps/api/src/modules/discovery/query.ts`, `ordering.ts`, `apps/api/test/discovery-order.test.ts` |
| T06 Contracts 0.19.0: `discovery.ts` (requests, responses, settings, leads), P8 server events, OpenAPI operations, CHANGELOG | IMPLEMENTED | `packages/contracts/src/discovery.ts`, `events.ts`, `openapi/discovery.ts`, `CHANGELOG.md` |
| T07 Verification wording in `@tatva/core`: `publicFacts` (P-11, unchanged output), `checkRows` (H-33 and web rows), `verifiedLine`, `istDay`, `istMonth` (F-28 dates); P-11 now calls the core helper | IMPLEMENTED | `packages/core/src/verification-facts.ts`, `apps/mobile/src/components/verification/VerificationStatusScreen.tsx` |
| Server events: `ServerEventsService` accepts `guest` and `viewer` actors and events without an entity (D-P8-52) | IMPLEMENTED | `apps/api/src/common/analytics/server-events.service.ts` |
| T08 Decision rows D-P8-01 to D-P8-54; this record | IMPLEMENTED | `docs/decision-log.md` |

### Tests added in 3.1

| Suite | Tests |
|---|---|
| `packages/db` migrator | 0009 applied and skipped on rerun, drift with `leads`, settings count 28, leads checks (contact, phone, source, erased, utm), `variants_meta` default |
| `packages/core` | `verification-facts.test.ts` (9): F-28 and month dates in India time, P-11 lines unchanged, H-33 rows in the sheet's order and copy, month fallback, singular reference, verified line variants |
| `packages/contracts` | `discovery.test.ts` (10): query filters and refusals (q, availability, six localities, bands, page size), text normalisation, `digits_not_allowed`, reserved slugs, no-leak on card and profile, empty home lists, lead rules and utm tokens; the OpenAPI path list now includes the seven P8 operations; the P7 server event test is narrowed to its own events |
| `apps/api` | `category-listed.test.ts` (6), `discovery-order.test.ts` (6: public scope, completeness and latest publication, category tier, page continuity at sizes 1 to 3, locality and experience filters, text on names, categories, services and localities, text page continuity), `cursor.test.ts` (5), `env.test.ts` (+1), `server-events.test.ts` (+2) |

### Where the plan and the code differ

- **`consent_notice_id`:** P8-PLAN D-P8-26 said "the current privacy notice". 08 says any current or earlier `legal_notices` row, and the code follows 08 (D-P8-26 as recorded).
- **Leads checks:** the plan said name length 1 to 100 and source length 100. The 08 limits are name 80, email 254, and source as the `[a-z0-9_-]{1,40}` token, and 0009 uses those.
- **H-33 data:** the plan's `verification` payload (section 5.1) gains `references_confirmed` and `checks[]`, because the sheet draws a date per check (D-P8-50).
- **Images:** they are `{ url, width, height, alt }` objects instead of 08's `cover_image_url` (D-P8-51).
- **Text matching** uses similarity functions with the settings thresholds rather than the indexed `%` operators (D-P8-53). Phase 3.10 measures it.

### Frames not built, with reasons

None in 3.1: there are no screens in this phase.

### Decisions

- D-P8-01 to D-P8-49 are the plan's decisions as recorded.
- D-P8-50 to D-P8-54 were made in this phase.
- REVIEW rows: -01, -04, -05, -07, -10, -20, -21, -29, -32, -34, -35, -38, -40, -42, -48, -49.

## For phase 3.2

- **The query:** `modules/discovery/query.ts` exports `pagePositions(sql, filter, after, limit)` (it asks for `limit + 1` rows) and `countMatches(sql, filter)`.
  - Build `DiscoveryFilter` from the request.
  - Resolve category and locality slugs to ids and refuse unknown ones (400). A category that is not listed (D-P8-07) gives an empty result.
  - Normalise text with the contracts `normaliseSearchText`, and pass the thresholds from `SETTING.discoverySearch`.
  - Load card fields for the returned ids in a second query, keeping their order.
- **Cursors:** `encodeCursor(key, position, hash)` and `decodeCursor(key, token, hash)` take `Buffer.from(env.DISCOVERY_CURSOR_KEY, 'base64')`. Answer 503 when the key is unset (local only).
  - The hash is `inputHash({ ...filters, q })` for search and `inputHash(filters)` for the list.
- **`meta`** goes on the first page only:
  - `ordering_explained` is `ORDERING_EXPLAINED`.
  - `match`: for the GET, `category` or `locality` when that filter is given, else `none`.
  - `suggestions` only when the count is 0 (D-P8-10).
- **Events:** `ServerEventsService.write(tx, { guest: true } or a user actor, 'search_performed', ...)` on the first page only, never for `count_only`, plus `search_no_results` when the count is 0.
- **Statement timeout:** run the reads in a transaction with `SET LOCAL statement_timeout` from `SETTING.discoveryTimeouts` (D-P8-13), and map a timeout to 503.
- **Limiter IP:** the limiter key comes from `req.ip`. Add the D-P8-24 forwarded IP: verify `X-Tatva-Client-IP` against the HMAC with `WEB_FORWARD_SECRET`; ignore it when the secret is unset or the signature fails.
- **Local env:** `apps/api/.env` now holds generated `DISCOVERY_CURSOR_KEY` and `WEB_FORWARD_SECRET` values (gitignored).
- **Test environment:** SeaweedFS died twice during this phase (`InternalError`, then connection refused). Restart it with `pkill -f "weed server -dir="` and `bash infra/local/up.sh`, or run the `weed server` command from `up.sh` directly. A stale SeaweedFS also fails the worker suite under `pnpm check`, which aborts the mobile tasks with it.
- **App links:** the Apple team id is known (`7577QZ45L3`, D-P8-48); Android signing and the production domain are still missing.
