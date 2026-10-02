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

## Remaining in P4

1. Admin console pages ADM-14 (categories and services) and ADM-15 (areas) on the API above.
2. H-04 homeowner locality, asked in context.
