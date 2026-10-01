# Phase 1 (P1 Foundation): execution playbook

Prepared 2 October 2026 by reading the repository, `TATVA-DESIGN`, `TATVA-DOCS` and the Rapidry reuse record. Nothing was executed to produce it. Status words: EXISTS, PARTIALLY EXISTS, MISSING, UNKNOWN, BLOCKED, PROPOSED.

Contents

1. Executive summary
2. Phase 1 authority resolution
3. Current project state
4. Design state
5. Rapidry reuse analysis
6. Phase 1 objective
7. Scope
8. Out of scope
9. Sub-phase map
10. Dependency graph
11. Critical path
12. Parallel work
13. Task matrix
14. Phase gates
15. Execution prompts P1-PROMPT-01 to P1-PROMPT-16
16. Master orchestrator prompt
17. Completion checklist
18. Phase 2 handoff
19. Open questions
20. Start here order

---

## 1. Executive summary

The authoritative Phase 1 is **P1 Foundation** in `TATVA-DOCS/15-SOLO-EXECUTION/TATVA_DEVELOPMENT_SPECIFICATION_v1.1.md` §2: "Deployable, secure, observable empty system with all three clients building". Its definition of done: **a merge deploys API and web to staging; an EAS development build installs on an Android and an iOS device.**

The code half of P1 EXISTS in this repository (commit `a218a21` and three CI fixes) and is tested; P2 and P3 slices 1 to 5 were built on top; CI on GitHub is green. The infrastructure half (Terraform, staging, deploy pipeline) and the device half (EAS builds) are MISSING, mostly BLOCKED on accounts (AWS, domains, EAS, Apple, Google).

Risk recorded honestly: spec §12.3 warns against leaving EAS development builds until late. P2 and P3 proceeded before the P1 exit test was met. P1.10 should run as soon as the EAS project exists.

## 2. Phase 1 authority resolution

| Source | Phase definition | Status | Conflict | Resolution |
|---|---|---|---|---|
| `TATVA_DEVELOPMENT_SPECIFICATION_v1.1.md` §2, §17 days 1 to 5, §25.1 steps 02 to 06 and 12 | P1 Foundation: monorepo, CI, Terraform staging (production in week 3), API conventions, batch M1, Expo app with EAS development builds, web host, worker, CI/CD to staging | Authoritative (latest, native; adopted by D-P1-01) | v1.0 planned a member web app | v1.1 wins (MVP-D-111/112) |
| `TATVA_DEVELOPMENT_SPECIFICATION_v1.0.md` | P1 Foundation with a responsive member web app | Superseded | Member web app | Replaced by v1.1 |
| `TATVA_SOLO_EXECUTION_PLAN_v1.0.md` | Week-based; foundation first | Superseded on the frontend by v1.1 | "No native apps", cookie sessions | v1.1 header overrides; §14 infrastructure plan still used |
| `13-BUILD-READINESS/05-DEVELOPMENT-ROADMAP.md` | Phase 0 = Foundation; Phase 1 = Authentication and account | Superseded | "Phase 1" means auth | Auth is P3 in v1.1; not part of this playbook |
| `14-MVP-DEFINITION/15-TATVA-11-WEEK-ROADMAP.md` | Week-based | Supporting | Week labels | Week ordering only |

Resolved P1:

| Item | Value |
|---|---|
| Name | P1 Foundation |
| Objective | Deployable, secure, observable empty system with all three clients building |
| Scope | Native: Expo app (expo-router), SecureStore API client, Sentry, EAS development build on both platforms. Web: Next.js with host routing. API: NestJS conventions; migration batch M1. CLI `staff:bootstrap`. Worker + BullMQ. CI/CD for API and web. EAS profiles. Terraform staging and production. Secrets hygiene, SSM, IMDSv2 |
| Prerequisites (P0) | AWS account owner, domains, Apple and Google organisation enrolment started, GitHub home for the repository |
| Exit criteria | Merge deploys API and web to staging; EAS development build installs on an Android and an iOS device |
| Cuttable | WAF, OpenAPI UI |
| Must not cut | Backups, CI, secrets |
| Budget | 10 days |

## 3. Current project state

Repository `/Volumes/Crucial/Tatva/tatva-platform`, private GitHub `nayanvjha/tatva-platform`, `main`.

| Area | Status | Evidence | Classification |
|---|---|---|---|
| pnpm 10.18.3 hoisted, Turborepo 2.11, Node 22.22, TypeScript 5.9.3 strict | EXISTS | root `package.json`, `turbo.json`, `pnpm-workspace.yaml` | KEEP |
| Workspaces `apps/{api,worker,web,mobile}`, `packages/{contracts,db,core,tokens}` | EXISTS | directory listing | KEEP (`packages/ui-web` not created, D-P2-01) |
| ESLint, Prettier, Vitest, jest-expo, Playwright | EXISTS | per-workspace config | KEEP |
| CI | EXISTS | `.github/workflows/ci.yml`: gitleaks 8.30.1, format, build, lint, typecheck, tests with PG16 and Valkey, OpenAPI drift, web Playwright | KEEP |
| Deploy workflows (`deploy-staging`, `promote-production`, `eas-build`) | MISSING | only `ci.yml` | P1.9, P1.10 |
| Secrets hygiene | EXISTS | `.gitignore`, `.gitleaks.toml`, `.env.example` files | KEEP |
| API conventions | EXISTS | `apps/api/src/common/**`, `apps/api/src/config/env.ts`, route-coverage test | KEEP |
| SQL-first migrations, Drizzle mirror, runner with lock and checksums | EXISTS | `packages/db/migrations/0001` (M1), `0002`, `0003` (P3) | KEEP |
| `staff:bootstrap` | EXISTS | `apps/api/src/cli/staff-bootstrap.ts` | KEEP |
| Worker | EXISTS | `apps/worker` (J-09, J-10) | KEEP |
| Web host | EXISTS | `apps/web/src/proxy.ts`, nonce CSP, `/healthz`, staff-gated console | KEEP |
| Expo app | EXISTS | `apps/mobile` (`src/app`, `src/lib/api`, `src/lib/session`, `app.config.ts`, `eas.json`) | KEEP |
| Android local development build | PARTIALLY EXISTS | `apps/mobile/android` (prebuild); ran on an emulator earlier; not EAS | ADAPT (P1.10) |
| iOS development build | BLOCKED | Expo SDK 57 needs Xcode 26; this Mac has Xcode 16.4 | P1.10 |
| Compose, Caddy, Dockerfiles | EXISTS, never built | `infra/compose/*`; no Docker engine locally; no migration step in `compose.yaml` | ADAPT (P1.6, P1.9) |
| Terraform | MISSING | no `infra/terraform` | P1.7, P1.11 |
| Local services | EXISTS | `infra/local/up.sh` (PG16 5433, Valkey 6380) | KEEP |
| `docs/phase-01-implementation.md` | EXISTS, partly stale | still says CI has not run on GitHub | P1.0 corrects |
| ADRs | EXISTS | `docs/adr/0001-monorepo.md`, `0002-native-app.md` | KEEP |
| Parked `tatva-app` | EXISTS, not pushed | `/Volumes/Crucial/Tatva/tatva-app` | Founder action (D-P1-25) |

## 4. Design state

`/Volumes/Crucial/Tatva/TATVA-DESIGN` (244 files):

| Folder | Contents | P1 relevance |
|---|---|---|
| `00-FOUNDATIONS/tokens.css` | Colour, type, spacing classes | Superseded palette (spec v1.1 §10). Approved tokens: `TATVA-DOCS/14-MVP-DEFINITION/tokens/tatva-tokens.json`, mirrored in `packages/tokens` (D-P1-12, REVIEW) |
| `01-SCREENS/01-auth-and-account` (14) | Splash, Welcome, SignIn, OTP, OTPError, RoleSelect, CreateProfile, A09, A10, A11, A13, A15 Offline, A16 ForceUpdate, A17 Suspended | P1 uses Splash and A15 (cannot reach Tatva); others are P2/P3 |
| `01-SCREENS/05-admin` (11) | ADM01, ADM04, ADM05, ADM09, ADM11, ADM13, ADM15, ADM16, ADM18, ADM19, ADM20 | Admin shell navigation language only |
| `01-SCREENS/06-website` | WEB01 to WEB11 | Public host shows a holding page (D-P1-15) |
| `01-SCREENS/99-superseded-v1` | First attempt | Never a build reference |
| `02-ASSETS/brand` | Logo, symbol, wordmark (gold, ink, ivory PNG) | App icon and splash via `scripts/clean-brand-png.py`, `scripts/make-app-icons.py`; no vector logo (D-P2-04, REVIEW) |
| `03-CANVAS`, `04-SOURCE` | Canvas build, fragment sources | Reference only |

P1 UI is limited to splash, app shell, maintenance (A-23), cannot-reach, public holding page and admin shell. All EXIST.

## 5. Rapidry reuse analysis

Rapidry: `/Volumes/Crucial/LaundryApp-Project`. Earlier decisions are in `docs/reuse-decisions.md`. For remaining P1 work:

