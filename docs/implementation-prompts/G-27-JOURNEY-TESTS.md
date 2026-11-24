# G-27: End-to-end journey tests

| Field | Value |
|---|---|
| Track / branch | G / `track-g/g-27-journey-tests` |
| Worktree | `/Volumes/Crucial/Tatva/.wt-g-27` |
| Depends on | G-26 (failure visibility, local SeaweedFS repaired or its gap recorded) and every journey prompt it exercises: G-07, G-10, G-11, G-12, G-13, G-15, G-18 or G-19, and the export prompts |
| Gate | none. The staging run needs the founder's go-ahead in chat on the day it runs, because it writes test data on staging |
| Numbers | Reserve at build time from `TATVA-DOCS/30-DIAGNOSIS-AND-TRACKS/RESERVATIONS.md`: expect no migration; possibly one seed for a journey fixture collection (local and test only); contracts unchanged unless a test finds a contract gap |
| Flags | none new. The tests turn on every G flag they need in local and test |
| Docs to read | `docs/testing/TEST_STRATEGY.md` (all, especially section 4); `docs/15_QA_DEPLOYMENT.md` sections 1, 3 to 7; `docs/03_PRODUCT_ARCHITECTURE.md` section 4 (the journey and the objects it touches); `docs/api/API_PLAN.md`; TD-40, TD-62, TD-72; every journey prompt's record |

## 1. Objective
Prove the product journey works end to end, three ways: **Discover, Save, Open Studio, Generate variation, Send to Canvas, Edit board, Generate video, Export project.** First as an API test against a real migrated database with fake adapters; second as a Playwright test through the screens against a stateful stub API; third as a scripted run over HTTPS on staging with a test number. A founder phone walk covers the phone.

## 2. Inspect first
- Playwright setup: `apps/web/playwright.config.ts` (many projects, port 4100), `apps/web/e2e/stub-api.ts` (how routes are stubbed and whether it holds state), helpers such as `plan-beginner-helpers.ts`, `ai-workspace-helpers.ts`, `session.ts`.
- API harness: `apps/api/test/harness.ts` (boots `AppModule` against Postgres, Valkey and SeaweedFS); how other e2e tests run worker jobs inline (search for a helper that calls a job handler directly).
- Staging smoke pattern: `scripts/plan-beginner-staging-smoke.mjs`, `scripts/staging-act.mjs` (hard-coded host, TD-68).
- Journey routes from each prompt's record: collections save, project asset creation, workspace variations, `GET /ai/runs/:id`, canvas documents and ops, video jobs, canvas exports, project export bundle (G-10 and G-15).
- Fake adapters: `packages/ai/src/fake.ts` (image and video fixtures).
- Phone: `apps/mobile/.maestro` (syntax-checked only, D-P9-30).
- Record: which journey steps exist, their exact routes, and any step a prompt skipped (for example AI video without D-G-07).

## 3. Dependencies and gates
- A journey step whose prompt is SKIPPED is replaced, not faked: video uses conventional animation (G-19) when AI video is gated; a variation on staging without an image key asserts "not set up yet" and continues with an existing kept version.
- If G-26 did not fix local SeaweedFS, the API form runs in the CI-style local setup that works, or is recorded as blocked with the reason.

## 4. Tasks
1. **API form** `apps/api/test/journey-g.e2e.test.ts` following `docs/testing/TEST_STRATEGY.md` section 4.1: seed one live collection with two licensed items, one homeowner with consent, AI routes to `fake`, flags on; then discover with a style filter (licence label present), save, add to a project as an asset, open in Studio (asset with provenance `collection`), make two variations with the worker job run inline (original file hash unchanged, credits charged), create a canvas, import the kept variation, apply an op batch, create a conventional zoom animation (label kind `animation_of_ai`, MP4 with poster), export the canvas as PDF (signed URL serves `application/pdf`), export the project bundle, then request account deletion and run J-10 and J-15 (nothing left).
2. **Stateful stub.** Extend `apps/web/e2e/stub-api.ts` (or add a journey stub module beside it) so created objects persist for the length of a test; keep existing specs unchanged.
3. **Web form** `apps/web/e2e/journey-g.spec.ts`: the same steps through the screens at 1440 and 360 px wide; asserts visible labels ("Made with AI", the video kind label, licence credit) and that every visible control on the path leads somewhere (no placeholder buttons). Add a Playwright project for it.
4. **Staging form** `scripts/journey-staging.mjs`: the same steps over HTTPS on the staging host read from one config (not hard-coded, TD-68), with a test number and code read from the environment the founder sets; prints PASS, FAIL or `SKIP not_set_up` per step; never prints tokens, codes or signed URLs; cleans up by deleting the test project.
5. **Failure cases.** Add the provider failure, retry and concurrency cases from `docs/testing/TEST_STRATEGY.md` sections 5 to 7 that earlier prompts did not cover, as named tests in the owning packages.
6. **Phone walk script** for the founder (`docs/15_QA_DEPLOYMENT.md` section 7), written into the record.
7. **CI wiring.** Add the API journey test to the API test run and the web journey project to the Playwright run; document the local command list for when CI billing is off (TD-69 list from G-26).
8. **Debt rows** TD-40, TD-62 and TD-72 updated.

