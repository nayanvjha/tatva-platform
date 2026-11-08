# Project Record Part 1 (PR-1): project record and the estimate

| Field | Value |
|---|---|
| Prompts | `TATVA-DOCS/17-BUILD-ROADMAP/phases/PROJECT-RECORD-PART-1/` |
| Plan | `TATVA-DOCS/33-PROJECT-RECORD/` (00 to 05), corrected by `PROJECT-RECORD-PART-1/02-FACTS-DECISIONS-AND-DEFAULTS.md` |
| Design | `DESIGN/02-DESIGN-SHEETS/src/tatva-project-record.html` |
| Decisions | D-PR1-01 to D-PR1-58 in `docs/decision-log.md` |
| Branch | `track-a/pr1-project-record` in `/Volumes/Crucial/Tatva/.wt-project-record`, cut from local `main` `7878883` |

## For phase PR1.1 (7 to 8 Nov 2026): data, contracts and deletion

**Gate.** The founder overrode the Track A Part 1 walk gate (D-PR1-01) in chat on 7 Nov 2026 and asked for PR1.1 to PR1.5 to run now. Recorded in the D-PR1-01 row.

**Numbers.** Migrations 0040 and 0041 and seed 032, as reserved on 7 Nov 2026 (`RESERVATIONS.md`); checked free on local `main` and every open branch before writing. Contracts stay 0.56.0 on the branch; the version is set at merge, with the entry under "Unreleased (track A, PR-1)".

### What was built

- `packages/db/migrations/0040_project_event_message_kind.sql`: `message_kind` value `project_event`; `messages_card_ck` dropped and re-added with `project_event`; `messages_project_event_ck` (client id, a non-empty fallback body and a `project_event` card naming its `event_id`; no sender needed, so a system event can post). Every check compares `kind::text`, as 0037 did.
- `packages/db/migrations/0041_project_record.sql`:
  - enums `project_status`, `project_estimate_status`, `project_line_kind`, `project_event_kind`;
  - `projects`, with the pair trigger `projects_pair_guard` (error `projects_pair_ck`), the partial unique index `projects_open_uq` (one `proposed` or `active` project per conversation), the composite FK to `design_versions` with both columns cleared together, and the state checks;
  - `project_estimates`, with one draft per project (`project_estimates_draft_uq`), the change reason rule from version 2, GST and totals checks, and the trigger `project_estimates_frozen`;
  - `project_estimate_lines`, with `amount_paise = round(quantity * rate_paise)`, the QuotationUnit list as a text check, unique `line_key` per version, `line_no` 1 to 300, and the trigger `project_estimate_lines_frozen`;
  - `project_events`, append-only for the API (SELECT and INSERT only);
  - grants: `tatva_app` writes projects, estimates and lines; `tatva_admin` reads all four; `tatva_worker` has all four rights for deletion.
- `packages/db/seeds/032_project_record_settings.sql`: `features.project_record` `{"enabled":false}`; `limits.rate` keys `project_create_per_day` 10, `estimate_send_per_hour` 6, `project_nudge_per_day` 1, each added only when missing (estimates).
- `packages/db/src/schema.ts`: Drizzle mirror of the four tables and enums, `M21_PROJECT_RECORD_TABLES` in `ALL_TABLES`.
- `apps/api/src/modules/settings/keys.ts`: `SETTING.projectRecordFeatures` (`features.project_record`).
- `packages/contracts/src/project-record.ts` (exported from `index.ts`): the shapes and pure helpers listed in the contracts CHANGELOG. `errors.ts` gains `PROJECT_STATE` and `ESTIMATE_STALE` (both 409). `conversations.ts`: `MessageKind` and `EXTRA_MESSAGE_KINDS` gain `project_event`, `Message` an optional `project_event` key. `events.ts`: six server events in all three maps. `openapi/project-record.ts` registered in the document, which was regenerated.
- `apps/worker/src/jobs/deletion.ts`: in `closeConversations`, the projects of a conversation erased whole are deleted before its messages and the conversation; a new exported step `keepProjects` clears the erased homeowner's design links and cancels the erased professional's open projects (`cancel_code = 'account_closed'`, a `project_events` row with no actor, and a `project_event` message with the fallback line and the card).

