# Phase 4 (P4 Taxonomy and profiles): implementation record

Specification: `TATVA_DEVELOPMENT_SPECIFICATION_v1.1.md` §2 row P4, §7 M3, §8 A5 and A6; `08-TATVA-MVP-API.md` §2.4 and §2.6; `07-TATVA-MVP-DATABASE.md` §3.4, §3.5, §8.3, §8.4. Status key as in the P1 record.

P4 objective: professional onboarding and profile; categories as data. Definition of done: PROFILE and CATEGORY MUSTs pass (minus homeowner onboarding, which is cut).

## Slice 1 (3 October 2026): data, taxonomy API, professional self-service API

| Item | Status | Where |
|---|---|---|
| Migration 0005 (batch M3): `localities`, `categories`, `services`, `homeowner_profiles`, `professionals`, `professional_categories`, `professional_services`, `professional_localities` | IMPLEMENTED | `packages/db/migrations/0005_taxonomy_profiles.sql` (D-P4-01) |
| Seeds: 16 categories (15 active and published, Furniture inactive), 26 Gurugram localities with zones | IMPLEMENTED | `packages/db/seeds/003_taxonomy.sql` |
| Services per category | NOT SEEDED: `[MISSING]` in 07 (G-08) | Ops add them on ADM-14 (D-P4-02) |
| `GET /taxonomy/categories` (ETag, 304, 60 s), `GET /taxonomy/categories/{id}/services`, `GET /locations` | IMPLEMENTED | `apps/api/src/modules/taxonomy` |
| Categories live within 60 s (CATEGORY-001) | IMPLEMENTED | every read goes to the database; HTTP cache adds at most 60 s |
| `GET`, `POST`, `PATCH /professionals/me`; `POST /professionals/me/categories`; `PUT /professionals/me/localities`, `/services` | IMPLEMENTED | `apps/api/src/modules/professionals` |
| Slug from the display name, unique with a short suffix, never `me` or `former-*`; stable on rename | IMPLEMENTED | REQ-DISC-011 |
| COA rule for categories requiring registration | IMPLEMENTED | 422 `COA_REQUIRED` on create, category change and removal |
| Completeness as named items, recomputed on every write | IMPLEMENTED | `portfolio_images` and `verification_documents` stay listed until P6 and P7 |
| Re-review of sensitive changes for verified professionals | PLANNED (P7) | D-P4-03 |
| `cover_file_id` | PLANNED (P5) | column exists, no foreign key yet (D-P4-01) |
| Unverified never public (PROFILE-015) | IMPLEMENTED | `public` false with `public_reason` |
| `GET /me` `professional` block, `professional_step`, `professional_done` | IMPLEMENTED | `me.service.ts` |
| J-10 erasure: professional tombstone ("Former member", slug `former-<id>`), links and homeowner profile deleted | IMPLEMENTED | `apps/worker/src/jobs/deletion.ts` |
| Tests | 9 API end-to-end (`professionals.e2e.test.ts`), seed counts, J-10 extended | |

## Slice 2 (3 October 2026): professional onboarding and profile editor in the app

| Item | Status | Where |
|---|---|---|
| P-01 intro (requirements list, Start or Continue, Not now) | IMPLEMENTED | `apps/mobile/src/app/onboarding/pro/index.tsx` |
| P-02 category and experience (main category, up to 3 more, years, team, business name, GSTIN; COA number only for a `coa` category; first save creates the profile) | IMPLEMENTED | `onboarding/pro/category.tsx` |
| P-03 service area (search, All of Gurugram, at least one) | IMPLEMENTED | `onboarding/pro/area.tsx` |
| P-04 services per chosen category; a category with no services says so and does not block | IMPLEMENTED | `onboarding/pro/services.tsx` (D-P4-02) |
| P-05 first portfolio project, P-06 verification documents | PLANNED (P6, P7) | onboarding resumes at the preview meanwhile (D-P4-05) |
| P-07 preview (private banner, sections with Edit or Add, named items still to do) | IMPLEMENTED | `onboarding/pro/preview.tsx` |
| P-12 edit profile (fields, save when changed, links to categories, area, services) | IMPLEMENTED | `apps/mobile/src/app/pro/profile.tsx` |
| Resume at the saved step; role choice leads a professional to P-01; professional home and Account link to set-up or editing | IMPLEMENTED | `lib/professional.ts`, `onboarding/role.tsx`, `(tabs)/home.tsx`, `(tabs)/account.tsx` |
| Tests | 4 screen tests (`src/lib/pro-onboarding.test.tsx`): COA field only for Architect and the create call, All of Gurugram, empty services continue, preview items | |
| Visual check on the iOS simulator (EAS development build, local API) | PARTIAL | P-01 and P-02 render with the live categories; simulator input stopped responding mid-run, so P-03 to P-12 are covered by the screen tests only. Full walk-through on the founder's phone pending |

## Slice 3 (3 October 2026): admin taxonomy API

