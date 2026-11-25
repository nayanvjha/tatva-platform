# 14 Admin workspace (G-06, G-25)

Written 24 Nov 2026 for Track G (`docs/00_MASTER_PLAN.md`). Planning only: no code changed. Facts carry paths; **Proposed** marks design. The console is the staff host of `apps/web` (`src/app/console/**`), behind staff sign-in with TOTP; all admin API routes live under `/api/v1/admin` with `{realm: 'admin', auth: 'staff', staffRoles}` policies.

## 1. What exists

Navigation: `apps/web/src/components/admin/nav.ts` (roles `ops`, `support`; `[]` means super admin only). 49 `page.tsx` files under `src/app/console`.

| Area | Page | API | State |
|---|---|---|---|
| Today dashboard | `/` | `GET /admin/dashboard` | Working |
| Verifications | `/verifications`, `/verifications/[id]` | `admin/verifications` | Working |
| Image review | `/images` (with Duplicates) | `admin/files` | Working |
| Ideas moderation | `/ideas` | `admin/ideas` | Working |
| Takedowns | `/removal-requests` | `admin/removal-requests` | Working |
| Reports | `/reports`, `/reports/[id]` | `admin/reports` | Working |
| AI run monitoring | `/ai/runs` (ops) | `GET /admin/ai/runs` | Working, read only |
| People | `/people`, `/people/[id]` (access reason required) | `admin/users` | Working |
| Project record view | `/projects/[id]` (no nav entry) | `admin/projects` | Working |
| Taxonomy | `/categories`, `/areas`, `/styles` | `admin/taxonomy/*` | Working |
| Studio categories | `/studio` | `admin/studio/categories`, `designs`, `candidates` | Working |
| Content library and licences | `/studio/library`, `/studio/library/[id]`, `/studio/library/sources` | `admin/studio/library` | Working |
| Catalogue | `/studio/catalogue/**` (products, review, sources, rights, brands, finishes, import, imports) | `admin/studio/catalogue` | Working |
| Rate cards | `/studio/rate-cards/**` (publish by a second staff member) | `admin/studio/rate-cards` | Working |
| Feature status and provider keys | `/features` | `GET /admin/features` | Working, read only; changes are CLI only |
| Suppliers | `/suppliers`, `/suppliers/[id]` | `admin/studio/catalogue/suppliers` | Working |
| Vastu rules | `/vastu` | none (`vastuRuleCatalogue`) | Read only |
| Spatial calibration | `/spatial` (super admin) | `GET|PUT /admin/spatial/calibration` | Working |
| Audit, data requests, staff, settings | none | CLI only (`apps/api/src/cli/*.ts`) | Missing in console |
| AI settings | none | `POST /admin/ai/settings` exists | No page |

Shared patterns: `DataTable` (53 console files), `page.tsx` plus `columns.tsx` plus `loading.tsx` per list, per-area `*Dialogs.tsx`, access-reason dialog for record reads (`X-Access-Reason` header). No console `error.tsx` (audit `audit-web.md`); G-25 adds one per group.

## 2. Workspace layout (Proposed)

G-25 regroups the nav into five groups without moving existing URLs (old links keep working):

| Group | Pages |
|---|---|
| Waiting on us | Today, Verifications, Reports, Images, Ideas, Removal requests, **Moderation queue for collections and AI outputs (new)** |
| Content | **Collections (new)**, **Collection categories and taxonomy (new)**, Studio categories, Library, **Image management (new)**, **Homepage curation (new)** |
| Catalogue | Products, Review, Sources, Rights, Brands, Finishes, Imports, Rate cards, Suppliers |
| AI and media | AI runs (extended), **AI providers (new)**, **Video jobs (new)**, **Queues (new)**, Features |
| People and money | People, **Usage analytics (new)**, **Credits (new)**, **Subscriptions (new, gated)**, **Audit log (new)**, **Staff (new, super admin)** |

## 3. Collections and category management (G-06)

- Create, edit, order, publish and unpublish collections (`collections`, `collection_items`, `taxonomy_nodes`; `docs/database/DATA_MODEL.md` section 2).
- Category tree editor for the 28 Livspace-equivalent categories plus style, colour and material facets, with spec-field schemas per category (`collection_spec_fields`): which fields a detail page shows (size, materials, finish, budget band words, not prices).
- Add items by search over `studio_designs` and `library_assets`; an item whose licence does not allow display (`content_licences.allowed_display`) cannot be added (the existing rights rules, `content_licences_guard`).
- Bulk actions: tag, move, unpublish, with a dry-run count before applying.
- Every change audited (`collections.*`).

## 4. Image management (G-06, G-25)

- One searchable list over images that can appear publicly: portfolio images, library assets, studio designs, AI-made collection originals. Filters: source kind, licence, moderation status, AI-made, has fingerprint hold.
- Actions: view rights (`admin/files/:id/rights` exists), re-run moderation, hide, start a takedown (links to Removal requests), replace a derivative after a crop.
- Duplicate detection reuses pHash (`file_features`, `removed_fingerprints`) and the Duplicates tab of `/images`.

## 5. Design metadata

- Edit title, room type, style, colours (from `file_colour_families`), materials, tags with confidence and source (`file_tags.source`, `confidence`), attribution and spec fields.
- AI tag suggestions (`ai-tag-suggest` job, `file_features.tag_suggestions`) shown as suggestions; staff accept or reject; acceptance writes `file_tags.source = 'staff'`.

## 6. Furniture and material catalogue (exists)

Keep `/studio/catalogue/**` as built (EC-004, EC-005 lines; `apps/api/src/modules/catalogue`). G-25 adds only: a link from a product to the collections and canvases that use it (read-only count), and a "3D model present" filter for G-22 furniture placement.

