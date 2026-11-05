# Track C community: implementation record

Record of the Design Studio community phases run from
`TATVA-DOCS/29-KNOWLEDGE-BASE/03_DESIGN_STUDIO/COMMUNITY/RUN_ORDER.md` (steps 11 onward). Conventions
for every phase: [`community-conventions.md`](community-conventions.md).

## For phase 1: architecture, contracts skeleton and conventions (run order step 11, 5 to 6 Nov 2026)

- **Branch** `track-c/community-p1` from main `e7e0879`. Seed **022** reserved and used; no migration
  (D-TC-36: each enum append lands with the phase that first stores the value).
- **Contracts:** new `community.ts` (`StudioPostKind`, `StudioPostStatus`, `StudioVisibility`,
  `CreditState`, `StudioLikeTarget`, `StudioCommentStatus`, `InterestAxis`, `InterestSource`,
  `StudioContentLabel`, `MemberHandle`, `CommunityStatus`, `COMMUNITY_SCREENS`) and `library.ts`
  (`LibraryAssetStatus` with the thirteen statuses in order, `ContentChannel`, `LibraryStatus`);
  eleven error codes; eleven client and three server events (the server ones listed as having no
  emitter yet in `event-coverage.test.ts`, each with the phase that adds it); OpenAPI paths for both
  status routes; CHANGELOG "Unreleased (community Phase 1)".
- **Settings** (seed 022, all off): `features.community`, `features.studio_foryou`,
  `features.studio_web` (D-TC-30). Settings count 61 to 64.
- **API:** `community` module with `GET /community/status` (optional access, never 404) and
  `library` module with `GET /admin/studio/library/status` (ops, support, super_admin), both
  registered in `FEATURE_MODULES`, in route coverage and in the staff matrix count (66 to 67)
  (D-TC-31, D-TC-32).
- **App:** `apps/mobile/src/lib/community.ts`, `useCommunityEnabled()` and `useCommunityStatus()`,
  read on launch and on return to the foreground, off until the server answers; no UI.
- **Conventions page** `docs/community-conventions.md`; decision rows D-TC-30 to D-TC-36 (all
  REVIEW): switches, status routes, module split, IA by default (CQ-17), content kinds and labels,
  handle format (supersedes the schema draft's `^[a-z0-9_]{3,24}$`, which could not hold a
  professional's hyphenated slug), no enum appends yet.
- **Tests added:** contracts `community.test.ts` (35), API `community.e2e.test.ts` (5), db seed 022
  case (1), app `community.test.tsx` (4).
- **Checks:** `pnpm check` alone on 6 Nov: format, lint and typecheck clean; contracts 147, core 208,
  db 115, worker 110, web 276, ai 33, design 31, storage 6, tokens 4; app 1,878 of 1,879 with
  `portfolio-screens.test.tsx` timing out under load (49 of 49 alone). The API suite, stopped by
  that failure, then ran alone: 1,012 tests in 97 files; scripts 22. Three earlier runs found and
  fixed: the pinned OpenAPI path list, a dynamic import the type checker refused, a type-only import,
  the staff route count and the server events with no emitter yet.
- **Rebase** on main `99275f2` (TB-3 merged first with 0.43.0, migrations 0027 and 0029, seed 021):
  one changelog conflict, both sides kept; settings count 64 and staff route count 67 still right.
  Contracts **0.44.0**. Full `pnpm check` after the rebase, alone: 40 of 40 tasks (api 1,071, mobile
  1,892, contracts 159, core 208, db 117, worker 113, web 276, ai 43, design 31, storage 6, tokens 4).
- **Merge** `009a156` (`--no-ff`), pushed. CI run 42091739305 green (lint, typecheck, test, build;
  web smoke; AI evaluation; secret scan; workflows); images green.
- **Staging:** api, worker, web, edge and edge-admin SUCCESS on `009a156`; the api pre-deploy log
  lists `022_community_settings.sql` as seeded; `/healthz` 200; `GET /community/status` 200
  `{"enabled":false,"foryou":false,"web":false}`; `GET /admin/studio/library/status` 401 without a
  staff session (no staff account created). No app update: no screen changed.
