# Release readiness (Track G close-out)

Written 26 Nov 2026 at the end of the single Track G session (G-28). Every statement here points to evidence in the repository or a live check made today. No figure is invented.

## 1. Summary in plain words

Track G's code is on GitHub `main` and deployed to staging and production. Every Track G feature is **switched off in production** and most are on in staging for testing.

- **Built, with gaps listed in each record:** 25 of the 28 prompts.
- **Skipped by the founder:** three, the video work (G-18 to G-20).

Production is not ready for real members using AI, for three reasons:
- Counsel has not cleared pictures leaving India (D-RW-01).
- The image key is not supplied (D-EC-03).
- Payments are not decided (MVP-D-002).

Nothing new is needed for staff and staging testing. The remaining work is mostly founder decisions, phone walks on real devices, and the gaps listed per prompt.

## 2. Release checklist (`docs/15_QA_DEPLOYMENT.md` section 8)

| Item | State | Evidence or reason |
|---|---|---|
| Every G prompt DONE or SKIPPED with its gate recorded | PASS | `docs/implementation-prompts/00_RUN_ORDER.md`. Every row is DONE WITH GAPS, PARTIAL (G-08, G-09, G-12) or SKIPPED, each with a record |
| CI green on `main`, including the journey test | FOUNDER | GitHub Actions does not run on this account (billing, TD-69). The local check list is `docs/runbooks/pre-merge-checklist.md`. The API journey `apps/api/test/journey-g.e2e.test.ts` passes locally |
| Scripted staging journey PASS (SKIPs listed) | FOUNDER | `scripts/journey-staging.mjs` is ready. It writes test data on staging, so it runs only with the founder's go-ahead and a test number |
| Phone walks on both devices recorded | FOUNDER | Steps in the G-08, G-10, G-12, G-17 and G-27 records. They need a build the founder asks for |
| Feature flags listed with staging and proposed production state | PASS | Section 5 below (read live today) |
| AI routes, providers, envelope and paused capabilities reviewed in the console | OPEN | The console pages exist (AI settings, Feature status, AI spend). A staff review on staging is a founder or staff step |
| Keys present, expiry dates noted | PASS | Section 6 below. **The staging Anthropic key expires 20 Dec 2026** (`docs/runbooks/key-rotation.md`) |
| Privacy notice covers data leaving India (D-RW-01) | FOUNDER | Section 8 below. Counsel not recorded |
| Backups: Postgres PITR recorded; object storage decision recorded | FOUNDER | Not readable by the agent. Steps are in `docs/runbooks/storage-restore.md` (TD-64, TD-29) |
| Sentry receiving events on web, API, worker and mobile | OPEN | `SENTRY_DSN` is set on production api and worker, and absent on staging api and worker (read today, names only). Web and mobile not checked |
| Queue dashboard shows no unexplained failures | OPEN | Console **Queues** (G-25) and the failed-jobs list (G-26) exist. A staff look on production is needed |
| Runbooks for queue failure, provider outage, key rotation, storage restore | PASS | `docs/runbooks/` (G-26) |
| `docs/deploy.md` variable names corrected | PASS | Corrected by ARD 13 (25 Nov 2026); the old `AI_*` names are marked as unread |
| Production go-ahead requested from the founder | FOUNDER | Under the founder's 26 Nov instruction, code was deployed to production with every Track G switch **off**. Turning any switch on is the founder's call |

## 3. Prompt status (copied from `00_RUN_ORDER.md`, 26 Nov 2026)