| Rapidry pattern | Tatva use | Reuse? | Modification | Reason |
|---|---|---|---|---|
| `eas.json`, `app.config.js` | EAS profiles (exists) | REUSED WITH MODIFICATION | Values from EAS environment variables; no Firebase files or ASC key paths | No secrets in the repo |
| `.github/workflows/ci.yml` | CI (exists) | REUSED WITH MODIFICATION | One workflow plus OpenAPI drift and Playwright | n/a |
| Railway + Supabase + Vercel | Hosting | DO NOT USE | One AWS Mumbai box + RDS in the same region (T-1) | About 240 ms cross-region round trip |
| `backend/Dockerfile` | Images | DO NOT COPY | Tatva Dockerfiles exist | Defaulted `NODE_ENV=development` |
| `.maestro/01_smoke.yaml` | Device smoke | REUSED WITH MODIFICATION (`apps/mobile/.maestro/smoke.yaml`) | Real app, no hidden screen | n/a |
| Maintenance switch, `DEV_OTP_CODE`, JWT/localStorage sessions, admin without 2FA, base64 uploads | n/a | DO NOT USE | n/a | Unsafe or dishonest |
| IaC | n/a | None in Rapidry | Written fresh | n/a |

## 6. Phase 1 objective

At the end of Phase 1 every statement is true and evidenced:

1. A fresh clone installs, builds, lints, typechecks and tests green locally and in GitHub Actions; a planted fake secret fails the scan. (EXISTS, re-verify)
2. The API boots against PostgreSQL 16 and Valkey and answers `/health`, `/health/ready`, `/app/status`; an unguarded route fails CI. (EXISTS, re-verify)
3. CI builds arm64 images for api, worker and web. (MISSING)
4. `terraform validate` passes for staging and production in CI. (MISSING)
5. Staging exists in AWS Mumbai: no SSH, SSM, IMDSv2, private RDS PostgreSQL 16 with PITR, secrets from Secrets Manager. (BLOCKED)
6. A merge to `main` deploys API, worker and web to staging, runs migrations, health-checks and rolls back on failure; both web hosts serve over TLS. (BLOCKED)
7. An EAS development build installs on a physical Android phone and an iOS device, and the app reads `GET /app/status` from staging. (BLOCKED)
8. Production Terraform is applied in week 3 with a timed restore rehearsal (spec §23 step 3). (BLOCKED)

## 7. Scope

Monorepo, tooling, CI; API conventions; M1 and seeds; `staff:bootstrap`; worker; web host and admin shell; Expo foundation and EAS profiles (all EXIST). Container images in CI; Terraform staging and production; staging bring-up; deploy and promote workflows with rollback; EAS development builds on devices and an EAS build workflow; P1 security controls (root MFA, SSO, budgets, no SSH, SSM, IMDSv2, strict security groups, private RDS, Secrets Manager, CloudTrail, TLS, HSTS, headers).

## 8. Out of scope

| Item | Phase |
|---|---|
| Design-system components | P2 (built) |
| OTP, sessions, consent, roles, staff realm, deletion, force update, notification core, `POST /events` | P3 (built or in progress) |
| Taxonomy, profiles, batch M3 | P4 |
| Media pipeline (uploads, Rekognition, `files`, signed URLs) | P5 |
| Portfolio | P6 |
| Verification | P7 |
| Discovery, public profile pages, app-link association files | P8 |
| Messaging, safety, push (`devices`), call link | P9 to P12 |
| Admin operations | P14 |
| Analytics forwarding | P15 |
| Device matrix, Maestro suite, load test, ASVS review | P16 |
| Store listings and submission | P17 |
| WAF, OpenAPI UI | Cut |
| SES email | Not needed in the native plan (spec §17 day 1) |
| AI, payments, reviews, ECS, ALB, Kubernetes, NAT gateway, ElastiCache | Excluded |

## 9. Sub-phase map

| ID | Name | Status | Kind |
|---|---|---|---|
| P1.0 | Baseline verification and doc reconciliation | Executable now | Verify + docs |
| P1.1 | Repository, tooling, secrets | EXISTS | Verify |
| P1.2 | API foundation, M1, CLI | EXISTS | Verify |
| P1.3 | Worker foundation | EXISTS | Verify |
| P1.4 | Web host foundation | EXISTS | Verify |
| P1.5 | Expo app foundation (local) | EXISTS (iOS build BLOCKED) | Verify |
| P1.6 | Release images built in CI | MISSING, executable now | Build |
| P1.7a | Terraform staging authored and validated | MISSING, executable now | Build |
| P1.9a | Deploy and promote workflows authored | MISSING, executable now | Build |
| P1.11a | Terraform production authored and validated | MISSING, executable now | Build |
| P1.7b | Terraform staging applied | BLOCKED (AWS, domains) | Build |
| P1.8 | Staging bring-up | BLOCKED (P1.7b) | Build |
| P1.9b | Live deploy and rollback proof | BLOCKED (P1.8) | Build |
| P1.10 | EAS development builds on devices | BLOCKED (EAS; Apple enrolment or Xcode 26 for iOS) | Build |
| P1.11b | Production applied, restore rehearsal | BLOCKED (week 3, AWS) | Build |
| P1.12 | Phase 1 exit verification | After all | Gate |

## 10. Dependency graph

```
P1.0 Baseline
  │
  ├─► P1.1 ─► P1.2 ─┬─► P1.3
  │                 ├─► P1.4
  │                 └─► P1.5
  ▼
Gate P1-A (baseline verified)
  ├─► P1.6 images in CI ─────────┐
  ├─► P1.7a Terraform staging ───┼─► P1.9a deploy workflows authored
  └─► P1.11a Terraform prod (after P1.7a)
                                 ▼
Gate P1-B (deployable artefacts ready)
                                 │
[EXTERNAL: AWS account, domains] ┴─► P1.7b apply ─► P1.8 bring-up ─► P1.9b live deploy
                                                                   │
                                                          Gate P1-C (staging live)
[EXTERNAL: EAS project; Apple enrolment or Xcode 26] ─► P1.10 EAS builds (staging check needs P1.8)
                                                          Gate P1-D (devices)
[Week 3] P1.11b production apply + restore ─► Gate P1-E
                                                                   │
                                                                   ▼
                                                         P1.12 ─► Gate P1-F
```

| Class | Items |
|---|---|
| Must be sequential | P1.0 → P1.1 to P1.5 → Gate A; P1.7a → P1.11a; P1.6 + P1.7a → P1.9a; P1.7b → P1.8 → P1.9b |
| Safe in parallel | P1.6 and P1.7a after Gate A; P1.10 Android build once EAS exists (against a local API) |
| Blocked until decision | Domains and hostnames, Terraform state backend, GitHub organisation vs personal repository, staging stop schedule, alarm destination |
| Blocked until external access | P1.7b, P1.8, P1.9b, P1.11b (AWS); P1.10 (EAS, Apple, Google); local iOS build (Xcode 26) |

## 11. Critical path

AWS account and domains (founder) → P1.7b → P1.8 → P1.9b. In parallel: EAS project and Apple enrolment (founder) → P1.10. Then P1.12. Everything executable now (P1.0 to P1.6, P1.7a, P1.9a, P1.11a) is off the critical path but turns AWS day into an apply day.

## 12. Parallel work

| Work | Owner | Can start |
|---|---|---|
| P1.0 to P1.5 | Agent | Now |
| P1.6, P1.7a, P1.9a, P1.11a | Agent | After Gate A |
| AWS account (root MFA, SSO, budgets), domains, Route 53 | Founder | Now |
| EAS project, Apple Developer and Google Play organisation enrolment | Founder | Now (long lead) |
| Xcode 26 (local iOS builds) | Founder | Now, optional |
| Push `tatva-app` to a private remote | Founder | Now |

## 13. Task matrix

