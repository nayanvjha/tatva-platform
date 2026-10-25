# Phase 10 (P10 Safety: block and report): implementation record

Plan: `TATVA-DOCS/17-BUILD-ROADMAP/phases/P10-PLAN.md` (25 Oct 2026, written in phase 5.0; it wins over `02-MASTER-ROADMAP.md` "## P10 Safety (block and report)" where they disagree) and the frame list `phases/.p10-design-frames.txt` (191 frames, 95 in scope). Build prompts: `phases/PART-5/`, phases 5.0 to 5.8. Specification: SRS §21 Block and Report (SAFETY-001 to 013), ACCOUNT-001, MSG-009, MSG-010; `07-TATVA-MVP-DATABASE.md` §3.12; `08-TATVA-MVP-API.md` §2.13; `11-TATVA-MVP-NOTIFICATIONS.md` principle 1.14 and §4.7; `13-TATVA-MVP-ANALYTICS.md` §2.3.7. Status key as in the P1 record. Decisions `D-P10-01` onward in `decision-log.md`.

## Scope

Members control who can reach them and can tell Tatva about a problem:

- **Block:** from a conversation (M-02) or a profile (H-32). Both ways and silent: no enquiry, message, call link or decline across a block; each drops out of the other's Discover lists and home; a direct link to the profile still opens with contact off. Unblock from A-09 Blocked people restores messaging in the same conversation.
- **Report:** a person, a message, a project or a photo (A-22), six reasons, an optional note (required for "Something else"). The reporter is never named. Three distinct reporters hold a message, project or photo pending staff review; a person is never hidden by reports.
- **Not here:** the staff queue and decisions, restore in the product and the outcome notice to the reporter (P14); push and the notification list (P11); email (cut); board and AI output targets (Amendment A).
- **How it is checked:** the app never runs on the laptop (founder rule, 24 Oct 2026). jest and typecheck prove the code; the founder walks it on the iPhone through TestFlight (phase 5.8).

| Part 5 phase | What | Status |
|---|---|---|
| 5.0 | Detailed plan and design extraction (no code) | IMPLEMENTED (`P10-PLAN.md`, `.p10-design-frames.txt`) |
| 5.1 | Data, contracts and pure rules (T01 to T09) | IMPLEMENTED (this record) |
| 5.2 | Blocks API (T10 to T13) | IMPLEMENTED (this record) |
| 5.3 | Block effects (T14 to T18) | IMPLEMENTED (this record) |
| 5.4 | Reports and auto-hide (T19 to T25) | IMPLEMENTED (this record) |
| 5.5 | Kit (T26 to T30) | IMPLEMENTED (this record) |
| 5.6 | Entry points and host states (T31 to T37) | IMPLEMENTED (this record) |
| 5.7 | Blocked people and author side (T38 to T41) | IMPLEMENTED (this record) |
| 5.8 | Verify, deploy, TestFlight, records (T42 to T48) | IMPLEMENTED: on staging, TestFlight build 5, ready for phone test |

## Phase 5.1 (25 October 2026): data, contracts and pure rules

The founder's Part 4 phone walk had not been reported, so there were no 4.x fixes (T00a onward) to make first (D-P10-36).

