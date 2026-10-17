# Phase 7 (P7 Verification): implementation record

Plan: `TATVA-DOCS/17-BUILD-ROADMAP/phases/P7-PLAN.md` (17 Oct 2026, written in phase 2.0; it wins over `02-MASTER-ROADMAP.md` "## P7 Verification" where they disagree) and the frame list `phases/.p7-design-frames.txt` (268 frames). Build prompts: `phases/PART-2-PROMPTS.md`, phases 2.0 to 2.8. Specification: SRS §14 (VERIFY-001 to VERIFY-028), `07-TATVA-MVP-DATABASE.md` §3.7, `08-TATVA-MVP-API.md` §2.9 and §4.4, `10-TATVA-MVP-SECURITY.md` §7.4, `11` NTF-07 to NTF-13, `13` §2.3. Status key as in the P1 record.

## Scope

Manual verification end to end:

- **Professional:** submits verification documents and two references (P-06), sees where the case stands (P-11), and has a real Home (P-10) with verification banners.
- **Staff:** decide each case in the console: the queue (ADM-03) and the case workspace (ADM-24) with a private document viewer, an audited ID number reveal, reference outcomes, the COA check for architects, and approve, needs more and reject.
- **Result:** only verified professionals become public. P8 discovery builds on that rule.

| Part 2 phase | What | Status |
|---|---|---|
| 2.0 | Detailed plan and design extraction (no code) | IMPLEMENTED (`P7-PLAN.md`, `.p7-design-frames.txt`) |
| 2.1 | Data, settings, field encryption, contracts (T01 to T06) | IMPLEMENTED (this record) |
| 2.2 | Professional API and dashboard API (T07 to T12) | IMPLEMENTED (this record) |
| 2.3 | Admin API, CLI and effects across the product (T13 to T25) | IMPLEMENTED (this record) |
| 2.4 | Kit additions, native and web (T26, T27) | IMPLEMENTED (this record) |
| 2.5 | Screens P-06 and P-11, onboarding order, header chip (T28 to T30) | IMPLEMENTED (this record) |
| 2.6 | Screen P-10 professional home (T31) | IMPLEMENTED (this record) |
| 2.7 | Console ADM-03 and ADM-24 (T32, T33) | IMPLEMENTED (this record) |
| 2.8 | End to end on staging and the phone, records (T34 to T37) | IMPLEMENTED (this record); phone test by the founder pending |

## Phase 2.1 (17 October 2026): data, settings, field encryption, contracts

| Item | Status | Where |
|---|---|---|
| T01 Decision rows D-P7-01 to D-P7-43 as the plan numbered them, plus D-P7-44 to D-P7-54 made in this phase; open founder and counsel decisions marked REVIEW | IMPLEMENTED | `docs/decision-log.md` |
| T02 Migration 0008 (batch M5): enums `verification_case_kind`, `verification_case_status`, `verification_doc_status`, `verification_reason_code` (the ten 07 codes), `verification_event_kind`, `coa_check_result`; tables `verification_cases`, `verification_documents`, `verification_events`; `professionals` revocation columns with `professionals_vsuspension_ck`; one open case per professional (`verification_open_uq`); every CHECK from the plan plus D-P7-49; `updated_at` triggers; grants (events append-only for `tatva_app` and `tatva_admin`, delete for `tatva_worker` only) | IMPLEMENTED | `packages/db/migrations/0008_verification.sql` (D-P7-01, D-P7-49) |
| Drizzle mirror: six enums, three tables, `VerificationReferenceItem`, three `professionals` columns, `M5_VERIFICATION_TABLES` in `ALL_TABLES` | IMPLEMENTED | `packages/db/src/schema.ts` |
| T03 Seed `005_p7_settings.sql`: `verification.requirements` version `fd1-default-1` (slots, SRS doc codes, two photos per document, two references, first project with three attached photos); replaces only a `placeholder-1` value; `verification.sla_hours` stays 24 from seed 001 | IMPLEMENTED | `packages/db/seeds/005_p7_settings.sql` (D-P7-05, D-P7-08, D-P7-45) |
| Settings read path: `SETTING.verificationRequirements` reads either shape (FD-1 or the old placeholder), `SETTING.verificationSlaHours`; `requirementsStandard()` turns either into one slots shape; `slotRequiredFor()` (business proof only with a business name); `p01Requirements()` keeps the P-01 answer in the shape the app reads | IMPLEMENTED | `apps/api/src/modules/settings/keys.ts`, `apps/api/src/modules/verification/requirements.ts`, `professionals/requirements.controller.ts` (D-P7-08, D-P7-47) |
| T04 Field encryption: `SecretBox` takes optional additional data and refuses short input; `SecretKeyring` (current key plus earlier keys by version); `FieldCrypto` seals and opens values bound to their field, base64 text for JSON, and a blind index (HMAC-SHA256 under the separate key, scoped by document type, normalised); provider `FIELD_CRYPTO` in `InfraModule` | IMPLEMENTED | `apps/api/src/common/{secret-box,field-crypto}.ts`, `apps/api/src/infra/infra.module.ts` (D-P7-02, D-P7-48) |
| Environment: `VERIFICATION_ENC_KEY`, `VERIFICATION_ENC_KEY_VERSION`, `VERIFICATION_ENC_KEY_PREVIOUS`, `VERIFICATION_HMAC_KEY`; required in staging and production, a pair everywhere, distinct, earlier keys with distinct versions, an empty value counts as unset; errors name the variable, never the value. `.env.example`, `docs/deploy.md` api row; the local `apps/api/.env` got generated keys (gitignored, never printed); the test harness generates random keys per run | IMPLEMENTED | `apps/api/src/config/env.ts`, `test/harness.ts` |
| T05 Contracts `verification.ts`: every route 1 to 12 and dashboard request and response from P7-PLAN §5, settings schemas, ID number helpers (`normaliseIdNumber`, `looksLikeAadhaar`, `checkIdNumber`, `idNumberLast4`), error details for 409 and 422; server events `verification_submitted`, `verification_decided`, `professional_verified` with `SERVER_EVENT_ACTOR` and `SERVER_EVENTS_NEVER_FORWARDED`; version 0.16.0 and changelog | IMPLEMENTED | `packages/contracts/src/{verification,events,index}.ts`, `CHANGELOG.md` (D-P7-03, D-P7-04, D-P7-44, D-P7-46) |
| OpenAPI: five owner and seven staff operations, `staffSession` cookie scheme; document regenerated | IMPLEMENTED | `packages/contracts/src/openapi/{verification,document}.ts`, `openapi/tatva-api.generated.json` |
| T06 State machine: `caseTransition()` for both kinds (submit, resubmit, three decisions, withdraw), `professionalTransition()` for revoke and reinstate, `refusalCode()` per realm | IMPLEMENTED | `apps/api/src/modules/verification/state.ts` |
| Rules: `evaluateSubmission()` (documents against the standard, missing slots, references and first project together, COA number), `decisionBlockers()` (D-P7-11), reason code and level, reference replacement and erasure helpers | IMPLEMENTED | `apps/api/src/modules/verification/rules.ts` (D-P7-11, D-P7-53) |
| Verified-only public rule: `professionalPublic()` and `professionalPublicSql()` beside `ownerPublicReason()` and `ownerPublicSql()` | IMPLEMENTED | `apps/api/src/modules/portfolio/rules.ts`, `packages/db/src/visibility.ts` (D-P7-18, D-P7-51) |
| `ServerEventsService` refuses staff and system events until 2.3 adds their actors | IMPLEMENTED | `apps/api/src/common/analytics/server-events.service.ts` (D-P7-52) |
| Audit redaction: the verification field names are personal fields, and objects inside lists are redacted too (they were passed through before) | IMPLEMENTED | `apps/api/src/common/audit/redact.ts` (SEC-11, D-P7-54) |

### Tests added in 2.1

| Layer | Tests | Where |
|---|---|---|
| Database | Version 0008 applied once; table list (drift over `ALL_TABLES`) and Drizzle columns; FD-1 seed values; seed upgrades a placeholder and leaves a later version alone; constraint test: references shape (array of at most 5, live items sealed with last 4 and version, erased items hold no contact data, outcome values, relation and note lengths), one open case of either kind (MIG-04), decided and sent-back cases name who and when, reason codes, note length, COA all or nothing, SLA after submit, re-review needs an object of changes, one document per slot, sealed number with index, last 4 and version together (and erased together), index length, slot format, two different photos, document decision and reason, purged file sets the photo null, events reason format, grants (events append-only for app and admin), cascade to documents, history kept without the case, professional cannot be hard-deleted; revocation columns together and only while suspended | `packages/db/src/migrator.test.ts` |
| Field crypto | 8: round trip and fresh nonce, base64 text for JSON, wrong key, tampered value, another field, unknown version, short input; rotation (old values open, new values use the new version, index unchanged, distinct versions); blind index stable across case and spacing, scoped by document type; separate HMAC key; built from the environment with earlier keys and fails closed without keys; errors name no value | `apps/api/src/common/field-crypto.test.ts` |
| Environment | 2 new: keys required when deployed, pair rule, empty is unset, 32 bytes, must differ; earlier keys parsed by version, version clash, bad entry named without its value, earlier keys need the current key. Existing deployed fixtures carry fixed test keys | `apps/api/src/config/env.test.ts` |
| State machine (UT-03) | 5: all 432 combinations of kind, case status, professional status and event (exactly the documented ones allowed), decided cases immutable, no second open case, refusal codes, revoke and reinstate | `apps/api/src/modules/verification/state.test.ts` |
| Rules | 13: FD-1 and placeholder standards, P-01 answer from either, complete submission with a draft first project, business proof only with a business name, every missing item together, document problems, COA number; verify, re-review, request more, reject rules, erasure and replacement | `apps/api/src/modules/verification/rules.test.ts` |
| Parity (TypeScript and SQL) | Owners now cover all six verification statuses (54); new profile test over 58 profiles including a tombstoned profile, an erased account and an unconsented account: only the two verified, active, not deleted owners are public | `apps/api/test/portfolio-visibility.test.ts` |
| Settings | Every key parses as seeded (now 11 cases); the FD-1 standard and the 24-hour clock | `apps/api/test/settings-keys.test.ts` |
| Server events | 2 new: the submit event with the case as entity; staff and system events refused | `apps/api/src/common/analytics/server-events.test.ts` |
| Contracts | 20 new: ID number rules (normalise, last 4, Aadhaar refusal first, three formats, rule per type), submit and resubmit refusals by name, phone and name rules, P-11 view refuses a number, a phone or a staff name, reveal shapes, dashboard counts, status values in step with the self view, queue defaults, decision and document rules, reason codes, error codes in the catalogue, both settings shapes, the three server events (entity, actor, never forwarded, no free text), OpenAPI operations with their security. Path list and portfolio event tests updated | `packages/contracts/src/verification.test.ts`, `contracts.test.ts`, `portfolio.test.ts` |
| Audit redaction | 2 new: verification values redacted inside nested objects and lists; null stays null | `apps/api/src/common/audit/redact.test.ts` |
| P-01 route | Expectation updated: business proof `required: false` (D-P7-47) | `apps/api/test/professionals.e2e.test.ts` |

`pnpm check`: format and lint and typecheck green; tests green: API 254 in 32 files, mobile 541, web 99, worker 29, db 23, contracts 38, core 7, storage 5, tokens 4. The machine was under heavy unrelated load (load average about 18): in the fully parallel run two mobile Jest suites P6 owns (`portfolio-screens`, `portfolio-editor`) timed out, as the P6 record also saw; they pass alone and in a run with `--concurrency=1`. In that serial run one API test (`admin-files.e2e` approve, a staff sign-in answering 401) failed once and passed on two reruns of the file and a rerun of the whole API suite. Nothing in 2.1 touches either area.

### Where the plan and the code differ

