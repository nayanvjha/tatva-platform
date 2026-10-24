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
| 3.2 | Discovery API: list, search, suggestions, limits, events (T09 to T14) | IMPLEMENTED (this record) |
| 3.3 | Profile, project and home API, public photo serving (T15 to T19) | IMPLEMENTED (this record) |
| 3.4 | Sitemap backend, leads, erasure, sizes (T20 to T24) | IMPLEMENTED (this record) |
| 3.5 | Kit additions, native and web (T25, T26) | IMPLEMENTED (this record) |
| 3.6 | Screens H-30 and H-31, tab sets (T27 to T30) | IMPLEMENTED (this record) |
| 3.7 | Screens H-32, H-33, H-34, guest return, routes (T31 to T36) | IMPLEMENTED (this record) |
| 3.8 | Screen H-10 basic (T37) | IMPLEMENTED (this record) |
| 3.9 | Public web (T38 to T45) | IMPLEMENTED (this record) |
| 3.10 | Load, end to end, staging, records (T46 to T51) | DONE (staging 24 Oct 2026) |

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

## Phase 3.2 (21 October 2026): discovery API

| Item | Status | Where |
|---|---|---|
| T09 Module `discovery` (controller, service, module) registered in `AppModule`; read-only transaction with `statement_timeout` from `discovery.timeouts`, a cancelled statement answers 503 with `Retry-After` (D-P8-13, D-P8-60); 503 when `DISCOVERY_CURSOR_KEY` is unset (local only, D-P8-54) | IMPLEMENTED | `apps/api/src/modules/discovery/discovery.{module,controller,service}.ts` |
| T10 `GET /professionals`: structured filters (category by slug or id, up to 5 localities, `years_min`), `count_only`, `limit` 20 to 50, signed cursor; unknown category or locality 400 (D-P8-56); page-one `meta` with `ORDERING_EXPLAINED`, `result_count`, `match` (D-P8-61); cards from one query (`cards.ts`, D-P8-59) with signed cover links (`images.ts`, D-P8-20) | IMPLEMENTED | `discovery.service.ts`, `cards.ts`, `images.ts` |
| T11 `POST /professionals/search`: normalised text in the body only, `digits_not_allowed`, cursor bound to the text and filters, `meta.match` from the best category, service, locality or name match (`match.ts`), Origin rule (D-P8-12, D-P8-55) | IMPLEMENTED | `discovery.controller.ts`, `match.ts` |
| T12 Zero-result suggestions: up to five listed related categories with counts, `all_gurugram` without the locality filter (D-P8-10) | IMPLEMENTED | `match.ts` `suggestions` |
| T13 L-13 shared bucket from `limits.rate.search_per_ip_min` (D-P8-58); the limiter keys guests by the signed forwarded visitor IP when present (D-P8-24) | IMPLEMENTED | `common/rate-limit/*`, `common/http/client-ip.ts` |
| T14 Server events `search_performed` (page one, never `count_only`) and `search_no_results`, guest or member actor, `query_length` only | IMPLEMENTED | `discovery.service.ts` `searchEvents` |
| `X-Robots-Tag: noindex` on every API response (D-P8-57) | IMPLEMENTED | `app.factory.ts` |

### Tests added in 3.2

| Suite | Tests |
|---|---|
| `apps/api/test/discovery.e2e.test.ts` (13) | verified-only list with unverified, suspended, deletion-pending, revoked and deleted professionals absent and no private field in the body; category by slug and id with primary holders first; localities in request order; experience; `count_only`; refusals (`q`, `availability`, unknown category and locality, six localities, band, page size); cursor paging, tampering and reuse with other filters; suggestions at zero; professionals see their own card; search by name, category and locality without echoing the text; `digits_not_allowed`, short text, unknown field; text-bound cursor; Origin refusal; events carry `query_length` only; L-13 shared by both routes from settings, a second forwarded visitor has its own bucket, a forged signature is ignored |
| `apps/api/src/modules/discovery/discovery.service.test.ts` (2) | 503 without the cursor key; statement timeout to 503 with `Retry-After` |
| `apps/api/src/common/http/client-ip.test.ts` (2) | signed forward this minute or the last; forged, stale, unsigned, wrong-secret, malformed and no-secret cases fall back to `req.ip` |
| `route-coverage.test.ts` | lists `GET /api/v1/professionals optional` and `POST /api/v1/professionals/search optional` |

`pnpm check`: 32 of 32 tasks green. API 343, worker 42, web 194; mobile 675 (unchanged, cached).

### Where the plan and the code differ

- **Search origins:** D-P8-12 left the allow list open; it is `ADMIN_ORIGINS` until the public site has a search form (D-P8-55).
- **Image sizes:** card covers carry `width` and `height` null until phase 3.4 writes `variants_meta`; the contract allows null.
- **Statement timeout:** it is unit-tested with a cancelled-statement error, not triggered against PostgreSQL. Phase 3.10 measures real timings at 10,000 profiles.

### Frames not built, with reasons

None: no screens in this phase.

### Decisions

D-P8-55 to D-P8-61.

## For phase 3.3

- **Public images:** `images.ts` `publicImage(storage, { variants, variants_meta }, 'display' | 'thumb', alt)` signs a derivative, preferring the crop derivative. The caller must have checked visibility first.
  - `cards.ts` shows the SQL for the approved-cover rule and the latest-public-project cover; reuse it for H-32 projects and H-34 images.
  - D-P8-21's stable route `GET /public/images/{fileId}/{variant}` is still to build, in 3.3.
- **Timestamps:** `isoSql(column)` in `cards.ts` formats a timestamp column as the API's ISO instant. The raw postgres.js client returns timestamps as strings.
- **Route order:** the discovery controller sits at `professionals`. `GET /professionals/{slug}` must not catch `professionals/me...` routes (owned by `ProfessionalsController`) or `search`. Reserved slugs `me`, `search` and `former-*` answer 404 (`isReservedSlug` in contracts).
- **Viewer actor:** read it from `req.actor` (`{ kind: 'guest' }` or `{ kind: 'user', userId, activeRole, status }`) for the `viewer` object (D-P8-19).
- **Limits:** L-14 is `profile_read_per_ip_min` (60) with `limitSetting`, as L-13 is built.
- **Seeding for tests:** `test/discovery.e2e.test.ts` shows how to make verified, suspended, deletion-pending, revoked and deleted professionals. Revocation needs a staff row (`professionals_vsuspension_ck`).
- **Test environment:** SeaweedFS stayed up for this phase when run as a tracked `weed server` process.

