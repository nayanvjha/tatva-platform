# 15 QA and deployment (G-26, G-27, G-28)

Written 24 Nov 2026 for Track G (`docs/00_MASTER_PLAN.md`). Planning only: no code changed. Facts carry paths; **Proposed** marks design. Layer detail and the journey test design are in `docs/testing/TEST_STRATEGY.md`.

## 1. Environments

| Environment | What it is | Data | AI | Notes |
|---|---|---|---|---|
| Local | `infra/local/up.sh`: Postgres, Valkey, SeaweedFS S3 on port 9002; API, worker, web from the repo | Seeds and sample content | `fake` adapter only (`FAKE_AI_ENVS`, `packages/contracts/src/feature-flags.ts` line 780) | Backed flags default ON in `local` and `staging` unless `testingDefault: false` |
| CI | `.github/workflows/ci.yml`: Postgres 16 and Valkey 8 service containers, SeaweedFS stand-in, Playwright | Fresh migrated database per suite | `fake` | `ai-eval` job runs fake evals |
| Staging | Railway project `tatva`, environment `staging`, Singapore; hosts `edge-staging-32ac.up.railway.app` and `edge-admin-staging-990c.up.railway.app` (`docs/deploy.md`, D-RW-12) | Test members only (`OTP_TEST_NUMBERS`) | Real adapters only when a key is set as a Railway variable; Anthropic key present (expires 20 Dec 2026); image keys absent (D-EC-03) | `SMS_PROVIDER=disabled` (D-RW-08) |
| Production | **None.** "`production` has no services" (D-RW-14). Promotion branch proposed only (D-RW-06) | n/a | n/a | Going live is the founder's decision (G-28) |

No G prompt creates production services.

## 2. Deploy rules

1. Push, deploy or EAS update **only when the founder asks** (house rule, `/Volumes/Crucial/Tatva/CLAUDE.md`; master plan rule 12).
2. Staging takes its source from `main` with "Wait for CI" (D-RW-14, `docs/deploy.md` line 38). A push to `main` therefore deploys once CI is green. So merging to `main` is itself a deploy and needs the founder's go-ahead.
3. A manual `railway up` (D-RW-11 path) or a manual dashboard redeploy is used only when the founder asks, for example when the secret scan blocks automatic deploys.
4. Migrations run in the API pre-deploy step with `MIGRATE_DATABASE_URL` (`docs/deploy.md`). Forward-only; a broken migration is fixed by a new one.
5. New features ship behind `features.<name>`, seeded off; staging turns them on by the environment rule; production stays dark (rule 4).
6. Phone: `eas build --profile testflight` and `eas update --channel preview --environment preview` (`docs/testflight.md` lines 11 and 14) run only when the founder asks. The founder runs Apple sign-in steps; the agent never handles Apple credentials.
7. Secrets: Railway variables only, set by the founder; never in the repository (gitleaks in CI).

## 3. Functional test matrix

Rows are the brief's modules; columns are the layers in `TEST_STRATEGY.md`. "U" unit (vitest), "A" API e2e on real Postgres, Valkey and SeaweedFS, "W" Playwright on the stub API, "S" scripted staging run, "P" phone walk.

| Module | Key behaviours | U | A | W | S | P |
|---|---|---|---|---|---|---|
| Website (G-04) | every live feature linked; pricing honest; sign-in | yes | n/a | yes | yes | yes (mobile web) |
| Collections (G-05 to G-09) | browse 28 categories, filter style, colour, material, sort, detail with spec block, save, share; licence or AI label on every image; staff curate and moderate | yes | yes | yes | yes | yes |
| Project spine (G-10) | saved design becomes a project asset with provenance; members with roles | yes | yes | yes | yes | yes |
| Image engine (G-11) | generate, variation, masked edit keeps outside pixels, version history, "not set up yet" without key | yes | yes | yes | yes, with key | yes |
| Studio (G-12) | open from collection, generate, edit, compare, keep | yes | yes | yes | yes | yes |
| Canvas (G-13 to G-17) | create, move, resize, layer, group, frame, import, undo, persist, export PNG, JPG, PDF, comment, permissions | yes | yes | yes | yes | yes (G-17) |
| Video (G-18 to G-20) | select, type, motion, submit, track, preview, download MP4; three kinds labelled | yes | yes | yes | yes | playback only |
| Plans and 3D (G-21 to G-23) | upload with confidence, confirm gate, edit, 3D, walk, exports | yes | yes | yes | yes | viewer only (F-7) |
| Credits (G-24) | price before run, charge on success, refund on empty failure, staff grant | yes | yes | yes | yes | yes |
| Admin (G-25) | every new page, RBAC matrix, audit rows | yes | yes | yes | yes | n/a |
| Hardening (G-26) | queue failures recorded, alerts, health checks | yes | yes | n/a | yes | n/a |

## 4. Visual test matrix