| Phase | Sub-phase | Feature | Task | Dependency | Source | Design reference | Test required | Gate |
|---|---|---|---|---|---|---|---|---|
| P1 | P1.0 | Baseline | From a fresh clone run install, build, lint, typecheck, test, format check, token lint, OpenAPI drift and web Playwright; record each result and duration | none | spec §17 day 1 | none | full pipeline | A |
| P1 | P1.0 | Docs | Correct stale rows in `docs/phase-01-implementation.md` and add a P1 exit-status table with owners of each blocker | none | this playbook | none | none | A |
| P1 | P1.1 | Secrets | Prove a planted fake secret fails `gitleaks git --staged`, confirm sensitive paths are ignored, report `main` branch protection state | P1.0 | §22 row 1 | none | manual P1-SEC-01 | A |
| P1 | P1.2 | API | Map each P1 API convention to the test that proves it; curl the three P1 endpoints on the built API; report conventions without a test | P1.1 | §2, §17 day 3, §22 rows 3, 4 | none | API and DB suites + manual P1-API-01 | A |
| P1 | P1.3 | Worker | Confirm job schedulers register in Valkey and SIGTERM exits 0 | P1.2 | §17 day 5 | none | worker suite + manual P1-WRK-01 | A |
| P1 | P1.4 | Web | Confirm host routing, cross-host 404 or sign-in redirect, nonce CSP, frame deny, noindex, `/healthz`; screenshots at 375, 768, 1440 px | P1.2 | §17 day 5 | `05-admin` navigation; approved tokens | Playwright + manual P1-WEB-01 | A |
| P1 | P1.5 | App | Confirm Jest, typecheck, lint; Android development build on the user's phone if they agree; record iOS blocker; SecureStore-only token | P1.2 | §17 day 4 | Splash, A15 Offline | jest-expo + manual P1-APP-01 | A |
| P1 | P1.6 | Images | Add CI job building linux/arm64 api, worker and web images without push; decide and document the migration command; container health smoke; non-root, production defaults, no baked env | Gate A | solo plan §14 CI/CD, T-1 | none | CI job + container smoke | B |
| P1 | P1.7a | IaC staging | Write `infra/terraform/{modules,staging}` (VPC no NAT; EC2 t4g.small SSM, IMDSv2, no SSH; RDS PG16 private PITR force_ssl; S3 + CloudFront OAC; ECR; GitHub OIDC; Secrets Manager; CloudTrail; alarms; Route 53); `fmt` and `validate` in CI with no credentials | Gate A | §17 day 2, solo plan §14 | none | `terraform validate` in CI | B |
| P1 | P1.9a | CD authored | Write `deploy-staging.yml` (OIDC, ECR push, SSM: env from Secrets Manager, pull, migrate, up, health, rollback) and `promote-production.yml` (manual, reviewed environment); guarded so nothing runs while variables are unset; `actionlint` in CI | P1.6, P1.7a | §17 day 5, solo plan §14 | none | `actionlint` | B |
| P1 | P1.11a | IaC production | Write `infra/terraform/production` from the modules (t4g.medium, deletion protection, 180-day security log retention, mandatory alarms, separate OIDC role); validate in CI | P1.7a | §23 step 3 | none | `terraform validate` | B |
| P1 | P1.7b | Apply staging | Bootstrap state bucket; init; plan shown to user; apply after explicit yes; verify SSM, no port 22, IMDSv2, private RDS, secret and ECR access | AWS, domains | §17 day 2 | none | manual P1-INF-01..05 | C |
| P1 | P1.8 | Bring-up | Populate Secrets Manager; first deploy by dispatch; migrate and seed; TLS on both hosts; founder super admin via `staff:bootstrap` | P1.7b | §17 days 2, 5 | none | `/health/ready`, TLS, HSTS, cross-host check | C |
| P1 | P1.9b | CD live | Merge deploys staging end to end; forced bad release rolls back | P1.8 | §2 exit | none | run evidence | C |
| P1 | P1.10 | EAS | EAS environment variables; development builds for Android and iOS (or iOS simulator); install; app reads staging; `eas-build.yml` manual workflow; Maestro smoke on Android | EAS project; P1.8 for staging check | §17 day 4 | Splash, brand assets | Maestro or manual P1-EAS-01 | D |
| P1 | P1.11b | Production | Plan, approve, apply production; timed PITR restore; alarm delivery check | Week 3, AWS, P1.9b | §23 step 3 | none | restore timing | E |
| P1 | P1.12 | Exit | Re-run all gate checks; update docs; close D-P1-24; final report | all | §2 exit | none | all | F |

## 14. Phase gates

### Gate P1-A: Baseline verified
- Preconditions: P1.0 to P1.5 run.
- Checks: full pipeline green locally and on GitHub; planted secret caught; worker and web manual checks recorded; app result recorded per platform.
- Evidence: command outputs, CI run URL, screenshots.
- Pass: every check green; P1 doc truthful.
- Fail: any red check; fix or record the blocker before P1.6 onward.
- Next: P1.6, P1.7a in parallel, then P1.9a and P1.11a.

### Gate P1-B: Deployable artefacts ready
- Preconditions: P1.6, P1.7a, P1.9a, P1.11a merged.
- Checks: arm64 images build; api container healthy; `terraform fmt` and `validate` green for both environments; `actionlint` green; no credentials, account ids or domains committed.
- Evidence: CI run URLs; grep output.
- Pass: all green. Fail: fix in place.
- Next: wait for AWS and domains, then P1.7b.

### Gate P1-C: Staging live
- Preconditions: P1.7b, P1.8, P1.9b.
- Checks: merge to `main` deploys; `/api/v1/health/ready` answers `ready` over HTTPS; public and admin hosts serve with TLS and HSTS; forced bad release rolls back; SSM works; port 22 closed; IMDSv2 required; RDS not public.
- Evidence: run logs, curl output, AWS CLI output.
- Pass: all true. Fail: fix before the P1.10 staging check.
- Next: P1.10 staging check, P1.12.

### Gate P1-D: Devices
- Preconditions: P1.10.
- Checks: EAS development build installed on a physical Android phone and on an iOS device (iOS simulator acceptable until Apple enrolment completes, spec §17 day 4); the app shows staging server time.
- Evidence: EAS build URLs, device screenshots.
- Pass: both platforms. Fail: record which platform is blocked and by what.

### Gate P1-E: Production foundation
- Preconditions: P1.11b (week 3).
- Checks: production applied; timed PITR restore within RTO 4 h; alarms reach their subscriber.
- Evidence: restore log with timings, alarm notification.
- Pass: restore succeeded and timed. Fail: fix before any production promotion.

### Gate P1-F: Phase 1 complete
- Preconditions: Gates A to D pass; Gate E passed or scheduled for week 3 and recorded.
- Checks: every objective in section 6 true with evidence.
- Pass: `docs/phase-01-implementation.md` has no BLOCKED row except founder-signed ones; D-P1-24 closed.

---

## 15. Execution prompts

### Shared rules (paste above every prompt)

> Shared rules for every Tatva P1 prompt.
> - Repository: `/Volumes/Crucial/Tatva/tatva-platform`, remote `nayanvjha/tatva-platform`, branch `main`.
> - Authority: `TATVA-DOCS/15-SOLO-EXECUTION/TATVA_DEVELOPMENT_SPECIFICATION_v1.1.md`; on conflict the SRS with MVP-D-111 to 119 wins. Engineering decisions live in `docs/decision-log.md`.
> - Do not start until the stated preconditions are true. If one is false: STOP, report the blocker, do not work around it.
> - Status words: EXISTS, PARTIALLY EXISTS, MISSING, UNKNOWN, BLOCKED, PROPOSED. Never say "implemented" for anything mocked or unverified.
> - No em dashes in docs or copy.
> - No secrets in the repository. Run `gitleaks git --staged -c .gitleaks.toml .` before every commit.
> - After any contract change run `pnpm --filter @tatva/contracts openapi` (CI diffs the generated document).
> - Solo-developer rule: ask "can this be simpler without reducing correctness or security?" No new service, package or layer without a decision-log row.
> - Change control: if the work needs an architecture change, describe the issue and its impact, write a proposed decision row (`D-P1-xx`, PROPOSED or REVIEW), list the affected prompts, and stop for approval when it changes scope, cost, security posture or a founder decision.
> - UI work: first inspect `/Volumes/Crucial/Tatva/TATVA-DESIGN` (matching screen, component, asset, typography, colour, spacing, interaction, responsive behaviour). Use the approved tokens in `packages/tokens`; `TATVA-DESIGN/00-FOUNDATIONS/tokens.css` carries the superseded palette; `99-superseded-v1` is never a reference. Do not invent a visual system.
> - Commit and push to `main` only when the user has authorised it in this session. Anything touching AWS, EAS, stores, DNS, branch protection or production needs an explicit yes in this session.

---

### P1-PROMPT-01: Baseline verification and doc reconciliation (P1.0)

**ROLE**
Senior engineer auditing an existing foundation.

**CONTEXT**
P1 code EXISTS (commit `a218a21` plus three CI fixes). P2 and P3 slices 1 to 5 were built on top. `docs/phase-01-implementation.md` predates the GitHub push and contains stale statements (for example "CI has not run on GitHub").

**OBJECTIVE**
Prove the foundation is green from a fresh clone and make the P1 record truthful.

**SOURCE MATERIAL**
Spec v1.1 §2 (P1 row), §17 days 1 to 5, §22 rows 1 to 5; `docs/phase-01-implementation.md`; `docs/decision-log.md`; `.github/workflows/ci.yml`; `turbo.json`.

**PRECONDITIONS**
- `pnpm local:up` starts PG16 on 5433 and Valkey on 6380.
- Node 22.22 and pnpm 10.18.3 installed.
- `git status` clean. If not: STOP and report.

**INSPECTION FIRST**
Read the P1 doc, decision-log rows D-P1-01 to D-P1-25, `turbo.json`, `ci.yml`; read the latest runs with `gh run list --limit 3`.