- The plan's setting had `coa_required_for_category_slugs: ["architect"]`; the seeded category slug is `architects` and the taxonomy already carries `requires_registration = 'coa'`, so the setting holds no COA list (D-P7-45).
- The plan named route 1's response `VerificationRequirements`; that name is the P-01 contract, so route 1 answers `VerificationRequirementsDetail` (D-P7-44).
- `vdocs_case_idx` is not created: the unique `(case_id, slot)` index already serves lookups by case (D-P7-49).
- RLS policies `vcases_owner` and `vdocs_owner` are not created: no earlier migration uses row-level security (D-P1-07); services check owners.
- The plan's "phone" duplicate kind is kept in `AdminVerificationCase.possible_duplicates[].matched_on` for completeness, but phone is unique on `users`, so 2.3 will only ever report `gstin` and `id_number` (D-P7-12).
- The P-01 answer changes in one value: business proof is `required: false` under FD-1 (D-P7-47). The app ignores `required`, so P-01 looks the same.
- `ownerPublicSql` lets a verified professional whose account is erased (`users.status = 'deleted'`) through; erasure tombstones the profile, so nothing was exposed, and the new profile rule closes it (D-P7-51).

### Decisions

D-P7-01 to D-P7-43 as P7-PLAN numbered them; D-P7-44 to D-P7-54 are this phase's own. REVIEW for the founder: D-P7-02, 03, 04, 05, 06, 13, 14, 19, 20, 21, 22, 25, 29, 30, 31, 36, 38, 46, 53.

## For phase 2.2

- **Requirements:** read `SETTING.verificationRequirements` and pass it through `requirementsStandard()`; never read the raw setting shape. Route 1 resolves `required_for_me` with `slotRequiredFor()` and the `coa` block from the professional's held categories (`categories.requires_registration = 'coa'`) and `professionals.coa_registration_no`.
- **Submit:** validate the body with `SubmitVerification` (the Aadhaar refusal, ID formats, the same phone twice, a slot twice and the same file twice are already contract rules with named messages); then `evaluateSubmission()` for the standard (`problems` answer 400 `VALIDATION_FAILED` with the rule; `missing` answers 422 `MISSING_DOCUMENTS` with `MissingDocumentsDetails`; `coaMissing` answers 422 `COA_REQUIRED`). The own-number check needs the session's phone. First project: `firstProjectState()` plus the count of photos attached to that project (any stage except removed and blocked is the plan's "attached"; decide and record which stages count).
- **State:** lock the professional row, read the latest case of either kind, and ask `caseTransition()`; on null answer `refusalCode()`. `verification_open_uq` is the backstop for a race: map its unique violation to 409 `VERIFICATION_OPEN`.
- **Crypto:** inject `FIELD_CRYPTO` (`FieldCrypto`). Columns: `id_number_enc` from `seal('vdoc.id_number', value)`, `enc_key_version` from its version, `id_number_hmac` from `blindIndex(docType, value)`, `id_number_last4` from `idNumberLast4(value)` (contracts). References: `sealToText('vref.name', …)` and `sealToText('vref.phone', …)` into `references_data` items with `phone_last4` and `enc_key_version`. When `configured` is false (local without keys) answer 503 `SERVICE_UNAVAILABLE`; the harness always has keys.
- **Never log or return** a number or a phone; audit `before` and `after` should list document types only. As a backstop, `redactForAudit` now also redacts the verification field names (`id_number_enc`, `id_number_hmac`, `id_number_last4`, `name_enc`, `phone_enc`, `phone_last4`, `relation`, `decision_note`, `outcome_note`, `proposed_changes`) and recurses into lists.
- **Events:** `verification_submitted` through `ServerEventsService.write` (user actor works now). Do not write `verification_decided` or `professional_verified` before 2.3 adds staff and system actors: the service throws for them on purpose (D-P7-52).
- **J-08 enqueue on submit:** the job id is `j08-<caseId>-<sla_due_at epoch>`; `sla_due_at` is `submitted_at + verification.sla_hours`. The worker consumer is 2.3; if 2.2 enqueues before then, the worker's maintenance queue must ignore or accept the name (check `apps/worker/src/queues.ts` before enqueuing, as P6 did for crop render).
- **History:** write a `verification_events` row (`submitted`, `resubmitted`) in the same transaction; owner reads must not expose `staff_id`.
- **Dashboard:** `ProfessionalDashboard` in contracts; counts null unless verified (D-P7-19); `refreshMissing()` must drop the forced `verification_documents` item once a case is pending, needs more or verified (D-P7-41).
- **Route coverage:** add the five owner routes to `apps/api/test/route-coverage.test.ts` with their `@Access`.
- **Analytics actors (asked by the brief):** the plan puts staff and system actors for `ServerEventsService` in phase 2.3 (T25), so they are not built here; contracts already say which actor each event needs.
- **Staging (2.8):** the API now refuses to boot in staging without `VERIFICATION_ENC_KEY` and `VERIFICATION_HMAC_KEY`; set them on the `api` service with `--set-from-stdin` before the first deploy of this code. The worker needs neither key (D-P7-02).

## Phase 2.2 (17 October 2026): professional API and dashboard API

| Item | Status | Where |
|---|---|---|
| T07 Module `VerificationModule` (controller, service, views, shared reads), registered in `AppModule`; route 1 `GET /verification/requirements` (session, any role, active): the standard from `requirementsStandard()`, `required_for_me` per slot from `slotRequiredFor()`, the COA block from active `requires_registration = 'coa'` categories and the held categories | IMPLEMENTED | `apps/api/src/modules/verification/{verification.module,verification.controller,verification-views,verification-reads}.ts` (D-P7-65) |
| T08 Route 2 submit: Idempotency-Key; contract first (`SubmitVerification`, Aadhaar rule first), then the state machine (`caseTransition`, `refusalCode`), the photos (own `verification` file, not deleted, uploaded, not blocked, allowed type, one document each), then `evaluateSubmission()` (400 problems, too many references, own number; 422 `MISSING_DOCUMENTS` with every gap; 422 `COA_REQUIRED`); case, documents (sealed number, blind index, last 4, key version), references (sealed name and phone, last 4), `sla_due_at` from `verification.sla_hours`, professional `pending`, history `submitted`, audit `verification.submit` (types and counts only), event `verification_submitted`, completeness refresh; J-08 enqueued after commit; `verification_open_uq` violation answers 409 `VERIFICATION_OPEN`; 503 `SERVICE_UNAVAILABLE` without keys | IMPLEMENTED | `verification.service.ts` (D-P7-57, D-P7-59, D-P7-62, D-P7-63) |
| T09 Route 4 status (P-11): latest case, per-item results only once decided, reference names opened for the owner, history, revocation, last rejection, proposed change (re-review, 2.3), facts | IMPLEMENTED | `verification-views.ts` (D-P7-37, D-P7-66) |
| T10 Route 3 resubmit: only items sent back, accepted or undecided items 422 `DOCUMENT_NOT_REPLACEABLE`, every flagged item required (422 `MISSING_DOCUMENTS`), another document of the same slot allowed with its number checked, kept references not repeated; clock and `sla_alerted_at` reset, replaced photos deleted, history `resubmitted`, audit `verification.resubmit`, event with `is_resubmission: true`, new J-08; nothing waiting answers 409 `NO_OPEN_CASE`, never `VERIFICATION_OPEN` | IMPLEMENTED | `verification.service.ts` (D-P7-60, D-P7-64) |
| Duplicate flags (VERIFY-007): `possibleDuplicates(caseId)` on read, by blind index under the same document type on another professional's case and by profile GSTIN (another live profile or another account's GST certificate); kind of match only; never blocks a submit. Used by the 2.3 case route | IMPLEMENTED | `verification-views.ts` (D-P7-12, D-P7-67) |
| T11 Route 5 dashboard (P-10): banner with named items (documents and references sent back), decision date and reason code, suspension; chip with the 24-hour "Verified" window; `profile_missing_items`; counts only when verified (`profile_viewed` events, 0 until P8; enquiries 0 until P9); open deletion request; onboarding done | IMPLEMENTED | `verification-views.ts` (D-P7-19, D-P7-56, D-P7-61) |
| `refreshMissing()` drops `verification_documents` once a case is pending, needs more or verified, or the professional is verified or suspended; `GET /professionals/me` `verification.checked_doc_types` now from verified cases | IMPLEMENTED | `professionals.service.ts`, `verification-reads.ts` (D-P7-41) |
| `DELETE /files/{id}` of a photo in a verification document answers 409 `FILE_IN_USE` (`used_as: verification`) | IMPLEMENTED | `files.service.ts` (D-P7-62) |
| J-08 producer: `MAINTENANCE_QUEUE`, `VERIFICATION_SLA_JOB` (`j08-sla`), `verificationSlaJobId()` in `@tatva/storage`; `MAINTENANCE_JOBS` queue in `InfraModule`; delayed job `j08-<caseId>-<epoch>` at `sla_due_at`; the worker accepts the name and does nothing until 2.3 | IMPLEMENTED | `packages/storage/src/jobs.ts`, `apps/api/src/infra/infra.module.ts`, `apps/worker/src/{main,queues}.ts` (D-P7-15, D-P7-58) |
| T12 Access suite and route coverage (five owner routes added) | IMPLEMENTED | `apps/api/test/verification-access.e2e.test.ts`, `route-coverage.test.ts` |
| NTF-07 for ops | NOT A ROW | The rail badge count from the 2.3 queue endpoint (D-P7-14, D-P7-55) |

### Tests added in 2.2

| Layer | Tests | Where |
|---|---|---|
| API e2e (real presigned uploads to the S3 stand-in) | 20: route 1 (FD-1 resolution, business name switch, architect COA, any role, 401); submit happy path (ciphertext in the column and opened back, 32-byte index, last 4, references hold no phone in clear, status `pending`, completeness, audit with types only, analytics event, J-08 job with its delay, submitted photo cannot be deleted); replay, reused key, missing key, second case 409; race of two submits (201 and 409 `VERIFICATION_OPEN`); Aadhaar refusal stores nothing and deletes that document's photos only; every gap at once (slot, reference, first project; a held photo does not count; no project); COA required; validation rules (own number, same phone twice, too many references, number on a photo ID, GSTIN format, number missing, wrong slot, same file twice); photos (another member's, a portfolio file, unknown, never uploaded, blocked, front and back accepted); 503 without keys; duplicates by index (case and spacing ignored) and by profile GSTIN, a loner unflagged; P-11 not started, mid-review marks hidden, needs more with items, 404 without a profile, last rejection and submitting again; resubmit (accepted item refused, flagged reference missing, kept phone repeated, success with clock reset, replay, old photo deleted, history, event, audit, new J-08, then 409 `NO_OPEN_CASE`), replacement number format and Aadhaar, no case and another case's document; dashboard through not started, pending, needs more (document and reference items), verified (counts, chip window), facts and the self view; suspension and pending deletion | `apps/api/test/verification.e2e.test.ts`, kit `apps/api/test/verification.ts` |
| Access (T12) | 4: another professional (resubmit naming A's document is 409 for B, A's photo is 404, reads show B only, A untouched); homeowner 403 `ROLE_REQUIRED` on routes 2 to 5 and 200 on route 1, signed out 401 on all five; suspended and deletion pending read but cannot write (`ACCOUNT_SUSPENDED`, `DELETION_PENDING`); ops, support and super admin sessions 401 on every owner route | `apps/api/test/verification-access.e2e.test.ts` |
| Route coverage | Five owner routes in the exact surface list | `apps/api/test/route-coverage.test.ts` |
| Storage | J-08 job id without a colon, queue name | `packages/storage/src/jobs.test.ts` |

`pnpm check` green on the first fully parallel run: API 278 in 34 files, mobile 541 in 25 suites, web 99, worker 29, db 23, contracts 38, core 7, storage 6, tokens 4. No flaky failures this time (load average about 6).

### Where the plan and the code differ

- The plan's route 4 errors list 403 `ROLE_NOT_HELD`; the access guard answers 403 `ROLE_REQUIRED` for a member whose active role is not professional, as every owner route does. A member with no professional profile gets 404 `not_started`.
- The plan's owner delete of a submitted photo answered 409 `INVALID_STATE`; it is 409 `FILE_IN_USE` like covers and portfolio photos (D-P7-62).
- Staff decisions in the tests are written straight to the database by the kit (`sendBack`, `decide`); the decision route and its effects are phase 2.3.
- Duplicate by phone is not built: phones are unique on `users`, and reference phones are not compared across accounts (D-P7-12).
- NTF-60 (new primary category prompt) is omitted from the dashboard until a signal exists (D-P7-19).

### Decisions

D-P7-55 to D-P7-67. REVIEW for the founder: D-P7-56 (chip window), D-P7-59 (first project rule, with D-P7-05).