| Check | Method | Where |
|---|---|---|
| Tokens only, no raw colours or lengths | `scripts/lint-tokens.mjs` in `pnpm lint` | web, mobile |
| One icon registry, no Lucide outside it | lint rule added in G-02 | web, mobile |
| Breakpoints 360, 768, 1280, 1440 | Playwright projects (pattern from `plan-beginner-desktop`, `-tablet`, `-phone`) | web |
| Screenshot comparison of key screens | Playwright `toHaveScreenshot` with a small threshold, baseline per breakpoint, updated only in the prompt that changes the screen | web |
| Every state: loading, empty, error, not set up, not available, offline | state stories in the console kit and phone dev kit; one spec per new screen | web, mobile |
| Honesty labels visible | Playwright asserts "Made with AI", video kind labels and the plan precision sentence | web |
| Dark mode | off (D-G-09); tokens checked for contrast when it is turned on | web |
| Accessibility | `axe-core` (already a dev dependency), keyboard paths, reduced motion (`a11y/motion`) | web |

## 5. Technical test matrix

| Check | Tool or test | Gate |
|---|---|---|
| Every route has a policy and the surface is exact | `apps/api/test/route-coverage.test.ts` | CI |
| Rate limit on every route | `rate-limit-coverage.test.ts` | CI |
| Staff writes audited | `admin-audit-coverage.e2e.test.ts` | CI |
| RBAC matrix | `admin-rbac-matrix.e2e.test.ts` | CI |
| Events in catalogue | `event-coverage.test.ts` | CI |
| Schema parity for new tables | parity test like `packages/db/src/ard-engine-schema.test.ts` per new migration | CI |
| OpenAPI drift | CI step | CI |
| Secrets | gitleaks | CI |
| Images boot | `images.yml` | push to `main` |
| Web vitals | `e2e/web-vitals.spec.ts` extended to home and collection pages | CI |
| Load | `infra/load` scenarios for collection lists and canvas saves | before G-28 |
| AI eval | `scripts/ai-eval.mjs` (fake in CI; staging runs scripted and capped) | CI and staging |
| Geometry benchmark (AHS-P10.1): doc 20 G-01 to G-12 and doc 19 RT-1 to RT-10 on Manifold, three fixture sets, thresholds proposed (D-AHS-10) | `apps/worker/src/geometry/bench/geometry-bench.test.ts`; report `pnpm --filter @tatva/worker bench:geometry` (`packages/design/benchmark/reports/geometry-v1.*`); CI uploads `geometry-bench-report` | CI |
| Restore drill | `docs/deploy.md` Q5 drill, recorded | before G-28 |

## 6. The journey test

"Discover, Save, Studio, Variation, Canvas, Video, Export" (master plan phase H). Design in `TEST_STRATEGY.md` section 4. It runs three ways: API e2e (fake adapters), Playwright against the stub API, and a scripted staging run (`scripts/journey-staging.mjs`, proposed, modelled on `scripts/plan-beginner-staging-smoke.mjs`: staging host only, prints PASS, FAIL, SKIP lines, never prints tokens). Steps that need an absent key print SKIP with the reason.

## 7. Phone walk procedure

Never on a laptop simulator (house rule). Devices: the founder's iPhone (TestFlight build `in.tatva.app.staging`) and the low-end Android phone (preview APK or internal track).

1. Install or update the build the founder made. Note build number and the commit.
2. Sign in with a test number from `OTP_TEST_NUMBERS`.
3. Walk the journey: open Discover, open a collection, filter by style, open a design, save it, open it in Studio, make a variation (or confirm "not set up yet" without a key), open Canvas and place the design, start a conventional animation, wait for done, play it, export the canvas.
4. Repeat steps 3 on mobile data and with the phone in low-power mode on Android.
5. Record each step as pass or fail with a screenshot taken on the phone, time to first content where noticeable, and any text that is cut off or overlaps.
6. Put the airplane mode on mid-step and check the offline state and recovery.
7. Write the walk into the prompt's record with the device names and OS versions.

## 8. Release checklist (G-28)

- [ ] Every G prompt DONE or SKIPPED with its gate recorded in `docs/implementation-prompts/00_RUN_ORDER.md`
- [ ] CI green on `main`, including the journey test
- [ ] Scripted staging journey run PASS (SKIPs listed with reasons)
- [ ] Phone walks on both devices recorded
- [ ] Feature flags listed with their staging and proposed production state
- [ ] AI routes, providers, envelope and paused capabilities reviewed in the console
- [ ] Keys present, expiry dates noted (Anthropic staging key expires 20 Dec 2026)
- [ ] Privacy notice covers data leaving India (D-RW-01 counsel) before any real AI run for real members
- [ ] Backups: Postgres PITR status recorded; object storage backup decision recorded
- [ ] Sentry on web, API, worker and mobile receiving events
- [ ] Queue dashboard shows no unexplained failures
- [ ] Runbooks for queue failure, provider outage, key rotation and storage restore written
- [ ] Docs updated: `docs/deploy.md` env names corrected (it still lists `AI_ANTHROPIC_API_KEY` and `AI_GEMINI_*`, which no code reads)
- [ ] Production go-ahead requested from the founder; nothing deployed to production without it