| Task | What was built | Status |
|---|---|---|
| T01 Migration 0011 | `packages/db/migrations/0011_safety.sql`: enums `report_target`, `report_reason`, `report_status`, `report_severity`, `moderation_source`, `moderation_target`, `moderation_action_type` (`moderation_reason_code` from 0001 reused); `blocks` (pair primary key, `blocks_not_self_ck`, cascades with the user rows); `reports` (note 1 to 1,000, decision check, `reports_dedupe_uq` while open or in review, no consultation column, D-P10-02, D-P10-34); `moderation_actions` with every 07 check (actor, automated hold only, note for staff, no-violation, suspend reasons, automated reasons); eight indexes including `reports_reporter_idx` for L-24 (D-P10-05); `set_updated_at` on reports; grants (app and worker insert and remove blocks, file and update reports, insert actions; staff read only until P14) and `UPDATE (moderation_hidden_at) ON messages` for the app (D-P10-12) | IMPLEMENTED |
| T02 Drizzle and the both-ways check | `schema.ts`: the seven enums, `blocks`, `reports`, `moderationActions`, `M8_SAFETY_TABLES` in `ALL_TABLES`. `packages/db/src/blocks.ts`: `blockedBetweenSql(a, b)` and `notBlockedSql(a, b)` over column references or positional parameters, checked before splicing (D-P10-03, D-P10-04) | IMPLEMENTED |
| T03 Migrator tests | "0011 safety (P10)": no self block, pair unique, mutual blocks and one-sided unblock read both ways through the helper, the helper refuses unsafe text; note length, decision check, dedupe while open and a new report after a decision; every moderation action check; grants including the one messages column | IMPLEMENTED |
| T04 Settings | `SETTING.safetyLimits` (`limits.safety`) with `SafetyLimitsSetting`; `settings-keys.test.ts` parses the seed through its table-driven case | IMPLEMENTED |
| T05 Contracts 0.23.0 | `packages/contracts/src/safety.ts`: `SafetyLimitsSetting`, `ReportTarget`, `ReportReason`, `ReportStatus`, `ReportSeverity`, `CreateBlock` (exactly one id), `BlockedUser`, `BlockCreated`, `BlocksQuery`, `BlockedUserPage`, `CreateReport` (one of `target_id` or `professional_id`, the latter for a person only; note required for other; `context` empty only), `ReportCreated`, `ReportExistsDetails`. `ConversationSummary.read_only_reason` (D-P10-15), `Message.hidden_state` and `reported_by_me` (D-P10-12, D-P10-25), `ProfileViewer.reported_at`, `ProjectViewer` and `PortfolioProjectPublic.viewer` (D-P10-14). OpenAPI `openapi/safety.ts` registers the four routes (404 until 5.2 and 5.4); document regenerated (D-P10-35) | IMPLEMENTED |
| T06 Rules | `packages/core/src/safety.ts`: `REPORT_REASONS` (A-22 order and labels), `reportTitle`, `reportNoteProblem`, `REPORT_NOTE_COUNTER_FROM` 900, `initialSeverity` (D-P10-08), `distinctReporters`, `autoHideOutcome` (hold once at the threshold, never a person, D-P10-09), `holdReason` (SRS C-23), `copyrightPublishingSuspended` (D-P10-29) | IMPLEMENTED |
| T07 Notice copy | `packages/core/src/notifications.ts`: `ntf33MessageUnderReview`, `ntf33PhotoUnderReview`, `ntf33DedupeKey` (D-P10-22, PROPOSED); `ntf15PortfolioProjectAutoHidden` (from P6) fits as is | IMPLEMENTED |
| T08 Server events | `block_created` (`source_screen_id`, `blocker_role`), `block_removed` (none), `report_created` (`report_id`, `target_type`, `reason`, `has_note`, `source_screen_id`); entity and actor maps | IMPLEMENTED |
| T09 Records | This record; `decision-log.md` D-P10-01 to D-P10-36 | IMPLEMENTED |

Wiring so the new fields are always present: the API fills `read_only_reason` on every inbox row and `hidden_state` on every message from the latest hold or hide (`conversation-views.ts`); `reported_by_me`, `reported_at` and the project `viewer` are false or null until phases 5.3 and 5.4. The kit's hidden sample message is a `removed` one. Mobile fixtures gained the new fields.

### Index check (EXPLAIN, a temporary database with 20,000 users, 5,000 blocks and 20,003 reports)

| Query | Plan |
|---|---|
| Both-ways block check (`blockedBetweenSql`) | Two index scans on `blocks_blocked_idx`, one per direction |
| The caller's blocks, newest first | `blocks_pkey` on the blocker, then a small sort |
| Distinct open reporters on one target | `reports_target_idx` |
| A reporter's reports in the last 24 hours | Index-only scan on `reports_reporter_idx` |

### Tests added

| Suite | Count | Covers |
|---|---|---|
| `packages/db` migrator "0011 safety (P10)" | 4 | Blocks and the both-ways helper, report checks and dedupe, moderation action checks, grants |
| `packages/contracts` `safety.test.ts` | 4 | Seeded limits, block shape, report targets, note and context, event props without other people's ids or text |
| `packages/contracts` (updated) | 2 | OpenAPI paths include `/blocks`, `/blocks/{userId}`, `/reports`; fixtures with the new fields |
| `packages/core` `safety.test.ts` | 14 | Reasons and titles, the note rule (8 cases), severity, the auto-hide table, the hold reason, the copyright rule, the NTF-33 review copy |

### Decisions (this phase)

D-P10-01 to D-P10-36 (`decision-log.md`). REVIEW for the founder: D-P10-02 (no consultation context), D-P10-08 (severity), D-P10-11 (photo hold through the held state), D-P10-16 (neutral footer, unblock only in Account), D-P10-17 (no Undo), D-P10-18 (labels), D-P10-20 ("Also block"), D-P10-21 (no V4), D-P10-22 (NTF-33 review copy), D-P10-25 (reported-by-me facts), D-P10-30 (clean-up CLI), D-P10-32 (extra test numbers), D-P10-36 (Part 4 walk pending).