**TASKS**
1. Clone the remote into the scratchpad directory.
2. In the clone run, in order: `pnpm install --frozen-lockfile`; `pnpm turbo run build lint typecheck test`; `pnpm format:check`; `node scripts/lint-tokens.mjs`; `pnpm --filter @tatva/contracts openapi && git diff --exit-code packages/contracts/openapi`; `pnpm --filter @tatva/web build && pnpm --filter @tatva/web e2e`.
3. Record each result and its duration.
4. Compare every row of the P1 scope table with reality and correct stale rows: CI runs on GitHub; repository pushed; `POST /events` still DEFERRED to P3; admin console now staff-gated (D-P1-16a).
5. Add a "P1 exit status" table: the two exit criteria and each blocked item with its unblocking owner.
6. Delete the temporary clone.

**IMPLEMENTATION RULES**
Documentation only. No code changes. A failing check is reported, not fixed here.

**DESIGN RULES**
Not applicable (no UI change).

**SECURITY REQUIREMENTS**
The temporary clone receives no `.env` files; tests use the harness URLs only.

**TESTING REQUIREMENTS**
The full pipeline in task 2.

**DOCUMENTATION REQUIREMENTS**
`docs/phase-01-implementation.md` corrected; a decision-log row only if a fact changes a decision.

**ACCEPTANCE CRITERIA**
- Every pipeline step passes from the fresh clone, or each failure is reported with output.
- The P1 doc contains no statement that is false today.

**DEFINITION OF DONE**
Results reported; doc updated (committed only if authorised); CI green.

**DO NOT DO**
Edit code; upgrade dependencies; fix unrelated issues.

**OUTPUT REPORT**
Per-step pass/fail table with durations; CI run URL; doc lines changed; blockers.

---

### P1-PROMPT-02: Repository and secrets verification (P1.1)

**ROLE**
Security-minded build engineer.

**CONTEXT**
Tooling and CI EXIST. Spec §17 day 1 requires "a planted fake secret is blocked"; §22 row 1 requires secret scanning and ignored `.env*`.

**OBJECTIVE**
Prove the repository-level security controls work.

**SOURCE MATERIAL**
Spec §17 day 1, §22 row 1; `.gitleaks.toml`; `.gitignore`; `ci.yml`.

**PRECONDITIONS**
P1-PROMPT-01 complete; working tree clean.

**INSPECTION FIRST**
`git check-ignore -v` for `.env`, `apps/api/.env`, `apps/web/.env.local`, `apps/mobile/google-services.json`, `*.p8`, `*.p12`, `*.keystore`, `*.jks`; read `.gitleaks.toml` allowlists.

**TASKS**
1. Create a scratch file with a value that matches the gitleaks generic-api-key rule and does not use the `test-only-` allowlist prefix.
2. Stage it; run `gitleaks git --staged --redact -c .gitleaks.toml .`; expect one finding.
3. Unstage and delete the file. Never commit it.
4. Confirm every sensitive path in the inspection list is ignored.
5. Read branch protection: `gh api repos/nayanvjha/tatva-platform/branches/main/protection`. If absent, report it; enabling it needs the user's yes.

**IMPLEMENTATION RULES**
Nothing is committed in this prompt.

**DESIGN RULES**
Not applicable.

**SECURITY REQUIREMENTS**
The planted value is obviously fake and never leaves the machine.

**TESTING REQUIREMENTS**
Named manual check "P1-SEC-01 planted secret"; named manual check "P1-SEC-02 ignore rules".

**DOCUMENTATION REQUIREMENTS**
Result lines under Verification in `docs/phase-01-implementation.md`.

**ACCEPTANCE CRITERIA**
- gitleaks reports exactly the planted value.
- Every sensitive path is ignored.
- Branch protection state reported.

**DEFINITION OF DONE**
Evidence recorded; working tree clean.

**DO NOT DO**
Push a test secret; weaken or disable rules; change branch protection without approval.

**OUTPUT REPORT**
Redacted gitleaks output; ignore-check output; branch protection state.

---

### P1-PROMPT-03: API, database and CLI verification (P1.2)

**ROLE**
Backend architect.

**CONTEXT**
NestJS 11.2 API with the P1 conventions; SQL-first migrations with a lock and checksums; Drizzle mirror with a drift test; `staff:bootstrap` CLI.

**OBJECTIVE**
Prove each P1 API and database convention is backed by a passing test or report the gap.

**SOURCE MATERIAL**
Spec §2 (P1 backend column), §7 M1, §22 rows 3 and 4; `apps/api/src/common/**`; `apps/api/src/config/env.ts`; `packages/db/**`; `docs/reuse-decisions.md`.

**PRECONDITIONS**
P1-PROMPT-01 complete; local PG and Valkey running.

**INSPECTION FIRST**
`apps/api/test/*.test.ts` (especially `route-coverage`, `conventions`, `maintenance`, `platform`), `apps/api/src/config/env.test.ts`, `packages/db/src/migrator.test.ts`.

**TASKS**
1. Run `pnpm --filter @tatva/api test` and `pnpm --filter @tatva/db test`.
2. Build a map from each convention to its proving test: env validation; request id; log redaction; error envelope; validation; rate limit; idempotency; fail-closed guard and route coverage; audit append-only; maintenance; health and readiness; migration checksum refusal; Drizzle drift; `staff:bootstrap`.
3. Report any convention without a proving test as a gap with a proposed test. Do not write it here.
4. Start the built API with `apps/api/.env`; curl `/api/v1/health`, `/api/v1/health/ready`, `/api/v1/app/status`; confirm logs show route templates and no personal values.

**IMPLEMENTATION RULES**
Verify only.

**DESIGN RULES**
Not applicable.

**SECURITY REQUIREMENTS**
Confirm 5xx responses hide details, the API refuses to start on a missing or weak secret, and `SMS_PROVIDER=dev_log` is refused outside local and test.

**TESTING REQUIREMENTS**
Existing suites; named manual check "P1-API-01 endpoints and logs".

**DOCUMENTATION REQUIREMENTS**
Convention-to-test map appended to `docs/phase-01-implementation.md`.

**ACCEPTANCE CRITERIA**
Every convention has a passing test or a reported gap; three endpoints answer as specified.

**DEFINITION OF DONE**
Map recorded; gaps listed.

**DO NOT DO**
Touch P3 modules; add endpoints; change conventions.

**OUTPUT REPORT**
Map table; curl outputs; log excerpt; gaps.

---

### P1-PROMPT-04: Worker verification (P1.3)

**ROLE**
Backend engineer.

**CONTEXT**
`apps/worker` runs BullMQ on Valkey with job schedulers `j09-purge` (hourly) and `j10-deletion` (every 15 minutes, P3).

**OBJECTIVE**
Prove the worker registers its schedulers and stops gracefully.

**SOURCE MATERIAL**
Spec §17 day 5; `apps/worker/src/{main.ts,queues.ts,env.ts,jobs/*}`.

**PRECONDITIONS**
P1-PROMPT-03 complete; local PG and Valkey running; migrations applied locally.

**INSPECTION FIRST**
`apps/worker/src/main.ts` (scheduler registration and shutdown), `apps/worker/src/env.ts`.

**TASKS**
1. Run `pnpm --filter @tatva/worker test`.
2. Start the built worker with local env; list job schedulers in Valkey; expect `j09-purge` and `j10-deletion`.
3. Send SIGTERM; confirm exit code 0 and a "worker stopping" log line.

**IMPLEMENTATION RULES**
Verify only.

**DESIGN RULES**
Not applicable.

**SECURITY REQUIREMENTS**
Logs contain no names, phones or tokens.

**TESTING REQUIREMENTS**
Worker suite; named manual check "P1-WRK-01 schedulers and shutdown".

**DOCUMENTATION REQUIREMENTS**
Verification line in `docs/phase-01-implementation.md`.

**ACCEPTANCE CRITERIA**
Both schedulers present; clean shutdown.

**DEFINITION OF DONE**
Evidence recorded.

**DO NOT DO**
Add the notification outbox sweeper (needs the P3 notification tables).

**OUTPUT REPORT**
Scheduler list; exit code; log excerpt.

---

### P1-PROMPT-05: Web host verification (P1.4)

**ROLE**
Frontend architect.

**CONTEXT**
`apps/web` (Next.js 16) routes by `Host`: public host to `/site`, admin host to `/console`; unknown hosts 404. Per-request nonce CSP. The console requires a staff session (P3). Playwright uses a stub for `GET /admin/me` (`apps/web/e2e/stub-api.ts`).

**OBJECTIVE**
Prove host routing, security headers and both shells.

**SOURCE MATERIAL**
Spec §17 day 5, §22 row 5; `apps/web/src/proxy.ts`; `apps/web/next.config.ts`; `apps/web/e2e/*`; `docs/design-system.md`.

**PRECONDITIONS**
P1-PROMPT-03 complete.

**INSPECTION FIRST**
`apps/web/playwright.config.ts`; `apps/web/src/proxy.ts`; `TATVA-DESIGN/01-SCREENS/05-admin/*` for the navigation language.