### Tests

| Command | Result |
|---|---|
| `pnpm --filter @tatva/contracts exec vitest run` | 22 files, 236 tests passed (new `project-record.test.ts`: 16) |
| `vitest run src/project-record.test.ts` in `packages/db` (new) | 21 passed |
| `vitest run test/deletion.test.ts test/deletion-diff.test.ts` in `apps/worker` | 13 passed (3 new deletion cases; the diff test seeds the four new person columns) |
| `pnpm check` (run as `pnpm format:check`, then `turbo run lint typecheck test --continue`, then `pnpm test:scripts`) | Format, lint, typecheck and test:scripts pass. Tests: contracts 236, core 258, design 161, ai 60, storage 11, tokens 4, web 301, mobile 2,070 all pass. db 186 passed and 6 failed, worker 82 passed and 40 failed, api 1,211 passed and 57 failed (after the two fixes below, rerun in isolation). Every failure is an upload to the shared local SeaweedFS, which answers 500 with "failed to find writable volumes" (its log); no failing test touches PR-1 code, and the J-10 deletion tests pass in the same run |

Fixes found by the full run: `migrator.test.ts` listed the `message_kind` values (now with `project_event`), and `apps/api/test/event-coverage.test.ts` needs the PR-1 events in `NO_EMITTER_YET` until PR1.2 emits them (`project_cancelled` is left out because the J-10 step already names it as a project event kind, so the text check finds it). An earlier full run also hit `@tatva/design` timeouts while another worktree's check loaded the machine; they passed on the next run.

The local SeaweedFS was not restarted: other worktrees share it. Before PR1.5 merges, `pnpm check` must be rerun green once its volumes are fixed (restart it or raise its volume limit).

The database tests cover: the enum value, the message check both ways, the pair trigger on insert and update, one open project per conversation, the state, title, cancel and design checks, one draft, the change reason rule, GST and totals checks, the amount check, a 300-line random cross-check of the contracts amount against PostgreSQL `round`, unique line keys, both frozen triggers (edit, insert, delete, status still moves, a draft can be discarded), a whole project removed with its rows, and the grants (`tatva_app` cannot UPDATE or DELETE `project_events`).

**Staging schema copy (step 6): skipped.** The staging Postgres service exposes only its private address (`postgres.railway.internal`; no `DATABASE_PUBLIC_URL` or TCP proxy), so a read-only `pg_dump --schema-only` from this Mac cannot connect. Adding a public proxy would change staging infrastructure, which this phase must not do. The fresh-database test (all 41 migrations and 32 seeds) stands in; PR1.5 applies the two files on staging through the normal deploy.

### Notes for PR1.2

- Until PR1.2 adds a `project_event` branch to `toMessage` and `lastMessageOf` in `apps/api/src/modules/conversations/conversation-views.ts`, a `project_event` row would reach every client as kind `project_event` with a null body. No such row can exist while the switch is off, except one written by J-10 for a professional's open project, and no project can exist yet. Map it as `document` is mapped: kind `text` with the stored `body` for a client that does not list the kind.
- The mobile client sends `EXTRA_MESSAGE_KINDS` in `x-tatva-message-kinds`, so a build from this branch now claims `project_event`. The card must be drawn (PR1.3 or PR1.4) before any build or update from this branch ships.
- Use `estimateLineAmount` and `computeTotals` for every stored amount; floating `Math.round(q * r)` disagrees with the database check on some halves.
- Postgres returns `numeric` and `bigint` as strings through postgres.js; parse `quantity`, `gst_rate_percent` and the paise columns with `Number` before handing them to contracts.
- Accept moves the project to `active`: set `accepted_estimate_version` and `accepted_at` in the same update, or `projects_accepted_ck` refuses it. Sending version 2 onward needs `change_reason` in the same update.
- Sending the first estimate should set `projects.professional_name` (D-PR1-15).