### For phase 5.2

- Build `apps/api/src/modules/safety` for `POST /blocks`, `GET /blocks`, `DELETE /blocks/{userId}` with the contracts in `@tatva/contracts` `safety.ts`; limits from `SETTING.safetyLimits` counted from `blocks` (there is no `created_at` index on `blocks` beyond the primary key on the blocker: the day count scans the caller's own rows, at most a few dozen).
- `blockedBetweenSql` is in `@tatva/db`; use it in SQL text with positional parameters or columns. For Drizzle templates, splice it with `sql.unsafe` exactly as the visibility helpers are.
- Who can be blocked is D-P10-27; the 404 body must equal the unknown-id body.
- Add the routes to `apps/api/test/route-coverage.test.ts` and retitle it to include P10.
- `block_created` takes `blocker_role` (the caller's active role) and never the blocked id.

## Phase 5.2 (25 October 2026): blocks API

| Task | What was built | Status |
|---|---|---|
| T10 Module | `apps/api/src/modules/safety`: `SafetyModule` (in `app.module.ts`), `SafetyController` (one access rule for blocks: app session, active and suspended, any role; deletion pending is refused by the guard), `BlocksService`. Routes added to the pinned surface in `route-coverage.test.ts`, retitled "P1 platform to P10 safety routes" | IMPLEMENTED |
| T11 `POST /blocks` | One of `user_id` or `professional_id` (a professional id names its owner). Checks: known (404), self (422 `SELF_TARGET`, D-P10-37), visible (404 with the unknown-id body: a member the caller shares a conversation with, either side, or the owner of a public professional profile, D-P10-27), already blocked (409 `BLOCK_EXISTS`, also when two requests race), daily limit (429, D-P10-38). One transaction: insert, audit `block.create` (entity the blocked user, no before or after), event `block_created` (`source_screen_id`, `blocker_role`). No notification (SRS rule 5). 201 `{ blocked_user_id, created_at, blocked_user }` | IMPLEMENTED |
| T12 `GET` and `DELETE /blocks` | The caller's own blocks only, newest first, signed cursor (D-P10-40), `BlockedUser` naming (D-P10-39). DELETE removes only the caller's own row (a block the other person placed stays), 204, audit `block.remove`, event `block_removed`; no block or a malformed id is the unknown-id 404 | IMPLEMENTED |
| T13 Tests | `apps/api/test/blocks.e2e.test.ts` (Valkey db 8, phone prefix 9883) | IMPLEMENTED |

### Tests added

| Suite | Count | Covers |
|---|---|---|
| `blocks.e2e.test.ts` routes | 5 | E2E-28 at the API level (both ways, lists only your own, one-sided unblock, re-block); 400 shapes; unknown, invisible and unknown-professional 404s with one body; self in both forms; a public professional without a conversation; 409 repeat; DELETE 404s; L-23 at a lowered setting with `Retry-After` and an unblock freeing a place; paging and a forged cursor; "Former member" |
| `blocks.e2e.test.ts` access | 4 | Signed out 401 on all three; suspended may block, list and unblock; deletion pending 403 `DELETION_PENDING` on all three; a staff session 401 |
| `blocks.e2e.test.ts` privacy | 1 | Audit rows hold ids only; event props exactly as documented and never the blocked person's id; no notification |
| `route-coverage.test.ts` | (updated) | The three block routes in the surface |

### For phase 5.3

- `BlocksService` is exported from `SafetyModule`; the both-ways check for other modules is `blockedBetweenSql` from `@tatva/db` (spliced with `sql.raw` or `sql.unsafe`, positional parameters or columns only).
- Wire the block into `conversations.service.ts` (`blocked: false` at the send rules, after `PRO_NOT_ACCEPTING` in `startEnquiry`, decline) and `conversation-views.ts` (`readOnlyOf` and `conversationColumns`); discovery `query.ts` `scoped()` with the viewer; `public.service.ts` `viewerOf` and the project `viewer`; `NotificationService.emit` (D-P10-13); J-10.
- The blocks list query and the both-ways check both use indexes (5.1 EXPLAIN). The sweep for 5.3 can reuse `homeownerInThread()` from the blocks test as a pattern.

## Phase 5.3 (25 October 2026): block effects everywhere

| Task | What was built | Status |
|---|---|---|
| T14 Conversations | `conversation-views.ts`: `blocked` on every conversation row (`blockedBetweenSql` on the two participants), `readOnlyOf` passes it, `can_decline` false across a block, and `blockedBetween(runner, a, b)`. `conversations.service.ts`: `startEnquiry` refuses with `BLOCKED` (D-P10-41), `send` passes the real flag to `sendRefusal` (text and call link), `decline` refuses with `BLOCKED` before the state check (D-P10-42) | IMPLEMENTED |
| T15 Discovery, profile, project, home | `query.ts` `DiscoveryFilter.viewerId` with two `NOT EXISTS` on `blocks` inside `scoped()`; `DiscoveryService.run` and `PublicService.home` pass the member (D-P10-43). `viewerOf` gains `facts { blocked, reportedAt }` and gives `contact_disabled_reason = blocked` after `own_profile` and `account_restricted`; the profile and the project (now reading the optional session, D-P10-44) fill it | IMPLEMENTED |
| T16 Notifications | `NotificationService.emit` writes nothing when the actor and recipient are blocked either way; system notices without an actor are unchanged (D-P10-13) | IMPLEMENTED |
| T17 J-10 | `apps/worker/src/jobs/deletion.ts`: deletes the person's blocks both ways (the user row is a tombstone, so the cascade never fires) and nulls the notes of reports they made; reports and actions stay; header updated (D-P10-31) | IMPLEMENTED |
| T18 Tests | `apps/api/test/blocked-pair-sweep.e2e.test.ts` (Valkey db 9, phone prefix 9884) and a J-10 case | IMPLEMENTED |

### Tests added

| Suite | Count | Covers |
|---|---|---|
| `blocked-pair-sweep.e2e.test.ts` | 5 | The homeowner blocks, the professional blocks (identical answers for the homeowner), a mutual block needing both unblocks: enquiry, both sides' sends, call link and decline 403 `BLOCKED`; detail, messages and inbox rows readable with `read_only_reason = blocked` for both; list, search and home exclude the professional with matching totals while guests and other members still see them; profile and project by direct link with contact off; everything back after the unblock. NQA-06 (a member's notice across a block writes nothing, a system notice still goes). SAFETY-013 (another member's order unchanged by blocks and open reports) |
| worker `deletion.test.ts` | 1 | Blocks both ways erased, a third party's block kept; the erased reporter's note nulled, a report about them kept with its note |

A defect found by the sweep and fixed: `can_decline` stayed true across a block.

### For phase 5.4

- `POST /reports` goes in `SafetyController` with `Idempotency-Key` through `IdempotencyService.run`; active accounts only (a separate access rule from blocks).
- Hiding a message: `UPDATE messages SET moderation_hidden_at` is allowed for the app role (0011); the reads already blank hidden bodies and drop them from unread counts, and `hidden_state` follows the latest `moderation_actions` hold or hide on the message.
- Fill `reported_by_me` (message reads), `ProfileViewer.reported_at` and the project viewer's `reported_at` through `viewerOf(..., facts.reportedAt)`.
- A project hold is the status `held_for_review` only (D-P10-10); a photo hold is the file's `flagged` state plus `withholdPortfolioImage` (D-P10-11).
- `NotificationService.emit` ignores rows with an actor across a block, so author notices (system, no actor) always go.

## Phase 5.4 (25 October 2026): reports and the three-reporter hold

| Task | What was built | Status |
|---|---|---|
| T19 `POST /reports` | `ReportsService` and the route in `SafetyController` (active members only, SRS rule 18). Targets resolved per type (D-P10-28, D-P10-49): a member's message in the caller's conversation, a public project or photo (or one held by reports), a person they share a conversation with or a public professional (`professional_id` names the owner, D-P10-26). Checks in order with one 404 body, `SELF_TARGET`, `REPORT_EXISTS` with `report_id` (race-safe), L-24 (D-P10-47). Severity from the reason (D-P10-08), high on held content (D-P10-48). Audit `report.create` with the note redacted, event `report_created` | IMPLEMENTED |
| T20 Hold | At `auto_hide_distinct_reporters` distinct open reporters: a message gets `moderation_hidden_at` and NTF-33 (message review copy); a published project becomes `held_for_review` and gets NTF-15 (auto-hide copy); a photo's file becomes `flagged` with `withholdPortfolioImage` and the completeness refresh, and NTF-33 (photo review copy). Every open report on the target goes high with `auto_hidden_at`; one automated `hold` action with the most frequent reason; audit `moderation.auto_hide` (actor system). A person only gets the severity raise. Notices have no actor, so they reach the author whatever their blocks | IMPLEMENTED |
| T21 Reporter facts | `Message.reported_by_me` on history and poll reads (`reportedByMe(me)`); `ProfileViewer.reported_at` and the project viewer's `reported_at` from the caller's open report (D-P10-25) | IMPLEMENTED |
| T22 J-12 | `apps/worker/src/media/portfolio-hook.ts` writes one automated `hold` action (reason `unsafe_image`) per flagged portfolio image (D-P10-24) | IMPLEMENTED |
| T23 Copyright | `ReportsService.copyrightHides(subject)` with `copyrightPublishingSuspended` from core (D-P10-29); unused until P14 | IMPLEMENTED |
| T24 CLI | `apps/api/src/cli/safety.ts` `restore`, script `safety:cli` (D-P10-50) | IMPLEMENTED |
| T25 Privacy | A canary note never reaches audit, events or notifications; event props exactly the documented keys | IMPLEMENTED |

A finding recorded as D-P10-46: a message can only be reported by the other person in its conversation, so the message hold cannot be reached through the API in the MVP.

### Tests added

| Suite | Count | Covers |
|---|---|---|
| `reports.e2e.test.ts` | 10 | Idempotent replay, key reuse, missing key, 409 with the id; severity; 400 bodies (note for other, context, unknown target type, `professional_id` for content, note length); one 404 body for unknown message, someone else's message and an invisible person; 422 for own message, oneself and own project; L-24 with `Retry-After`; 401, 403 suspended and deletion pending, staff 401; the project hold (status, action, severities, 404 to others, profile list, NTF-15, audit, fourth reporter); the photo hold with the project kept published (NTF-33 copy); the message hold (under review for both, reported by the reporter, NTF-33 without actor, canary note, event keys); a person three times (severity only, no action, `reported_at` for the reporter only); the CLI (support refused, unknown, restore, reports stay open, second restore refused); the copyright count |
| worker `portfolio.test.ts` | (extended) | The J-12 automated hold action, once across retries |
| `route-coverage.test.ts` | (updated) | `POST /api/v1/reports` |

### For phase 5.5

- Contracts for the app: `CreateReport`, `ReportCreated`, `REPORT_EXISTS` details, `BlockCreated`, `BlockedUserPage`; reason labels, titles and the note rule from `@tatva/core` `safety.ts` (`REPORT_REASONS`, `reportTitle`, `reportNoteProblem`, `REPORT_NOTE_COUNTER_FROM`).
- Reads the screens need: `ConversationSummary.read_only_reason`, `Message.hidden_state` and `reported_by_me`, `ProfileViewer.contact_disabled_reason` and `reported_at`, `PortfolioProjectPublic.viewer`.
- The API answers `BLOCK_EXISTS` for a repeat block: the app shows it as success.

## Phase 5.5 (25 October 2026): safety kit

| Task | What was built | Status |
|---|---|---|
| T26 A-22 steps | `apps/mobile/src/components/safety/BlockReportSheet.tsx`: step 1 for a person (report row, block row, "Blocked" when already blocked); the report step with the target's title (`reportTitle`), a quote for a message or a 56 thumbnail and title for a project or photo, the six reasons from `REPORT_REASONS`, validation on tap ("Choose a reason."), the note with the counter from 900 ("950 / 1,000") and the limit line, required for "Something else", "Also block {first}" for a person (D-P10-20), the staff line for a message, the promise line; the block step with its four lines and a destructive-confirm "Block" named "Block {first}" (D-P10-54) | IMPLEMENTED |
| T27 A-22 states | Sending and Blocking (no dismiss while busy); 409 and 422 withdraw the form and leave Close; the report and block limits keep the step with the reason and "Contact support" only with a support address (C-25); a server failure keeps the input with "Try again"; offline turns the action off with the reason; the tablet panel | IMPLEMENTED |
| T28 Overflow | `safety/OverflowMenu.tsx`: `OverflowMenu` (a sheet of rows that closes before running an item) and `OverflowButton` ("More options") | IMPLEMENTED |
| T29 Host parts | `ReadOnlyFooter` `blocked` (a neutral Banner with the ban icon, "You can't message this person."); `ConversationRow` "Blocked" pill from `read_only_reason` (D-P10-52); `MessageBubble` `hiddenState` ("This message is under review." or "This message was removed by Tatva.") and `reportedByMe` ("You reported this message."), passed by the text renderer; `ContactBar` `blocked` ("You can't contact this professional."); `TextField` counter style `spaced` | IMPLEMENTED |
| T30 Blocked people parts and gallery | `safety/BlockedPersonRow.tsx` (`BlockedPersonRow`, `UnblockDialog`, D-P10-51); `safety/copy.ts` (`SHEET`, `AFTER`, `MENU`, `BLOCKED`); `safety/SafetyKit.tsx` in `app/dev/kit.tsx` | IMPLEMENTED |

### Tests added

| Suite | Count | Covers |
|---|---|---|
| `components/kit-p10.test.tsx` | 25 | Step 1 and already blocked; the six reasons in order; validation on tap; note required for other, trimmed, with Also block; message quote and staff line; project and photo titles; the counter and the limit; 409, 422, failure with Try again, the limit with support, offline; the block step and its limit; a quote with markup as text; the blocked footer, pill, both hidden states, the reported line, the contact bar; the blocked row, offline, the unblock dialog; the overflow |

### For phase 5.6

- `footerFor` in `ConversationScreen.tsx` still sends `blocked` to the suspended footer: map it to `{ kind: 'blocked' }`. Fix `lib/thread.ts` text send and `lib/messaging.ts` `enquiryProblem` for `BLOCKED`.
- Wire `BlockReportSheet` and `OverflowMenu` into M-02 (header overflow and long press), H-32 (top bar), H-34 and the image viewer; the long-press item reads "Report message" (C-4) and opens A-22 with the message target.
- Map API errors: `BLOCK_EXISTS` is success; `REPORT_EXISTS` is `already`; `SELF_TARGET` and 404 are `gone`; `RATE_LIMITED` is `limit`; network is `failed`.

## Phase 5.6 (25 October 2026): A-22 entry points and blocked states on host screens

| Task | What was built | Status |
|---|---|---|
| T31 Data layer | `apps/mobile/src/lib/safety.ts`: `safetyApi` (block, list, unblock, report), `blockOutcome` and `reportOutcome` (`BLOCK_EXISTS` is success; `REPORT_EXISTS` already; 404 and `SELF_TARGET` gone; `RATE_LIMITED` limit), `blockPerson`, `unblockPerson`, `reportTarget` with one idempotency key per sheet opening, `onSafetyChange` (D-P10-58). `components/safety/useBlockReport.tsx` hosts A-22 for a screen, shows the toasts, blocks after a report when "Also block" is ticked | IMPLEMENTED |
| T32 Part 4 gaps | `footerFor` maps `blocked` to the blocked footer; `lib/thread.ts` text send treats `BLOCKED` like a closed thread (draft kept, no retry, detail read again) and the call-link and decline paths read the detail again; `enquiryProblem` maps `BLOCKED`; `useThread` exposes a stable `refresh` | IMPLEMENTED |
| T33 M-02 | Header trailing holds Decline and the overflow ("More options": "View profile" for a professional counterpart, "Block or report"), none for a former member; the person is reported and blocked by `conversation_id` (D-P10-55); the long-press sheet adds "Report message" for the other person's messages only; the thread refreshes after a block or report | IMPLEMENTED |
| T34 M-01 and M-03 | The inbox row's "Blocked" pill comes from `read_only_reason` (5.5); M-03 shows "You can't message this professional" and keeps Send off when the profile says blocked or the send answers `BLOCKED` | IMPLEMENTED |
| T35 H-32 | A "More options" round button in the top bar (not on one's own profile), "Block or report" by `professional_id`; a guest signs in first (D-P10-59); the contact bar's `blocked` state; the reporter's banner "You reported this profile on {date}. Our team is reviewing it." | IMPLEMENTED |
| T36 H-34 and viewer | AppBar overflow "Report this project"; the viewer's "Report this photo" (D-P10-56); the contact bar's `blocked` state; the reporter's banner; refresh after a change | IMPLEMENTED |
| T37 Maestro | `apps/mobile/.maestro/block-report.yaml`, `maestro check-syntax` OK; not run | IMPLEMENTED |

API addition for D-P10-55: `CreateBlock` and `CreateReport` accept `conversation_id`; `otherParticipant()` in `apps/api/src/modules/safety/visibility.ts`; OpenAPI regenerated; API tests added to `blocks.e2e.test.ts` and `reports.e2e.test.ts`.

### Tests added

| Suite | Count | Covers |
|---|---|---|
| `conversation-screens.test.tsx` "M-02 block and report" | 8 | Overflow report by conversation with an idempotency key and the toast; block with the toast (no Undo) and the refreshed footer; long press "Report message" with the quote and the message id; own message Copy only; blocked footer without a composer; a send refused with `BLOCKED`; a held message under review with the reporter's line; no overflow for a former member |
| `profile-screens.test.tsx` "H-32 and H-34 block and report" | 7 | H-32 report by profile; block and re-read with the contact bar off; no overflow on one's own profile; guest to sign-in; blocked with the reporter's banner; H-34 project report and photo report from the viewer; H-34 blocked with the banner |
| `enquiry-screens.test.tsx` | 2 | `BLOCKED` mapping; M-03 blocked banner with Send off |
| API `blocks.e2e.test.ts`, `reports.e2e.test.ts` | 2 | Block and report by `conversation_id`, both sides; another's conversation is 404 |

### For phase 5.7

- `safetyApi.blocks(cursor)` and `unblockPerson(userId)` are ready for A-09 Blocked people; `BlockedPersonRow` and `UnblockDialog` are in the kit (5.5).
- After an unblock call `unblockPerson`, which notifies `onSafetyChange` and refreshes the badge.
- The author side: a held project already reads "Held for review" through the P6 mapping; check a held photo (file `flagged`) reads as held, not removed.

## Phase 5.7 (25 October 2026): A-09 Blocked people, author side, appeal gate

| Task | What was built | Status |
|---|---|---|
| T38 A-09 row | `app/(tabs)/account.tsx`: "Blocked people" in the Privacy group for both faces, with the count as its value and none at zero, read again after any block or unblock (D-P10-60); header comment updated | IMPLEMENTED |
| T39 Blocked people | `app/account/blocked.tsx` (MVP-D-068): intro line, the member's own blocks newest first with `BlockedPersonRow`, loading skeletons, empty, load failed with Try again, the unblock Dialog with "Unblocking", the row leaving with "Unblocked", "Couldn't unblock. Try again.", offline with Unblock off, "Show more" for a long list (D-P10-61); unblocking notifies `onSafetyChange` and refreshes the badge | IMPLEMENTED |
| T40 Author side and appeal | Held project and held photo read as held through the P6 owner views (D-P10-62), proved by API tests; the appeal stays a support contact behind the support address (D-P10-63) | IMPLEMENTED |
| T41 Maestro | `apps/mobile/.maestro/blocked-people.yaml`, `maestro check-syntax` OK; not run | IMPLEMENTED |

### Tests added

| Suite | Count | Covers |
|---|---|---|
| `lib/blocked-people.test.tsx` | 8 | Default with the intro and the homeowner line; loading; empty; load failed and Try again; unblock with the confirm, the DELETE, the toast, the row leaving and the change notice; unblock failure; offline; Show more |
| `lib/account-settings.test.tsx` | 2 | The row with a count and its route, no count at zero; a professional with "20+" |
| API `reports.e2e.test.ts` | (extended) | The owner reads a reported project as `held_for_review` and a reported photo as stage `held` |

### For phase 5.8

- Part 5 is complete on the code side: verify (access sweep over the four routes, block sweep completeness, privacy), extend `scripts/staging-act.mjs` (`block`, `unblock`, `blocks`, `report`, `report-project`), push, TestFlight build 5, `PART-5-TEST-SCRIPT.md`, records.
- The staging clean-up is `railway ssh --service api -- node dist/cli/safety.js restore ...` (as `docs/deploy.md` runs staff sign-up; needs the founder's SSH key, D-P6-116).
- The message hold cannot be reached with two people (D-P10-46): the test script shows the hold on a project or photo, with four or more test numbers (C-17).

## Phase 5.8 (25 October 2026): verify, deploy, TestFlight, test script

| Task | What was done | Status |
|---|---|---|
| T42 Sweeps | `apps/api/test/safety-sweep.e2e.test.ts` (7): the four safety routes for signed out (401), an active homeowner, the professional (by conversation), both roles with the other active, suspended (blocks yes, reports 403 `ACCOUNT_SUSPENDED`), deletion pending (403 everywhere), a stranger to the conversation (404) and a staff session (401). The blocked-pair sweep (5.3) still covers every route that returns people (D-P10-66). Privacy: the canary note test (5.4) and the request-log template test from P9 stand | IMPLEMENTED |
| T43 Stand-in script | `scripts/staging-act.mjs`: `block`, `blocks`, `unblock`, `report <conversation> <person\|last> <reason> [note]`, `report-project <id> <reason> [note]`; `staging-act.test.mjs` 5 tests (D-P10-64) | IMPLEMENTED |
| T44 Full check | `pnpm check` green; web rebuilt and Playwright run (table below). Maestro `block-report.yaml` and `blocked-people.yaml` pass `maestro check-syntax`, not run (D-P10-65) | IMPLEMENTED |
| T45 Push and deploy | `main` pushed (`e7adf55..5716c7b`); CI run 40215466538 green (secret scan, workflows, lint/typecheck/test/build, web smoke); every staging service on `5716c7b`; the api log shows "applied: 0011" | IMPLEMENTED |
| T46 TestFlight | EAS build `a270794c-d4e6-45c1-b956-6fcf2f8bcd51`, 0.1.0 build 5, FINISHED; submission `206b1ddd-d6a2-4741-a8f3-c940c7753f75` FINISHED with no error. Apple's processing is not visible from here | IMPLEMENTED |
| T47 Test script | `TATVA-DOCS/17-BUILD-ROADMAP/phases/PART-5-TEST-SCRIPT.md`: sections A (report from a conversation), B (block and both people's view), C (Blocked people, unblock), D (the professional's side), E (profile, project, photo, guest), F (a hold, optional: needs two more test numbers the founder adds), states worth trying, known and not in Part 5 | IMPLEMENTED |
| T48 Records | This record, `decision-log.md`, `development-phases.md` P10 row, `05-STATUS-AND-SEQUENCE.md` P10 row | IMPLEMENTED |

### Suites and counts (`pnpm check`, 25 Oct 2026)

| Suite | Count |
|---|---|
| api | 471 |
| mobile | 949 |
| web | 225 |
| worker | 49 |
| core | 98 |
| contracts | 60 |
| db | 32 |
| storage | 6 |
| tokens | 4 |
| scripts | 5 |
| Playwright (web rebuilt) | 176 passed, 10 skipped, 6 failed: all six `hosts.spec` (the `admin.localhost` name does not resolve on this Mac; unchanged since Part 3) |

### Staging deploy

| Service | Commit | State |
|---|---|---|
| api | `5716c7b` | SUCCESS, migration 0011 applied |
| worker | `5716c7b` | SUCCESS |
| web | `5716c7b` | SUCCESS |
| edge | `5716c7b` | SUCCESS |
| edge-admin | `5716c7b` | SUCCESS |

Smoke on `https://edge-staging-32ac.up.railway.app`: `GET /api/v1/health` 200, `/health/ready` 200, `GET /api/v1/professionals?limit=1` 200, `/` 200; signed out `GET /api/v1/blocks`, `POST /api/v1/blocks`, `DELETE /api/v1/blocks/{id}`, `POST /api/v1/reports`, `GET /api/v1/conversations` all 401; the console `healthz` 200.

### Still switched on (as in Part 4)

Test sign-in numbers on staging (9000000001 to 9000000003), search engines blocked, app links not yet set up.

### Founder decisions (REVIEW rows)

D-P10-02, D-P10-08, D-P10-11, D-P10-16, D-P10-17, D-P10-18, D-P10-20, D-P10-21, D-P10-22, D-P10-25, D-P10-30, D-P10-32, D-P10-36, D-P10-45, D-P10-46, D-P10-51, D-P10-52, D-P10-53, D-P10-55, D-P10-56, D-P10-61. The ones you would notice on the phone: neutral blocked footer for both people with unblocking only in Account (D-P10-16, D-P10-21); no Undo after a block (D-P10-17); "Block or report" as the menu label (D-P10-18); the "Also block" box (D-P10-20); the NTF-33 review wording (D-P10-22); a professional names a homeowner through the conversation (D-P10-55); the viewer's direct "Report this photo" (D-P10-56); a message is never held by reports in a two-person conversation (D-P10-46); seeing a hold needs two more test numbers you add (D-P10-32); the Part 4 walk was still pending when Part 5 started (D-P10-36).

### For Part 6 (P11 notifications)

- Push is next. On the iPhone it needs an APNs key in your Apple developer account, set up by you (Claude never registers keys); Android needs the FCM key.
- The notification list (A-13, `app/notifications.tsx` is still a placeholder) will show the rows Part 5 already writes: NTF-15 and NTF-33 review notices to authors, and Part 4's NTF-16, 17 and 18. `NotificationService.emit` already skips notices across a block (D-P10-13); the push sender must apply the same check again at send time (11 §3.1 line 140).
- Walk `PART-4-TEST-SCRIPT.md` and `PART-5-TEST-SCRIPT.md` on the iPhone before Part 6 starts; fold findings into 4.x or 5.x fixes first.
