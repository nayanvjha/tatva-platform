# Track C Part 6a (TC-6a): member controls (board description, post kind, "Not for me", interests)

Prompt: community run order step 15 (`29-KNOWLEDGE-BASE/03_DESIGN_STUDIO/COMMUNITY/prompts/PHASE-06-COLLECTIONS-AND-MEMBER-CONTROLS.md`), "No plan first, one session". Ungated scope only. Decisions D-TC-91 to D-TC-100 in `docs/decision-log.md` (REVIEW).

## For phase TC6a.1 (6 Nov 2026, one session)

**Branch:** `track-c/tc6a-member-controls` in `.wt-track-c`, cut from `origin/main` at `5a4ae96` (TC-2 to TC-5b merged), no upstream. Nothing pushed, merged or deployed; no `pnpm check` ran (the coordinator runs the single full check); no simulator.

**Numbers (RESERVATIONS.md, RESERVED 6 Nov 2026):** migrations `0033_board_item_kind_post.sql` and `0034_member_controls.sql`; seed `026_member_controls_settings.sql` (settings 72 to 73). Contracts version set at merge (after 0.49.0); CHANGELOG under "Unreleased (track C, part 6a)".

**Database (D-TC-91, D-TC-96)**
- 0033: `board_item_kind` gains `post`, its own file. Schema only: the API keeps refusing it.
- 0034: `boards.description` (null or at most 280, `boards_description_ck`); enums `interest_axis`, `interest_source`; `studio_hidden (user_id, item_kind idea|design|post, item_id, created_at)`, primary key on all three; `user_interests (user_id, axis, key, weight -1..1 default 1, source, updated_at)`, primary key `(user_id, axis, key, source)`, key 1 to 64 characters. Grants: app SELECT, INSERT, DELETE on `studio_hidden` and SELECT, INSERT, UPDATE, DELETE on `user_interests`; worker SELECT, DELETE on both; admin and AI none.
- Seed 026: `limits.interests {materials 5, colour_families 5}` and `limits.rate.studio_hide_per_min 60` (a staged value is kept). Both PROPOSED. `features.community` already comes from seed 022.
- Drizzle mirror `M16_MEMBER_CONTROL_TABLES`, the two enums, `boards.description`, `post` in `boardItemKind`.

**Core (D-TC-92):** `packages/core/src/text-screen.ts`: `screenText` (phone by the MSG-015 rule, then links: `http(s)://`, `www.`, 13 short-link hosts followed by a slash) and `containsLink`. Bounded patterns only.

**API**
- "Not for me" (D-TC-93): `POST` and `DELETE /studio/designs/{id}/hide`, `/ideas/{id}/hide` (`community/hide.controller.ts`, `hide.service.ts`). `StudioService.assertVisible` and `IdeasService.assertVisible` decide the 404 exactly as the detail routes. Exclusion: `notHidden(viewer)` and `designNotHidden` in `ideas.query.ts`, applied in `feedQuery`, `searchQuery`, `relatedQuery`, and through `CandidateOptions.hidden` in the Studio feed, search, mixed page, find and same-maker; `libraryNotHidden` on both library branches. Details (`studioDetailQuery`, `detailQuery`) and the hydrate query are unchanged.
- Interests (D-TC-94 to D-TC-96): `homeowner/interests.controller.ts` and `interests.service.ts`, `GET` and `PUT /me/interests` (homeowner, active; 404 `COMMUNITY_DISABLED` while off). PUT dedupes, checks limits, checks styles and tags active and of the right kind inside one transaction, writes MB-7's two columns and replaces the chosen tag rows. `scopeFor` builds the `prefs=2` scope; `IdeasService.feedPage` uses it, with `publicScope` keeping `meta.scope` strict and `meta.interests` only for `prefs=2`.
- Board description (D-TC-92): `BoardsService.update` screens and writes it; `details()` and `SharesService.sharedDetails()`; `readDetails` in `views.ts`; two new routes.
- Settings key `interestsLimits`. Route coverage lists the eight new routes.

**Worker (D-TC-91):** J-10 deletes the member's `studio_hidden` and `user_interests` rows in step 4.

