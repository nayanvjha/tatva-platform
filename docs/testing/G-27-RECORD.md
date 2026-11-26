# G-27 record: journey tests (first slice)

On GitHub `main` after G-26, 26 Nov 2026, in the single Track G session. No migration, seed or contract change.

## 1. The journey, step by step

| Step | Word | Route | API test | Staging script |
|---|---|---|---|---|
| 1 | Discover | `GET /collections/{slug}/items` | yes: the item and its licence credit | yes |
| 2 | Save | `POST /collections/items/{id}/save-to-project` | yes | yes |
| 3 | Open | `GET /home-projects/{id}/assets` (collection provenance) | yes | yes |
| 4 | Generate variation | `POST /workspace/projects/{id}/generations` | **not run here**: the API harness does not run worker J-30 inline. The run is covered on the fake adapter in the worker suites (`ard-run`, `g24-credits`) | SKIP: `not_set_up` without the image key (D-EC-03); the script never spends |
| 5 | Send to Canvas | `POST /canvas/documents`, `.../import` (`project_asset`) | yes | yes |
| 6 | Edit board | `POST /canvas/documents/{id}/ops` | yes | yes |
| 7 | Generate video | none | **SKIPPED** (founder: "skip video for now") | SKIP |
| 8 | Export | `POST /canvas/documents/{id}/exports` (PDF) | queued (the render is the worker's) | yes (queued) |
| end | Deletion | step-up OTP, then `POST /me/deletion-request` | requested (J-10's own suite proves erasure) | no |

- **API form:** `apps/api/test/journey-g.e2e.test.ts`, 4 tests passing on a fresh migrated database.
- **Staging form:** `scripts/journey-staging.mjs`.
  - The host, test number and code come from the environment, and nothing secret is printed.
  - Each step prints PASS, FAIL or SKIP with its gate, and the test project is archived at the end.
  - **Not run:** it writes test data on staging, so it needs the founder's go-ahead on the day.

## 2. Founder phone walk (after a build is asked for)

On the iPhone (TestFlight) and the low-end Android phone:

1. Sign in with a test number.
2. Open Discover, open a collection, filter by style, open a design.
3. Save it, then open it from your project.
4. Make a variation, or see "not set up yet" if there is no image key.
5. Send it to a Canvas (switch `canvas_phone` on for the phone), move and resize it, and add a note.
6. Video is skipped: nothing to check.
7. Export the canvas on the web and open the file.
8. Repeat steps 2 to 4 on mobile data; on Android, repeat them in low-power mode.
9. Turn on airplane mode mid-step and check the offline message and the recovery.

## 3. Not done (listed)

- **Web form:** no Playwright journey (`journey-g.spec.ts`) and no stateful stub.
- **Failure cases:** one concurrency case was added in the gaps pass: two paid runs started at the same moment with credits for one, so one is held and one refused (`apps/api/test/credits.e2e.test.ts`). The extra provider failure and retry cases (task 5) are still covered only by the existing suites: the J-30 retry ladder and the gateway's one-active rule.
- **CI:** no CI wiring while GitHub Actions is off. The local commands are in `docs/runbooks/pre-merge-checklist.md`.
- **Debt rows:** TD-40, TD-62 and TD-72 not updated.