| Item | Status | Where |
|---|---|---|
| `GET`, `POST /admin/taxonomy/categories`; `PATCH /admin/taxonomy/categories/{id}`; `POST /admin/taxonomy/categories/{id}/publish` | IMPLEMENTED | `apps/api/src/modules/admin-taxonomy` |
| Ops edit only a draft's descriptive fields; targets, publish, deactivate and reactivate are super admin; support reads without targets | IMPLEMENTED | D-P4-06 |
| Deactivation in use needs an active `replacement_id` (409 `IN_USE` with `primary_count`); the answer carries `affected` counts | IMPLEMENTED | moving professionals to the replacement is not automatic: they keep the old category until they edit (ops follow-up, P8 queue) |
| `GET`, `POST`, `PATCH /admin/taxonomy/services` (support 403; ops create inactive; edit is super admin) | IMPLEMENTED | |
| `GET`, `POST`, `PATCH /admin/locations` (Gurugram only; slug fixed; write is super admin) | IMPLEMENTED | |
| Reason header with levels R, C1, C2 and audit rows carrying the reason | IMPLEMENTED | `apps/api/src/common/http/action-reason.ts` |
| Tests | 9 API end-to-end (`admin-taxonomy.e2e.test.ts`): roles, reason errors, publish, IN_USE, services, areas, audit | |

## Slice 4 (3 October 2026): admin console ADM-14 and ADM-15

| Item | Status | Where |
|---|---|---|
| ADM-14 list: name, status pill, registration, services, verified professionals, target (hidden for support), version, published on; status filter in the URL | IMPLEMENTED | `apps/web/src/app/console/(app)/categories/page.tsx` |
| Add category (draft; slug from the name, editable until saved) with a reason | IMPLEMENTED | `categories/AddCategory.tsx` |
| Editor: fields, Save draft or Save, Publish (C1 with impact statement), Deactivate (C2; on 409 `IN_USE` asks for the suggested replacement), Reactivate (C1); ops edit drafts only, super admin actions shown disabled with "Requires Super admin role" | IMPLEMENTED | `categories/[id]/CategoryEditor.tsx` |
| Services: list, Add service (ops: switched off), Switch on or off (super admin, C1 to switch off) | IMPLEMENTED | `categories/[id]/ServicesPanel.tsx` |
| ADM-15 areas: name, slug, zone, pincode, professionals serving, status; Add locality, Edit, Turn off or on with reasons; 6-digit pincode check; read only for ops | IMPLEMENTED | `apps/web/src/app/console/(app)/areas` |
| Drag to reorder categories | PARTIAL | sort order is a field in the editor |
| "Proposed by {staff}" pill on ops drafts | DEFERRED | needs a `created_by_staff_id` column; the audit log already records who created it |
| NTF-60 to professionals whose primary category is deactivated; P-10 asking for a new primary | PLANNED | with the notification catalogue growth and P-10 (MVP-D-061); the replacement is stored on the category now |
| Offline and maintenance banners on these pages | PLANNED (P14) | as the rest of the console |
| Tests | 3 Playwright tests x 2 viewports (`e2e/taxonomy.spec.ts`) against the stub API; writes and role rules are in the API tests | |
| Visual check (local API, super admin and ops sessions) | IMPLEMENTED | add, add service, publish, deactivate with the C2 rule, area edit with pincode check, ops read-only state; audit rows carry each reason |

## Slice 5 (3 October 2026): H-04 homeowner locality, asked in context

| Item | Status | Where |
|---|---|---|
| `GET /me/homeowner-profile` (role held; missing row reads as nulls; `budget_bands_available`) and `PATCH /me/homeowner-profile` (active homeowner; active Gurugram locality; interests checked against active categories, 422 `CATEGORY_INACTIVE`; band refused while none exist; `mark_onboarded` keeps the first time) | IMPLEMENTED | `apps/api/src/modules/homeowner` |
| H-04 screen: search, Gurugram areas, "My area isn't listed" with the Gurugram-only message, Continue, Skip; edit mode from Account starts on the saved area | IMPLEMENTED | `apps/mobile/src/app/onboarding/homeowner/place.tsx` (D-P4-07) |
| Asked in context on the homeowner home until answered or skipped; "Your area" row in Account | IMPLEMENTED | `(tabs)/home.tsx`, `(tabs)/account.tsx` |
| Budget band chips | BLOCKED | band values `[MISSING]` (MVP-D-043, founder decision); the API already refuses any band until they exist |
| Analytics `ho_onboarding_step_completed` | PLANNED (P13) | client analytics pipeline |
| Tests | 5 API end-to-end (in `professionals.e2e.test.ts`), 4 screen tests (`src/lib/homeowner-place.test.tsx`) | |
| Visual check on the simulator | NOT DONE | the local signed-in test account is a professional; covered by the screen tests |

## Remaining in P4

Nothing buildable. Blocked on the founder: services per category (D-P4-02, ops can now add them on ADM-14) and budget band values (MVP-D-043).