| Prompt | Status | Note |
|---|---|---|
| G-01 to G-07 | DONE WITH GAPS | |
| G-08 | PARTIAL | Phone walk pending |
| G-09 | PARTIAL | Licensed launch content needs people work |
| G-10, G-11 | DONE WITH GAPS | G-11 live runs need the image key D-EC-03 |
| G-12 | PARTIAL | Phone parts pending a build |
| G-13 to G-15 | DONE WITH GAPS | |
| G-16 | DONE WITH GAPS | The realtime service is built locally only (D-G-06); no Railway service |
| G-17 | DONE WITH GAPS | Phone walk and low-end Android figures pending |
| G-18 to G-20 | SKIPPED | Founder: "skip video for now". G-18 is half built and parked on local branch `claude/track-g-18-video` |
| G-21 to G-24 | DONE WITH GAPS | G-24 has no payments (MVP-D-002) |
| G-25 to G-27 | DONE WITH GAPS (first slice) | |
| G-28 | DONE WITH GAPS | This document |

## 4. Open gates and founder decisions

| Decision | Unblocks |
|---|---|
| D-RW-01 counsel on pictures leaving India | Any real member AI run with a photo in production |
| D-EC-03 image key (OpenAI image) | Real image edits, variations, outpaint, enhance, upscale (G-11, G-12) |
| MVP-D-002 payments | Plans, top-ups and checkout (G-24) |
| D-G-07 video provider, key, cap | The video work, if it resumes (G-18) |
| D-G-06 approval to create the realtime service | Live canvas editing on staging and production (G-16) |
| F-7 phone 3D spike | 3D on the phone (G-22) |
| D-AE-07 DWG conversion vendor | DWG upload (G-21) |
| D-RW-10 domain | App links, final hosts (TD-60, TD-68) |
| GitHub billing for CI (TD-69) | Automatic checks and Railway auto-deploys |
| Credits starter amount and switch-on | Credits in use (G-24) |
| Phone builds (EAS) | Every phone walk |

## 5. Flag state (Track G switches, read live 26 Nov 2026)

Proposed production state for all: **off**, until the founder decides per feature.

| Flag | Prompt | Staging | Production |
|---|---|---|---|
| dark_theme | G-01 | off | off |
| web_member_shell | G-03 | off | off |
| site_editorial | G-04 | on | off |
| design_collections, design_collections_admin, design_collections_app | G-05, G-06, G-08 | on | off |
| project_spine | G-10 | on | off |
| image_edit, image_generate, image_outpaint, image_enhance, image_upscale | G-11 | off | off |
| studio_workspace_v2 | G-12 | on | off |
| canvas_web, canvas_interior_tools | G-13, G-14 | on | off |
| canvas_export, canvas_comments, canvas_sharing | G-15 | on | off |
| canvas_realtime | G-16 | on (the service is not deployed, so the canvas stays on the save path) | off |
| canvas_phone | G-17 | on | off |
| plan_input | G-21 | on | off |
| plan_tape_measure, plan_ceilings, plan_saved_cameras | G-22 | on | off |
| plan_export_ifc, plan_export_boq_xlsx | G-23 | on | off |
| credits | G-24 | off (testingDefault false, so testers are not blocked) | off |
| admin_job_failures | G-26 | on | off |

## 6. Keys (names only; present or absent read today)

| Name | Read by | Staging api / worker | Production api / worker | Expiry |
|---|---|---|---|---|
| ANTHROPIC_API_KEY | api, worker | set / set | set / set | **Staging key: 20 Dec 2026**; production not recorded |
| GEMINI_API_KEY | api, worker | set / set | set / set | not recorded |
| OPENAI_API_KEY | api, worker (openai, openai-image) | absent / absent | absent / absent | D-EC-03 |
| FAL_KEY | api, worker | absent / absent | absent / absent | |
| SENTRY_DSN | api, worker | absent / absent | set / set | |
| REALTIME_SECRET | api, realtime | absent | absent | D-G-06 |
| MODERATION_PROVIDER | worker | set | set | |
| WORKER_HEALTH_PORT | worker | absent | absent | G-26, prepared |

## 7. Production change list (a plan; nothing here has been applied)