**TASKS**
1. Run `pnpm --filter @tatva/web build && pnpm --filter @tatva/web e2e`.
2. With `next start`, on `localhost:3000` and `admin.localhost:3000` check: CSP with nonce; `X-Frame-Options: DENY`; `X-Robots-Tag: noindex`; `/healthz`; a public path on the admin host redirects to sign-in when signed out and 404s when signed in; an admin path on the public host 404s.
3. Screenshots of both hosts at 375, 768 and 1440 px.

**IMPLEMENTATION RULES**
Verify only.

**DESIGN RULES**
Compare against `TATVA-DESIGN/01-SCREENS/05-admin` (navigation) and `docs/design-system.md`. Approved tokens are `packages/tokens`. Report mismatches; do not restyle.

**SECURITY REQUIREMENTS**
No `unsafe-inline` for scripts; `style-src-attr 'unsafe-inline'` only (D-P2-03); HSTS only when deployed.

**TESTING REQUIREMENTS**
Playwright suite; named manual visual check "P1-WEB-01".

**DOCUMENTATION REQUIREMENTS**
Screenshot references in `docs/phase-01-implementation.md`.

**ACCEPTANCE CRITERIA**
Playwright green; headers present on both hosts; cross-host behaviour as described.

**DEFINITION OF DONE**
Evidence recorded.

**DO NOT DO**
Build public profile pages (P8) or new admin sections (P14).

**OUTPUT REPORT**
Test summary; header dump; screenshots.

---

### P1-PROMPT-06: Expo app foundation verification (P1.5)

**ROLE**
Mobile architecture engineer.

**CONTEXT**
`apps/mobile` (Expo SDK 57, RN 0.86, expo-router root `./src/app`) with a SecureStore bearer session, fetch client, Sentry, a token-based theme and an `/app/status` gate. A local Android prebuild exists. The user tests on their own phone; the Android emulator was stopped at their request. iOS local builds need Xcode 26.

**OBJECTIVE**
Prove the app foundation runs and record platform blockers precisely.

**SOURCE MATERIAL**
Spec §17 day 4; `apps/mobile/{app.config.ts,eas.json,src/**}`; `docs/reuse-decisions.md`.

**PRECONDITIONS**
P1-PROMPT-03 complete; local API on port 4000.

**INSPECTION FIRST**
`app.config.ts` (bundle ids, D-P1-21 REVIEW); `eas.json` (profiles; no committed secrets); `src/lib/api`, `src/lib/session`, `src/components/AppStatusGate.tsx`; `xcodebuild -version`.

**TASKS**
1. Run `pnpm --filter @tatva/mobile test`, `typecheck`, `lint`.
2. Android: ask the user whether to install a local development build on their phone (USB or LAN). Do not start an emulator unasked.
3. iOS: record `xcodebuild -version`; below 26, report "iOS local build BLOCKED: Expo SDK 57 needs Xcode 26".
4. Confirm the token uses SecureStore with `WHEN_UNLOCKED_THIS_DEVICE_ONLY` and never AsyncStorage.
5. Confirm maintenance (A-23) and cannot-reach screens render by pointing at a stopped API.

**IMPLEMENTATION RULES**
Verify only.

**DESIGN RULES**
Splash: `TATVA-DESIGN/01-SCREENS/01-auth-and-account/Splash.dc.html`; cannot-reach and offline: `A15_Offline.dc.html`; brand: `02-ASSETS/brand/tatva-symbol*.png`. Approved tokens only; report mismatches.

**SECURITY REQUIREMENTS**
No `DEV_OTP_CODE`, Firebase values, `google-services.json` or signing files in the repository.

**TESTING REQUIREMENTS**
Jest suite; named manual device check "P1-APP-01".

**DOCUMENTATION REQUIREMENTS**
Platform status lines in `docs/phase-01-implementation.md`.

**ACCEPTANCE CRITERIA**
Tests green; Android result recorded; iOS status recorded truthfully.

**DEFINITION OF DONE**
Evidence recorded.

**DO NOT DO**
Upgrade Expo or Xcode; change bundle ids; use Expo Go as a substitute for a development build.

**OUTPUT REPORT**
Test summary; device evidence; blocker list.

---

### P1-PROMPT-07: Release images built in CI (P1.6)

**ROLE**
DevOps engineer.

**CONTEXT**
`infra/compose/Dockerfile.node` and `Dockerfile.web` EXIST and have never been built (no Docker engine locally). Target: one Graviton (arm64) EC2 box running Compose (T-1). `compose.yaml` has no migration step. Migrations run with `node dist/cli.js migrate` in `packages/db`.

**OBJECTIVE**
CI produces linux/arm64 images for api, worker and web that start and pass health checks, without pushing anywhere.

**SOURCE MATERIAL**
`TATVA_SOLO_EXECUTION_PLAN_v1.0.md` §14 (CI/CD row, T-1); `infra/compose/*`; `.github/workflows/ci.yml`.

**PRECONDITIONS**
Gate P1-A passed.

**INSPECTION FIRST**
Both Dockerfiles (base image, user, `NODE_ENV`, prune strategy, which workspace each builds); `compose.yaml`; `Caddyfile`; `packages/db/src/cli.ts`; existing `.dockerignore` (if any).

**TASKS**
1. Add an `images` job to `ci.yml` (or `images.yml` if CI time grows): `docker/setup-qemu-action`, `docker/setup-buildx-action`, build `linux/arm64` for api, worker, web with `push: false` and GitHub Actions cache.
2. Decide how migrations run on deploy. Prefer a one-off command in the api image (`node packages/db/dist/cli.js migrate`); if the api image lacks the db package, write a PROPOSED decision row.
3. Add the migration step to `compose.yaml` as a one-off service or a documented command, matching task 2.
4. In CI, run the api image with test env against the job's Postgres and Valkey services and curl `/api/v1/health`. State whether the smoke used arm64 emulation or an amd64 build.
5. Confirm each image runs as non-root, `NODE_ENV=production`, without dev dependencies or baked env files.
6. Ensure `.dockerignore` excludes `.env*`, `.local`, `node_modules`, `.git`, `.turbo`.

**IMPLEMENTATION RULES**
No registry push; no new orchestration; no app code changes.

**DESIGN RULES**
Not applicable.

**SECURITY REQUIREMENTS**
Non-root user; minimal base; no secrets in build args or layers.

**TESTING REQUIREMENTS**
The CI job; container health smoke.

**DOCUMENTATION REQUIREMENTS**
Row in `docs/phase-01-implementation.md`; build and migrate section in an `infra/compose` README.

**ACCEPTANCE CRITERIA**
Three arm64 images build in CI; api container answers `/health`; image sizes reported.

**DEFINITION OF DONE**
CI green including the new job.

**DO NOT DO**
Push to any registry; add ECS or Kubernetes; change application code.

**OUTPUT REPORT**
Job URL; image sizes; migration decision; decision rows.

---

### P1-PROMPT-08: Terraform staging, authored and validated (P1.7a)

**ROLE**
Cloud and security engineer.

**CONTEXT**
No Terraform EXISTS. Target from solo plan §14: AWS Mumbai `ap-south-1`; staging on one EC2 t4g.small running Compose (caddy, web, api, worker, valkey); RDS PostgreSQL 16 db.t4g.micro, gp3, 7-day PITR, private subnets; VPC with public subnets for the box and private for RDS; no NAT gateway; security groups only; Elastic IP; S3 private, public-media and logs buckets; CloudFront with origin access control for media; ECR; GitHub OIDC role; Secrets Manager; CloudTrail; CloudWatch agent and alarms; Route 53; ACM. One root module per environment; remote state in S3 with locking.

**OBJECTIVE**
Write `infra/terraform` so `terraform fmt` and `validate` pass in CI without AWS credentials. Apply is P1.7b.

**SOURCE MATERIAL**
Spec §17 day 2, §22 row 2; solo plan §14; `infra/compose/*`; env schemas `apps/api/src/config/env.ts`, `apps/worker/src/env.ts`, `apps/web` env usage.

**PRECONDITIONS**
Gate P1-A passed. Open questions 3, 4 and 7 (section 19) answered or defaulted as PROPOSED with a decision row.

**INSPECTION FIRST**
Compose ports and hosts; every environment variable the three services need (to list Secrets Manager entries); open questions in section 19.