## 7. User management

- Existing People search and record read with access reason (`/people`, `PersonRecord.tsx`), suspend and reveal with rate limits.
- **Proposed** additions: per-member AI and video usage panel (from `ai_runs`, `video_jobs`), credit balance and ledger (G-24), project count and storage used, account deletion state. Credits grant and revoke behind `super_admin` or a new staff permission, always with a reason.
- Staff management page (super admin): list staff, invite, disable, reset TOTP; today CLI only (`apps/api/src/cli/staff.ts`, `staff-bootstrap.ts`). Moving it to the console is a security change: stop-and-explain point in G-25; the CLI stays.

## 8. AI provider management (G-25)

Today: `GET /admin/features` shows provider key presence (read from env in `apps/api/src/modules/settings/feature-flags.service.ts`, `KEYED_PROVIDERS`); `POST /admin/ai/settings` writes AI settings; routes live in settings `ai.routes` and `ai.providers`.

Proposed page `/ai/providers` (ops read, super admin write):

| Panel | Shows | Writes |
|---|---|---|
| Keys | Present or absent per provider, never the value; last health check result and latency (`AiProvider.health()`) | None. Keys are Railway variables set by the founder (rule 9: keys never reach a client, nor the console) |
| Routes | Per capability: primary and fallback adapter and model, region, whether data leaves India | `ai.routes` through `POST /admin/ai/settings`, audited `ai.route.update`, reason required |
| Providers enabled | Per adapter on or off, `trains_on_inputs` flag and terms read date from `features` | `ai.providers` |
| Capabilities | On, off or paused per capability (`ai.capabilities`, `ai.paused_capabilities`), kill switch `ai.kill_switch` | Same settings, audited |
| Envelope | Month spend (sum of `cost_paise`), in-flight reservations (`reserved_paise`), envelope `ai.envelope_paise_month`, video sub-cap; spend by capability and day | Envelope change by super admin only |
| Prices | `ai.prices` lines with source and read date (proposed in `docs/10_IMAGE_ENGINE.md` section 8) | Super admin |

A route to an adapter whose key is absent is allowed to be saved but shows "not set up" in the app (rule 5).

## 9. Generation monitoring (extends `/ai/runs`)

- Existing page lists runs (ops only). Add filters: capability, status, error code, adapter, model, project, member, date; columns for cost, credits charged, latency, attempts, data left India.
- Run detail: `ai_run_events` timeline (steps, outcomes, fit notes such as `mask_described`), outputs with checks (`outside_changed_px`, `structure_overlap`), feedback and kept flags. Images shown through signed URLs after an access reason, as for person records, because outputs show a member's home.
- Video jobs page with the same pattern for `video_jobs`, kinds separated.
- Queues page: per-queue counts (waiting, active, delayed, failed), oldest waiting age, `job_failures` list with retry and discard buttons (ops), audited.

## 10. Usage analytics

- Read-only dashboards over `analytics_events` (journey steps), `ai_runs`, `video_jobs`, `credit_ledger`: daily active members, journey funnel (discover, save, Studio, variation, canvas, video, export), AI runs and spend by capability, kept-output ratio, export counts by kind.
- Built as SQL views or saved queries (`saved-sql.test.ts` pattern), not a third-party analytics product, so no member data leaves the platform.
- No figures are targets in this plan.

## 11. Subscription and credit management (G-24)

- Credit prices per capability (`credit_prices`), staff grants and revokes (`credit_ledger` rows of kind `grant`, `revoke`, with reason), refunds of failed runs (automatic; staff can also refund with reason).
- Subscriptions and plans pages show "Payments are not set up" until MVP-D-002 is recorded; no fake checkout.

## 12. Moderation

- Existing queues stay. New items: collection images before publish; AI-made originals for the launch set (G-09); member canvases or videos shared by public link if public links are ever allowed (not in G).
- Moderation provider today is `staff_review` on staging (`docs/deploy.md`); Rekognition code exists but no AWS credentials are named.

## 13. Featured collections and homepage curation (G-25)

- `curation_slots` (Proposed): slot key (for example `home.hero`, `home.featured_collections`, `home.product_demo`), ordered items (collection, design, video, product page), start and end time, status `draft`, `scheduled`, `live`, `ended`.
- Preview as the public page would show it before publish. Publish needs a second staff member for the hero slot (the rate-card two-person rule, `RateCardActions.tsx`).
- The website (G-04) reads live slots through one public endpoint; no slot content is hard-coded in the web app.

## 14. Staff roles and audit

- Roles stay `ops`, `support`, `super_admin`. Mapping proposed for new pages: collections and curation `ops`; image management `ops`; AI providers read `ops`, write `super_admin`; credits grant `super_admin`; usage analytics `ops` and `support` read; audit log read `super_admin`; staff management `super_admin`.
- `admin-rbac-matrix.e2e.test.ts` extended with every new route.
- Audit log page (read only, `super_admin`): search by actor, action, object, date over `audit_log`; no edit or delete (the table is append-only by trigger).

## 15. Scale considerations for large collection growth

- Lists are cursor-paginated (keyset on `(sort_key, id)`), never offset, as discovery already does (`DISCOVERY_CURSOR_KEY`).
- Counts on large tables are estimates labelled "about" when above a threshold, or come from a nightly summary table, so console pages do not scan.
- Bulk edits run as maintenance jobs with progress rows, not in one request.
- Thumbnails only in lists (`thumb` derivative, WebP `w400` when `media.features.enabled`); full images on detail.
- Search uses the trigram and facet indexes from `docs/13_BACKEND.md` section 7; embedding search waits for D-VD-01 and D-VD-02.
- Collection publish refreshes materialised feed orders through debounced jobs, as J-23 does for Ideas.