Journey step map (fill the route column from the records before writing tests):

| Step | Journey word | Owning prompt | Fallback when gated |
|---|---|---|---|
| 1 | Discover | G-07 | none |
| 2 | Save | G-07, G-10 | none |
| 3 | Open Studio | G-10, G-12 | none |
| 4 | Generate variation | G-11, G-12 | staging without image key: assert "not set up yet", use a kept version |
| 5 | Send to Canvas | G-13, G-14 | none |
| 6 | Edit board | G-13 | none |
| 7 | Generate video | G-18 or G-19 | AI video gated on D-G-07: use conventional animation |
| 8 | Export project | G-15, G-10 | none |

## 5. Front end
No new screens. If the web form finds a missing link, a placeholder control or an unlabelled AI output, fix it in the owning component with the smallest change and list it, or record it as a defect for the owning prompt if the fix is large.

## 6. Back end and database
No new routes or tables expected. A test-only seed (local and test environments only, never staging) may add the journey collection fixture; if a seed is needed, reserve its number.

## 7. AI or provider
Fake adapters only in the API and web forms. The staging form uses whatever keys staging has; steps needing an absent key print `SKIP not_set_up`, and the run never raises a spend cap.

## 8. Security and privacy
- The staging script reads the test number and code from environment variables the founder sets; it never writes them to files or logs.
- It uses only test members (`OTP_TEST_NUMBERS`), never a real member.
- It sends no member photo to a provider; journey images are Tatva-owned fixtures.

## 9. Errors and edge cases
Flaky waits on long jobs (poll with deadlines from settings, never fixed sleeps); job left `preparing` (the test fails with the job id and the `job_failures` row if present); staging step blocked by rate limits (back off once, then FAIL with the bucket id); partial clean-up failure (report the leftover ids).

## 10. Tests
- `pnpm --filter @tatva/api test -- journey-g`
- `pnpm --filter @tatva/web e2e -- journey-g`
- `node scripts/journey-staging.mjs --dry-run` locally (prints the plan without calling staging); the real staging run only with the founder's go-ahead.
- Then one full `pnpm check` (only one at a time across worktrees).

## 11. Acceptance
Done when:
1. The API journey passes on a fresh database with fake adapters.
2. The web journey passes at 1440 and 360 px against the stateful stub; existing Playwright projects stay green.
3. The staging run, when the founder allows it, prints PASS for every step or `SKIP not_set_up` with the gate named; results pasted in the record.
4. Founder phone walk on the iPhone (TestFlight) and the low-end Android phone, after the founder asks for builds:
   1. Sign in with a test number.
   2. Open Discover, open a collection, filter by style, open a design.
   3. Save it; open it in Studio.
   4. Make a variation, or confirm "not set up yet" without a key.
   5. Send it to a Canvas; move and resize it; add a note.
   6. Start a conventional animation; wait for done; play it.
   7. Export the canvas; open the file.
   8. Repeat steps 2 to 4 on mobile data; on Android repeat in low-power mode.
   9. Turn on airplane mode mid-step; check the offline message and recovery.
   10. Record pass or fail per step with a phone screenshot, device names and OS versions.
5. Screenshots from the web journey at 375, 768 and 1280 px attached.

## 12. Out of scope
Load testing; real provider quality; device automation in CI (house rule); new features found missing (recorded for their owning prompt).

## 13. Stop-and-explain points
- Running anything against staging: ask the founder in chat on the day, naming what the script will create and delete.
- A journey step that cannot pass without changing a data model: stop and record.

## 14. Reporting
Technical report, then "What happened, in plain words" per `/Volumes/Crucial/Tatva/CLAUDE.md`, with the phone walk under "What you need to do". Update the G-27 row in `docs/implementation-prompts/00_RUN_ORDER.md` and TD-40, TD-62, TD-72. Record any number in `TATVA-DOCS/30-DIAGNOSIS-AND-TRACKS/RESERVATIONS.md`. Merge into local `main` only; never push without the founder's explicit go-ahead, because a push to GitHub `main` is a staging deploy once CI passes.