**TASKS**
1. Layout: `infra/terraform/modules/{network,compute,database,storage,registry,identity,observability,dns}` and `infra/terraform/staging/{main.tf,variables.tf,outputs.tf,backend.tf,versions.tf}`.
2. Network: VPC; two public and two private subnets across two AZs; no NAT; private RDS subnet group.
3. Compute: t4g.small Amazon Linux 2023 arm64; `metadata_options { http_tokens = "required" }`; no `key_name`; security group ingress 80 and 443 only, no 22; instance role with `AmazonSSMManagedInstanceCore`, ECR pull, read of this environment's secrets only, CloudWatch agent; user data installs Docker and the Compose plugin; Elastic IP.
4. Database: RDS PG16; `publicly_accessible = false`; ingress 5432 only from the box security group; `backup_retention_period = 7`; encrypted storage; `deletion_protection = true`; parameter group `rds.force_ssl = 1`; `manage_master_user_password = true`.
5. Storage: private and media buckets with public access blocked and encryption; versioning on private; CloudFront with OAC for media; logs bucket with lifecycle.
6. Registry: ECR `tatva-api`, `tatva-worker`, `tatva-web` with scan on push and lifecycle policy.
7. Identity: GitHub OIDC provider; deploy role trusted only for `repo:<owner>/tatva-platform:ref:refs/heads/main`; permissions limited to ECR push and `ssm:SendCommand` on this instance.
8. Observability: CloudTrail (all regions, to the logs bucket); alarms for CPU, memory, disk and RDS free storage; SNS topic with the subscriber as a variable.
9. DNS: Route 53 records for public, admin, api and media hosts as variables (domains UNKNOWN); ACM only where CloudFront needs it; Caddy issues the box certificates.
10. `backend.tf`: partial S3 backend config with locking; values supplied at `init`, never committed.
11. CI job `terraform`: `terraform fmt -check -recursive`; per environment `terraform init -backend=false && terraform validate`; pin Terraform and provider versions.
12. Propose (do not add unasked) `tflint` or `checkov` in soft mode.

**IMPLEMENTATION RULES**
No NAT, ALB, ECS, ElastiCache or WAF. No defaults for secret variables. Tags `project=tatva`, `env=staging` on every resource.

**DESIGN RULES**
Not applicable.

**SECURITY REQUIREMENTS**
Least-privilege IAM; IMDSv2; no SSH; private encrypted RDS with forced TLS; encrypted buckets with public access blocked; CloudTrail on; no account ids, domains or secrets in code.

**TESTING REQUIREMENTS**
`fmt` and `validate` in CI. `plan` needs credentials and belongs to P1.7b.

**DOCUMENTATION REQUIREMENTS**
`infra/terraform/README.md` (layout, init with backend values, apply order, manual steps); row in `docs/phase-01-implementation.md`.

**ACCEPTANCE CRITERIA**
CI `fmt` and `validate` pass; grep finds no account id, secret or real domain.

**DEFINITION OF DONE**
Merged; CI green.

**DO NOT DO**
Run `terraform plan` or `apply` against any account; create AWS resources; invent domains.

**OUTPUT REPORT**
File tree; CI URL; variables the founder must supply; decision rows.

---

### P1-PROMPT-09: Deploy and promote workflows, authored (P1.9a)

**ROLE**
DevOps engineer.

**CONTEXT**
Images build in CI (P1.6); Terraform outputs exist on paper (P1.7a). Deploy shape (solo plan §14): GitHub OIDC role, arm64 images to ECR, SSM runs `docker compose pull`, the migration one-off and `up -d` with health checks; production promotion is manual.

**OBJECTIVE**
Write the staging deploy and production promotion workflows, ready to run once AWS exists, and inert until then.

**SOURCE MATERIAL**
Spec §17 day 5; solo plan §14 CI/CD row; P1.6 and P1.7a outputs; `infra/compose/compose.yaml`.

**PRECONDITIONS**
P1.6 and P1.7a merged.

**INSPECTION FIRST**
Terraform outputs (role ARN, instance id, ECR URLs, secret names); `compose.yaml`; the migration decision from P1.6.

**TASKS**
1. `.github/workflows/deploy-staging.yml`: triggered by `workflow_run` of `ci` on `main` (success only) and `workflow_dispatch`; OIDC login (`aws-actions/configure-aws-credentials`) with the role from a repository variable; build and push arm64 images tagged with the commit SHA; SSM `AWS-RunShellScript` on the instance that writes `env/*.env` from Secrets Manager with mode 600, sets `RELEASE`, runs `docker compose pull`, the migration one-off, `docker compose up -d`, waits for health checks, and on failure restores the previous `RELEASE` (kept in a file on the box) and fails the job; post-deploy curl of `/api/v1/health/ready` and `/healthz` URLs from variables.
2. `.github/workflows/promote-production.yml`: manual dispatch with a SHA input that must already be deployed to staging; GitHub `production` environment with required reviewers; same steps against production.
3. Guard every job with `if: vars.STAGING_ROLE_ARN != ''` (and the production equivalent) so nothing runs while variables are unset.
4. Concurrency group per environment; `permissions:` limited to `id-token: write`, `contents: read`.
5. Add `actionlint` to CI.

**IMPLEMENTATION RULES**
No long-lived AWS keys. Values only in repository or environment variables.

**DESIGN RULES**
Not applicable.

**SECURITY REQUIREMENTS**
Secrets never echoed; env files mode 600; SSM targets only the tagged instance; migrations run before traffic shifts.

**TESTING REQUIREMENTS**
`actionlint` green. The live run is P1.9b.

**DOCUMENTATION REQUIREMENTS**
`docs/deploy.md`: flow, rollback, promotion, required variables.

**ACCEPTANCE CRITERIA**
Both workflows lint clean; no job runs while variables are unset.

**DEFINITION OF DONE**
Merged; CI green.

**DO NOT DO**
Run against AWS; store credentials; enable auto-merge.

**OUTPUT REPORT**
Workflow summary; variable list; rollback description.

---

### P1-PROMPT-10: Terraform production, authored and validated (P1.11a)

**ROLE**
Cloud engineer.

**CONTEXT**
Staging modules EXIST after P1.7a. Spec §23 step 3 schedules production infrastructure for week 3 with alarms, 180-day security log retention and a restore rehearsal. Solo plan §14: production on one t4g.medium.

**OBJECTIVE**
Write `infra/terraform/production` from the shared modules and validate it in CI.

**SOURCE MATERIAL**
Spec §23; solo plan §14; `infra/terraform/modules/*`; `infra/terraform/staging/*`.

**PRECONDITIONS**
P1.7a merged.

**INSPECTION FIRST**
Module inputs and outputs; the staging root module; open question 8 (alarm destination).

**TASKS**
1. Create `infra/terraform/production/{main.tf,variables.tf,outputs.tf,backend.tf,versions.tf}` using the modules.
2. Differences from staging: t4g.medium; RDS deletion protection and final snapshot on; CloudWatch log retention 180 days for security logs; alarms mandatory with a required subscriber variable; separate OIDC role trusted only for the GitHub `production` environment; no staging stop schedule.
3. Add production to the CI `validate` matrix.

**IMPLEMENTATION RULES**
Reuse modules; no copy-paste of resources; tags `env=production`.

**DESIGN RULES**
Not applicable.

**SECURITY REQUIREMENTS**
Production secrets and roles fully separate from staging; no cross-environment trust.

**TESTING REQUIREMENTS**
`terraform fmt` and `validate` in CI.

**DOCUMENTATION REQUIREMENTS**
README section: production apply steps and the restore rehearsal procedure.

**ACCEPTANCE CRITERIA**
`validate` green; no staging resource or role referenced.

**DEFINITION OF DONE**
Merged; CI green.

**DO NOT DO**
Plan or apply production; share state or roles with staging.

**OUTPUT REPORT**
Differences from staging; variable list.

---

### P1-PROMPT-11: Terraform staging apply (P1.7b)

**ROLE**
Cloud engineer working with the founder.

**CONTEXT**
Terraform staging is written and validated (P1.7a). This is the first change to a real AWS account.

**OBJECTIVE**
Create staging infrastructure in AWS Mumbai and prove its security posture.

**SOURCE MATERIAL**
Spec §17 day 2, §22 row 2; `infra/terraform/README.md`; `infra/terraform/staging/*`.

**PRECONDITIONS** (STOP if any is false)
- AWS account exists with root MFA, an SSO administrator and budget alerts (founder confirms).
- Domains chosen and hosted in Route 53 or delegated.
- State bucket name decided.
- User has authorised applying infrastructure in this session.

**INSPECTION FIRST**
`aws sts get-caller-identity` via SSO (never root); confirm region `ap-south-1`; read the variables file the founder supplied.

**TASKS**
1. Create the state bucket (versioning, encryption, public access blocked).
2. `terraform init` with backend values.
3. `terraform plan`; show the plan summary to the user; wait for an explicit yes.
4. `terraform apply`.
5. Verify: SSM session opens; port 22 closed in the security group; instance metadata requires tokens; RDS `PubliclyAccessible = false` and reachable only from the box with TLS; the box reads its secrets; the box pulls from ECR.

**IMPLEMENTATION RULES**
SSO credentials only; state never stored in the repository.

**DESIGN RULES**
Not applicable.

**SECURITY REQUIREMENTS**
No root credentials; no temporary port 22; no public RDS.

**TESTING REQUIREMENTS**
Named manual checks "P1-INF-01 SSM", "P1-INF-02 no SSH", "P1-INF-03 IMDSv2", "P1-INF-04 private RDS", "P1-INF-05 secrets and ECR".

**DOCUMENTATION REQUIREMENTS**
Outputs (no secrets) in `docs/phase-01-implementation.md`; update D-P1-24.

**ACCEPTANCE CRITERIA**
Apply clean; all five checks pass.

**DEFINITION OF DONE**
Evidence recorded; state in the remote backend.

