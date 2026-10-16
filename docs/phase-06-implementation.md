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
| 1.2 | Owner API (T05, T07 to T15) | PLANNED |
| 1.3 | Worker, moderation and staff review (T17b, T17c, T18 to T21) | PLANNED |
| 1.4 | Kit components (T22, T23) | PLANNED |
| 1.5 | App data layer and upload queue (T24 to T26) | PLANNED |
| 1.6 | Screens P-05 and P-13 (T27, T28) | PLANNED |
| 1.7 | Screen P-14, then P-07, P-12 and the deep link (T29 to T32) | PLANNED |
| 1.8 | End to end on staging and the phone, records (T33 to T35) | PLANNED |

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

## Rollback

Staging runs migrations on deploy, so after 0007 reaches staging a rollback is a new forward migration. Manual down script, kept here and never run automatically: `ALTER TABLE portfolio_projects DROP CONSTRAINT portfolio_projects_cover_image_id_fkey; DROP TABLE portfolio_images; DROP TABLE portfolio_projects; DROP TYPE image_pair_role; DROP TYPE portfolio_status; DROP TYPE room_type; DELETE FROM settings WHERE key = 'features.portfolio';`. No public objects exist to clean up (D-P6-19).
