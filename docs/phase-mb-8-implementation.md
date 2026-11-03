# Phase MB-8 (AI-ready architecture): implementation record

Branch `mb-8-ai-foundation` on top of MB-7 (`a569093`), which contains `main` at `47ab6fc`. Prompt: `TATVA-DOCS/22-MOODBOARD-ROADMAP-PROMPTS/09_AI_READY_ARCHITECTURE_PROMPT.md`. Built 26 and 27 October 2026; merged into `main` at `53b38aa` (D-P14-77) and on staging since (corrected 3 Nov 2026 in TB2.0). Fake adapter only (D-MB8-01).

## Scope

| Task | What | Status |
|---|---|---|
| T01 | Inspection: next migration 0020; `tatva_ai`, `ai_input`, `ai_output` and `file_features` exist from MB-2 | DONE |
| T02 | Contracts 0.30.0 to 0.31.0: runs, status, port types, settings schemas, error codes, `AI_COMPLETION_NOTICE`; OpenAPI regenerated | DONE `985c202` |
| T03 | Migration `0020_ai_platform.sql`, Drizzle mirror, seed `014_mb8_ai_settings.sql`, AI notice, migration and role tests | DONE `985c202` |
| T04 | `ai.*` setting keys, `features.ai` in `/app/flags` | DONE `c18f5c6` |
| T05 to T07 | `@tatva/ai`: fake adapter, HTTP safety layer, registry, schema and business validation, PII strip, log redaction | DONE `042618e`, `e69d64a` |
| T08, T09 | Gateway `createRun()` refusal order, quota, envelope computed on read (D-MB8-07), kill switch | DONE `c18f5c6` |
| T10 | J-30 run job on queue `ai` | DONE `86d9121` |
| T11 | `ai_output` files with the burned-in chip and XMP (D-MB8-06) | DONE `86d9121` |
| T12 | J-31 retention, J-32 usage reset, J-10 deletion extended | DONE `86d9121` |
| T13 | AI consent notice and purpose (D-MB8-04) | DONE `c18f5c6` |
| T14 | A24 controller (11 routes) and admin controller; route coverage | DONE `c18f5c6` |
| T15 | Board context serialiser (AM-091, CP-6) | DONE `c18f5c6` |
| T16 | Tag-suggest skeleton, enqueued from J-12 only while `ai.tagging.enabled` | DONE `86d9121` |
| T17 | Mobile: AI route group behind the flag, AI-01 shell, AI-10 history, five components, Account rows, kit, A24 client, Maestro flows | DONE `b576054` |
| T18 | Console: AI runs page, AI output type cell, provenance block, reason-gated output, nav | DONE `7fa485f` (ADM-21 and ADM-26 pages wait on P14, D-MB8-15) |
| T19 | Evaluation set, eval test, replay script, CI job `ai-eval` | DONE `03db867` |
| T20 | `infra/load/sql/ai-cost.sql`, AI log and Sentry redaction tests, NTF-67 payload builder | DONE `df5cbca` |
| T21 | Real adapters | SKIPPED: gate unmet (no decision-log rows closing OD-02 or OD-03; no sealed provider keys on staging) |
| T22 | Staging deploy, this record, decisions, statuses | Record and decisions DONE; staging NOT RUN (D-MB8-17) |

## Settings seeded (`014_mb8_ai_settings.sql`)

| Key | Value |
|---|---|
| `features.ai` | `{"enabled":false}` |
| `ai.routes` | every live capability on `fake` (`fake-vision-1`, `fake-image-1`, `fake-text-1`), region `local` |
| `ai.kill_switch` | `false` |
| `ai.paused_capabilities` | `[]` |
| `ai.providers` | `{"fake":{"enabled":true}}` |
| `ai.retention_days` | `{"input_days":7,"unkept_output_days":30}` (OD-10 default, PROPOSED) |
| `ai.run_history_days` | `365` (PROPOSED) |
| `ai.timeouts_ms` | room_analysis 60000, room_redesign 300000, design_brief, moodboard, pro_brief, boq_draft, client_update 90000 |
| `ai.concurrency` | room_analysis, design_brief, moodboard 4; room_redesign, pro_brief, boq_draft, client_update 2 |
| `ai.intake` | `{"max_bytes":12582912,"min_edge":640,"mimes":["image/jpeg","image/png","image/webp"]}` |
| `ai.tagging` | `{"enabled":false,"confidence_floor":0.7}` |
| `limits.rate` (appended) | `ai_read_per_min` 120, `ai_write_per_min` 20 |