1. **Health check:** set `WORKER_HEALTH_PORT` on the worker and point the Railway health check at `/healthz` (`docs/deploy.md`, G-26).
2. **Buckets:** split the private and media buckets (TD-29); today one bucket holds both roles.
3. **Backups:** turn on and record Postgres point-in-time recovery, and the Valkey persistence policy (TD-64).
4. **Realtime:** only with D-G-06 approval. Create the realtime service, set `REALTIME_SECRET` and `REALTIME_PUBLIC_URL`, and add the edge WebSocket route (`docs/deploy.md`).
5. **Order for any release:** migrations run inside the api image on deploy, then the worker, then the web. Smoke-check `/api/v1/health/ready`, `/api/v1/app/features` and the changed pages.
6. **Rollback:** redeploy the previous successful deployment of each service from Railway. Migrations are additive; there are no down migrations.
7. **Who presses what:** the founder turns features on (console Feature status or settings) and approves new services. Staff review the AI console pages.

## 8. Data leaving India (for counsel, TD-23)

- **Rule:** a run's region is recorded on `ai_runs.data_left_india` by `dataLeavesIndia(region)` (`packages/ai/src/registry.ts`). Only `asia-south1`, `ap-south-1` and `local` count as inside India.
- **Today's routes:** the Anthropic and Gemini adapters run in global regions, so room photo analysis, redesigns and the text helpers that send a photo or the member's words mark data as leaving India. The console **AI spend** page counts these runs per capability each month.
- **Training:** an adapter whose terms allow training on inputs is never given a member photo (`PHOTO_CAPABILITIES`, `featuresAllow`).
- **Status:** production must stay closed to real member AI runs until counsel (D-RW-01) is recorded and the privacy notice covers this.

## 9. Risks

| Risk | Owner | From |
|---|---|---|
| No CI: a bad push reaches `main` unchecked | Founder (billing), sessions (check list) | TD-69 |
| The staging Anthropic key expires 20 Dec 2026 and AI steps on staging stop | Founder | Key table |
| Local SeaweedFS was flaky earlier, so storage-bound suites can be skipped by mistake | Engineering | TD-70 |
| Several sessions push to `main` with clashing seed numbers (seen three times today) | Sessions | RESERVATIONS.md |
| Credit prices are provisional estimates | Founder and staff | G-24 |
| The phone has not been walked for G-08, G-12, G-17 or G-27 | Founder | Records |
| The realtime flag is on in staging without its service | Engineering | G-16 |

## 10. Gaps pass (26 and 27 Nov 2026)

After the founder asked to "complete the gaps left in each prompt", every gap in the records was sorted in `docs/GAPS_REGISTER.md` into: buildable now, waiting on the founder, needing a phone build, or skipped with video. The buildable ones were built, each with its commit in the register.

- **New migrations:** 0084 (the AI role may write analytics rows, insert only), 0085 (a collection item needs a ready picture to show; the automatic takedown still counts by licence only), 0086 (hidden canvas layers).
- **Behaviour that is not behind a switch:**
  - The twelve routes that start a paid AI run now answer 503 when the rate store is down, instead of letting the run through.
  - A staff takedown of the last picture of a charged run refunds its credits. Credits are off in production, so nothing is charged or refunded there today.
  - Collection items whose picture is still being processed are left out of public pages.
- **New staff tools:** the failed-jobs list with Retry and Discard on Queues, AI run filters, and the provider check on AI settings.
- **Still open:** everything marked FOUNDER or PHONE in the register, and the BUILD rows left for a later pass (texture fill, Collections search in the canvas import panel, homepage curation, all-images moderation, usage analytics).

## 11. Production switched on (27 Nov 2026)

The founder said in chat: "MAKE EVERY FEATURE SWITCHED. ON AND LIVE IN PRODUCTION".