**DO NOT DO**
Apply production; open SSH; use root credentials.

**OUTPUT REPORT**
Plan summary; apply result; check results.

---

### P1-PROMPT-12: Staging bring-up (P1.8)

**ROLE**
DevOps engineer.

**CONTEXT**
Staging infrastructure EXISTS (P1.7b). Workflows are authored (P1.9a). The API refuses `SMS_PROVIDER=dev_log` outside local and test; the MSG91 DLT template does not exist yet (D-P3-02, D-P3-18), so staging OTP sending stays BLOCKED.

**OBJECTIVE**
Bring staging to a running, migrated, TLS-served state with a founder super admin.

**SOURCE MATERIAL**
Spec §17 days 2 and 5; `apps/api/src/config/env.ts`; `apps/worker/src/env.ts`; `apps/web` env usage; `docs/deploy.md`.

**PRECONDITIONS**
P1.7b passed; repository variables for the staging role, instance and URLs set; user authorises the first deploy.

**INSPECTION FIRST**
Every required environment key per service; Secrets Manager entry names from Terraform outputs.

**TASKS**
1. Populate Secrets Manager with every required key, generating secret values with a CSPRNG and never printing them (for example `OTP_HMAC_KEY`, `STAFF_SECRET_KEY` 32 bytes base64, `STAFF_SECRET_KEY_VERSION`, `ADMIN_ORIGINS`, Sentry DSNs, database URL from the RDS-managed secret).
2. Set `SMS_PROVIDER` to `msg91` only when DLT templates exist; until then record staging OTP as BLOCKED and do not substitute `dev_log`.
3. Run the deploy workflow by `workflow_dispatch`.
4. Run migrations and seeds through the deploy path.
5. Run `staff:bootstrap` for the founder's email through SSM; deliver the setup link privately.
6. Confirm Caddy obtained certificates for the public and admin hosts.

**IMPLEMENTATION RULES**
Configuration only through Secrets Manager and repository variables.

**DESIGN RULES**
Not applicable.

**SECURITY REQUIREMENTS**
Secrets only in Secrets Manager; setup link shared out of band; no fake member data.

**TESTING REQUIREMENTS**
`/api/v1/health/ready` answers `ready`; TLS and HSTS on both hosts; cross-host 404 holds; named manual check "P1-STG-01".

**DOCUMENTATION REQUIREMENTS**
Staging URLs and check results in `docs/phase-01-implementation.md`; blockers listed.

**ACCEPTANCE CRITERIA**
Both web hosts serve over TLS; API ready; founder can complete setup on the admin host.

**DEFINITION OF DONE**
Evidence recorded.

**DO NOT DO**
Set `SMS_PROVIDER=dev_log` on staging; seed fake member data; print secrets.

**OUTPUT REPORT**
URLs; check results; outstanding blockers.

---

### P1-PROMPT-13: Live deploy and rollback proof (P1.9b)

**ROLE**
DevOps engineer.

**CONTEXT**
Staging runs (P1.8). The P1 definition of done requires that a merge deploys API and web to staging. The deploy workflow claims automatic rollback on a failed health check; this prompt proves it.

**OBJECTIVE**
Prove merge-to-deploy and automatic rollback on staging.

**SOURCE MATERIAL**
Spec §2 (P1 definition of done); `.github/workflows/deploy-staging.yml`; `docs/deploy.md`.

**PRECONDITIONS**
P1.8 passed; user authorises one deliberately failing staging deploy.

**INSPECTION FIRST**
The rollback logic in the SSM script; where the previous `RELEASE` is stored on the box; the health-check timeout.

**TASKS**
1. Merge a no-op documentation change to `main`; watch `ci` then `deploy-staging` succeed; record timings and the new `RELEASE`.
2. Agree with the user on a staging-only failure trigger (for example an env flag that makes the api health check fail), deploy it, confirm the workflow restores the previous `RELEASE` and fails the job.
3. Remove the failure trigger and deploy again; confirm health.

**IMPLEMENTATION RULES**
The failure trigger lives only in staging configuration and is removed in task 3.

**DESIGN RULES**
Not applicable.

**SECURITY REQUIREMENTS**
No credentials or env values printed in logs; production untouched.

**TESTING REQUIREMENTS**
Named manual checks "P1-CD-01 deploy" and "P1-CD-02 rollback", each with a run URL.

**DOCUMENTATION REQUIREMENTS**
Run URLs and timings in `docs/phase-01-implementation.md`; rollback section of `docs/deploy.md` confirmed or corrected.

**ACCEPTANCE CRITERIA**
A merge deploys staging end to end; a failing release is rolled back automatically; staging healthy afterwards.

**DEFINITION OF DONE**
Both runs evidenced; failure trigger removed.

**DO NOT DO**
Leave the failure trigger in place; test rollback on production.

**OUTPUT REPORT**
Run URLs; timings; rollback evidence.

---

### P1-PROMPT-14: EAS development builds on devices (P1.10)

**ROLE**
Mobile build engineer.

**CONTEXT**
`apps/mobile/eas.json` EXISTS with profiles `development`, `development-simulator`, `preview`, `production`; values come from EAS environment variables. Spec §17 day 4 allows an iOS simulator until Apple enrolment completes. The user tests on their own Android phone.

**OBJECTIVE**
Install EAS development builds on a physical Android phone and on iOS, and show they talk to staging.

**SOURCE MATERIAL**
Spec §17 day 4, §12.3; `apps/mobile/{eas.json,app.config.ts}`; `apps/mobile/.maestro/smoke.yaml`; `docs/reuse-decisions.md`.

**PRECONDITIONS** (STOP and report any that are false)
- EAS account and project exist; the founder ran `eas init` or supplied the project id.
- A physical Android phone is available.
- iOS device builds: Apple Developer enrolment complete; otherwise use `development-simulator`.
- Staging live (P1.8) for the final check; otherwise verify against a reachable local API and mark the staging check pending.

**INSPECTION FIRST**
`eas.json` profiles and environments; `app.config.ts` bundle ids and `EXPO_PUBLIC_*` usage; `scripts/make-app-icons.py` output in `apps/mobile/assets`.

**TASKS**
1. Set EAS environment variables for the `development` environment (`EXPO_PUBLIC_API_BASE_URL` pointing at staging, Sentry DSN). Nothing in files.
2. `eas build --profile development --platform android`; install on the user's phone.
3. `eas build --profile development --platform ios`, or `development-simulator` when enrolment is incomplete.
4. Confirm the signed-out Account tab shows staging server time; turn staging maintenance on and confirm A-23 shows, then turn it off.
5. Add `.github/workflows/eas-build.yml` with a manual trigger using an `EXPO_TOKEN` repository secret that the founder adds.
6. Run `apps/mobile/.maestro/smoke.yaml` against the Android build if Maestro is installed; otherwise run it as a named manual check.

**IMPLEMENTATION RULES**
EAS-managed credentials only.

**DESIGN RULES**
Splash and icon come from `TATVA-DESIGN/02-ASSETS/brand` through `scripts/make-app-icons.py`. Report store-quality issues against D-P2-04 (no vector logo); do not redraw.

**SECURITY REQUIREMENTS**
No credential, keystore or provisioning file committed; `EXPO_TOKEN` only as a repository secret.

**TESTING REQUIREMENTS**
Maestro smoke on Android or named manual check "P1-EAS-01"; named manual check "P1-EAS-02 iOS".

**DOCUMENTATION REQUIREMENTS**
Build URLs and device evidence in `docs/phase-01-implementation.md`; iOS blocker recorded if any.

**ACCEPTANCE CRITERIA**
An installed Android development build reads staging; the iOS result is reported truthfully (device, simulator, or blocked with reason).

**DEFINITION OF DONE**
Gate P1-D evidence recorded.

**DO NOT DO**
Change bundle ids (D-P1-21 REVIEW); submit to stores; use Expo Go instead of a development build.

**OUTPUT REPORT**
Build URLs; device screenshots; remaining blockers.

---

### P1-PROMPT-15: Production apply and restore rehearsal (P1.11b)

**ROLE**
Cloud engineer working with the founder.

**CONTEXT**
Production Terraform is validated (P1.11a). Spec §23 step 3 schedules production infrastructure for week 3 with a restore rehearsal; step 4 allows only `noindex` holding pages on production until launch.

**OBJECTIVE**
Create production infrastructure and prove recovery within the 4-hour RTO.

**SOURCE MATERIAL**
Spec §23 steps 3 and 4; spec §21 (restore in weeks 3 and 10); `infra/terraform/production/*`; `infra/terraform/README.md`.

**PRECONDITIONS** (STOP if any is false)
- Week 3 reached or the founder brings it forward.
- P1.9b passed.
- User authorises applying production in this session.
- Alarm subscriber decided.

**INSPECTION FIRST**
Production variables; state backend for production; RDS backup settings in the plan.