Not seeded: `ai.limits` and `ai.envelope_paise_month` (OD-08 open, D-MB8-03). Legal notice `ai_processing` / `ai-processing-0`, placeholder. Four inactive skeleton rows in `ai_prompts`.

## How a run works

1. `POST /ai/runs` (idempotent) passes, in order: the flag, the kill switch or a paused capability, an enabled route, a current AI consent, own and clean input files, dedupe within 10 minutes (replays the earlier run), the quota and the envelope (both skipped while absent), then inserts the row (a second active run gives 409 `AI_RUN_IN_PROGRESS` from the partial unique index) and enqueues `j30-{runId}`. Text is PII-stripped; `data_left_india` comes from the route region.
2. J-30 counts usage when generation starts, calls the adapter with per-call and total timeouts and the 5, 20, 60 s ladder on rate limit and unavailable, then the fallback; validates output with one stricter retry; for a redesign stores each concept as soon as it is made (status `partial`), checking for cancel between concepts.
3. Outputs are private `ai_output` files with the chip and XMP; nothing is applied to any state.

## Evaluation (T19)

`node scripts/ai-eval.mjs fake` on 27 Oct 2026: 16 cases, 16 as expected, 11 rejections, injection rejected 8 of 8, 0 leaked in accepted outputs, cost 0 paise. The first run caught "the price of cane is 90" passing the rate rule; fixed (D-MB8-14).

## Copy written for the build (D-MB8-16)

Not word for word from 68.2: consent-needed panel has no body (the sheet is the state); blocked-by-policy has no title, body from 68.10, actions "Choose another", "Continue without AI", "Write it myself"; background-complete action "Open"; partial-results "Dismiss"; cancelled body without the count when unknown; input-too-long has no title; professional limit-reached and failed variants; tones for four states; the AI-10 delete dialog without counts; "No {filter} yet."; the AI-10 load-failed title; "Saving", "Turning off", "We couldn't save your choice. Try again.", "Couldn't keep this. Try again.", "We couldn't check AI right now. Try again.", "Waiting to start", "done". The 68.4 sample date "Mon 29 Sep 2026" is a Tuesday; real dates use `formatDay`.

## Not verified or not built

- Staging deploy, the flag on staging, TestFlight and the founder walk: not run (W1 gate, unmerged branch). Walk script `TATVA-DOCS/17-BUILD-ROADMAP/phases/MB-8-TEST-SCRIPT.md`.
- Maestro `ai-consent.yaml` and `ai-history.yaml`: `maestro check-syntax` OK; not run (no simulator on this machine by rule).
- The local `tatva` database is not migrated to 0020; `ai-cost.sql` was run on a test database with the AI schema (0 rows, envelope absent, kill switch false).
- AI-10: placeholder tiles and session-only "Under review" (`AiRunSummary` has no image link or moderation field); no multi-select or rename; first page of 50 only.
- Console: `POST /admin/ai/settings` has no UI; the output image path through `/admin/files/:id` is intercepted in e2e, not checked against a real AI file.
- AM-058: the four 18-field entries in `14-MVP-DEFINITION/09` (room analysis, redesign, brief, moodboard) are still missing; W1 owns that file.
- Sentry alert on envelope reached: documented for MB-11, not configured.
- Merge with `main` (`80964c0`) conflicts in the kit gallery, decision log, contracts version and OpenAPI document (D-MB8-17).

## Founder walk

Not yet run.
