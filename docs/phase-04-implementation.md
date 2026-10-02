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

## Remaining in P4

1. App: P-01 to P-04, P-07, P-12 (and routing from role choice).
2. Admin: ADM-14 categories and services, ADM-15 areas, with the staff endpoints of 08 §4.8.
3. H-04 homeowner locality, asked in context.
