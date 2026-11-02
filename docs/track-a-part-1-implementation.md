# Track A Part 1 (TA-1): phone-confirm and fix

| Field | Value |
|---|---|
| Prompts | `TATVA-DOCS/17-BUILD-ROADMAP/phases/TRACK-A-PART-1/` |
| Plan | `TATVA-DOCS/17-BUILD-ROADMAP/phases/TA1-PLAN.md` |
| Source | The 2 Nov 2026 diagnosis, `TATVA-DOCS/30-DIAGNOSIS-AND-TRACKS/report/` |
| Decisions | D-TA-01 to D-TA-11 in `docs/decision-log.md` |

## For phase TA1.0 (2 Nov 2026)

- Read the eight test scripts, the diagnosis and the records; wrote `TA1-PLAN.md` (template 04, 16 sections).
- Readiness, read only:
  - **Staging:** all five services on `261a557`, SUCCESS; `/healthz` 200.
  - **Accounts** (one read-only query through `railway ssh` on the api service, in a read-only transaction):
    - no staff accounts;
    - 15 professionals, all verified, all migration 0021 samples;
    - 18 users;
    - 105 portfolio images.
  - **Test numbers:** 9000000001 is a named homeowner with one conversation. 9000000002 and 9000000003 are fresh (`403 CONSENT_REQUIRED`).
  - **Devices:** one, an iOS device on app 0.2.0 build 12 with a push token held and permission granted, so APNs works for `in.tatva.app.staging`. No Android device has registered.
  - **Help links:** `EXPO_PUBLIC_SUPPORT_EMAIL` and `EXPO_PUBLIC_SITE_URL` are unset, so the app hides those links (`apps/mobile/src/lib/links.ts:12-13`).
- Step map started in `phases/.ta1-step-map.txt` (230 lines, one per original step).
- D-TA-01 to D-TA-11 added to the decision log. D-TA-07 (merge order) and D-TA-08 (no developer-made staff accounts) are ACCEPTED; the rest are REVIEW.

## For phase TA1.1 (2 Nov 2026)

- The CI failure on `65895e8` (run 41317526174) was `e2e/today.spec.ts` "j and k move through item rows". The console rows render on the server, and the key handler attaches after hydration, so a first `j` could land before it and do nothing. The same race had been patched in `reports.spec.ts` on 29 Oct by waiting for `networkidle`, which does not prove hydration.
- Fix (D-TA-06): both specs now press `j` inside `expect(...).toPass` until the first row takes focus. A press before hydration changes nothing, so pressing again is safe. `verification-queue.spec.ts` already used this pattern for `/`, which proves hydration before its `j`.
- Records corrected:
  - `docs/development-phases.md`: the P1 to P5 rows, P16 and P17 mapped to Track A Parts, MB-3 to MB-7 as merged, and a new "Status since 2 Nov 2026" section;
  - the README pointer;
  - `05-STATUS-AND-SEQUENCE.md` section 3, now the 2 Nov totals.
- Proof: the two changed specs ran 5 times each (`playwright test e2e/today.spec.ts e2e/reports.spec.ts --repeat-each=5`): 110 passed, 0 failed (110 skipped are the other viewport's copies of those tests, as configured). Three full local web runs earlier showed `hosts.spec.ts` failing on this Mac only (`getaddrinfo ENOTFOUND admin.localhost`: macOS does not resolve `*.localhost` for Node's request client; CI on Linux does) and `kit.spec.ts` timeouts while six agents loaded the machine; neither touches the change.

- Local `pnpm check` green on the commit (api 885, web 263, worker 104, core 208, contracts 102, db 91, ai 12, storage 6, tokens 4). Two earlier local runs failed only because the local services were down (Postgres on 5433, then a SeaweedFS process hung since 02:52 UTC that returned 500 on every upload); restarting SeaweedFS as a background task fixed it.
- Pushed `b926eb2`: CI run 41446616326 success (web smoke included), images success; Railway staging api, worker, web, edge and edge-admin SUCCESS on `b926eb2`; `/healthz` 200.

## For phase TA1.2 (2 Nov 2026)

- `phases/.ta1-step-map.txt`: 230 lines. 207 valid, 20 changed, 3 gone; 9 exact duplicates merged.
- `phases/WALK-TA1.md`: 218 W-steps, ordered Sitting 1A, 2A, 1B, 2B (verification approval before discovery), Sitting 3 a pointer to Parts 9 to 11. People: 9000000003 homeowner on the iPhone (fresh), 9000000002 professional on Android (fresh), 9000000001 second homeowner on the terminal.
- Push correction by the lead: the step map marked 13 push steps blocked on both platforms; the iPhone held a push token on 2 Nov 2026, so 10 iPhone steps were unblocked. 3 stay blocked: W-051 and W-107 (Android FCM), W-178 (push and a store listing).
- `phases/WALK-TA1-BEFORE-YOU-START.md`: installs, terminal, three staff logins (super admin, ops, support), people, push state, optional settings.
- Walk tracker published: "Tatva walk", https://claude.ai/artifact/AMZBTYzsWH9vFXS4UM4YeA (capabilities db, user, assets; one `marks/<W-id>` document per step: status, note, photo id and link, time, who). Round trip proved with ArtifactData: a probe mark was written, listed and deleted.
- Things the walk will settle: P8.3 chip text ("Pending" in the script, "In review" in the code); P7.29 and P7.30 run `psql` inside the api container, which may not carry it.

## For phase TA1.3 (2 Nov 2026)

- `phases/TA1-DECISION-SHEET.md` and `.json`: 327 Track A REVIEW rows extracted (P1 6, P2 3, and 318 on the other Track A prefixes; P9 has 29 because a plain grep also matched the Accepted D-P9-37). 21 were already settled by later records (appendix). 306 grouped into 11 topics, plus D-P0-01 added by the lead: 307 rows, 38 that matter for launch, 64 engineering rows.
- Flagged contradiction: D-P15-01 says analytics rows stay in India, while D-RW-01 puts the database in Singapore.
- Decision page published: "Tatva open decisions", https://claude.ai/artifact/GWu1FRvYHLgpjFx7jw9wqS (capabilities db, user; one `answers/<id>` document per row: keep or change, note, time, who). Round trip proved with a probe answer written, listed and deleted.