**Contracts:** `HiddenItemKind`, `HideResult`, `Interests`, `PutInterests`, `InterestOption`, `InterestsLimitsSetting`, `InterestAxisKey`, the two error detail shapes, `BoardDetails`, `UpdateBoard.description`, `AddBoardItem` kind `post`, `BoardItemKind` `post`, `IdeasQuery.prefs` `2`, optional `IdeaList.meta.interests`, `ST-05`, errors `INTERESTS_TOO_MANY` and `INTERESTS_UNKNOWN`, the three events (D-TC-97). OpenAPI regenerated and committed.

**App (D-TC-95, D-TC-98)**
- `lib/member-controls.ts`: `hideApi`, `hideItem` (optimistic remove, restore on failure, events), `useCanHide`, `interestsApi`, the interests store and `useInterests`, `interestLabels`, `boardDetailsApi`, `useBoardDescription`.
- `components/community/`: `TileMenu` (sheet with "Not for me"), `InterestsScreen` (ST-05), `InterestsRow` (Account), `copy.ts`. Route `app/account/interests.tsx` (`ROUTE_SCREENS` `account/interests` ST-05).
- `IdeaTile` gains `onMore` (long press and the "More options" accessibility action); `designItem`, `libraryItem`, `feedItem` pass it. C-01 (`IdeasFeed`) and ST-01 (`StudioFeed`) open the menu and hide with "Hidden. Undo" for 6 s (`HIDE_TOAST_MS`; the toast takes an optional duration). C-01 asks for `prefs=2` when interests are chosen, and the "Why these" line lists every axis with "Edit interests".
- B-03 (edit) has the description field with a live counter and the `BLOCKED_TEXT` message; B-02 and B-06 draw the description under the name, nothing when empty. All behind `GET /community/status`.

**Tests run (only those added or touched, as instructed)**
- db `migrator.test.ts`: 119 passed (6 new).
- core `text-screen.test.ts`: 4 passed (new).
- contracts: 19 files, 207 passed (6 new; was 201); OpenAPI path list updated.
- api: new `test/member-controls-tc6a.e2e.test.ts` 14 passed (switch off, hide and undo on designs and ideas across the one feed, Studio feed, find, same-maker, related and Ideas search for that member only with the rest in the same relative order, idempotency, 404 matrix and blocks both ways, a hide row kept on an unpublished design, 429 with Retry-After, interests limits, unknown and retired ids, MB-7 read-back, `prefs=2` narrowing and widening and `meta.interests` absent for `prefs=1`, description store, clear, screen, recipient read and block, `post` refused); `ideas.query.test.ts` 4 passed (3 new: order unchanged, interests as one OR group, library branch). Required suites: `studio.e2e` 15, `studio-library.e2e` 19, `studio-find.e2e` 27, `studio-detail-tc5.e2e` 26, `canvas-feed.e2e` 9, `boards.e2e` 44, `board-canvas.e2e` 13, `board-exports.e2e` 5, `deletion.e2e` 10, `mb7-prefs.e2e` 8, `ideas.e2e` 14, `ideas-search.e2e` 20, `community.e2e` 5, `route-coverage` 3, `event-coverage` 2, `analytics-privacy` 5, `settings-keys` 65: all passed (290 in 17 files). `admin-rbac-matrix` not run: no staff route changed.
- worker `deletion.test.ts`: 7 passed (1 new).
- app jest: new `src/lib/member-controls-tc6a.test.tsx` 12 passed (ST-05 load, cap, save body and event, Clear all, failed save, bones and ErrorState, offline Save off; hide and undo on a tile with both events, failure toast, "More options" action, none for guests or while off; `prefs=2` and the line with "Edit interests"; nothing extra with no interests); `boards-screens.test.tsx` 58 passed (4 new: B-02 shown and empty, off never asks, B-03 counter, trimmed body and `BLOCKED_TEXT`, B-06 recipient); with the touched and related suites (kit, canvas components, C-01, C-02, C-03, ST-01 to ST-04, boards A3 and A4, MB-7 prefs, screen ids, account, TC-2, flags off, community, home, save sheet, design) 40 suites, 828 passed, after one fix (`screen-ids`: the route map records ST-05, so the screen does not).
- Typecheck clean for db, core, contracts, api, worker, mobile; lint clean for those packages (mobile token lint clean).