- **How:** production has no staff accounts, so the console and the `settings:set` tool could not be used. The `features.flags` setting was written directly on the production database: 57 switches turned on as overrides. A system row in `audit_log` (`settings.update`) carries the founder's words as the reason; that row's `after` value is stored as text, because the first write encoded the value twice. That double encoding briefly made `GET /app/features` answer 500 until it was corrected the same minute. The website's own variables for Plan Studio and spatial views (`PLAN_INPUT`, `PLAN_TAPE_MEASURE`, `PLAN_CEILINGS`, `PLAN_SAVED_CAMERAS`, `PLAN_EXPORT_IFC`, `PLAN_EXPORT_BOQ_XLSX`, `PLAN_GENERATOR_V2`, `SPATIAL_*`) were set to `on` and the web service redeployed.
- **Result read live:** 65 of 79 features on.
- **Not on, and why:**
  - **credits:** off. The founder decided on 27 Nov 2026 to keep credits off. With no starter amount, every priced AI run would be refused for every member.
  - **editor_3d:** not built. (Later, AHS-P05.1 on 12 Dec 2026: rebuilt as the web 3D editor switch, `features.editor_3d` seeded off in every environment, conflict C9 option A. AHS-P05.2: the web follows the stored switch from `GET /app/features`, so staff turn it on in the console without a web redeploy; `EDITOR_3D=on` or `off` on the web server overrides it, unset follows the API, an unreadable API reads off, and Plan Studio must be on, see `editor3dOn` in `apps/web/src/lib/web-features.ts`.)
  - **Not set up, missing the image AI key (D-EC-03):** ai_redesign, redesign_variations, professional_workflows, design_assistant, spatial_ai, ai_workspace_segmentation, image_edit, image_generate, image_outpaint, image_enhance, image_upscale. They switch on by themselves once the key is on the services.
  - **cost_estimation:** not set up; no published rate card.
- **Open legal point:** AI features now run for real members while counsel on pictures leaving India (D-RW-01) is not recorded (section 8).
- **Realtime:** `canvas_realtime` is on with no realtime service; the canvas stays on the save path.


## Scenario 2 W0.02: the five latent defects closed (29 Nov 2026)

Branch `s2/w0-02-fix-latent-defects`, draft PR #16. Each defect has a regression test that failed on the old code and passes after the fix.

| Defect | Closed by | Test |
|---|---|---|
| FD-02 (register 2) share link served hidden images by file id | `CanvasCollabService.sharedFile` serves only files on visible elements | `apps/api/test/canvas-collab.e2e.test.ts` "FD-02 (register 2) share link refuses hidden element" |
| FD-03 (register 3) quote records cascaded on a person delete | Migration 0090 Part 2 (RESTRICT links, name snapshots); J-10 replaces names | `packages/db/src/plan-quotes-restrict.test.ts`; `apps/worker/test/deletion.test.ts` "FD-03 (register 3)" |
| FD-04 (register 4) saved plan versions could be changed | Migration 0090 Part 3 (freeze trigger, no UPDATE for tatva_app) | `packages/db/src/plan-versions-frozen.test.ts` |
| I16 (register 5) a quote could be accepted for an old plan version | 409 `QUOTE_STALE`, audit rows, NTF-90 notice | `apps/api/test/plan-quotes.e2e.test.ts` "I16 (register 5) stale quote refused" |
| A19 (register 6) concurrent Tatva AI runs could pass the envelope; text reserved nothing | Envelope check and hold under one global advisory lock in the insert transaction; text runs priced | `apps/api/test/ai-envelope-concurrency.e2e.test.ts` "A19 (register 6) two users at the cap, only one passes" |

Open: the five inline text paths still reserve nothing (lands with `callCapability()` in W0.05).
## W0.03 one home project: backfill and integrity (29 Nov 2026)

- **Backfill report:**
  - Proven on fixtures only (`apps/worker/test/project-job-backfill.test.ts`).
  - Dry-run lists a job that touches two projects as ambiguous and links nothing.
  - Live links only the unambiguous job, writes one audit row per link, and changes nothing on a re-run.
  - Afterwards the integrity report shows zero unexplained jobs.
- **Still to do on a copy of staging data:**
  1. Run the job with `ops.project_job_backfill.mode = dry_run`.
  2. Read the logged report and the console list `/projects/home-links`.
  3. Switch to `live`, then read `GET /admin/projects/integrity`. `jobs.unexplained` must be 0.