## For phase PR1.2 (8 Nov 2026): server routes, cards and notices

### What was built

- `apps/api/src/modules/project-record/` (controller, service, views, module; `ProjectRecordModule` appended to the app module). Every route is under `/api/v1`, answers NOT_FOUND while `features.project_record` is off, and NOT_FOUND to anyone who is not the homeowner or the professional's user on the project (a one-side route also answers NOT_FOUND to the other side when the active role matches; when it does not, the access policy answers 403 ROLE_REQUIRED).
- Routes: `POST /conversations/{id}/projects` (professional, 201), `GET /projects`, `GET /projects/{id}`, `PATCH /projects/{id}` (professional, while proposed), `PUT /projects/{id}/design` (homeowner), `POST /projects/{id}/cancel` (either side), `POST /projects/{id}/nudge` (professional, 204), `GET /projects/{id}/estimates`, `GET /projects/{id}/estimates/{v}`, `PUT /projects/{id}/estimates/draft`, `POST .../estimates/draft/fill-from-design`, `POST .../estimates/draft/fill-from-quotation`, `POST .../estimates/draft/send`, `GET .../estimates/{v}/diff?against={u}`, `POST .../estimates/{v}/accept`, `POST .../estimates/{v}/decline` (homeowner).
- Rules: a block between the pair freezes writes (409 PROJECT_STATE `reason: frozen`), reads stay; `screenText` on the title, payment terms, change reason, cancel reason, line labels, rooms and spec notes and finishes (422 BLOCKED_TEXT, never echoed); every state refusal is PROJECT_STATE with `details.reason` (`frozen`, `member_left`, `conversation_not_active`, `open_project`, `no_draft`, `nothing_waiting`, or the project status). Every write is one transaction with its `project_events` row; draft edits and fills write none (D-PR1-33).
- Cards: a `project_event` message per send, accept, decline and cancel, with the fallback line as the body. The event id is chosen first, so the message and the history row each take one insert (the API cannot update history). `conversation-views.ts` maps the kind for clients that list it and turns it into a text line for others, in the message list and the inbox preview (D-PR1-30).
- Notices NTF-71 to NTF-76 in the catalogue (group `messages`, `/record/{id}`); fixed push copy for the six codes in `@tatva/core` `PUSH_CODES` (D-PR1-29). Six analytics events emitted; `event-coverage.test.ts` no longer lists them as silent.
- Contracts: `CreateProjectBody.board_id`, `ProjectEventCardPayload.reason` and `cancel_code`, `ESTIMATE_INCOMPLETE` (422), the two-decimal fix (D-PR1-36), OpenAPI nudge route and optional `against`, document regenerated.

### Tests

| Command | Result |
|---|---|
| `vitest run test/project-record.e2e.test.ts` (apps/api, new) | 26 passed |
| `vitest run` route-coverage, event-coverage, conversations-send, notifications-matrix, pro-tools, notifications catalogue (apps/api) | 6 files, 55 passed |
| `vitest run src/project-record.test.ts` (contracts) | 18 passed (2 new) |
| `vitest run src/push.test.ts` (core) | 18 passed |
| `pnpm check` (run as `pnpm format:check`, then `turbo run lint typecheck test --continue`, then `pnpm test:scripts`) | Format, lint, typecheck (every package) and test:scripts pass. Tests: api 1,457, contracts 238, core 258, db 198, worker 148, web 301, ai 60, storage 11, tokens 4 all pass (SeaweedFS uploads passed this time). design 158 of 161 and mobile 2,065 of 2,070 failed only on timeouts while the machine load average was about 20 to 46 from other worktrees; run alone straight after on the same code, design passed 161 of 161 and mobile 2,070 of 2,070 |