**TASKS**
1. `terraform init`, `plan`; show the plan summary; wait for an explicit yes; `apply`.
2. Restore rehearsal: start a point-in-time restore of production RDS into a temporary instance; time it from start to a successful `SELECT count(*) FROM schema_migrations` (or the runner's migrations table); delete the temporary instance afterwards.
3. Trigger one alarm (for example a test metric) and confirm the subscriber receives it.

**IMPLEMENTATION RULES**
SSO credentials only; production state separate from staging.

**DESIGN RULES**
Not applicable.

**SECURITY REQUIREMENTS**
The temporary restored instance is private, encrypted and deleted after the test.

**TESTING REQUIREMENTS**
Named manual checks "P1-PRD-01 apply", "P1-PRD-02 restore timed", "P1-PRD-03 alarm delivery".

**DOCUMENTATION REQUIREMENTS**
Restore timing and alarm evidence in `docs/phase-01-implementation.md`; runbook notes in `infra/terraform/README.md`.

**ACCEPTANCE CRITERIA**
Production applied; restore completed within 4 hours with the time recorded; alarm delivered.

**DEFINITION OF DONE**
Gate P1-E evidence recorded; temporary instance deleted.

**DO NOT DO**
Promote application builds beyond holding pages; leave the restored instance running; share roles with staging.

**OUTPUT REPORT**
Apply summary; restore timeline; alarm proof.

---

### P1-PROMPT-16: Phase 1 exit verification (P1.12)

**ROLE**
Technical lead closing a phase.

**CONTEXT**
All P1 sub-phases have run. Gate E may trail to week 3 per spec §23 and must be recorded as such.

**OBJECTIVE**
Confirm every P1 objective with evidence and close the phase record.

**SOURCE MATERIAL**
This playbook (sections 6, 14, 17); spec §2 P1 row; `docs/phase-01-implementation.md`; `docs/decision-log.md`.

**PRECONDITIONS**
Gates P1-A to P1-D passed; Gate P1-E passed or scheduled.

**INSPECTION FIRST**
Evidence recorded by every previous prompt; current CI status; staging health; EAS build list.

**TASKS**
1. Re-run each gate check (fresh pipeline, staging health, a no-op deploy, app reading staging).
2. Update `docs/phase-01-implementation.md`: every row EXISTS or a founder-signed BLOCKED.
3. Close D-P1-24 in `docs/decision-log.md`; add rows for any decisions made during P1 execution.
4. Write the final report in the format PHASE, COMPLETED, FILES, BACKEND, DATABASE, FRONTEND, TESTS, BUILD, VISUAL QA, KNOWN ISSUES, DEFERRED, NEXT TASK.

**IMPLEMENTATION RULES**
Documentation and verification only.

**DESIGN RULES**
Not applicable.

**SECURITY REQUIREMENTS**
Evidence contains no secrets, tokens or personal data.

**TESTING REQUIREMENTS**
Full pipeline; named manual checks re-run from Gates C and D.

**DOCUMENTATION REQUIREMENTS**
`docs/phase-01-implementation.md` final; decision log updated.

**ACCEPTANCE CRITERIA**
Every objective in section 6 is true with evidence, or is a founder-signed exception.

**DEFINITION OF DONE**
Gate P1-F passed; final report delivered.

**DO NOT DO**
Mark anything complete without evidence; start P4 work.

**OUTPUT REPORT**
The final report in the stated format.

---

## 16. Master orchestrator prompt

> You are the lead engineer finishing **P1 Foundation** for Tatva. Authority: `TATVA_DEVELOPMENT_SPECIFICATION_v1.1.md` §2 P1 row. Repository: `/Volumes/Crucial/Tatva/tatva-platform`. Playbook: `docs/phase-01-playbook.md`. Follow the Shared rules.
>
> Loop:
> 1. **Inspect state**: read `docs/phase-01-implementation.md`, `docs/decision-log.md`, `git log -20`, the latest CI runs, `infra/`, `.github/workflows/`. Classify each sub-phase P1.0 to P1.12 as EXISTS, PARTIALLY EXISTS, MISSING, BLOCKED or UNKNOWN, with evidence.
> 2. **Pick exactly one sub-phase**: the first in this order whose preconditions are true and which is not done: P1.0 → P1.1 → P1.2 → P1.3 → P1.4 → P1.5 → [Gate A] → P1.6 → P1.7a → P1.9a → P1.11a → [Gate B] → P1.7b → P1.8 → P1.9b → [Gate C] → P1.10 → [Gate D] → P1.11b → [Gate E] → P1.12 → [Gate F]. If its preconditions are false, report the blocker and pick the next sub-phase that does not depend on it. If nothing is executable, stop and list what the founder must do.
> 3. **Execute only that sub-phase** with its prompt (P1-PROMPT-01 to 16).
> 4. **Run its tests** and the full pipeline (`pnpm turbo run build lint typecheck test`, format check, token lint, OpenAPI drift, web e2e when web changed).
> 5. **Verify each acceptance criterion** with evidence. Nothing is done without evidence.
> 6. **Update the documents** the prompt names; add decision-log rows for decisions.
> 7. **Report**: status table, evidence, files, blockers, decisions.
> 8. **Stop at every gate**: present the gate checks and wait for the user's go-ahead before the next group. AWS, EAS, stores, DNS, branch protection and production each need an explicit yes in this session.
>
> Never run several sub-phases in one uncontrolled pass. Never invent paths, domains, account ids or architecture. Use change control for any deviation.

## 17. Completion checklist

Planning (true for every prompt in this file):

- [x] Requirement understood
- [x] Source documents checked
- [x] Existing implementation checked
- [x] Design checked
- [x] Reuse opportunities checked
- [x] Dependencies mapped
- [x] Implementation prompt prepared
- [x] Testing, security, acceptance and documentation requirements defined
- [x] Gate defined

Technical:

- [ ] Fresh clone: install, build, lint, typecheck, test, format, token lint, OpenAPI drift, web e2e green
- [ ] CI green on GitHub; planted secret caught; sensitive paths ignored; `main` protection state known
- [ ] Every API convention proven by a test; unguarded route fails CI; edited migration refused
- [ ] Worker schedulers registered; graceful stop
- [ ] Web host routing, CSP, frame deny, noindex, cross-host behaviour on both hosts
- [ ] App tests green; Android development build on the user's phone; iOS status recorded
- [ ] arm64 images build in CI; api container healthy; migration path decided
- [ ] Terraform staging and production `fmt` and `validate` green; no NAT, no SSH, IMDSv2, private RDS with PITR and forced TLS, encrypted buckets, CloudTrail, OIDC deploy role
- [ ] Staging applied; SSM works; secrets only in Secrets Manager
- [ ] Merge deploys staging; rollback proven; TLS and HSTS on both hosts
- [ ] EAS development builds installed on Android and iOS (or simulator, recorded); app reads staging
- [ ] Production applied in week 3; timed PITR restore within 4 h; alarms deliver
- [ ] `docs/phase-01-implementation.md` truthful; D-P1-24 closed

## 18. Phase 2 handoff

P2 (design system) is already built (`121c293`, `docs/phase-02-implementation.md`). What P1 still owes later phases: a deployed worker for the P3 notification core (P1.9b); S3 buckets and CloudFront for P5 media (P1.7); staging for the vertical slice and device QA; EAS development builds for native modules (SecureStore now, notifications and image picker later); production infrastructure and the restore rehearsal for P17.

## 19. Open questions

| # | Question | Owner | Blocks |
|---|---|---|---|
| 1 | AWS account owner; root MFA, SSO, budgets done? | Founder | P1.7b onward |
| 2 | Domains and hostnames (public, admin, api, media) for staging and production | Founder | P1.7b, P1.8, D-P1-15 |
| 3 | Terraform state locking: S3 native lockfile or DynamoDB (recommendation: S3 `use_lockfile`, no extra table) | CTO | P1.7a |
| 4 | Keep the repository under `nayanvjha` or move it to a GitHub organisation (spec §25.2 expects an organisation); affects the OIDC trust string | Founder | P1.7a, P1.9a |
| 5 | EAS account and project owner; Apple and Google enrolment status | Founder | P1.10 |
| 6 | Upgrade to Xcode 26 locally or build iOS on EAS only | Founder | P1.5, P1.10 |
| 7 | Stop staging nights and weekends (solo plan §14); scheduler or manual | Founder | P1.7a |
| 8 | Alarm destination (email or phone) | Founder | P1.7a, P1.11 |

## 20. Start here order

1. Now (agent): P1-PROMPT-01 → 02 → 03 → 04 → 05 → 06 → Gate P1-A.
2. Now (founder, in parallel): answer the open questions; start AWS hardening, domains, EAS project, Apple and Google enrolment; push `tatva-app`.
3. After Gate A (agent): P1-PROMPT-07 and 08 (any order) → 09 → 10 → Gate P1-B.
4. When AWS and domains exist: P1-PROMPT-11 → 12 → 13 → Gate P1-C.
5. When the EAS project exists: P1-PROMPT-14 → Gate P1-D (the Android part can run before step 4 against a local API).
6. Week 3: P1-PROMPT-15 → Gate P1-E.
7. Finally: P1-PROMPT-16 → Gate P1-F.
