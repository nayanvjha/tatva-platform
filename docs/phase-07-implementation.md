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
| 2.2 | Professional API and dashboard API (T07 to T12) | PLANNED |
| 2.3 | Admin API, CLI and effects across the product (T13 to T25) | PLANNED |
| 2.4 | Kit additions, native and web (T26, T27) | PLANNED |
| 2.5 | Screens P-06 and P-11, onboarding order, header chip (T28 to T30) | PLANNED |
| 2.6 | Screen P-10 professional home (T31) | PLANNED |
| 2.7 | Console ADM-03 and ADM-24 (T32, T33) | PLANNED |
| 2.8 | End to end on staging and the phone, records (T34 to T37) | PLANNED |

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