- **Requirement switch:** turn `projects.job_home_project` on only after that.
- **Contracts and app build:** a contracts bump and an app build must ship before the server sends the `professional` role or the `design_version` kind to installed apps.

## W0.04 approvals record: backfill (29 Nov 2026)

- **Proven on fixtures** (`apps/worker/test/approvals-backfill.test.ts`):
  - Dry-run counts one accepted estimate, one accepted quote, two execution halves and one redesign approval, and writes nothing.
  - Live writes five `backfilled` rows whose hashes equal the live flows' builders.
  - A re-run writes nothing.
- **Still to do on a copy of staging:**
  1. Read the dry-run counts in the worker log (`approvals backfill completed`).
  2. Set `ops.approvals_backfill.mode` to `live` for one run, then back to `off`.
  3. Check `GET /admin/projects/integrity` for `approvals_without_project`. Approvals of plans or designs with no home project are listed there; they are not failures.


## W2.09 real 3D furniture: Android 3D budget (2 Dec 2026)

- **Result: not measured yet.** AC-05 needs the founder's low-end Android phone: open the benchmark furnished plan in 3D in Chrome and on the iPhone browser, and record the frame readout, the device name and the date here.
- Until then the per-room model budget (8, or 3 after a slow first frame) is an estimate and W2.09 stays TESTING.

## MVP-T11: production level and the deploy source (8 Dec 2026)

Read on 8 Dec 2026 without changing anything: GitHub deployment records for `nayanvjha/tatva-platform`
and plain GET requests to the public health, status and route paths. The Railway CLI session had
expired, so Railway's own logs were not read.

| Environment | Last successful deploy | Failed deploy | What the live API shows | Migration level |
|---|---|---|---|---|
| Production | `707ff49b` (7 Dec 13:46 UTC) | `45079dbb` reported failure (7 Dec 14:15 UTC) | Ready (database and Valkey up); the W4.06 route `/webhooks/msg91/sms-status` exists (405 on GET), so the API runs `45079dbb` code | 0125 (`sms_delivery_report_idx`), inferred: preDeploy migrates before the API starts |
| Staging | `707ff49b` (4 Dec 14:28 UTC) | `45079dbb` (4 Dec 15:41 UTC) | Ready; the W4.06 route is absent (404), so the API runs `707ff49b` | 0124 (`notification_delivery_tracking`), inferred, unless the failed deploy's migrate step ran |

The failure status for `45079dbb` likely belongs to one of the five services rather than the API on
production; which one, and why, needs the Railway dashboard (a founder sign-in). From this release
`GET /api/v1/version` answers the commit (Railway sets `RAILWAY_GIT_COMMIT_SHA` for GitHub deploys;
`GIT_COMMIT_SHA` overrides it) and the newest row of `schema_migrations`, so the level is read, not
inferred. Migration 0126 grants `tatva_app` read access to that ledger.

### D-RW-06 deploy source: options for the founder (not decided)

D-RW-06 is still REVIEW in `docs/decision-log.md`; D-RW-14 connected staging to `main`. Today both
staging and production deploy from `main` on every merge, so a merge is a production release.

1. **Keep both on `main` (today).** No extra step; nothing is proven on staging before production
   gets it, and a bad merge reaches homeowners at once.
2. **Production on a `production` branch (the D-RW-06 text).** Staging stays on `main`; production
   moves only when someone fast-forwards `production` to a commit already running on staging
   (`git push origin <sha>:production`). One manual step per release; Railway rebuilds the same commit.
3. **Production on release tags.** As option 2, but a tag such as `release-2026-12-08` marks what
   production runs; needs a small workflow to move the branch or a Railway trigger on tags.
4. **Production redeployed by hand from the dashboard.** Turn automatic deploys off for production and
   redeploy a chosen commit; no repository change, but nothing in git records what is live.

Recommendation for the founder to weigh, not applied: option 2, because `/api/v1/version` now shows
what each environment runs and the branch records it. The pipeline is unchanged until D-RW-06 is
decided (MVP-T11 exclusion).