**Departures**
- Interests routes sit in the homeowner module beside MB-7's, not the community module (D-TC-95).
- `prefs=2` needs `features.community`, not `features.canvas_prefs` (D-TC-94).
- New error codes `INTERESTS_TOO_MANY` and `INTERESTS_UNKNOWN` (D-TC-96).
- The data export half: no export builder exists, so only deletion is built (D-TC-99).
- The overflow is a long press and an accessibility action, with no visible button (D-TC-98). The detail overflow ("Not for me" on ST-02 and C-02) is not built in this session; undo from a detail is possible through the toast only. Search results (C-03, ST-03) and ST-04 tiles do not have the menu yet; the server already excludes hidden items there.
- The board description field is on B-03 edit only (create has no description; add it after creating).
- The local load run (50 hidden rows, 20 clients, D-TC-06 target) was not run in this session.
- KB maintenance (FEATURE_MAP rows, COLLECTIONS_AND_MOODBOARDS.md, PERSONALIZATION_ENGINE.md, CURRENT_CANVAS_FEATURE_AUDIT.md) left for the merge record.

**Skipped, gated (D-TC-100):** link sharing (6.5; OD-12, A3-Q2) and own photos on boards (6.6; A3-Q3, A4-Q2, RM Q6). None is recorded as answered.

**Walk:** `TATVA-DOCS/17-BUILD-ROADMAP/phases/WALK-TC6A.md`, 10 steps (F-001 to F-010), tracker WALK_LINK. Needs staging with `features.community` on through `STAGING_FEATURES` after merge and an EAS update.

**Next:** the coordinator's single `pnpm check`, then merge, staging deploy (migrations 0033 and 0034, seed 026), `features.community` on in staging only, EAS update, the walk.

## Check before merge (6 Nov 2026)

- `pnpm check` alone on `5fa392b`: 40 of 40 tasks; contracts 207, core 258, db 163, worker 134, api
  1,233, web 296, ai 43, design 40, storage 7, tokens 4, app 1,993; scripts 22. Against main at the
  start (`5a4ae96`): contracts 201 to 207, core 254 to 258, db 157 to 163, worker 133 to 134, api
  1,215 to 1,233, app 1,977 to 1,993.
- Contracts **0.50.0** at merge.

## Merge, deploy, update and the walk (6 Nov 2026)

- **Merge** `b5ce795` (`--no-ff`, main checkout), pushed. One conflict in `docs/decision-log.md`
  (main's TC5.7 "As built" notes on D-TC-75 to D-TC-90 beside this branch's new D-TC-91 to D-TC-100);
  both kept, docs only, so no new check. Contracts 0.50.0.
- **CI** run 42161575969 on `b5ce795` green (lint, typecheck, test, build; web smoke; AI evaluation;
  secret scan; workflows); images green.
- **Staging:** api, worker, web, edge and edge-admin SUCCESS; `applied: 0033, 0034`; seed
  `026_member_controls_settings.sql`; `/healthz` 200. `features.community` added to the api's
  `STAGING_FEATURES` (staging only, for the walk); `GET /community/status` then answered
  `{"enabled":true,"foryou":false,"web":false}`. Production keeps it off.
- **Smoke** (test number 9000000004 signed in once; code and token never printed): hiding the first
  Studio feed design answered `{"hidden":true}`; it left that member's Studio feed (the old second
  item moved up) and their `POST /studio/find` results, and stayed in the guest feed; undo answered
  `{"hidden":false}` and it came back; a random id 404 `STUDIO_DESIGN_NOT_FOUND`; `GET /me/interests`
  with limits rooms 3, styles 3, materials 5, colour families 5; `PUT` with one room saved it;
  `GET /ideas?prefs=2` 200 with `meta.interests` null (it lists only materials and colour families,
  none chosen); interests cleared; a new board's description saved and read back through `GET
  /boards/{id}/details`; a phone number in the description 422 `BLOCKED_TEXT`; board deleted; sign
  out 204.
- **EAS Update** on channel preview, runtime 0.3.0, Android and iOS, from `b5ce795`: update group
  `4c890d67-9cdc-4751-ac38-0e36eed518b2`. No simulator.
- **Walk:** `TATVA-DOCS/17-BUILD-ROADMAP/phases/WALK-TC6A.md`, 10 steps, tracker "Tatva member
  controls walk", https://claude.ai/artifact/GRimATrQ9UuAytD9LVL4af (db, user, assets), probe mark
  round trip passed.
- **Skipped, gated (D-TC-100):** link sharing (OD-12, A3-Q2) and own photos on boards (A3-Q3, A4-Q2,
  RM Q6).