## For phase 2.3

- **Reads to reuse:** `VerificationViews` (exported by `VerificationModule`) has `standard()`, `slaHours()`, `documents(caseId)`, `heldCategories(pro)`, `possibleDuplicates(caseId)` (returns `[{ matched_on }]`, never ids), `facts(pro)` and `status(pro)`. `verification-reads.ts` has `latestCase`, `checkedDocTypes`, `verificationStillMissing`, `firstProjectPhotos` as plain functions over a runner.
- **Decision route:** lock the case `FOR UPDATE`, ask `caseTransition()` with the case kind and `decide_*`, check `decisionBlockers()` (file states from `files.scan_status` and `deleted_at`), then write in one transaction: documents final, professional status and `verified_at` (first verify only), `coa_checked_*` copied, reference erasure via the rules helpers on final outcomes (null `name_enc`, `phone_enc`, `phone_last4`, `outcome_note`; set `erased_at`), a `verification_events` row with `staff_id` and reason code, audit, NTF-10, 11 or 12, and `refreshMissing()` (a rejection puts `verification_documents` back on the list).
- **What the owner sees:** P-11 and the dashboard show per-item results only for case statuses `needs_more`, `verified`, `rejected`; documents marked `needs_more` or `rejected` and references with `needs_replacement: true` are what resubmit accepts. Set `needs_replacement` with `referenceNeedsReplacement()` when recording an outcome.
- **J-08 consumer:** the API already enqueues `j08-sla` with `{ caseId, dueAt }` (`VerificationSlaData`) on the `maintenance` queue at `sla_due_at`, job id `verificationSlaJobId(caseId, dueAt)`. Replace the worker's deferral branch in `apps/worker/src/main.ts` with the consumer: do nothing unless the case is `pending`, `sla_due_at` equals `dueAt` and `sla_alerted_at` is null. Add the 15-minute sweeper over `verification_sla_idx`. Resubmit already resets `sla_alerted_at` to null.
- **Server events:** `verification_decided` (staff) and `professional_verified` (system) still throw in `ServerEventsService` until T25 adds the actors.
- **Re-review:** submit and resubmit already handle `kind = 're_review'` through the state machine (resubmit keeps the professional `verified`); 2.3 creates re-review cases from guarded edits and fills `proposed_changes` (P-11 shows the field name from it).
- **Rail badge:** NTF-07 and NTF-09 are the queue counts (D-P7-55); nothing is written on submit.
- **Admin files:** verification photos are never moderated; a photo replaced on resubmit is marked deleted at once, so `GET /admin/files/{id}` for it answers 404 (show "Replaced" from `replaced_at`).
- **Staging (2.8):** no new variable in 2.2; the API still needs `VERIFICATION_ENC_KEY` and `VERIFICATION_HMAC_KEY` before its first deploy, and the worker image must ship with the 2.2 change so it accepts `j08-sla`.

## Phase 2.3 (17 October 2026): admin API, CLI and effects across the product

| Item | Status | Where |
|---|---|---|
| Module `AdminVerificationModule` (controller, write service, read views) registered after `VerificationModule`; every route `@Access` admin realm, `staffRoles: ['ops', 'super_admin']` (support 403 `STAFF_ROLE_REQUIRED`, D-P7-39) | IMPLEMENTED | `apps/api/src/modules/admin-verification/*` |
| T13 Route 6 `GET /admin/verifications`: status tab (pending default), `kind`, `past_24h`, `q` on display or business name, `sort` (waiting oldest first on open tabs, newest decided first on decided tabs), 50 per page; rows with waiting seconds, SLA breach, documents and scanning counts, latest replacement, duplicate flag (the shared `possibleDuplicates`), COA need, who decided; tab and rail counts `pending`, `needs_more`, `past_24h`; no audit (VERIFY-008) | IMPLEMENTED | `admin-verification-views.ts` |
| T14 Route 7 `GET /admin/verifications/{id}` with `X-Access-Reason`: audit `verification.read_private` written before the case is read; documents in slot order with file state (worst of front and back), last 4 and decision stamps; references with the name opened and the phone masked to the last 4; COA block; duplicates; previous decisions (staff and system outcomes); re-review comparison (`from`, `to`, category names); public profile preview (published projects and their visible photos); placeholder flag; deletion request; `Cache-Control: no-store` | IMPLEMENTED | same (D-P7-78) |
| T15 Route 8 reveal: one ID number or reference phone, audit `verification.reveal_id_number` or `verification.reveal_reference_phone` (ids only, never the value), `no-store`, `L-31` 30 per hour per staff member; photo ID (no number) 404; erased phone 409 `INVALID_STATE` | IMPLEMENTED | `admin-verification.service.ts`, controller (D-P7-25, D-P7-68) |
| T16 Route 9 per-document decision with `X-Action-Reason` (R): case must be `pending` (409 with who decided first otherwise); a photo still being checked 422 `FILE_NOT_READY`; blocked or deleted only "Needs a new copy"; reason code required for needs more and not accepted (422 `REASON_CODE_REQUIRED`); `other` needs a note (contract); unmasked Aadhaar path deletes the photos at once with the fixed note; audit `verification.document_decide` | IMPLEMENTED | same (D-P7-04, D-P7-34, D-P7-69, D-P7-75) |
| T17 Route 10 reference outcome (confirmed, not confirmed, unreachable; `needs_replacement` from `referenceNeedsReplacement()`; who and when; audit `verification.reference_update`); route 11 COA check (422 `ACTION_NOT_APPLICABLE` without a COA category, date not in the future, audit `professional.coa_check`) | IMPLEMENTED | same |
| T18 Route 12 decision: professional then case locked; state machine; `decisionBlockers()` (422 `COA_CHECK_REQUIRED`, 422 `DECISION_INCOMPLETE` with every rule); reason level C1 (verify, needs more) or C2 (reject) read after the body; reason code for needs more and reject; one transaction writes the case, the professional status and first `verified_at`, the COA copy, reference erasure on verify and reject (D-P7-10), the history row, audit `verification.decide` or `verification.decide_rereview`, NTF-10, 11, 12 (re-review NTF-49, 50, 11) in-app, server events, `refreshMissing()` (a rejection puts `verification_documents` back); answers `{ case, next_case_id }`; a colleague's later decision 409 `INVALID_STATE` with `DecidedFirstDetails` | IMPLEMENTED | same (D-P7-11, D-P7-43, D-P7-77, D-P7-79) |
| T19 Re-review: for a verified professional, business name, GSTIN and COA number edits (`PATCH /professionals/me`) and a new primary category or COA category (`POST /professionals/me/categories`) wait on one open `re_review` case (`proposed_changes` `{ field: { from, to } }`, history `change_submitted`, audit `verification.change_submitted`, J-08); `review_required: true`; `pending_changes` filled; the public value stays until verify applies it; a send-back reopens on the next edit | IMPLEMENTED | `modules/verification/rereview.ts`, `professionals.service.ts` (D-P7-17, D-P7-71, D-P7-72, D-P7-76) |
| T20 Verified-only rule in effect: verify makes the profile and its published projects public (`ownerPublicReason` and `projectPublicSql` agree in the e2e); revoke hides both; facts payload for H-33 stays `VerificationFacts` from `VerificationViews.facts()` (P8 serves it) | IMPLEMENTED | e2e slice in `admin-verification.e2e.test.ts` (D-P7-18) |
| T21 `GET /admin/files/{id}`: ops may open cover and portfolio images of a professional with a verification case (display size), audited as before | IMPLEMENTED | `admin-files.service.ts` (D-P7-29, D-P7-80) |
| T22 J-08: worker consumer for the delayed `j08-sla` job (acts only on the clock it was enqueued for) and the 15-minute sweeper `j08-sla-sweep`; a case raised once per clock: `sla_alerted_at`, a staff NTF-08 row for every active ops and super admin, a system audit row `verification.sla_alerted`; the API enqueue moved to `sla-job.ts` and is shared by submit, resubmit and re-review | IMPLEMENTED | `apps/worker/src/jobs/verification-sla.ts`, `main.ts`, `modules/verification/sla-job.ts` (D-P7-15, D-P7-74) |
| T23 J-10 verification step (open cases withdrawn with a history row, reference contacts erased, sealed numbers with index, last 4 and key version removed, staff notes and proposals cleared, history kept); J-15 marks completed verification photos no document uses deleted after 24 hours | IMPLEMENTED | `apps/worker/src/jobs/deletion.ts`, `media/purge-files.ts` (D-P7-07, D-P7-16, D-P7-50, D-P7-82) |
| T24 CLI `verification:cli revoke` and `reinstate` (`--professional <id or slug> --by <staff email> --reason-code <code> --reason <text>`): active ops or super admin only, revoke only a verified professional (open re-review withdrawn), reinstate only a revoked one and never by the revoker (`SELF_ACTION_NOT_ALLOWED`); revocation columns, history rows, staff-actor audit with the reason, NTF-13 and NTF-51 in-app, blast radius printed without personal data | IMPLEMENTED | `apps/api/src/cli/verification.ts`, `package.json` script (D-P7-13, D-P7-73) |
| T25 Server events with staff and system actors: `verification_decided` as staff work (`never` forwarded), `professional_verified` as a system event about the professional (first verification only) | IMPLEMENTED | `common/analytics/server-events.service.ts` (D-P7-35, D-P7-81) |
| Notification copy NTF-08, 10, 11, 12, 13, 49, 50, 51, the SRS §14.6 reason text and the revocation clauses, shared by the API, the CLI and the worker | IMPLEMENTED | `packages/core/src/verification-notifications.ts` (D-P7-70) |
| Contracts 0.17.0: `DocumentDecision.aadhaar_unmasked`, `AADHAAR_UNMASKED_NOTE`; OpenAPI regenerated | IMPLEMENTED | `packages/contracts` (D-P7-75) |
| Rail badge: the console layout reads `GET /admin/verifications` counts for ops and super admin (support is not asked) and sets the Verifications badge, warning tone when anything is past 24 hours | IMPLEMENTED | `apps/web/src/app/console/(app)/layout.tsx` (D-P7-55, D-P7-74) |

### Tests added in 2.3

| Layer | Tests | Where |
|---|---|---|
| API e2e (staff sessions with real TOTP enrolment, real presigned uploads) | 23: queue order, counts, age, SLA breach, scanning count, COA flag, search, kind, sort, past 24 h, no audit row; decided tabs with who decided and the duplicate flag; query validation, support 403, signed out and member sessions 401; case read needs the access reason, audit first with the reason, masked numbers and phones, `no-store`, 404 and support 403 with no audit; reveal of a GSTIN and a reference phone with `no-store` and value-free audit rows, photo ID 404, missing reason 400, support 403; 30 per hour limiter per staff member; document decision waits for the scan, needs the reason header and a reason code, `other` needs a note, owner sees nothing until decided, another case's document 404; unmasked Aadhaar path deletes the photos and then refuses accept; every one of the ten reason codes on a document; reference outcomes and masks, bad indexes; COA only for an architect, no future date, verify blocked until a match, COA copied on verify; verify (rules named, empty reason refused, profile and published project public in TypeScript and SQL, contacts erased, erased phone reveal 409, NTF-10, staff and system events, audit, history, colleague decided first 409 with who); needs more (reason code, nothing sent back, contacts kept, NTF-11 count, owner resubmit, verify, history); reject (note, C2 reason, NTF-12 text, back on the completeness list, submit again); next case; re-review of a business name (held, `pending_changes`, queue row, comparison, second edit, applied with NTF-49), GSTIN not approved (NTF-50) and a deferred primary category applied on verify; re-review sent back and reopened with a new clock and J-08; CLI revoke and reinstate (support refused, hidden profile and project, NTF-13, second revoke refused, self reinstate refused, reinstate by another, NTF-51, audit rows, history) and its refusals; preview images for ops only when a case exists; role rows on all seven routes (support 403, signed out 401, member 401, ops and super admin past the guard, foreign origin 403) | `apps/api/test/admin-verification.e2e.test.ts` |
| Route coverage | Seven staff routes in the exact surface list | `apps/api/test/route-coverage.test.ts` |
| Server events | 3 new: staff decision never forwarded with `staff_id`; system event with the subject; wrong actor refused both ways (replaces the 2.1 refusal test) | `apps/api/src/common/analytics/server-events.test.ts` |
| Rules | A re-review may be sent back without a flagged item | `apps/api/src/modules/verification/rules.test.ts` |
| Worker | 6: J-08 raises once with one NTF-08 per active ops and super admin and an audit row, never twice; ignores an older clock, a case not due and a withdrawn case, sweeper catches the moved clock; raises again after a resubmit; J-10 withdraws, erases contacts and numbers, keeps history, deletes the photo; re-review proposal cleared to `{}`; J-15 marks an unused verification upload deleted and keeps document photos and fresh drafts | `apps/worker/test/verification.test.ts` |
| Contracts | The unmasked Aadhaar rule | `packages/contracts/src/verification.test.ts` |
| Core | 3: notice copy and links, reason text fallbacks, NTF-08 and dedupe keys | `packages/core/src/verification-notifications.test.ts` |
| Web Playwright | 2 (desktop and mobile projects): the Verifications rail badge for ops with the past 24 hours warning; no item for support | `apps/web/e2e/verifications.spec.ts`, stub counts in `e2e/stub-api.ts` |