The new suite covers, for every route, the homeowner, the professional and a stranger; the switch off on all sixteen routes; a blocked pair (reads fine, eight writes refused); stale accept (wrong total, wrong version, withdrawn version, already accepted); a sent version that never changes (route makes version 2, both database triggers refuse); totals equal the stored lines after every PUT, without GST, exclusive and inclusive; fill from design refusing a project with no linked or a deleted design; fill from quotation refusing another conversation's, another professional's, an unsent and an unknown document; screening of phones and links in title, label, room, spec note, terms, change and cancel reasons; one open project per conversation; cancel rules; card shape for a new and an old client and in the inbox; notices written; the three limits.

### Notes for PR1.3 (the app)

- `GET /projects` answers 404 while the switch is off: use that to hide "Start a project" and the Home rows.
- `/record/[id]` must join `PUSH_LINK_ROUTES` in `@tatva/core` with the screen (the mobile test checks every route is a screen). Until then a push tap opens the notification centre.
- Send errors: 422 ESTIMATE_INCOMPLETE `details.reason` `empty`, `unpriced` (`details.line_nos`, 1-based) or `change_reason`.

## For phase PR1.3 (8 Nov 2026): app screens and chat cards

**Native change: none.** No new dependency, no Expo plugin, no `app.json` or native config change (D-PR1-51). Every screen uses libraries already in `apps/mobile/package.json` (Expo Router, React Native, lucide icons, zod, the contracts and core packages). PR1.5 can ship this as an over-the-air update onto the existing TestFlight build. The app was never run on the laptop; all checks are Jest.

### What was built