## Phase 3.3 (22 October 2026): profile, project and home API, public photo serving

| Item | Status | Where |
|---|---|---|
| T15 Public images: every payload signs derivatives after the visibility check (`images.ts`, D-P8-20); the web's stable route `GET /public/images/{fileId}/{variant}` checks a public portfolio photo or an approved cover of a public professional on every request and answers 302 to a 5-minute link, else 404 (D-P8-21) | IMPLEMENTED | `modules/discovery/public.service.ts` `imageLink`, `public-reads.controller.ts` |
| T16 `GET /professionals/{slug}`: public fields only; the same 404 for unverified, suspended, deletion-pending, revoked, deleted, unknown, reserved and malformed slugs; 301 with `Location` and `{ canonical_slug }` from a previous slug (D-P8-18); verification with per-check dates (D-P8-50, D-P8-66); published projects with covers and ready photo counts (D-P8-65); `share_url` (D-P8-64); `viewer` for signed-in callers (D-P8-19); L-14 from `profile_read_per_ip_min` | IMPLEMENTED | `discovery.controller.ts` `profile`, `public.service.ts` |
| T17 `GET /portfolio-projects/{id}`: published, visible project of a public professional, public photos only in order with alt text and pairs (D-P8-68), the professional strip with the Architect rule (D-P8-67); the same 404 otherwise; L-14 shared with the profile | IMPLEMENTED | `public.service.ts` `project` |
| T18 `GET /home`: active homeowners only; listed categories; up to 10 cards in the homeowner's saved locality (all Gurugram without one) in the published order; empty conversations, consultations and updates; `is_first_run` true (D-P8-40, D-P8-41) | IMPLEMENTED | `public.service.ts` `home`, `HomeController` |
| T19 `GET /taxonomy/categories?listed=true` (D-P8-62, superseding D-P8-47) | IMPLEMENTED | `modules/taxonomy` |
| Slugs: `requirements` reserved; the generator uses the shared list (D-P8-63) | IMPLEMENTED | contracts `RESERVED_SLUGS`, `professionals.service.ts` |
| `PUBLIC_WEB_URL` env (required when deployed) | IMPLEMENTED | `config/env.ts`, `.env.example`, harness |
| Contracts 0.20.0: `CategoriesQuery`, nullable `room_type` on public projects, the image route in OpenAPI | IMPLEMENTED | `packages/contracts` |

### Tests added in 3.3

| Suite | Tests |
|---|---|
| `apps/api/test/discovery-public.e2e.test.ts` (13) | the guest profile with checks, projects, share link and no private field; one 404 body for every unavailable cause; 301 from a previous slug; suspension hides at once and reinstatement shows again; viewer for a homeowner, the owner and another professional; the project with public photos only, alt text and cover; 404 for a draft, an unverified owner, a hidden project and bad ids (and the hidden project leaves the profile); home rail in the saved area with listed categories; home refuses guests and professionals; image redirects for a photo, a cover and a thumb; image 404s for pending, hidden and unverified photos and bad variants; `?listed=true` against the threshold; L-14 shared by profile and project |
| `apps/api/src/modules/discovery/public.service.test.ts` (3) | `viewerOf` for guests, a homeowner, the owner, a restricted account and a professional |
| `env.test.ts`, `route-coverage.test.ts`, contracts | `PUBLIC_WEB_URL` when deployed; the four new routes; reserved `requirements`; the image route in OpenAPI |

`pnpm check`: 32 of 32 tasks green. API 359, contracts 48, worker 42, web 194; mobile unchanged.

### Where the plan and the code differ

- **Listed categories:** `publicly_listed` became a query (`?listed=true`), so installed apps keep parsing the list (D-P8-62).
- **`GET /home`:** it reads `homeowner_profiles.locality_id`. A homeowner who never saved an area gets the all-Gurugram rail with `locality` null.
- **Image sizes:** images still carry `width` and `height` null until phase 3.4 writes `variants_meta`.

### Frames not built, with reasons

None: no screens in this phase.

### Decisions

D-P8-62 to D-P8-68; D-P8-47 superseded.

## For phase 3.4

- **Sitemap paths:**
  - Profiles are `/professionals/{slug}`.
  - Projects are `/professionals/{slug}/work/{projectId}` (D-P8-04).
  - `lastmod` for profiles is the later of `professionals.updated_at` and `last_portfolio_published_at`; for projects it is `portfolio_projects.updated_at`.
  - Use `professionalPublicSql` and `projectPublicSql`, and leave out projects with no public photo (D-P8-65), so the sitemap never lists a page that answers 404.
- **Derivative sizes:** `files.variants_meta` is empty for every file so far.
  - With D-P8-01 merged, `apps/worker/src/media/derivatives.ts` `encodeDerivative` returns `{ bytes, width, height, rendition }`. Record `{ w, h, bytes }` per variant in J-12 (`process-file.ts`) and the crop render (`crop-render.ts`, `crop_display` and `crop_thumb`).
  - Backfill existing files with `sharp(...).metadata()`.
- **Leads:** the API needs `WEBSITE_ORIGINS` for CORS (`env.WEBSITE_ORIGINS`). `consent_notice_id` is any `legal_notices` row (D-P8-26). `lead_submitted` is a `guest` event and never forwarded.
- **Rate limits:** the leads bucket key in settings is `leads_per_ip_hour` (5); the sitemap uses L-30, the public default.

## Phase 3.4 (22 October 2026): sitemap backend, leads, erasure, sizes

| Item | Status | Where |
|---|---|---|
| T20 `GET /seo/sitemap/{kind}`: `listings` (empty, SEO-002 cut), `professionals` and `projects` from the shared builder (D-P8-75); cached an hour in Valkey; built when missing; 503 with `Retry-After` when the database fails (never an empty list); L-30 | IMPLEMENTED | `apps/api/src/modules/seo`, `packages/db/src/sitemap.ts` |
| T21 Sitemap refresh job, hourly and once at worker start (D-P8-69) | IMPLEMENTED | `apps/worker/src/jobs/sitemap.ts`, `main.ts` |
| T22 `POST /leads`: Origin must be a website origin (D-P8-70) with CORS and preflight for that route only (D-P8-25); honeypot first (D-P8-71); `CreateLead` rules; phone normalised (D-P8-72); category, locality and notice checked; lead, `lead.create` audit row (system, no personal values) and `lead_submitted` (guest, never forwarded) in one transaction; L-25 from `leads_per_ip_hour`; no ops notification (D-P8-73) | IMPLEMENTED | `apps/api/src/modules/leads`, `app.factory.ts` `leadsCors` |
| T23 J-18 lead contact erasure, daily (D-P8-45) | IMPLEMENTED | `apps/worker/src/jobs/lead-erasure.ts` |
| T24 Derivative sizes: J-12 and the crop render write `variants_meta` with each derivative (crop sizes removed with the crop); the hourly backfill fills older files (D-P8-74) | IMPLEMENTED | `apps/worker/src/media/{process-file,crop-render,derivatives,sizes-backfill}.ts` |