`pnpm check`: format, lint and typecheck green. The fully parallel run (load average about 6) failed on the two mobile Jest suites P6 owns (`portfolio-screens`, `portfolio-editor`, timeouts), as 2.1 saw. The rerun with `pnpm turbo run lint typecheck test --concurrency=1` was green except one API test, `consent.e2e` "pages the history with a cursor" (a member's OTP verify answered 401), which passed alone and in a full rerun of the API suite; nothing in 2.3 touches sign-in or consent. During development one `verification.e2e` resubmit test also saw a member 401 once and passed on rerun. Counts: API 303 in 35 files, mobile 541 in 25 suites, web 99, worker 35, contracts 38, db 23, core 10, storage 6, tokens 4. The web app changed in the console layout (rail badge): rebuilt and Playwright run, 69 passed and 1 skipped (as before), including 2 new specs (`e2e/verifications.spec.ts`: ops see "Verifications, 3 waiting, 1 past 24 hours"; support has no item) against a stub of the counts.

### Where the plan and the code differ

- The plan's decision errors list 422 `FILE_NOT_READY` beside `DECISION_INCOMPLETE`; the decision names `files_scanning` inside `DECISION_INCOMPLETE` so one answer lists every unmet rule (D-P7-69). Per-document decisions use `FILE_NOT_READY`.
- `decisionBlockers()` from 2.1 required a flagged item for "Request more" on every case; a re-review has no items, so it is now required on initial cases only (D-P7-72).
- D-P7-55 said staff have no notification inbox: the 0004 table does take staff rows, so NTF-08 is written there for ops and super admins (D-P7-74). The console has no inbox screen; the rail badge is the visible alert.
- The plan's CLI flag `--note` is not built: the notice carries the reason code's clause and the audit row carries `--reason` (D-P7-70).
- No public profile route exists yet (P8), so "a submitted case gives public 404" is proven through the shared rule (`public`, `public_reason` and `projectPublicSql`) rather than an HTTP 404.

### Decisions

D-P7-68 to D-P7-82. REVIEW for the founder: D-P7-70 (notice copy), D-P7-73 (revoke leaves publishing alone), D-P7-76 (edits while suspended).

## For phase 2.4

- **Data the web kit renders:** `AdminVerificationList` rows carry `waiting_s`, `sla_due_at`, `sla_breached` and `replaced_at` (pending only) for the age and 24-hour indicator; `counts.past_24h` already drives the rail badge warning tone through `AdminShell` (`counts['/verifications']`, set in the console layout for ops and super admin only).
- **Viewer:** each `AdminVerificationDocument` has `file_id`, `back_file_id` and `file_state` (`scanning`, `ready`, `blocked`, `deleted`, the worst of the two photos). Open a photo with `GET /admin/files/{id}` and `X-Access-Reason` (5-minute link, verification files at the original size); a replaced or Aadhaar-deleted photo answers 404, so show "Replaced" from `replaced_at` or the deleted state. Preview images (`preview.projects[].image_file_ids`, `cover_file_id`) open the same way at display size.
- **Reveal control:** `POST /admin/verifications/{id}/reveal` with `X-Access-Reason` and `{ field: 'id_number', document_id }` or `{ field: 'reference_phone', reference_index }`; answers `{ field, target_id, value }` with `no-store`; 404 for a document without a number (the photo ID), 409 `INVALID_STATE` once erased, 429 with `Retry-After` after 30 in an hour. Never keep the value past "Hide" and never log it.
- **Decision dialogs:** item writes send `X-Action-Reason` level R; verify and request more C1; reject C2 (at least 10 characters, 400 `REASON_REQUIRED` with `min_length`). Reason codes are `VerificationReasonCode.options`; the professional-facing sentence is `VERIFICATION_REASON_TEXT` in `@tatva/core` (`other` reads the note). The Aadhaar control sends `aadhaar_unmasked: true` with `needs_more` and `document_type_not_accepted`. Errors to draw: 422 `DECISION_INCOMPLETE` `details.rules` (`documents_not_accepted`, `references_not_confirmed`, `files_scanning`, `nothing_sent_back`), 422 `COA_CHECK_REQUIRED` (answered first whenever the COA match is missing), 422 `REASON_CODE_REQUIRED`, 409 `INVALID_STATE` with `DecidedFirstDetails` (who and when) for "Colleague decided first", 422 `FILE_NOT_READY` on a document.
- **Native kit:** in-app rows NTF-10, 11, 12, 13, 49, 50, 51 deep link `/pro/verification`; `ProfessionalUpdateResult.review_required` and `ProfessionalSelf.pending_changes` (`{ field: { from, to } }`) are what P-12 shows while a change waits; P-11 `proposed_change.field` names it.
- **Flakiness seen:** none new in 2.3 beyond the record below.

## Phase 2.4 (17 October 2026): kit additions, native and web

| Item | Status | Where |
|---|---|---|
| UploadRow document form: "Checking file", "Ready to submit" with Replace and Remove, "This file could not be accepted. Take a clear photo of the document." with "Upload another", "Upload failed" with "Try again" only, a read-only `sent` line ("Sent Thu 1 Oct 2026"), file icon fallback; the photo form is unchanged | IMPLEMENTED | `apps/mobile/src/components/UploadRow.tsx` (D-P7-85) |
| DocumentSlot (x-slot): name, why line, one StatusPill (the nine pills of the row family, "Uploading 42%" with its percent), missing outline, locked row; `SlotUploadButton`; "Which document?" radio group (`DocumentKindRadios`); `DocumentPhotos` with two photos per document and "Add another photo"; `AadhaarCaption` (PENDING COUNSEL); `SlotMessage` (refused on the phone, upload expired); `CameraOffNotice` ("Camera access is off" inside the slot) | IMPLEMENTED | `components/verification/DocumentSlot.tsx`, `copy.ts` (D-P7-83) |
| IdNumberField: label and placeholder by rule (GSTIN, Trade licence number, Udyam registration number), upper case as typed, validated on blur with the contracts rules, an Aadhaar-shaped entry refused and cleared, helper with the lock, saved state "Saved. Not shown again." read-only | IMPLEMENTED | `components/verification/IdNumberField.tsx` (D-P7-04, D-P7-84) |
| ReferenceFields (x-fieldset) and `referenceProblems()`: Name, Mobile number (PhoneField with the counsel helper, D-P7-30), "How do they know your work?"; errors "Enter a 10-digit Indian mobile number.", "A reference can't be your own number.", "Give two different references."; validate on blur; missing outline; reason line for a reference sent back | IMPLEMENTED | `components/verification/ReferenceFields.tsx` (D-P7-10) |
| Status parts: `TatvaNote` (x-quote), `VerificationStatusBlock` (x-status), `VerificationItem` (x-item, plain rows too), `FactList` and `PublicFacts` (x-facts, x-public), `WeekCounts` (x-stats, "Stats appear once you are verified" before), `VerificationSection` (x-sec). Timeline (exists) covers done, current and blocked | IMPLEMENTED | `components/verification/StatusParts.tsx` |
| Header chip (x-chipbtn): the owner label in a 44 button named "Verification: {label}. Opens verification status", collapsing to the round icon at 360 and below; StatusPill gains `iconOnly` | IMPLEMENTED | `components/verification/VerificationChip.tsx`, `Display.tsx` (D-P7-21) |
| VerificationBanner and `verificationBannerCopy()`: every P-10 banner state (not started, draft, in review, needs more with "and N more", another reference, first verified with Dismiss, not approved, suspended) and the offline form; one banner per state | IMPLEMENTED | `components/verification/VerificationBanner.tsx` (D-P7-86) |
| Capture sheets: `DocumentSourceSheet` ("Add your photo ID", Take a photo, Choose from photos, the caption), `DocumentGuidanceSheet` ("Take a clear photo", outline drawing, three tips, the Aadhaar line on the photo ID only), `DocumentReviewSheet` ("Can you read everything?", Use this photo, Retake), `DocumentOutline` (react-native-svg, already a dependency) | IMPLEMENTED | `components/verification/CaptureSheets.tsx` |
| PhoneField takes `onBlur` and a placeholder | IMPLEMENTED | `components/PhoneField.tsx` |
| Native gallery: "Verification (P7)" section on `/dev/kit` | IMPLEMENTED | `components/verification/VerificationKit.tsx`, `app/dev/kit.tsx` |
| Web: DataTable already draws the sort arrow by `aria-sort` and the shell has the skip link (A11Y-37, A11Y-38); the rail badge warning tone was built in 2.3 | EXISTS | `components/ui/DataTable.tsx`, `components/admin/AdminShell.tsx` |
| Web table cells: `ProfessionalCell` (two lines, Tag), `Tag`, `AgeCell` (tabular, focusable, tooltip with "Submitted ..." or "New copy received ..."), `LatePill` ("Past 24 h"), `ageText()` (min, h, d h) | IMPLEMENTED | `apps/web/src/components/verification/Parts.tsx`, `age.ts` |
| Workspace (x-ws, three columns at 1280, two at 1024, one below), `Region`, `Fact`, `Eyebrow`, `Comparison` (x-compare), `CheckRow` (x-row with the selected edge), `RadioRow`, `Quote`, `PhotoIdRules` | IMPLEMENTED | `Parts.tsx`, `PhotoIdRules.tsx`, `verification.module.css` |
| DocumentViewer (x-view): top strip with previous, "N of M", next and the replaced Tag; canvas with zoom 50 to 400 in 25 steps, fit, rotate, drag and arrow-key pan above fit, double click toggles fit and 200, keys `+`, `-`, `r`, `[`, `]`; photo pager "Page 1 of 2"; full-size modal (Esc returns focus); recorded-view notice; facts row; messages for loading, scanning, blocked, link expired (Reload), load failure (Try again), unsupported, offline, reason asked again (Give reason), removed, nothing selected | IMPLEMENTED | `DocumentViewer.tsx` (D-P7-06, D-P7-27, D-P7-89, D-P7-93) |
| AccessReasonDialog (case, phone, number) with presets and the reference rule; RevealControl ("Show phone", "Show number", Hide; value kept only in the control; 404, 409, 429 lines) | IMPLEMENTED | `AccessReason.tsx` (D-P7-25, D-P7-26, D-P7-87, D-P7-91) |
| DocumentDecisionControl (x-ctl): Accept, Needs a new copy, Not accepted with their meanings; Reason (required) with the photo ID's "Aadhaar not masked" first and the blocked preset; the quote the professional reads; the note with a live count to 1,000; saved lines; failure banner keeping selections; scanning lock; `documentDecisionRequest()` builds the route 9 body and `X-Action-Reason` | IMPLEMENTED | `DocumentDecisionControl.tsx`, `copy.ts` (D-P7-34, D-P7-75, D-P7-90, D-P7-94) |
| ReferenceOutcomeControl: masked default, open with three outcomes and the staff note, saved lines with who and when, the "Request more" sentence, kept on a case sent back, erased, save failed, offline | IMPLEMENTED | `ReferenceOutcome.tsx` |
| CoaCheckGroup: number, "Open COA register" (new tab), Match, Not found, Name mismatch, "Checked on" (no future day), "Record check", saved line | IMPLEMENTED | `CoaCheckGroup.tsx` (D-P7-88) |
| DecisionBar and `decisionSummary()`: the live status line, the first unmet rule, Request more, Verify, Reject, saving; DecidedBar with "Back to queue" and "Next case" | IMPLEMENTED | `DecisionBar.tsx` (D-P7-11, D-P7-43, D-P7-72) |
| Decision dialogs: Verify (summary, Reason, re-review body), Request more (items with their sentences, Case reason), Reject (alertdialog, note with count, reason for the audit log at 10 characters); failure or a named rule above the title, typed text kept; Dialog gains a `notice` slot | IMPLEMENTED | `DecisionDialogs.tsx`, `components/ui/Dialog.tsx` |
| SidePanel (x-panel) for the public profile preview | IMPLEMENTED | `SidePanel.tsx` |
| Console gallery: "Verification (P7)" on `/kit` (local and test only) with every state above | IMPLEMENTED | `app/console/(app)/kit/VerificationKit.tsx` |
| `@tatva/core` as a web dependency for the shared sentences | IMPLEMENTED | `apps/web/package.json`, `next.config.ts` (D-P7-92) |
| Admin TextArea | EXISTS | `TextAreaField` in `components/ui/Field.tsx` (counts are drawn by the parts) |

### Tests added in 2.4

| Layer | Tests | Where |
|---|---|---|
| Native component tests | 39: UploadRow document form (six states, actions, 44 targets) and the photo form unchanged; DocumentSlot (name, why, pill, missing outline, every pill label, later slot names); "Which document?" radio group; two photos and "Add another photo"; camera off notice; IdNumberField (rules, Aadhaar refusal first, label by rule, upper case, blur validation, clearing, saved state); ReferenceFields (fields, counsel helper, the three phone rules, short name and relation, blur, missing outline); status block, item row with secondary reason text and the note, facts, what homeowners see, 7-day counts; chip (44 target, name, collapse at 360, labels); banner (every state, "and N more", note or sentence, not approved, suspended, one action, dismiss only on first verified, offline); source, guidance and review sheets; the gallery renders | `apps/mobile/src/components/kit-p7.test.tsx` |
| Web unit and markup tests | 46: age formats on the boundaries, late rule, tooltip text, focusable age with its tooltip; professional cell; reason sentences, reason lists, route 9 bodies valid against the contract and their recorded reasons; number lines; access reason text; decision summary for every drawn bar state and rule order; bar markup; decided line; zoom steps and rotation; viewer controls, counter, Tag, notice and facts, every message state, actions in messages, nothing selected, the photo pager; decision control untouched, blocked, scanning, saved lines; reference rows (masked, open, saved, negative sentences, kept, erased); reveal formatting and refusal lines; access dialogs; COA link, saved line, today in India time; Verify, Request more and Reject dialogs; comparison | `apps/web/src/components/verification/verification.test.tsx` |
| Web Playwright (desktop and mobile projects) | 12 specs, 24 runs: skip link first stop (A11Y-37); sort arrow matches `aria-sort` (A11Y-38); age tooltip on keyboard focus; viewer zoom, fit, rotate, next document, full size and focus return; viewer keys; per-document reason required, sentence, saved line; Aadhaar not masked; blocked file; reveal with the reference rule, value and Hide; decision bar status and disabled reasons; Verify reason and failure keeping text, Reject alertdialog focus and the three validation lines; side panel Escape and focus return | `apps/web/e2e/verification-kit.spec.ts` |

`pnpm check`: format, lint and typecheck green. The fully parallel run failed only on the P6 mobile suite `portfolio-editor` (60 second timeout), as before. The rerun with `pnpm turbo run lint typecheck test --concurrency=1` was green except two API tests under load: `admin-verification.e2e` "keeps the old value when a change is not approved" (a member sign-in answered 401) and `staff.e2e` "says why a session ended" (socket hang up); both files passed alone (36 tests), and `portfolio-editor` passed alone (62). 2.4 changes no API code. During this phase the machine's load average reached 74 from processes outside this repository, which also explains the slow first runs below. Counts: API 303 in 35 files, mobile 580 in 26 suites (39 new), web 145 (46 new), worker 35, contracts 38, db 23, core 10, storage 6, tokens 4. The web app changed: rebuilt (`pnpm turbo run build --filter=@tatva/web...`) and the whole Playwright suite run: 93 passed and 1 skipped (as before), including the 24 new kit runs. The first full runs timed out on the new kit page while the machine was loaded (page loads over 30 seconds); the spec now allows 90 seconds per test, and a run with 2 workers and the final full run were green.

### Where the plan and the code differ

- The plan listed the rail badge warning tone and an admin TextArea as missing: the badge tone was built in 2.3 (`data-late` in `AdminShell`) and `TextAreaField` already existed; the decision control and the dialogs draw their own counts.
- The plan's row label "<kind>, N photos" cannot carry two upload states; each photo is its own row (D-P7-83).
- Playwright accessibility is checked by role, name, state and keyboard, not with an axe library (no new dependency, D-P7-93).
- The pinned "frame guide overlay", the PDF page of the viewer and the Aadhaar last-4 field stay unbuilt, as the frame list says.

### Decisions

D-P7-83 to D-P7-94. REVIEW for the founder: D-P7-83 (photo row labels), D-P7-84, D-P7-86, D-P7-87, D-P7-89, D-P7-90 (copy written where no sheet draws it), D-P7-88 (COA register address).

## For phase 2.5

- **Where the parts are:** native `apps/mobile/src/components/verification/` (`copy.ts` holds every P-06, P-10 and P-11 string the kit uses: `SLOT_COPY`, `slotCopy()`, `DOC_LABEL`, `ROW_LABEL`, `itemName()`, `NUMBER_FIELD`, `VERIFICATION_COPY`, `SLOT_PILL` and `slotPill()`, `OWNER_STATE`). The gallery is `/dev/kit`, section "Verification (P7)".
- **P-06 slots:** build each slot from `GET /verification/requirements` (`slots[].documents[]`, `required_for_me`, `max_photos_per_document`): `DocumentSlot` with `slotPill()` (Not added until the file is Ready; failed keeps Not added), `DocumentKindRadios` before any upload (the upload button is disabled with "Choose the document first."), `DocumentPhotos` with `UploadRowState` per photo (use `kind="document"` rows; pass the upload percent to `slotPill('uploading', n)`), `IdNumberField` with the slot document's `id_number_rule` (it validates on blur and clears an Aadhaar-shaped entry; pass `saved` after submit), `AadhaarCaption` on the photo ID slot, `SlotMessage` for "Choose a photo (JPEG, PNG, HEIC or WebP) under 15 MB." and "This upload expired. Upload again.", `CameraOffNotice` when the camera is denied.
- **Capture:** "Upload" opens `DocumentSourceSheet` (`short` from `slotCopy`); the first "Take a photo" in a session opens `DocumentGuidanceSheet` (`photoId` for the Aadhaar line), then the system camera, then `DocumentReviewSheet` with the taken photo's uri. Upload with `uploadFile(..., 'verification')` without resizing (D-P7-33).
- **References:** `ReferenceFields` per reference with `referenceProblems(refs, ownPhone, touched)`; run it with `touched` for blur and with every field at submit; the phone is the 10-digit national number (`PhoneField` value), send `+91` plus it.
- **P-11:** `VerificationStatusBlock` (pill from `OWNER_STATE`), `VerificationItem` rows (`first` on the first row of each section; plain rows have no pill), `TatvaNote`, `VerificationSection`, `Timeline`, `PublicFacts` (the H-33 lines from the facts payload), `FactList plain` for "What changes now". Reason sentences come from `verificationReasonText()` in `@tatva/core`.
- **Header chip:** `VerificationChip` in the root `AppBar` `trailing` slot on P-10 and P-13; it collapses at 360 by itself. Hide it per D-P7-22 when verified after the first session.
- **P-10 banner (2.6):** `VerificationBanner` with `VerificationBannerInput` mapped from `ProfessionalDashboard.banner` (`draft` is the phone's own state when a device draft exists and no case; `verified_first` when `chip.first_session_after_decision`); `WeekCounts` takes `counts` or null.
- **Console (2.7):** web parts in `apps/web/src/components/verification/`: `ProfessionalCell`, `AgeCell` (`waiting_s`, `submitted_at`, `replaced_at`), `LatePill` (`sla_breached`), `Workspace`, `Region`, `Fact`, `Comparison` (`proposed_change`), `CheckRow`, `DocumentViewer` (map `file_state` and the `GET /admin/files/{id}` answer to `ViewerState`: 404 is `deleted`, an expired link `expired`, the 30-minute reason timer `reason`), `AccessReasonDialog` (send its text as `X-Access-Reason`), `RevealControl` (route 8), `DocumentDecisionControl` (its `onSave` gets `documentDecisionRequest()` output: send `body` to route 9 with `reason` as `X-Action-Reason`; resolve with the saved time), `ReferenceOutcomeControl` (route 10), `CoaCheckGroup` (route 11), `DecisionBar` with `decisionSummary()`, `DecidedBar`, `VerifyDialog`, `RequestMoreDialog`, `RejectDialog` (pass `{ kind: 'rule', message }` for 422 rules), `SidePanel`. The console gallery is `/kit`, section "Verification (P7)".
- **Flakiness seen:** the known mobile `portfolio-editor` timeout and two one-off API failures under load (401, socket hang up), each green alone; the kit Playwright page needs the longer timeout under load.

## Phase 2.5 (17 October 2026): screens P-06 and P-11, onboarding order, header chip

| Item | Status | Where |
|---|---|---|
| T28 data layer: `useVerificationRequirements` (route 1), `useVerificationStatus` (route 4, with the session cache for "Offline, cached"), `useVerificationDashboard` and `chipState()` (route 5), the device draft in SecureStore (file ids only, per professional, 24-hour expiry), the P-06 rules (`gapsReason`, `resubmitReason`, `numberReason`, `ownerReasonText`, `reasonClause`) and the verification dates (`dayOnly`, `monthOnly`, `lastUpdated`) | IMPLEMENTED | `apps/mobile/src/lib/verification.ts` (D-P7-96, D-P7-99) |
| T28 upload queue for documents: photos per slot (front and an optional second), full size, purpose `verification`, polled until the scan decides; refused on the phone before anything is sent; cancel and remove delete the file record; `slotPillFor()` and `slotReady()` | IMPLEMENTED | `lib/verification-uploads.ts`; `lib/upload.ts` gains `fullSize`, `pollUntilSettled`, exported `settle` and `failureMessage` (D-P7-105) |
| P-06 on the ProScreen frame: onboarding "Step 6 of 7: Verification" at `onboarding/pro/verification.tsx`, pushed "Verification" at `pro/verification/documents.tsx` (`?mode=resubmit`) | IMPLEMENTED | `components/verification/DocumentsScreen.tsx` |
| P-06 states: default (onboarding and pushed), loading skeleton with the real privacy statement, requirements failed, slots from the setting (three-slot fixture), "Which document?" before upload, some uploaded ("Uploading 42%", Cancel), checking and not accepted ("Upload another"), upload failed ("Not added" kept, "Try again"), source sheet, guidance sheet on the first "Take a photo" in a session (photo ID line on the photo ID only), camera denied inside the slot, review sheet, type or size refused, ID number by rule with format and Aadhaar refusal, references validated on blur and at submit, keyboard open (action bar hidden), ready to submit, submitting, success (onboarding: saves P-07, P-07 with the toast; pushed: replaced by P-11), missing at submit (server), field errors from the server (own number, same number twice, format, Aadhaar), submit failed ("Try again" with the same idempotency key), too many attempts (minutes from the server), offline, draft restored, draft expired, case already in review (read-only, "Sent Thu 1 Oct 2026", "Saved. Not shown again."), nothing to resubmit, remove dialog, leaving while uploading dialog (Back, gesture, Finish later), change kind dialog, resubmit mode (flagged items with reason and note, accepted rows locked, "Send for review" to route 3), submit again after Not approved (last reason banner), architect COA number added and missing (links to P-12), owner's own view, role mismatch switch card | IMPLEMENTED | `DocumentsScreen.tsx`, `OwnDocumentView.tsx`, `RoleSwitchCard.tsx` (D-P7-95, D-P7-97, D-P7-98, D-P7-101 to D-P7-103) |
| Onboarding order P-04, P-05, P-06, P-07: P-05 Continue saves P-06 and opens P-06; `routeForStep('P-06')` resumes on P-06; `MISSING_ROUTE.verification_documents` opens P-06 from P-07 and P-12; the "Verification arrives in a later build." line is gone | IMPLEMENTED | `lib/professional.ts`, `app/onboarding/pro/portfolio.tsx`, `preview.tsx` (D-P7-23) |
| P-07 verification frames: in review with "View status", needs more ("Not public yet", the document named, "Upload again"), not approved ("Not public", the reason, "See what to do"), suspended (the date, "See why"), verified ("My profile", "This is your public profile", VerifiedBadge, the change-under-review line, the verified caption), not started with "Submit documents" (in the frame after onboarding; the footer primary in onboarding after "Finish later") | IMPLEMENTED | `app/onboarding/pro/preview.tsx` (D-P7-97, D-P7-104) |
| P-11 at `pro/verification/index.tsx` (the notices' deep link): not started, in review, arrived after resubmitting, needs more (one item; three items with a long note), verified (what homeowners see, what changes now, what Tatva checked; architect; change under review; verified again after a suspension), not approved (reason, note, "Submit again"; duplicate account with "Contact support"), suspended, loading skeleton, load failed, offline cached with "Last updated", role mismatch; history timeline; dates as the sheet writes them | IMPLEMENTED | `components/verification/VerificationStatusScreen.tsx` (D-P7-24, D-P7-100) |
| Header chip opening P-11 on P-13 (Portfolio tab) and on P-07 when returning and not verified | IMPLEMENTED | `app/(tabs)/portfolio.tsx`, `preview.tsx` (D-P7-21, D-P7-22, D-P7-104) |
| UploadRow and DocumentPhotos: tapping a ready thumbnail opens the owner's own view (`onOpen`) | IMPLEMENTED | `components/UploadRow.tsx`, `components/verification/DocumentSlot.tsx` |

### Tests added in 2.5

| Layer | Tests | Where |
|---|---|---|
| Native unit | 10: device draft (fresh, another professional, expiry at 24 hours, nothing typed stored), the disabled reasons and resubmit reasons, the number line, slot pills, chip rule, owner reason text and dates in India time | `apps/mobile/src/lib/verification.test.ts` |
| Native screens | 49: P-06 (32, one per frame above, including onboarding success with the request body and idempotency key, retry with the same key, the 409 read-only follow-up) and P-11 (16, one per frame) | `apps/mobile/src/lib/verification-screens.test.tsx` |
| Native screens, updated | P-07: five new frame tests (needs more, not approved, suspended, verified with a change under review, not started after onboarding), the in review test now presses "View status" and the chip, the onboarding test presses "Submit documents"; P-12 "Submit your verification documents" opens P-06; P-05 continues to P-06 and the resume order; P-13 chip opens P-11 and hides after the first verified session | `lib/pro-profile.test.tsx`, `lib/portfolio-screens.test.tsx` |

`pnpm check`: format green; `pnpm turbo run lint typecheck test --concurrency=1` green, 32 of 32 tasks (the API, worker, web and packages were cache hits: 2.5 changes only the mobile app). Mobile 645 tests in 28 suites (580 before, 65 new). The machine's load average was 34 during the run; no flake this time. No web change, so no rebuild or Playwright run. `apps/mobile/.expo/types/router.d.ts` was deleted so the new routes type-check (it is regenerated by `expo start`).

### Frames not built, with reasons

- P-06 "Aadhaar last 4 digits" (NOT BUILT, pending counsel) and "Frame guide overlay" (PROPOSED-only); the 15 SUPERSEDED secondary frames (their states are built from the main sheet); the two MOTION frames (P-06 has no disclosure that animates; nothing moves) and the A11Y layer (UploadRow already keeps progress updating with reduced motion).
- P-11 MOTION frames (the status changes in place after a refresh; there is no animation to build) and the five SUPERSEDED frames.
- P-06 and P-11 at 360: the layout rules live in the kit parts (pill on the name line, the name wraps before the pill), tested in 2.4; no separate screen test at 360.
- P-07 verified "View public page", share sheet, link copied and copy failed: they need the public page (P8, D-P7-104).

### Where the plan and the code differ

- The prompt names `pro/verification.tsx` for P-11; the plan's routes win: P-11 is `pro/verification/index.tsx` (`/pro/verification`, the notices' deep link) and the pushed P-06 is `pro/verification/documents.tsx`.
- The plan has P-06 redirect to P-11 when a case is open; the read-only frame is drawn in place instead, since the sheet draws it (D-P7-101).
- The status view has no reference count after erasure for a re-review case; "Two references" falls back to the standard's count from route 1.
- `ProfessionalSelf.pending_changes` (route 4 names only the field) gives P-11 and P-07 the old and new business name.

### Decisions

D-P7-95 to D-P7-105. REVIEW for the founder: D-P7-95 (summary only from the server), D-P7-96, D-P7-98, D-P7-99, D-P7-100 (copy), D-P7-97 (the PROPOSED P-07 arrangement), D-P7-103 (owner view loader, a device check in 2.8).

## For phase 2.6

- **Dashboard:** `useVerificationDashboard()` in `lib/verification.ts` reads route 5 and keeps the last answer for the session; `chipState(pro.verification_status, dash)` gives the chip state or null (the wordmark alone). Put `VerificationChip` in the root `AppBar` `trailing` slot as P-13 does (`app/(tabs)/portfolio.tsx`), after the Account avatar.
- **Banner:** map `dash.banner` to `VerificationBannerInput`: `not_started`, `pending`, `needs_more` (`items` as they come), `rejected` (`reasonCode` from `banner.reason_code`, `note` null; the dashboard sends no note), `suspended` (`suspendedAt` from `banner.suspended_at`, `reasonCode`), `verified_first` when `dash.chip.first_session_after_decision` (city "Gurugram" until a city exists on the profile). `draft` is the phone's own state: read `verificationDraft.read(me.id)` and show it when it answers `fresh` and the state is `not_started`.
- **Where the banner actions go:** Submit documents and Continue open `/pro/verification/documents`; "Upload {doc}" and "Give another reference" open `/pro/verification/documents?mode=resubmit`; "View status" and "Submit again" open `/pro/verification` and `/pro/verification/documents`; "Contact support" uses `supportMailto('Verification') ?? websiteUrl('/help')` as P-11 does; "View public page" opens P-07 (D-P7-24).
- **Completeness rows:** `MISSING_ROUTE` now routes every item (`verification_documents` to P-06); `MISSING_LATER` is empty. `dash.missing_items` follows `refreshMissing()` (D-P7-41).
- **Counts:** `dash.counts` is null unless verified; pass `{ views: counts.profile_views_7d, enquiries: counts.enquiries_7d }` to `WeekCounts`.
- **Deletion banner:** `dash.deletion.execute_after` (D-P7-42); the P-07 deletion frame words it the same way.
- **Reason text on the phone:** use `ownerReasonText()` (photos-only wording, D-P7-99), not `verificationReasonText` directly.
- **Test pattern:** `lib/verification-screens.test.tsx` mocks `@/lib/api` with a route table and `@/lib/upload`; reset `resetVerificationCache()` between tests because the dashboard and status caches are module-level.
- **Flakiness seen:** none in this phase (the run used `--concurrency=1`).

## Phase 2.6 (17 October 2026): screen P-10 professional home

| Item | Status | Where |
|---|---|---|
| P-10 replaces the professional face of Home once the profile is set up (before that the set-up card stays): root AppBar with the verification chip opening P-11 (owner state, "Verified" only in the first session after the decision, then the wordmark alone), the greeting by the time in India, pull to refresh, re-read on focus | IMPLEMENTED | `apps/mobile/src/components/home/ProfessionalHome.tsx`, `app/(tabs)/home.tsx` (D-P7-106, D-P7-109) |
| Ordered slots `P10_SLOTS`: deletion, verification, refresh, new_primary, checklist, enquiries, counts, preview; each block renders in a `p10-{slot}` view so P9 and Amendment A insert theirs in place | IMPLEMENTED | `lib/dashboard.ts` |
| Verification banner from route 5 (`bannerInput`): not started, draft (a fresh device draft of this professional and no case; the chip stays "Not started"), in review, needs more (one document, two documents with both reasons, three or more with "and N more", a reference not named), not approved (announced as an alert), suspended (the paused line with the date); none once verified (D-P7-22); every action routed (`bannerRoute`) | IMPLEMENTED | `lib/dashboard.ts`, `components/verification/VerificationBanner.tsx` (D-P7-107, D-P7-110) |
| "Finish your profile": only what is missing, main sheet names, "Add a cover photo" from `cover_file_id`, each row opening its fix (P-12, P-02, P-04, P-03, Portfolio tab, P-06); absent when nothing is missing | IMPLEMENTED | `homeChecklist()` (D-P7-111) |
| New-primary-category prompt when the server lists `primary_category` (the main category is no longer active) | IMPLEMENTED | `needsNewPrimary()` (D-P7-108) |
| 7-day counts: real once verified, "Stats appear once you are verified" otherwise (suspended too); verified shows "No enquiries yet." with "Add a project" (Portfolio tab) | IMPLEMENTED | `WeekCounts`, enquiries slot (D-P7-114) |
| "Preview your profile" opens P-07 | IMPLEMENTED | preview slot |
| Loading (header and greeting at once, banner, three rows and two count skeletons after 300 ms), error with nothing loaded ("We could not load your home", "Code: TVA-HOME-503", Try again), refresh failed with the session's last answer ("Last updated 9:40 am", the notice beneath the last known banner, Try again), offline cached (banner action off with "Connect to the internet to continue.") | IMPLEMENTED | `useVerificationDashboard()` now returns `error`, `at`, `reload` (D-P7-114) |
| Scheduled for deletion reminder ("Your account will be deleted on Mon 19 Oct 2026", "Open Account") | IMPLEMENTED, not reachable in the app today | (D-P7-42, D-P7-113) |
| Active role is homeowner: `/home?as=professional` asks "Switch to your professional account?" with "Switch and open" and "Stay as homeowner" | IMPLEMENTED | `app/(tabs)/home.tsx` (D-P7-112) |
| Stale "Adding your work and getting verified arrive in the next builds." copy removed | IMPLEMENTED | D-P6-118 closed |

### Tests added in 2.6

| Layer | Tests | Where |
|---|---|---|
| Native unit | 3: greeting boundaries in India time; checklist order, names, cover placement and routes; banner per dashboard state (verified none, draft, a revocation code dropped from the rejected reason, suspended without a date) and every action's route | `apps/mobile/src/lib/home-screens.test.tsx` |
| Native screens | 23: first run (390, with every route pressed), first run at 360 (chip collapsed, banner and checklist before the counts), in review, needs more (one document, two documents with a long note never truncated, three items "and 2 more" with one banner, a reference), not approved (alert), suspended (support link), just verified first open, verified later session (wordmark alone), draft, another professional's draft ignored, refresh failed with the last known banner then Try again, offline cached, loading, error with the code then Try again, scheduled for deletion, nothing missing, deactivated main category, profile not finished, active role is homeowner (stay, and switch) | same file |
| Native kit, updated | The suspended banner line and the two-documents form | `components/kit-p7.test.tsx` |

`pnpm check`: format green; `pnpm turbo run lint typecheck test --concurrency=1` green, 32 of 32 tasks (API 303 tests in 35 files ran against local services; mobile 671 tests in 29 suites, 645 before, 26 new); a plain `pnpm check` afterwards was green (all cached). No flake this time. No web change, so no rebuild or Playwright run. `apps/mobile/.expo/types/router.d.ts` was deleted before the type check.

### Frames not built, with reasons

- LATER (8): "Verified and active" (390, 360, full scroll), "Returning, 99+ unread, cart, median row", "AI limit reached", "AI unavailable, AI block error", "Choose a conversation" and the home-navigation Amendment A delta: enquiry rows and Reply need messaging (P9); Draft with AI and "Your purchases and boards" are Amendment A; "Median first reply" is SHOULD. The parts of IN frames that belong to them are also left out: the in review "New enquiries" line, the AI caption on the verified frames, the offline Reply and AI rows.
- SUPERSEDED (22): the pro-verification, onboarding, global-states, trust-safety, mobile-foundations, pro-profile and account frames. Their banner states are built from the main sheet copy; the one-time "You're verified" success banner is not drawn on P-10 (D-P7-22).
- MOTION (3): the banner appearing by opacity and the 150 ms fade of a finished checklist row. The page re-reads in place; nothing animates, as in 2.5.
- The portfolio block: only the superseded pro-verification frames draw "Portfolio, 2 projects"; the main sheet has none, so it is not built (the Portfolio tab and the checklist row cover it).
- Header with the leading Account avatar and no wordmark while the chip shows: waits for the Amendment A navigation (D-P7-106).

### Where the plan and the code differ

- The plan put the P-10 rules in `lib/dashboard.ts` and the screen in `(tabs)/home.tsx`; the screen body is `components/home/ProfessionalHome.tsx` so the route file stays a role switch.
- D-P7-19 left the new-primary prompt out for want of a signal; the signal already exists in `profile_missing_items` (D-P7-108).
- The 2.5 note mapped `verified_first` to the banner; the main sheet and D-P7-22 draw no success banner on P-10, so it is not used (D-P7-110).
- The deletion banner cannot be reached while the tabs layout holds a `deletion_pending` account on the deletion screen (D-P7-113).

### Decisions

D-P7-106 to D-P7-114; D-P6-118 closed. REVIEW for the founder: D-P7-106 (header form), D-P7-107, D-P7-108, D-P7-109, D-P7-111 (copy), D-P7-113 (deletion banner unreachable).

## For phase 2.7

- **2.6 touched only the mobile app.** The web app, API and contracts are unchanged since 2.4 and 2.3; the console parts and their mapping notes are in "For phase 2.5" above, bullet "Console (2.7)".
- **Banner copy on the phone changed** (D-P7-107): suspended now reads "We paused your verification on {day}..." without the reason. The shared sentences in `@tatva/core` are unchanged, so nothing in the console moves.
- **The P-10 needs-more banner names documents from `DOC_LABEL`** and quotes the per-document note, or else the reason sentence. A note written in ADM-24's per-document control is what the professional reads on P-10 and P-11, so the console's live preview of that quote (`DocumentDecisionControl`) matches the phone.
- **Decisions continue from D-P7-115.**
- **Flakiness seen:** none in this phase (`--concurrency=1`). The known ones remain: mobile `portfolio-editor` timeout under load, one-off API 401 or socket hang up under load, the kit Playwright page needing the 90 second timeout.

## Phase 2.7 (17 October 2026): console ADM-03 and ADM-24

| Item | Status | Where |
|---|---|---|
| T32 ADM-03 replaces the "not built yet" Verifications page: Pending (oldest first), Needs more (the wait is on the professional, no late pill), Verified and Rejected (decided, by whom, the status pill); tab counts for Pending and Needs more; Kind, the "Past 24 hours" chip, search (300 ms pause or Enter, two characters at least) and "Clear filters"; the wait column sorts; pages of 50 with the range; "Open oldest" (the row in view that waited longest); the URL holds tab, Kind, chip, search, sort and page | IMPLEMENTED | `apps/web/src/app/console/(app)/verifications/page.tsx`, `columns.tsx`, `QueueToolbar.tsx`, `lib/verification-queue.ts` (D-P7-115, D-P7-116) |
| ADM-03 states: loading (five skeleton rows, "Loading verifications"), error with nothing loaded ("We couldn't load the queue.", Try again keeps tab and filters), refresh failed with rows kept, stale on return, return after a decision (page-top success Banner, focus on the first row), offline (controls disabled, rows do not open), session ended (dialog, back to the same view), search no match, filtered empty, pending cleared, needs more empty, decided empty, long names and paging, 1024 (Submitted hidden, Documents folded into the cell), drawer, support forbidden (no read), keyboard `/`, `j`, `k`, Enter, `o` | IMPLEMENTED | `QueueClient.tsx`, `loading.tsx`, `components/verification/SessionEnded.tsx` (D-P7-117, D-P7-118, D-P7-119, D-P7-125) |
| T33 ADM-24: the access reason before any case data (Cancel returns to the queue; kept 30 minutes per case in this tab), the case read in the browser with `X-Access-Reason`; header with one pill and the line; placeholder, sent back, re-review, duplicate, deletion and colleague notices; Profile (facts, re-review comparison, "Preview public profile", previous decisions; the 1024 summary strip with "Show profile details"); the private viewer (every open a new audited `GET /admin/files/{id}`, two photos paged, expiry after 5 minutes, reason asked again after 30, 404 read as removed, offline); Checks (one row per document with its pill and line, the per-document control on the selected row, "Show number" on the business proof, Photo ID rules, references with outcomes and "Show phone", the COA group for architects); the Checks summary first below 1024; the decision bar with the live status and the first unmet rule ("Reconnect to decide." offline); Verify, Request more and Reject dialogs with the server's 422 rule or failure inside; the decided bar with "Back to queue" and "Next case", the toast and the queue hand-off; colleague decided first (read-only, Reload); the decided read-only case (who decided, "Reason: ...", nothing selected); not available (404); support forbidden; session ended with the draft kept | IMPLEMENTED | `verifications/[id]/page.tsx`, `CaseWorkspace.tsx`, `CaseParts.tsx`, `useCaseViewer.ts`, `case.module.css`, `lib/verification-case.ts`, `lib/verification-session.ts` (D-P7-120, D-P7-122, D-P7-123, D-P7-124) |
| Kit changes: `DocumentDecisionControl` gains `readOnly` and `onDraft` (a saved decision now wins over the blocked preset); the decision dialogs take `draft` and `onDraft`; `DocumentViewer` takes `idleNotice`; `ProfessionalCell` a `narrow` line; `AgeCell` a `tooltip` | IMPLEMENTED | `components/verification/*` |
| `admin-client`: `adminRead` (browser GET with an optional access reason), `adminSend` with `accessReason`, `onSignedOut` and `isSignedOut` | IMPLEMENTED | `apps/web/src/lib/admin-client.ts` |
| API: route 6 `kind` follows the "Re-review" label; route 7 adds `uploaded_at` per document and `decision_reason`; contracts 0.18.0, OpenAPI regenerated | IMPLEMENTED | `admin-verification-views.ts`, `packages/contracts` (D-P7-115, D-P7-121) |

### Tests added in 2.7

| Layer | Tests | Where |
|---|---|---|
| Web unit | 13 queue rules (URL parsing and building, captions, Kind label, document counts, short time in India time, pages, Open oldest, wait on the professional, change signature, empty states) and 16 case rules (header and pill, profile facts and strip, previous decisions, document lines, earlier acceptance, facts row, saved decisions with presets, decision input, Verify summary and re-review body, Request more items, colleague and 422 rules, notices, checks summary) | `src/lib/verification-queue.test.ts`, `src/lib/verification-case.test.ts` |
| Web screens (ST-ADM-03, ST-ADM-24) | 20: every ADM-03 state the server renders (pending, needs more, verified, rejected, search and no match, filtered empty, cleared, needs more empty, decided empty, error, paging, support, loading, session dialog); ADM-24 access reason with no read, support, malformed id, header on time and late, profile and comparison, checks summary, preview panel, read-only control, decided viewer, fixtures valid against the contract | `src/app/console/verification-screens.test.tsx` |
| Web Playwright (desktop and mobile) | ADM-03, 13 specs: pending, sort, tabs, filters and Clear filters, search, error, keyboard (desktop only), offline, stale, refresh failed, session ended, return after a decision, support. ADM-24, 14 specs: access reason first with no request and Cancel, opening with the reason on the case and photo reads, per-document decision with its recorded reason, reveals of a phone and a GSTIN each with its reason, reference outcome and COA check, approve to the queue notice, needs more, reject, a 422 rule, colleague decided first, decided read-only, offline, session ended with the draft, support | `e2e/verification-queue.spec.ts`, `e2e/verification-case.spec.ts`, helpers `e2e/verification-routes.ts`, stub queue in `e2e/stub-api.ts`, fixture `src/lib/verification-case.fixture.ts` |
| Web Playwright, updated | The shell spec now opens Reports for the "not built yet" page | `e2e/hosts.spec.ts` |
| API e2e | The Kind filter with a resubmitted case; `decision_reason` and `uploaded_at` on verify | `apps/api/test/admin-verification.e2e.test.ts` |

That every reveal and every case or photo read writes an audit row is proven by the API e2e (2.3); the Playwright specs prove the console sends the reason those rows are written with (`X-Access-Reason` on the case read, each photo and each reveal; `X-Action-Reason` on each write).

`pnpm check`: format green. The fully parallel run (load average about 25 from outside work) failed on the known mobile `portfolio-editor` timeout and one API test, `admin-verification.e2e` "answers 404 for an unknown or malformed id and 403 for support" (socket hang up); the rerun with `pnpm turbo run lint typecheck test --concurrency=1` was green, 32 of 32 tasks. Counts: API 303 in 35 files, mobile 671 in 29 suites, web 194 (145 before, 49 new), worker 35, contracts 38, db 23, core 10, storage 6, tokens 4. The web app was rebuilt and the whole Playwright suite run: 146 passed and 2 skipped (the pre-existing skip and the mobile keyboard spec) after the shell spec was updated.

### Frames not built, with reasons

- ADM-03: the 9 SUPERSEDED pattern frames (global-states and admin-shell, older columns and tab names; their behaviour rules are built), 2 MOTION and the A11Y layer (behaviour only: the skip link, sort arrow and live counts exist).
- ADM-24: "Viewer, PDF page" (photos only, D-P5-02) and the Aadhaar-with-number facts row (pending founder) as the frame list says; "Person record" and "Open the other record" stay hidden until ADM-25 (P14, D-P7-28) while the duplicate banner shows; the global-states "Reason dialog reopened after sign-in" and the admin-shell "Rule conflict" (superseded; the draft is kept instead, D-P7-122, and the 422 shows in the dialog); 2 MOTION.
- The decision guide frames 1 to 8 are the per-document control with each reason; they are covered by the control and the reason sentences, with no separate guide panel.

### Where the plan and the code differ

- The plan read the ADM-24 case on the server; it is read in the browser so the access reason travels in its header (D-P7-120).
- The plan's case payload had no upload time or decision reason; contracts 0.18.0 add them (D-P7-121).
- Route 6 `kind` changed meaning to match the sheet's label (D-P7-115).
- At 768 the queue keeps the 1024 column rule rather than the sheet's sideways table with every column (D-P7-117).

### Decisions

D-P7-115 to D-P7-125. REVIEW for the founder: D-P7-115 (Re-review label and filter), D-P7-117 (768 columns), D-P7-122 (what the session-ended draft keeps), D-P7-123 (copy written for the build).

## For phase 2.8

- **Where things are:** ADM-03 at `/verifications`, ADM-24 at `/verifications/{id}` on the console host; the rail badge links there for ops and super admin. Revoke and reinstate remain CLI only (`verification:cli`).
- **Local staff walk:** bootstrap a staff account with the CLI, sign in on the console host, open the queue, open a case (the access reason dialog comes first; the reason is kept 30 minutes per case in this tab, a reload asks again), open each document (a recorded read each time), "Show number" on the business proof and "Show phone" on a reference (each with its own reason, 30 an hour), record the references and, for an architect, the COA check, then Verify, Request more or Reject. After a decision the bar offers "Next case"; "Back to queue" shows the success banner. The walk needs `APP_ENV=local` so `/api/*` is rewritten to the API (next.config.ts).
- **Photos:** the viewer shows the original verification photo through `GET /admin/files/{id}` (5-minute link). A photo that is still scanning keeps the case undecidable; walk only after the worker has processed the uploads.
- **Contracts 0.18.0** are not on staging yet: deploy api and web together (route 7 now answers `uploaded_at` and `decision_reason`, which the console parses strictly).
- **Playwright:** the stub API serves the queue rows (`e2e/stub-api.ts`, three pending); browser calls on ADM-24 are answered by `e2e/verification-routes.ts`. Tests that wait for the background queue read use `returnToTab()` (the event can fire before hydration).
- **Decisions continue from D-P7-126.**
- **Flakiness seen:** under a load average of 25 the known mobile `portfolio-editor` timeout and one API socket hang up, both green at `--concurrency=1`; Playwright clicks on `aria-disabled` buttons need `force: true` (the console disables by `aria-disabled` so reasons stay reachable).

## Phase 2.8 (17 October 2026): end to end on staging and the phone, records

| Item | Status | Where |
|---|---|---|
| T34 Maestro `verification-submit.yaml`: sign in with a test number, consent, name, professional, P-01 to P-05 with three photos (shared subflow), P-06 "Step 6 of 7" with the photo ID from the library and two references, Submit for review, P-07 with the toast "Submitted. We usually review within 24 hours." and the In review frame, "View status", P-11 In review. Green on the iOS simulator "Tatva walk" (1A7229A7, iPhone 16 Pro, iOS 18.6, development build 0c8804af) against the local API and worker: 9000000011, 9000000013, 9000000014 and, after the picker wait change, 9000000015 (127 steps) | IMPLEMENTED | `apps/mobile/.maestro/verification-submit.yaml`, `subflows/onboard-to-p06.yaml`, `subflows/reference.yaml` (D-P7-131) |
| `onboarding-with-photo.yaml` follows the new order: the shared subflow to P-06, then Finish later to P-07 with the Work card. Green (9000000012, 73 steps) | IMPLEMENTED | same |
| T36 local staff walk in the browser pane (console host `admin.localhost:3000`, `APP_ENV=local`): an ops account invited with `staff:cli` (a super admin already exists locally, so `staff:bootstrap` inserts nothing), password and TOTP set through the API, sign-in with two-step code; ADM-03 pending rows with age; ADM-24 access reason first; every document open a recorded read; "Show number" on a GST business proof (reason "Verification review") and "Show phone" on a reference (reason "Reference call"); both reference outcomes; Verify with a reason. The database then held the case `verified`, both reference contacts erased (`name_enc`, `phone_enc`, `phone_last4` null, `erased_at` set), and 12 audit rows for that case (`verification.read_private`, `file.read_private`, `verification.reveal_id_number`, `verification.reveal_reference_phone`, `verification.document_decide`, `verification.reference_update`, `verification.decide`) with no GSTIN, phone or reference name in `before`, `after` or `reason` | IMPLEMENTED | screenshots `local-adm03-*`, `local-adm24-*` |
| Needs more: the photo ID "Needs a new copy" (Unreadable, with a note), Request more with the case reason; the phone showed the P-10 needs-more banner with the note and "Upload Government photo ID", P-11 "We need more from you." with the reason and note; P-06 resubmit with a new photo, "Send for review", P-11 In review with the three-step history; ADM-03 listed it as Re-review; staff accepted, confirmed both references and verified | IMPLEMENTED | `local-p10-needs-more`, `local-p11-needs-more`, `local-p06-resubmit*`, `local-p11-resubmitted`, `local-adm24-sent-back` |
| Reject: "Details do not match the profile" with a note and an audit reason; the phone showed the P-10 "We couldn't verify your profile" banner, the Not approved chip, P-11 "Not approved on 17 Oct 2026" with the reason, the note, "Submit again" and "Their details have been erased" | IMPLEMENTED | `local-p10-rejected`, `local-p11-rejected`, `local-adm24-rejected` |
| Approve: P-07 "This is your public profile", P-10 with the Verified chip (first session) and then the wordmark alone, real 7-day counts, P-11 "Verified on 17 Oct 2026" with the three dated public facts, P-13 card "Published" (the P-05 project is public; before verification it read "Published (not public yet)") | IMPLEMENTED | `local-p07-verified`, `local-p10-verified*`, `local-p11-verified*`, `local-p13-verified` |
| CLI revoke (`verification:cli revoke`, reason code `spam`, ops) hid the profile and one published project: P-11 "Verification suspended on 17 Oct 2026", P-13 the suspended banner and "Published (not public yet)"; reinstate by the same staff member refused ("ask a colleague"), reinstate by another ops member restored Verified | IMPLEMENTED | `local-p11-suspended`, `local-p13-suspended`, `local-p11-reinstated` |
| D-P7-103 device check (restored draft photo, owner view) | IMPLEMENTED on iOS (D-P7-132) | `local-p06-draft-restored`, `local-p06-own-view-restored` |
| Fixes found by the walk: P-06 Continue in onboarding (D-P7-126), Home after P-07 Done (D-P7-127), P-11 public facts width (D-P7-128), uncalled references on a send-back (D-P7-129), undecided document on a rejected case (D-P7-130), each with a screen or kit test | IMPLEMENTED | `DocumentsScreen.tsx`, `onboarding/pro/preview.tsx`, `StatusParts.tsx`, `VerificationStatusScreen.tsx` |
| T35 staging: `VERIFICATION_ENC_KEY`, `VERIFICATION_HMAC_KEY` (each `openssl rand -base64 32`, piped into `--set-from-stdin`, never printed; checked 32 bytes each and different) and `VERIFICATION_ENC_KEY_VERSION=1` on `api` only (the worker reads neither key); `main` pushed (2.1 to 2.8); api, worker and web deployed with `railway up`; all SUCCESS | IMPLEMENTED | deploy ids below |
| Staging smoke: `/api/v1/health/ready` ready; routes 1 to 5 and the admin case, decision and reveal routes answer 401 signed out; a member session (9000000001, code read from Railway into a file, never printed) gets 200 on requirements (slots `photo_id`, `business_proof`, two references), status and dashboard (the keys and migration 0008 are live), 401 on the admin reads, 403 on an admin write; a foreign origin gets 403; the console `/verifications` sends a signed-out visitor to `/login?next=/verifications` | IMPLEMENTED | |
| Staging staff walk (ADM-03, ADM-24) | BLOCKED: no staff account on staging (D-P6-116) | founder steps in `PART-2-TEST-SCRIPT.md` |
| The phone: no EAS Update channel has a build to land on (only development-simulator builds exist) and TestFlight waits for Apple | NOT DONE (D-P6-117) | |
| T37 records: this section, decision rows D-P7-126 to D-P7-132, `docs/development-phases.md`, `05-STATUS-AND-SEQUENCE.md`, `phases/PART-2-TEST-SCRIPT.md` | IMPLEMENTED | |

Screenshots of the walks are in `TATVA-DOCS/17-BUILD-ROADMAP/phases/part2-screens/` (`maestro-*` from the flow, `local-*` from the walks). Compared with `tatva-pro-verification.html`, `tatva-admin-verification.html` and `tatva-home-navigation.html`: copy and states match the main sheets as built in 2.5 to 2.7, apart from the walk fixes above.

### Tests and suites at the end of Part 2

| Suite | Count |
|---|---|
| `@tatva/api` (vitest, real Postgres and SeaweedFS) | 303 tests, 35 files |
| `@tatva/worker` | 35 tests, 5 files |
| `@tatva/mobile` (jest) | 675 tests, 29 suites (671 before 2.8; 4 added, 1 extended) |
| `@tatva/web` (vitest) | 194 tests, 10 files |
| `@tatva/contracts` | 38 |
| `@tatva/db` | 23 |
| `@tatva/core` | 10 |
| `@tatva/storage` | 6 |
| `@tatva/tokens` | 4 |
| Web Playwright (production build, desktop and mobile) | 146 passed, 2 skipped |
| Maestro `verification-submit.yaml` and `onboarding-with-photo.yaml` (iOS simulator, local) | 2 flows, passed |

`pnpm check`: format green; `pnpm turbo run lint typecheck test --concurrency=1` failed once on the known flake, `portfolio-editor` "the source sheet stays open under the picker" (`waitFor` timing under load); the file alone passed (62 of 62), the mobile suite rerun passed (675), and `pnpm check` then reported 32 of 32 tasks green.

CI on the pushed `bbc89d1`: `images` green; `ci` failed in the web Playwright job on "Return after a decision" (desktop and mobile): the spec set the sessionStorage hand-off after `goto`, and on CI the first page hydrated late and took the notice before the reload. The spec now seeds it with `addInitScript` once per tab (test-only change; passes 6 of 6 with `--repeat-each 3`); the next CI run then failed only on the mobile `portfolio-editor` picker test, the flake also seen locally; it now resolves the pick inside an async `act` and waits up to 5 seconds for the sheet to close (test-only change); the run after that failed once on the ADM-03 keyboard spec ("/" pressed before hydration attached the listener), which now presses until the search box takes focus (test-only).

CI is green on `3a268f2` (all four jobs). The commits after `bbc89d1` change only tests and docs, so the staging services are current.

### Staging deploys (17 Oct 2026, from `bbc89d1`)

| Service | Deployment | Status |
|---|---|---|
| api | `e81ad859-62a8-4496-9aaa-07941de52c0e` | SUCCESS (pre-deploy migrated to 0008, roles, seeds 001 to 005) |
| worker | `44507159-ceaa-4a83-b216-2709ebca4d45` | SUCCESS (J-08 SLA consumer and sweeper, J-10 and J-15 steps) |
| web | `5201be97-8609-4341-a431-e03a14876ce5` | SUCCESS (console ADM-03 and ADM-24, contracts 0.18.0) |

### Bypasses still on (staging)

- Test sign-in: `OTP_TEST_NUMBERS` 9000000001 to 9000000003 with `OTP_TEST_CODE` (D-P0-01); production refuses it.
- `SMS_PROVIDER=disabled` until MSG91 DLT templates exist (D-RW-08).
- `SENTRY_DSN` unset on staging.
- Every image waits for staff review (D-RW-04); verification photos are never moderated.
- Verification keys are Railway variables, not a KMS (D-P7-02, accepted risk as D-RW-07).
- The document standard is the interim `fd1-default-1` (the "Interim document standard" banner on ADM-24) until the founder confirms FD-1.

### Known, not fixed in 2.8

- ADM-03 shows "Decision saved. {name} has been notified." once more after an idle sign-out and sign-in in the same tab (the sessionStorage hand-off of D-P7-119 survives the sign-in). Harmless; clear it on sign-in in a later console change.
- ADM-24 on a case rejected as a whole keeps an undecided document "Pending" (D-P7-130).
- Metro on the external volume does not see file edits: restart it with `npx expo start --dev-client --clear` after changing app code before a simulator walk.

### Open decisions for the founder

REVIEW rows from Part 2 (51): D-P7-02, -03, -04, -05, -06, -13, -14, -19, -20, -21, -22, -25, -29, -30, -31, -36, -38, -46, -53, -56, -59, -70, -73, -76, -83, -84, -86 to -90, -95 to -100 (-99: the console's "photo or PDF" against the phone's photos-only line), -103 (Android check left), -106 to -109, -111, -113, -115, -117, -122, -123, and from 2.8 -126 (Continue on P-06), -129 (uncalled references copy), -130 (undecided document on reject). The ones that change what launches: -02 (keys without KMS), -03 and -25 (encrypted ID number with reveal, counsel L-10), -04 (Aadhaar), -05 (FD-1 standard), -13 (revoke by CLI only), -30 and -36 (counsel placeholder copy). Product questions P7-Q1 to P7-Q12 in `P7-PLAN.md` keep their built defaults; P7-Q10 (staging staff account) blocks the staging staff walk.

## For Part 3 (P8 Discovery and public web)

- **The verified-only rule is live.** `professionalPublic()` / `professionalPublicSql()` and `projectPublicSql()` decide who and what is public; P8's search and profile reads must use them, never `verification_status` alone. Revoke hides the profile and its published projects at once; reinstate restores both.
- **Public facts:** route 4's `facts` (`VerificationFacts`: `verified_at`, `checked_doc_types`, `coa_checked_at`) is what H-33 shows; P-11 builds the same lines in `publicFacts()` (`VerificationStatusScreen.tsx`), so move that wording to `@tatva/core` when the web profile needs it.
- **"View public page"** on P-07 and P-11 waits for the public page (D-P7-104); wire it in P8.
- **Public photos:** still owner-only signed links (D-RW-03, D-P6-19); P8 decides how verified professionals' photos are served.
- **Staging data:** 9000000001 ("Staging Pro") is a professional with a Draft project and no case; the local database has verified, rejected and suspended-then-reinstated professionals from the walks (numbers 9000000010 to 9000000015).
- **Staff on staging** is still the founder step (SSH key, `staff-bootstrap`), needed for P8 moderation checks too.
- **Decisions continue from D-P7-133** for any P7 follow-up; P8 starts its own series.
- **Flakiness seen:** the mobile `portfolio-editor` picker test under load (hardened in 2.8; watch it); Maestro taps on the system picker need the explicit wait for "Search your library" (in the flows now).