- **Data:** `apps/mobile/src/lib/project-record.ts`: typed calls for every PR1.2 route (screen id in `X-Tatva-Screen-Id`), cache keys, `recordProblemOf` (NOT_FOUND, ESTIMATE_STALE, BLOCKED_TEXT, PROJECT_STATE with its reason, ESTIMATE_INCOMPLETE with `line_nos`, RATE_LIMITED, offline), money and date formats (`inr`, `signedInr`, `shortDay`), `quantityText` with `QUOTATION_UNIT_LABEL`, `specText`, `groupByRoom`, `asLineInput`, and `useProjects`, whose 404 is the switch read (D-PR1-39). Totals use `computeTotals` and `estimateLineAmount`; the diff comes from the server's `diffEstimates`. `x-tatva-message-kinds` already carried `project_event` (PR1.1).
- **Copy:** `apps/mobile/src/components/project-record/copy.ts`, every string from the sheet; the fixed accept line verbatim (`FIXED_LINE`).
- **Parts** (`parts.tsx`): the sheet's local parts built once: header, room heading, line row (amount never wraps), lines card, room groups, totals band, terms box, fixed line, reason quote, project row and skeleton, version row, the accept sheet, the status pills.
- **Routes and screen ids** (`screen-ids.ts`, appended): `record/[id]` PR-01, `record/[id]/estimate/[v]` PR-02, `record/[id]/changes/[v]` PR-03, `record/new/[conversationId]` PR-10, `record/[id]/edit` PR-11, `pro/records` PR-13, `record` (the homeowner's full list) PR-14 (D-PR1-43). `ScreenId` in contracts accepts the `PR` prefix (D-PR1-37); OpenAPI regenerated.
- **Homeowner:** PR-01 (proposed, active, change waiting, Files empty, cancel sheet, cancelled, not found, failed, blocked pair; design link sheet; board row); PR-02 (sent with Accept and Ask for changes, accept sheet with the fixed line carrying version and total, accepted, stale, decline confirm in the overflow, declined, offline, 360 fit); PR-03 (reason, totals with the computed signed difference, Added, Changed with the old amount struck and the field named, Removed, Unchanged count, terms and GST old and new, accept sheet, stale). "Ask for changes" fills the M-02 composer with "About the estimate: " (D-PR1-41). PR-14 "Your projects" above Continue on H-10 and H-11 (`HomeProjectsSection`, its own `GET /projects?limit=3`; `HomeContinue` untouched; D-PR1-46).
- **Professional:** "Start a project" row first in the composer Tools menu (switch on, conversation active and writable; disabled with the open project's title, D-PR1-42); PR-10 (name 1 to 80 with counter, board shared here, design row, BLOCKED_TEXT under the field, open project and not active states); PR-11 (empty draft, lines by room, Add or edit line sheet with a two-decimal quantity field (D-PR1-45), unit select, rate in rupees stored as paise, size and finish; Fill from design disabled with the reason when no design is linked; Fill from quotation only with a sent quotation; GST select; payment terms; totals; debounced autosave (D-PR1-47); Send sheet for version 1, change reason from version 2; an unpriced line blocks Send and is named; BLOCKED_TEXT placed under the terms or the line (D-PR1-48); 360 fit). PR-01 for the professional (D-PR1-40). PR-13 on the professional Home (slot `projects` after `enquiries` in `P10_SLOTS`) and the full list on `pro/records`.
- **Cards:** `components/messaging/ProjectEventCard.tsx` and the `project_event` branch in `MessageRenderer`: one layout per kind (proposed, estimate sent, accepted, change sent, change accepted, declined, cancelled, account closed with no sender), amounts labelled "Estimate total", "Agreed amount" or "New total", none on a cancelled card. Tap opens PR-01, PR-03 for a change (homeowner) or PR-11 after "asked for changes" (professional). A message without the payload shows its fallback text.
- **Push:** `/record/[id]` added to `PUSH_LINK_ROUTES` in `@tatva/core` (D-PR1-38); the core test checks NTF-71's link and the mobile test checks the route file exists.

### Tests

| Command | Result |
|---|---|
| New Jest files (10): `copy.test.ts` 6, `pr01-project-home` 13, `pr02-estimate` 11, `pr03-changes` 4, `pr10-start` 7, `pr11-editor` 12, `pr13-projects-list` 6, `pr14-home-projects` 5, `messaging/project-event-card` 7, `lib/project-record.test.ts` 5 | 76 passed |
| `vitest run src/push.test.ts` (core) | 18 passed |
| `vitest run` (contracts) | 238 passed |
| Mobile `tsc --noEmit`, `eslint .`, token lint | clean |
| `pnpm check` (first as `pnpm check`, which stopped at `@tatva/design`; then `pnpm format:check`, `turbo run lint typecheck test --continue`, `pnpm test:scripts`) | Format, lint, typecheck (every package) and test:scripts (22) pass. Tests under a load average of about 13 to 35 from other worktrees: contracts 238, core 258, db 198, worker 148, web 301, ai 60, storage 11, tokens 4 pass; api 1,446 passed with one file (`track-c-eligibility-sweep.e2e`) failing on a 60 s hook timeout; design 156 of 161 and mobile 2,133 of 2,146 failed only on timeouts (one PR-11 test hit the 20 s limit on the real autosave wait and the next tests in that file cascaded; PR-11 now sets a 60 s timeout). Rerun alone straight after on the same code at a load of about 3: mobile 2,146 of 2,146, design 161 of 161, the api eligibility file 11 of 11 |

The copy scan reads `copy.ts` and `ProjectEventCard.tsx` for escrow, protected, guaranteed, secure payment, paid and due to Tatva, and for em dashes. The 360 dp checks render PR-02 and PR-11 at 360 wide and assert amounts are one line with no fixed width, labels flex and wrap, the bar holds two full-width buttons and the fill buttons share a wrapping row.

### Notes for PR1.4 (the console) and PR1.5

- The console reads the same shapes; `ScreenId` now allows `PR`, but ADM-PR-01 and ADM-PR-02 are `ADM-` ids. Reuse `diffEstimates`, `computeTotals` and `QUOTATION_UNIT_LABEL` for the read-only estimate tab; the app's copy is in `copy.ts` if wording should match.
- PR1.5 phone walk needs the switch on for staging and a verified test professional with an active conversation; the update is JavaScript only.
- Open: the verified mark on PR-01 (D-PR1-49), sharper list rows (D-PR1-44).

## For phase PR1.4 (8 Nov 2026): console read-only project view (ADM-PR-01)

**Layout PROPOSED.** ADM-PR-01 was not drawn in PR1.0. It is built from `tatva-admin-shell.html` and `tatva-admin-operations.html` (the ADM-25 record frame) with the PR-02 estimate content, read only (D-PR1-58).

### What was built

- **API** (`apps/api/src/modules/project-record/project-record-admin.controller.ts` and `.service.ts`, registered in `ProjectRecordModule`):
  - `GET /api/v1/admin/projects/{id}`: header (title, status, homeowner and professional by account id and display name, the business name snapshot, design and board links, agreed version, cancel facts, frozen), every version that left the professional with lines, totals, GST, terms and change reason (oldest first; the draft is not shown, `has_draft` says one exists), and the history (oldest first, at most 500 rows, no free text). 404 NOT_FOUND for an unknown or malformed id. The switch does not hide it (D-PR1-57).
  - `GET /api/v1/admin/projects?conversation_id=`: the projects of one conversation, newest first, titles and states only.
  - Both need `X-Access-Reason` and write one `audit_log` row in the read's transaction before data returns: `project.view` (entity `project`) and `project.list` (entity `conversation`) (D-PR1-53). No admin write route exists for projects.
  - Role guard: rows 101 and 102 in `ADMIN_OPS_ROUTES` (`packages/core/src/admin-ops.ts`), read with `rolesFor` as the admin-ops routes do; Ops, Support and Super admin allowed (D-PR1-52).
- **Contracts** (`project-record.ts`, appended): `AdminProjectPerson`, `AdminProjectEvent`, `AdminProjectRecord`, `AdminProjectListQuery`, `AdminProjectListItem`, `AdminProjectList`, `ADMIN_PROJECT_EVENTS_MAX`. OpenAPI routes registered and the document regenerated. CHANGELOG under "Unreleased (track A, PR-1)".
- **Console** (`apps/web`):
  - `src/app/console/(app)/projects/[id]/`: `page.tsx` (staff only, UUID check), `ProjectRecordScreen.tsx` (access reason dialog over a skeleton, reason reused for 30 minutes, not found and failed states), `ProjectRecordView.tsx` (header block, version tabs, the chosen version's facts, change reason, lines table with room, quantity and unit label, rate and amount, totals, payment terms, history with time and actor). The only buttons are the version tabs.
  - `src/lib/project-record-admin.ts`: copy, status labels, `inr`, `quantityText` (`QUOTATION_UNIT_LABEL`), `gstText`, `totalsRows` ("Agreed amount" on the accepted version, else "Estimate total"), `totalsMatch` (`computeTotals`), `eventLine`.
  - The way in (D-PR1-56): `src/components/admin/ConversationProjects.tsx`, shown in the message report case (ADM-26, `reports/[id]/ReportCase.tsx`) under the conversation excerpt, read with the case's access reason; nothing shows when the conversation has no project.
- **Route coverage**: the two routes added to the surface list in `route-coverage.test.ts`; the RBAC matrix count is 87 staff routes and the audit coverage count 25 actions.

### Tests

| Command | Result |
|---|---|
| `vitest run test/project-record-admin.e2e.test.ts` (apps/api, new) | 9 passed: support reads the whole record (every sent version, lines, totals equal `computeTotals`, GST, terms, change reason, history with actors, no draft) and each view writes one `project.view` row with the staff id and reason; ops and super admin audited under their own ids; no session and a member's app session (homeowner and professional) 401 with no audit row; no access reason 400 with no audit row; unknown and malformed id 404; readable with the switch off; the conversation list audited as `project.list`, empty for a conversation with none, 400 without the query; no write method on the route |
| `vitest run` route-coverage, admin-rbac-matrix, admin-audit-coverage (apps/api) | 23 passed (surface gains the two routes; 87 staff routes; 25 audited actions) |
| `vitest run src/project-record-screens.test.tsx` (apps/web, new) | 10 passed: header with both people linked, audited notice, every version in the picker and each version rendered (lines, unit labels, totals, GST, terms, reason), history with time and actor in order, no form or input and the only buttons are the version tabs, a totals mismatch shown as a fact, cancelled, frozen, former member and no versions, the report case links, and the copy scan (no escrow, protected, guaranteed, secure payment, paid, due to Tatva or em dash in source or rendered page) |
| `vitest run` (contracts) and `src/admin-ops.test.ts` (core) | 238 and 18 passed |
| `pnpm check` (run as `pnpm format:check`, then `turbo run lint typecheck test --continue`, then `pnpm test:scripts`) | Format, lint and typecheck (every package) and test:scripts (22) pass. Tests: api 1,466, contracts 238, core 258, db 198, worker 148, web 311, ai 60, storage 11, tokens 4 all pass. design 155 of 161 and mobile 2,142 of 2,146 failed only on timeouts (load average up to about 14 from other worktrees); rerun alone straight after on the same code: design 161 of 161, mobile 2,146 of 2,146 |

### Notes for PR1.5

- The view is reached only from a message report case. If staff need to open a project from a person record, a later Part can add an additive `GET /admin/projects?user_id=` (not built).
- No staff account was created anywhere real; the test sessions are fixtures in the test database.

## For phase PR1.5

- Founder asked in chat (7 Nov 2026) to run PR1.1 to PR1.5 and push to main with a TestFlight update, and answered "Push all" for the other unpushed commits on local main.
- Main moved twice during the phase; `main` was merged into the branch each time (`6b0adf1`, `e545f65`) and `pnpm check` rerun: 40 of 40 tasks green (api 1,475, worker 148, mobile 2,146, design 458, web 393, contracts 252, db 198, core 258; test:scripts 22). One earlier run failed only the timing-based `delete-account.test.tsx` "locked" case, which passed alone.
- Contracts 0.59.0 (`6604a08`). Merge into main `f21c60e`; pushed `05a4cc9..f21c60e` (95 commits including PS-1 and the DS work), then `a095ed4`.
- CI run 42446475304 on `f21c60e` failed on the secret scan only (gitleaks generic-api-key on the fixed line-key UUIDs in `project-record.test.ts`); `a095ed4` allows exactly those lines (D-PR1-59). CI 42448624468 and images 42448624474 succeeded on `a095ed4`. Railway skipped `f21c60e` and deployed `a095ed4`.
- Staging: api, worker, web, edge and edge-admin SUCCESS on `a095ed4`. The api log shows migrations 0039, 0040, 0041 applied and seed 032 seeded. `features.project_record` appended to the api `STAGING_FEATURES` (17 entries; staging only); api redeploy SUCCESS.
- Smoke (`staging-act` style script, no code or token printed), homeowner 9000000003 and stranger 9000000004: homeowner `GET /projects` 200, homeowner unknown project 404, stranger unknown project, its estimates and its cancel 404, stranger own list 200: 6 of 6 pass. Professional half (create, draft, send, accept, stale accept, version 2, diff, cancel) BLOCKED: no staging test number is a verified professional (D-PR1-61); covered locally by `project-record.e2e` (26).
- EAS update group `815a2aca-f0a9-4bc5-8698-1584a6541750`, runtime 0.3.0, channel preview, both platforms. No native change since the last update base `06bc306`.
- Walk: `TATVA-DOCS/17-BUILD-ROADMAP/phases/WALK-PR1.md` (R-801 to R-819) and tracker https://claude.ai/artifact/NUUDcre64Yf8aiEu77dAtV (private until shared).