### Tests added in 3.4

| Suite | Tests |
|---|---|
| `apps/api/test/leads-sitemap.e2e.test.ts` (7) | a lead stored with a normalised phone, audit row and guest event with no personal data; honeypot 202 with nothing stored even for a bad body; per-kind rules, invalid phone, unknown category and notice, unknown field; website origin only (other origin and none refused), preflight allowed and refused, no CORS header elsewhere; L-25 from settings; sitemap lists public profiles and projects only, cached an hour, served from cache until refreshed; listings empty; unknown kind 400 |
| `apps/worker/test/p8-jobs.test.ts` (3) | J-18 erases only leads older than 12 months and not converted, once; the sitemap refresh caches public profiles and projects with a public photo for an hour and drops a suspended professional; the backfill fills sizes from stored derivatives, counts an unreadable one, and does nothing the second time |
| `media.test.ts`, `portfolio.test.ts` | J-12 records `{ w, h, bytes }` for original, display and thumb; the crop render records `crop_display` and `crop_thumb` sizes and removes them when the crop is cleared |
| `route-coverage.test.ts` | `GET /api/v1/seo/sitemap/:kind none`, `POST /api/v1/leads none` |

`pnpm check`: 32 of 32 tasks green. API 366, worker 45, db 25, contracts 48, web 194, mobile 675.

### Where the plan and the code differ

- **Sitemap freshness:** no cache-bust calls; the hourly refresh and the one-hour lifetime keep SEO-009's hour (D-P8-69).
- **Lead origin:** leads need a browser `Origin` from the website. The website relay or the form's exact origin is a founder and website item (D-P8-70).
- **Ops notifications:** no notification for leads (D-P8-73).

### Frames not built, with reasons

None: no screens in this phase.

### Decisions

D-P8-69 to D-P8-75.

## For phase 3.5

- **Image sizes:** payloads now carry `width` and `height` for every new derivative. Older files get them within a few hourly backfill runs; until then a size can be null, and the kit must still reserve the aspect box (4:3 covers, 1:1 or 4:3 crops).
- **Native kit:** most parts exist (P8-PLAN section 7). New parts:
  - `ProfessionalCard` (list, lead, compact rail);
  - the trade circle row and grid with the expander;
  - the area pill and a reusable area sheet extracted from `app/locality.tsx`;
  - the ordering sheet (server text, `\n` separated lines);
  - the filter sheet with the live count;
  - the sticky contact bar;
  - the pair toggle;
  - the verification row and facts sheet body (`@tatva/core` `checkRows`, `verifiedLine`).
- **Web kit** (`apps/web/src/components/public`):
  - the profile header, facts section, work grid and project gallery;
  - the action bar and card;
  - store badges, hidden while store URLs are missing;
  - a 404 block for `NotAvailable`.
- **Web images:** use `GET /api/v1/public/images/{fileId}/{variant}` for image URLs. Payload images carry signed URLs, so the web renderer needs the file id; phase 3.9 decides whether payloads gain it or the web uses the signed URL directly.


## Phase 3.5 (22 October 2026): kit additions

| Item | Status | Where |
|---|---|---|
| T25 Native kit: `ProfessionalCard` (list, lead, compact 240 wide, skeleton; cover falls back to the trade monogram; one link named "{name}, {trade}, verified"); `TradeMarks` (64 circles, four across, eight then "Show all trades" and "Show fewer trades", one at a time with toggle-off); `AreaPill`; `AreaSheet` (single choice that closes, "Anywhere in Gurugram" first, local search, no saved area caption, loading, no match, load failed); `OrderingSheet` (server lines, last in weight 500, text missing); `FilterSheet` (trade, up to five areas with the warning caption, experience, live count states, Clear all); `ContactBar` (offline, restricted, own profile); `PairToggle`; `VerificationRow`; `FactsSheet` (rows from core, limit panel, links, loading, failed). Chips gain a 44 minimum width (A11Y-36) | IMPLEMENTED | `apps/mobile/src/components/discovery/*`, `Display.tsx` |
| Native gallery: the Discovery (P8) section with every state | IMPLEMENTED | `components/discovery/DiscoveryKit.tsx`, `app/dev/kit.tsx` |
| T26 Web kit: `ProfileHeader` (one h1, Verified pill, verified line as an in-page link, fact list without empty labels); `VerificationSection`; `WorkGrid` (4:3 boxes, AI-edited Tag, empty line); `ProjectGallery` (six, then a native details element; pair labels; alt text kept when a photo fails); `ActionBar` (fixed under 768, full-height target); `ActionCard` (default, desktop without button or QR, outlined, closing section); `CopyLink` (only once script runs); `StoreBadges` (hidden without URLs); `ProfileNotAvailable` and `ProfileLoadFailed` | IMPLEMENTED | `apps/web/src/components/public/*` |
| Web gallery: "Public profile parts (P8)" on the console kit page (D-P8-84) | IMPLEMENTED | `app/console/(app)/kit/PublicKit.tsx` |
| Room labels shared through `@tatva/core` (`ROOM_LABEL`), re-exported by the mobile portfolio lib | IMPLEMENTED | `packages/core/src/rooms.ts` |

No new native dependency.

### Tests added in 3.5

| Suite | Tests |
|---|---|
| `apps/mobile/src/components/kit-p8.test.tsx` (26) | copy helpers; card name, role, meta, no price, phone, rating or featured, singular year, monogram without and after a failed cover; trade marks expand, fold, select, clear, 44 target, no expander at eight; area pill name and target; area sheet choose and close, search, no match, loading, failed with retry; ordering lines and text missing; filter sheet count states (five), trade, area, experience, five-area limit, show all areas, Anywhere, Clear all; contact bar ready, offline reason, restricted, own profile hidden; pair toggle tabs and target; verification row line and target; facts rows, dates, limit, links, no numbers, loading, failed; gallery renders |
| `apps/web/src/components/public/public.test.tsx` (15) | header h1, facts, optional facts left out; verification rows, dates, limit, ordering, no numbers; work links, meta, AI tag, empty; gallery fold, alt text, sizes, pair labels; bar link and caption; card, desktop card without button or QR; copy link not server-rendered; badges hidden; 404 one h1 and one link; load failed; room labels match the contracts enum |
| `apps/web/e2e/public-kit.spec.ts` (6, desktop and Pixel 7) | heading outline and the verified line moving to the section; gallery disclosure from the keyboard; action cards, targets, no QR, copy link with script; the bar under 768 only, its hit area above and below the drawn button; the 404 block's one link; script off: plain links, details opens, no copy link |

`pnpm check`: lint, typecheck and format green; tests API 366, worker 45, db 25, contracts 48, core 19, web 209, mobile 701. One API test (`verification.e2e`, a 401 on a replacement upload) failed once under the full parallel run and passed alone and in a full API rerun (366 of 366).

Web build rebuilt; Playwright 152 passed, 2 skipped, 6 failed. The six are `hosts.spec.ts` on both projects: Node cannot resolve `admin.localhost` on this machine (`getaddrinfo ENOTFOUND`; the browser resolves `*.localhost` itself, Node's request client does not). Not caused by this phase; it needs a hosts entry for `admin.localhost` and `website.localhost`, which is a machine setting left to the founder.

### Where the plan and the code differ

- **Area sheet:** new, not extracted from `app/locality.tsx` (D-P8-83).
- **Card services:** no service tags; the contract has none (D-P8-80).
- **Web wording:** the verified line and check rows use the shared core wording (D-P8-76).
- **Web work meta:** room and photo count only (D-P8-78).

### Frames not built, with reasons

None skipped. These parts are wired into screens in phases 3.6 to 3.9; the screen frames are built there.

### Decisions

D-P8-76 to D-P8-85.

## For phase 3.6

- **Parts to use** (`apps/mobile/src/components/discovery`): `ProfessionalCard` and `ProfessionalCardSkeleton` (wrap lists in `Bones`), `TradeMarks`, `AreaPill`, `AreaSheet`, `OrderingSheet`, `FilterSheet` with `Filters`, `NO_FILTERS`, `FilterCount`, `AREA_LIMIT` and `EXPERIENCE`. Copy constants are in `copy.ts`.
- **Live count:** `FilterSheet` is controlled. The screen owns the draft, asks `POST /professionals/search` with `count_only` (debounced 300 ms, D-P8-16) and passes `{ state: 'counting' | 'ready' | 'failed' | 'offline' }`.
- **Trades:** pass only `GET /taxonomy/categories?listed=true` trades; never draw a trade disabled.
- **Area sheet:** pass `noSavedArea` only for a signed-in homeowner without a home area; guests see no caption. Pass `state` and `onRetry` from the localities query.
- **Ordering:** pass `ordering_explained` from the list response; null shows the text-missing state.
- **Segment control:** keep space above the search for the Amendment A segments (D-P8-30).

## Phase 3.6 (22 October 2026): H-30 Discover, H-31 results and filters

| Item | Status | Where |
|---|---|---|
| T27 App data layer: list and search reads (text only in the POST body), field rules (2 characters, 80 limit, no digit runs), error kinds (offline, rate limited with the wait, invalid filter, failed), `useResults` (pages by cursor, keeps cards while a new source loads, ignores stale answers, offline copy for lists, rate-limit countdown), `useLiveCount` (300 ms debounce), listed trades, localities, saved area | IMPLEMENTED | `apps/mobile/src/lib/discovery.ts` |
| Offline copy: JSON in the cache directory for 24 hours (D-P8-37); lists only (D-P8-92) | IMPLEMENTED | `lib/offline-cache.ts` |
| Analytics sender: batches of 20 to `POST /events`, anonymous id, dropped on failure (D-P8-39, D-P8-93) | IMPLEMENTED | `lib/analytics.ts` |
| T28 H-30: title, search link (no caret) to H-31, area pill and sheet (saved area for homeowners, "for now" caption when none), trade marks, heading, the list with Load more, end line and ordering link, thin supply, zero for trade and area (related trades, "Search all of Gurugram (n)", Clear filters), empty area, first load failed, refresh failed kept, searching too quickly, invalid filter cleared, offline with "Last updated", pull to refresh, ordering sheet; same list for guests, homeowners and professionals; `category_opened` | IMPLEMENTED | `app/(tabs)/index.tsx` |
| T29 H-31: the field with its states (focused trade chips, 1 character, 80 limit, digits, searching, filled, cleared, disabled), count in a live region, removable chips with Clear all, the filter sheet with the live count and zero advice, Z1, Z2, Z3, P1 to P4, first search failed, results kept on failure, searching too quickly, invalid filter cleared, offline, ordering sheet; `filter_applied` | IMPLEMENTED | `app/discover/results.tsx` |
| T30 Tab sets: professionals see Discover (D-P8-31) | IMPLEMENTED | `app/(tabs)/_layout.tsx` |
| Kit: SearchField gains the link mode, `autoFocus`, `maxLength` and a caption; Screen gains pull to refresh; FilterSheet uses the lib filter types and shows the zero advice; shared result parts | IMPLEMENTED | `components/SearchField.tsx`, `Screen.tsx`, `discovery/FilterSheet.tsx`, `discovery/ResultParts.tsx` |

### Tests added in 3.6

| Suite | Tests |
|---|---|
| `apps/mobile/src/lib/discovery.test.tsx` (14) | request shapes (ids in the URL, text only in the body); filter groups; field rules; error kinds and invalid filters; offline cache life and a broken copy; analytics batches of 20, one anonymous id, no retry; live count debounce, stale answer ignored, text counted in the body, offline; results paging, cards kept while loading, offline copy, no cache for text, rate-limit countdown |
| `apps/mobile/src/lib/discover-screens.test.tsx` (26) | H-30 guest, homeowner saved area, professional; trade filter with `category_opened`; area sheet; Load more and its failure; zero for trade and area; empty area; thin supply; first load failed; refresh failed kept; rate limited; invalid area cleared; offline copy with its time; ordering sheet; search link with ids only and card link. H-31 focused trade chips; field rules and the POST body, no text in any route; chips from H-30; Z1; filter sheet live count, apply, `filter_applied`, chip removal, Clear all; Z2 and Z3; failures; offline and rate limited. Tab sets for professionals, homeowners and guests |

`pnpm check`: green. API 366, worker 45, db 25, contracts 48, core 19, web 209, mobile 741.

No simulator, Metro or local API was running, so no screenshots were taken in this phase; the local walk with screenshots is in phase 3.10.

### Where the plan and the code differ

- **H-31 and the tab bar:** H-31 sits on the root stack, so the bar hides (D-P8-86).
- **Heading with a trade:** stays "Verified professionals in {area}" (D-P8-87).
- **Filters button:** beside the field (D-P8-90).

### Frames not built, with reasons

- Professionals and Shop segments, the cart, the Canvas tab (LATER A1, A2, A5; space kept, D-P8-30).
- "Discover after the block" (LATER P10).
- "Root scrolled" title in the bar and the pinned search row, the 150 ms cross-fade, the cover carrying into H-32 (D-P8-96).
- Tablet frames: check only; the app's centred column is used.
- The mobile-foundations tablet frame's "Sort by" sheet: superseded by DISCOVERY-004 (no sort control).
- Service tags on cards (D-P8-80).

### Decisions

D-P8-86 to D-P8-96.

## For phase 3.7

- **Routes:** cards push `/professionals/{slug}` (D-P8-94); build `app/professionals/[slug]/index.tsx`, `app/professionals/[slug]/work/[projectId].tsx` and `app/projects/[id].tsx` (D-P8-11).
- **Parts:** `ContactBar`, `VerificationRow`, `FactsSheet`, `PairToggle`, `OrderingSheet` in `components/discovery`; `useResults` and `problemOf` in `lib/discovery.ts` show the error kinds; `lib/offline-cache.ts` caches profiles and projects (D-P8-37); `track` in `lib/analytics.ts` sends `profile_viewed`, `verification_facts_opened` and `portfolio_project_viewed` (ids only).
- **Tab bar on pushed screens:** D-P8-86 is open; if the founder wants the bar kept, nest a stack in the Discover tab for H-31, H-32 and H-34 together.

## Phase 3.7 (22 October 2026): H-32 profile, H-33 facts, H-34 project, guest return, routes

| Item | Status | Where |
|---|---|---|
| T31 H-32: cover (or the trade monogram), avatar, name, business, the verification row, fact lines (trades, "Works in" with "and n more" and its sheet, years, team, reply time), Work (W1 to W5: full cards, lead plus two across, six then "Show all n projects", empty), About with "Read more", Services; bar over the cover turning solid with the name and the compact mark; share; sticky "Message {first}" for guest (sign-in and return), homeowner (pre-P9 Toast), professional (V7, V8 Dialogs to A-07), restricted, offline; own profile banner with "Edit profile" and no bar; loading (with the card's name at once), not available (one screen), failure, offline copy with "Last updated"; previous slug replaced (D-P8-18); `profile_viewed` | IMPLEMENTED | `app/professionals/[slug]/index.tsx` |
| T32 H-33: the facts sheet from the verification row (centred panel from 768), rows from `@tatva/core`, ordering sheet link, "How verification works" to the website `/trust`, offline caption; `verification_facts_opened` | IMPLEMENTED | `components/discovery/FactsSheet.tsx` |
| T33 H-34: cover at its crop, title, facts split by rules, AI declaration, description, photos with captions, pair blocks with the toggle, failed photo retry in place, professional strip, sticky Message (owner sees none), share, loading, not available, failure, offline; the viewer opens at a photo or at the `image` route param, a pair is one position with its toggle, offline photo line; `portfolio_project_viewed` | IMPLEMENTED | `components/discovery/ProjectScreen.tsx`, `app/projects/[id].tsx`, `app/professionals/[slug]/work/[projectId].tsx`, `components/ImageViewer.tsx` |
| T34 Guest return (D-P8-35b, D-P8-98) | IMPLEMENTED | `lib/sign-in-flow.ts`, `lib/routing.ts`, `app/onboarding/role.tsx`, `components/discovery/MessageAction.tsx` |
| T35 Routes: `tatva://` and web paths match the file routes; associated domains left out (D-P8-103) | IMPLEMENTED | routes above |
| "View public page" on P-07 and P-11 (D-P8-104) | IMPLEMENTED | `app/onboarding/pro/preview.tsx`, `components/verification/VerificationStatusScreen.tsx` |
| Data: `discoveryApi.profile` and `.project`, `usePublicRead` with the offline copy (dropped on not available), the card peek store, the last ordering text; `lib/share.ts` | IMPLEMENTED | `lib/discovery.ts`, `lib/offline-cache.ts`, `lib/share.ts` |

### Tests added in 3.7

| Suite | Tests |
|---|---|
| `apps/mobile/src/lib/profile-screens.test.tsx` (26) | H-32 homeowner content and order, Toast, `profile_viewed`; project link; guest sign-in and return; own profile; V7 and V8 Dialogs; restricted; not available; failure and retry; offline copy; previous slug; arriving from a card; long content (areas sheet, show all projects, Read more); no projects and optional lines absent; share. H-33 rows, dates, no numbers, `verification_facts_opened`, offline link. H-34 content, pair toggle, strip, `portfolio_project_viewed`; viewer at a photo and at the route's photo with the pair toggle; failed photo retry; owner; guest return; not available with and without the profile; failure. Return path rules |

`pnpm check`: green. API 366, worker 45, db 25, contracts 48, core 19, web 209, mobile 767.

### Simulator

The "Tatva walk" simulator (development build) against the local API: `xcrun simctl openurl ... tatva://professionals/maestro-pro-eeb4` opened H-32; H-33, the scrolled bar, H-34 and the viewer were walked. Screenshots in `phases/part3-screens/3.7-*.png`. The local dev database was behind (migration 0009 not applied): `pnpm db:migrate` and `pnpm db:seed` were run on the local database only.

### Where the plan and the code differ

- **Share fallback:** none without a clipboard module (D-P8-97).
- **Support codes:** not shown on the failure screens (D-P8-100).
- **Viewer polish:** zoom hint, chrome hiding, caption expansion, landscape (D-P8-105).

### Frames not built, with reasons

- V2, V3 (LATER P9), V4, V5, "Reported by this viewer", "Opened by a direct link", H4 overflow, the viewer overflow and "Report sent" (LATER P10; D-P8-33).
- "Not taking enquiries" (LATER P9, open item).
- H-33 opened from M-02 (LATER P9).
- ImageViewer bookmark (LATER A3).
- Viewer zoom hint, chrome hidden, long caption expanded, landscape pair (D-P8-105).
- "Sticky action replaces the bar": H-32 and H-34 are root-stack routes, so the tab bar is already hidden (D-P8-86).

### Decisions

D-P8-97 to D-P8-105.

## For phase 3.8

- **Home (H-10 basic):** `discoveryApi` has no home read yet; add `GET /home` (`HomeFeed`) to `lib/discovery.ts` with `usePublicRead` for its offline copy. The rail uses `ProfessionalCard` compact and `openProfile(card, 'H-10')` from `components/discovery/ResultParts.tsx`.
- **Trades:** `useListedTrades` and `TradeMarks`; a trade opens H-30 with that trade (pass the id as a route param).
- **Area prompt (H-04):** keep the existing prompt card; the saved area is `discoveryApi.homeArea()`.

## Phase 3.8 (22 October 2026): H-10 basic home

P8-Q1 is still at its default (no: the basic H-10 in P8), so the phase was built, not skipped.

| Item | Status | Where |
|---|---|---|
| T37 H-10 from `GET /home` as ordered slots: greeting (first arrival "Welcome to Tatva"), purpose line, search link to H-31, the H-04 area card, the trades row (from the feed, else the category list), "Verified professionals near {area}" or "in Gurugram" with the reason line, a lead card and a rail of compact cards (no rail and no "See all" for one or two), empty rail with "See all of Gurugram", rail loading, rail error with Try again, offline copy with "Last updated" and search off, "How Tatva works" with "How verification works"; pull to refresh and a reload on focus | IMPLEMENTED | `components/home/HomeownerHome.tsx`, `app/(tabs)/home.tsx` |
| H-30 opened from Home with a trade or with all of Gurugram | IMPLEMENTED | `app/(tabs)/index.tsx` |
| `discoveryApi.home` with its offline copy | IMPLEMENTED | `lib/discovery.ts` |
| The professional face of Home (P-10) | UNCHANGED | |
| H-11 active home | NOT BUILT (D-P8-40): with no conversations until P9 every homeowner sees H-10 | |

### Tests added in 3.8

| Suite | Tests |
|---|---|
| `apps/mobile/src/lib/home-h10.test.tsx` (10) | default with an area (greeting, search link, trade link, See all, lead and rail, card link, How Tatva works); no saved area (area card, all of Gurugram); first arrival; one or two professionals; empty rail; loading; rail error with the category fallback and Try again; offline copy; slot order; H-30 opened with a trade |
| Updated | `home-screens.test.tsx` (new purpose line), `sign-in-screens.test.tsx` (A-06 to `/home?welcome=1`), `locality-sheet.test.tsx` (router mock) |

`pnpm check`: green. API 366, worker 45, db 25, contracts 48, core 19, web 209, mobile 777.

### Where the plan and the code differ

- **How Tatva works:** two lines, not three (D-P8-106).
- **Greeting size:** the root title, not display (D-P8-107).

### Frames not built, with reasons

- The Amendment A faces: Professionals, Shop and Canvas tiles, the AI bands and their states, the cart (LATER A1, A5, A9).
- REFERENCE frames (default at 360, 390 and 430, full scroll height, text at 200 percent): used for the rail, spacing and type only.
- "Pending consent": render only; the A-18 gate shows first.
- H-11 (D-P8-40).

### Decisions

D-P8-106 to D-P8-113.

## For phase 3.9

- **Web components:** `apps/web/src/components/public/*` (phase 3.5) build WEB-PROFILE and the project page; the console kit page shows them in every state.
- **Images:** payload images are 5-minute signed links (D-P8-20); the web uses `GET /api/v1/public/images/{fileId}/{variant}` for stable URLs (D-P8-21). The payloads carry no file id yet: decide whether the public payloads gain it or the web renders the signed URL (per request, `Cache-Control: private, no-cache`, D-P8-46).
- **Wording:** the verified line and check rows come from `@tatva/core` (D-P8-76); room words from `ROOM_LABEL`.
- **App links:** associated domains stay out (D-P8-48); write the `.well-known` files marked BLOCKED.
- **Local data:** the local dev database needed `pnpm db:migrate` and `pnpm db:seed` for 0009; `DISCOVERY_CURSOR_KEY` must be set locally for list routes.

## Phase 3.9 (22 October 2026): public web

| Item | Status | Where |
|---|---|---|
| T38 PublicShell: wordmark header, footer line with the website's legal links when set (D-P8-121) | IMPLEMENTED | `components/public/PublicShell.tsx` |
| T39 WEB-PROFILE: server-rendered from `GET /professionals/{slug}` with the visitor's signed IP (D-P8-24); cover (signed, preloaded, D-P8-118) or monogram; identity, About, Services, Work, What Tatva verified, Contact in the app; action card (desktop variant by User-Agent, D-P8-120) and the fixed bar under 768; layout D-P8-122; Hindi names in the Devanagari face; previous slug 308 (D-P8-115); not available 404 (one page); server failure 500 (D-P8-116); readable without script | IMPLEMENTED | `app/site/professionals/[slug]/{page,not-found,error}.tsx`, `lib/public-api.ts`, `lib/public-pages.ts`, `app/site/professionals/profile.module.css` |
| T40 Project page at `/professionals/{slug}/work/{id}`: title, facts, AI declaration, description, gallery (six, then details), professional strip, action card and bar; wrong slug 308; not available 404 in H-34's words | IMPLEMENTED | `app/site/professionals/[slug]/work/[projectId]/*` |
| T41 SEO-003 to SEO-006: titles and descriptions with the 60 and 155 cuts, OpenGraph and Twitter tags with `og:image` and its size and alt (else the 1200 by 630 brand image), one absolute canonical, one JSON-LD graph with the allow-list test (D-P8-43, D-P8-117); "Not available \| Tatva" with `noindex` on 404s | IMPLEMENTED | `lib/seo.ts`, `public/brand/tatva-share.png` |
| T42 Canonical redirects: upper case and trailing slash 301 (D-P8-44); `skipTrailingSlashRedirect` | IMPLEMENTED | `proxy.ts`, `lib/hosts.ts`, `next.config.ts` |
| Stable images: `/images/{fileId}/{variant}` (D-P8-114); contracts 0.21.0 add `file_id` to public images | IMPLEMENTED | `app/site/images/[fileId]/[variant]/route.ts`, `packages/contracts/src/discovery.ts`, `apps/api/src/modules/discovery/{images,cards,public.service}.ts` |
| T43 robots.txt (Disallow all while `PUBLIC_INDEXING` is off; SEO-008 rules and AI groups when on), admin robots, `/sitemap.xml` index and `/sitemap-{listings,professionals,projects}.xml` from the API, 503 with `Retry-After` when it fails | IMPLEMENTED | `app/site/robots.txt`, `app/console/robots.txt`, `app/site/sitemap.xml`, `app/site/sitemaps/[kind]`, `lib/robots.ts`, `lib/sitemap.ts` |
| T44 App link association templates, not served | BLOCKED (Apple membership for team 7577QZ45L3, Android release signing, the domain) | `apps/web/well-known-templates/` with the steps |
| T45 Core Web Vitals | MEASURED (below) | `e2e/web-vitals.spec.ts` |
| P8.4-09 public root | UNCHANGED: the holding statement (D-P1-15 REVIEW) | |

### Core Web Vitals (P8.4-08)

Production build, stub API, Lighthouse mobile throttling (4x CPU, 150 ms latency, 1.6 Mbps), warm server, cold browser cache, one worker (`WEB_VITALS=1`). Budgets: LCP 2.5 s, CLS 0.1.

| Page | Width | LCP | CLS |
|---|---|---|---|
| Profile | 360 | 1516 ms | 0.000 |
| Profile | 1280 | 660 ms | 0.000 |
| Project | 360 | 1592 ms | 0.001 |
| Project | 1280 | 2312 ms | 0.022 |

Before D-P8-118 the cover went through the redirect route and the profile measured about 3.0 s and the project 4.2 to 5.4 s at LCP. Interaction to Next Paint needs real input and is not measured. The stub's images are a 46 KB PNG on the same machine, so staging is measured again in phase 3.10.

### Tests added in 3.9

| Suite | Tests |
|---|---|
| `apps/web/src/lib/seo.test.ts` (16) | titles and the SEO-003 acceptance description, missing parts, the 60 and 155 cuts, project patterns, full month names; share image and fallback; profile and project graphs, the allow-list failing on a rating, a forbidden type or property, `</script>` escaping; robots off and on; sitemap index and urlset; sitemap path mapping and canonical paths; the forwarded-IP signature and visitor IP; the public origin and store links |
| `apps/web/e2e/public-profile.spec.ts` (12, desktop and Pixel 7) | verified profile with headers, title, description, canonical, OpenGraph, Twitter, JSON-LD and content; action by device; previous slug and non-canonical redirects; 404 for unknown, reserved and held paths with noindex and no canonical; server failure; Hindi name; project page with its facts, AI declaration, pair, signed and stable image addresses, strip and graph; project under another slug; the image route; robots and sitemaps; the public root; script off |
| `apps/web/e2e/web-vitals.spec.ts` (4, on request) | the table above |
| Updated | `hosts.spec.ts` (generic 404 path), contracts and mobile fixtures (`file_id`) |

`pnpm check`: green (API 366, worker 45, db 25, contracts 48, core 19, web 225, mobile 777). One API test (`discovery.e2e`, a 401) failed once under the full parallel run and passed alone and in a full API rerun; the same kind of 401 appeared in phase 3.5 (`verification.e2e`). Web build rebuilt; Playwright 174 passed, 6 skipped; the failures were the six `hosts.spec.ts` checks that need Node to resolve `admin.localhost` (machine setting, phase 3.5 record) and three verification-kit tests and one vitals test that timed out under the full parallel run and pass alone.

### Where the plan and the code differ

- **Previous slug status:** 308, not 301 (D-P8-115).
- **Breadcrumbs:** not on the profile (D-P8-117).
- **Vary:** not sent (D-P8-119).

### Frames not built, with reasons

- SHELL privacy and terms reading pages (LATER, the website owns them), "Help" (A-14), the shell's header "Open in the app" (D-P8-121).
- The composed Open Graph image (PROPOSED-only, D-P8-22); the QR code (D-P8-27).
- The in-app browser frame is the same page; no frame-specific build.

### Decisions

D-P8-114 to D-P8-125.

## For phase 3.10

- **Staging web env:** set `WEB_FORWARD_SECRET` (the API's value), `PUBLIC_WEB_URL` (the staging public origin), and keep `PUBLIC_INDEXING=off`; `IMAGE_ORIGINS` must include the storage origin for the signed covers (D-P8-118). `WEBSITE_URL`, `APP_STORE_URL` and `PLAY_STORE_URL` stay unset.
- **API:** contracts 0.21.0 (`file_id`) ship with this deploy; the app and web read it together. Migration 0009 must run on staging.
- **Measure:** run `WEB_VITALS=1` against staging pages (or Lighthouse) and compare with the table above.
- **Flake:** two intermittent 401s under the full parallel API run (3.5 `verification.e2e`, 3.9 `discovery.e2e`); both pass alone. Worth one look before the final records.
- **Local data:** `pnpm db:migrate` and `pnpm db:seed` on the local database; `DISCOVERY_CURSOR_KEY` set locally for list routes.

## Phase 3.10 (22 October 2026): verify and record

| Item | Status | Where |
|---|---|---|
| T46 Verified-only sweep: one professional per way of not being public (unverified, revoked, suspended, deletion pending, deleted, no active trade) and projects hidden, held and removed, through list, search, profile, project, photos, sitemaps and Home, with a control; a project's unapproved photo; the launch threshold (D-P8-129) | IMPLEMENTED, green | `apps/api/test/verified-only-sweep.e2e.test.ts` |
| T47 Load at 10,000 profiles: seed, k6 script, Node runner, plans; tuning (D-P8-126) | IMPLEMENTED: p95 under 500 ms at 20 clients | `infra/load/` |
| T48 Maestro `discovery-journey.yaml` (guest: H-30, a trade, H-31, H-32, H-33, H-34, the viewer, Message to sign-in), `discovery-homeowner.yaml` (new homeowner to H-10, Discover), `discovery-professional.yaml` (Discover tab, own card, P-11 View public page, own H-32) | PASSED on the iOS simulator "Tatva walk" (development build) against the local API | `apps/mobile/.maestro/` |
| T49 Local walk with screenshots; the same profile on the local public host in the browser pane (cover from local storage, 404 for an unknown slug, the sitemap listing the verified profiles) | DONE | `TATVA-DOCS/17-BUILD-ROADMAP/phases/part3-screens/3.10-*.png` |
| T50 Staging variables, deploy, smoke | DONE 24 Oct 2026 on the rebuilt staging (D-RW-12, D-P8-131) | smoke below |
| T51 `PART-3-TEST-SCRIPT.md` and records | DONE | `TATVA-DOCS/17-BUILD-ROADMAP/phases/PART-3-TEST-SCRIPT.md` |
| P8.5-04 app link part | BLOCKED (P8.4-06: Apple membership, Android signing, domain) | `apps/web/well-known-templates/README.md` |
| The phone | No TestFlight until Apple is active; no EAS Update has a build to land on (only development-simulator builds exist) | D-P6-117 |

### Load (P8.5-02)

Apple M1, local PostgreSQL 16.14, one API process, 10,000 verified professionals with one published project each (`infra/load/seed-10k.sql`), 60% lists and 40% searches (D-P8-127).

| Clients | List p95 | Search p95 | Errors |
|---|---|---|---|
| 1 | 26 ms | 103 ms | 0 |
| 5 | 69 ms | 177 ms | 0 |
| 10 | 145 ms | 246 ms | 0 |
| 20 | 266 ms | 407 ms | 0 |

Before D-P8-126, at 20 clients: list p95 2,368 ms, search p95 4,092 ms, 75 searches over the statement timeout. `infra/load/explain.txt`: the name search uses `professionals_search_trgm` (3 ms); the unfiltered list scope runs in 16 ms. The MVP-D-015 trigger does not fire. Found on the way: a verified Architect without the Council of Architecture check is counted but has no card (D-P8-67), so a page can come back short; real verification never produces that state, and the seed was corrected.

### Suites

| Suite | Count | Result |
|---|---|---|
| API (vitest, real PostgreSQL, Valkey, SeaweedFS) | 371 in 45 files | green alone and in a full API run; see D-P8-130 for the intermittent failures under `pnpm check` |
| Worker | 45 | green |
| db | 25 | green |
| contracts | 48 | green |
| core | 19 | green |
| storage, tokens | 6, 4 | green |
| Web unit | 225 | green |
| Mobile (jest) | 777 in 34 suites | green |
| Web Playwright (production build, desktop and Pixel 7) | 176 passed, 10 skipped (8 vitals on request, 2 by viewport) | 6 failed: `hosts.spec.ts` needs Node to resolve `admin.localhost` (machine setting, phase 3.5 record) |
| Web vitals (`WEB_VITALS=1`) | 4 | within budget (phase 3.9 table) |
| Maestro | 3 flows | passed |

### Staging deploy (24 Oct 2026)

Rebuilt on the founder's current Railway account (D-RW-12): public `https://edge-staging-32ac.up.railway.app`, console `https://edge-admin-staging-990c.up.railway.app`, all in Singapore. Deployed `main` at `8e1799a` plus the Caddyfile fix (D-RW-13). The api pre-deploy step applied migrations 0001 to 0009, created `tatva_api` and `tatva_worker_svc`, and ran seeds 001 to 006. Every key was generated new and set from stdin, never printed.

| Service | Status |
|---|---|
| api, worker, web, edge, edge-admin, Postgres 16, Redis | SUCCESS (one replica each, Singapore) |
| `files` bucket | Singapore, empty |

| Smoke | Result |
|---|---|
| `GET /api/v1/health/ready`, web `/healthz` | 200, 200 |
| `GET /api/v1/professionals` | 200, empty list with the ordering text (nobody verified yet) |
| `POST /api/v1/professionals/search` | 200 without an Origin (app and server render); 403 `CSRF_REJECTED` from a browser Origin that is not allowed |
| `GET /api/v1/professionals/nobody`, web `/professionals/nobody-here` | 404, 404 |
| `GET /api/v1/home` signed out | 401 |
| `GET /api/v1/seo/sitemap/professionals`, `/sitemap.xml` | 200, 200 |
| L-13 shared bucket | 60 a minute pass, then 429 `RATE_LIMITED` with `Retry-After` on list and search (after D-RW-13) |
| `/robots.txt`; a public page | `Disallow: /`; `X-Robots-Tag: noindex, nofollow` |
| Console host | 307 to sign-in, HSTS present |
| `POST /api/v1/auth/otp/request` | 202 for a test number and for any other number (no SMS sent, D-RW-08) |
| Worker | started; sitemap refresh, J-10 and J-08 sweeps ran |

Not measured on staging: web vitals (nothing public to render until a professional is verified). The founder's staff account does not exist yet on the new staging (test script, "Before you start").

### Bypasses still on

- Test sign-in (`OTP_TEST_NUMBERS`, `OTP_TEST_CODE`, D-P0-01) on staging; production refuses it.
- `SMS_PROVIDER=disabled` on staging (D-RW-08).
- `PUBLIC_INDEXING=off`: every public page `noindex`, robots `Disallow: /`.
- Images wait for staff review (D-RW-04); no staff account on staging yet (D-P6-116).
- App links and store badges off until the identities exist (D-P8-48, D-P8-79).

### Decisions for the founder

REVIEW rows for Part 3 (37): D-P8-01, -04, -05, -07, -10, -20, -21, -29, -32, -34, -35, -38, -40, -42, -48, -49, -70, -73, -76, -77, -79, -80, -86, -87, -96, -97, -99, -100, -105, -106, -107, -115, -117, -121, -127, -128, -130. The ones that change what launches: -07 (launch threshold), -34 (what "Message" does before P9), -42 and -49 (AI and counsel copy), -48 (app links), -70 and -73 (leads), -86 (the tab bar under H-31, H-32 and H-34), -115 (308 redirects), -128 (staging login). Product questions P8-Q1 to P8-Q11 in `P8-PLAN.md` keep their built defaults.

### Frames not built, with reasons

Listed per phase above (3.6 to 3.9): Amendment A faces and parts, P9 and P10 states, and the motion and viewer polish in D-P8-96 and D-P8-105.

## For Part 4 (P9 Enquiry and messaging, P12 call link)

- **Message:** `useMessageAction` (`components/discovery/MessageAction.tsx`) is the one place that decides what "Message {first}" does; P9 replaces the homeowner Toast with M-03 and keeps the guest return (`signInFlow.startGated(context, returnTo)`).
- **Viewer fields:** `ProfessionalProfile.viewer` carries `conversation_id`, `conversation_status`, `reenquiry_after` and `contact_disabled_reason` (`blocked`, `declined_wait`) as nulls today (D-P8-19); the contact bar already has its disabled states.
- **H-11:** Home is ordered slots (`HomeSlot`); the active face adds a conversations slot ahead of `near_you` (D-P8-40). `HomeFeed.conversations` is an empty list today.
- **Reply time:** `first_reply_median_s` shows "Usually replies in" once ten replies exist (DISCOVERY-007).
- **Events:** `lib/analytics.ts` sends client events; P9 adds `conversation_opened`.
- **Before deploying Part 4:** staging is the rebuilt one (D-RW-12); deploy with `railway up` from a clean export of `main`.
