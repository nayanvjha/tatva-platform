# Phase 9 (P9 Enquiry and messaging, P12 Call link in chat): implementation record

Plan: `TATVA-DOCS/17-BUILD-ROADMAP/phases/P9-PLAN.md` (25 Oct 2026, written in phase 4.0; it wins over `02-MASTER-ROADMAP.md` "## P9 Enquiry and messaging" and "## P12 Call link in chat" where they disagree) and the frame list `phases/.p9-design-frames.txt` (386 frames, 254 in scope). Build prompts: `phases/PART-4/`, phases 4.0 to 4.9. Specification: SRS §16 ENQUIRY-001 to 009, §17 MSG-001 to 018, CONSULT-006; `07-TATVA-MVP-DATABASE.md` §3.9; `08-TATVA-MVP-API.md` §2.11 and the call-link rule (line 1855); `11-TATVA-MVP-NOTIFICATIONS.md` §4.5; `13-TATVA-MVP-ANALYTICS.md` §2.3.5. Status key as in the P1 record. Decisions `D-P9-01` onward and `D-P12-01` onward in `decision-log.md`.

## Scope

Contact inside Tatva:

- **Homeowner:** starts an enquiry from a verified profile or project (M-03), reads and replies (M-01, M-02), sees a clear closed footer after a decline with the date to enquire again.
- **Professional:** sees new enquiries (P-10, M-01 "New enquiries"), accepts by replying or declines with a reason, and shares a Google Meet or Zoom link as a call card (P12).
- **Both:** text only, a one-time notice before sending a phone number, unread counts, a thread that refreshes every 10 seconds while open, offline reading, read-only threads when declined, closed, suspended or gone.
- **Not here:** images (cut), consultations (cut), push (P11), block and report (P10), staff access (P14), Amendment A cards.
- **How it is checked:** the app never runs on the laptop (founder rule, 24 Oct 2026). jest and typecheck prove the code; the founder walks it on the iPhone through TestFlight (phase 4.9).

| Part 4 phase | What | Status |
|---|---|---|
| 4.0 | Detailed plan and design extraction (no code) | IMPLEMENTED (`P9-PLAN.md`, `.p9-design-frames.txt`) |
| 4.1 | Data, contracts and pure rules (T01 to T09) | IMPLEMENTED (this record) |
| 4.2 | Start an enquiry and read conversations, API (T10 to T16) | IMPLEMENTED (this record) |
| 4.3 | Send, decline and call links, API (T17 to T22) | IMPLEMENTED (this record) |
| 4.4 | Lifecycle and wiring (T23 to T29) | IMPLEMENTED (this record) |
| 4.5 | Kit additions (T30 to T35) | IMPLEMENTED (this record) |
| 4.6 | M-03 and the Message action (T36 to T39) | IMPLEMENTED (this record) |
| 4.7 | M-01, tab badge, P-10 block, H-11 slot (T40 to T45) | IMPLEMENTED (this record) |
| 4.8 | M-02, decline and call link (T46 to T51) | IMPLEMENTED (this record) |
| 4.9 | Verify, deploy, TestFlight, records (T52 to T58) | IMPLEMENTED: on staging, TestFlight build 4, ready for phone test |

## Phase 4.1 (25 October 2026): data, contracts and pure rules

| Task | What was built | Status |
|---|---|---|
| T01 Migration 0010 | `packages/db/migrations/0010_messaging.sql`: enums `conversation_origin`, `conversation_status`, `message_kind` (text, system, call_link), `enquiry_decline_reason`; `conversations` with the pair unique and every 07 status check plus a note length check; `messages` with length, text, system, call-link and event checks; read-marker FKs (ON DELETE SET NULL); six indexes; `set_updated_at` on conversations; grants (app inserts messages but never edits or deletes them; the worker may erase; staff read only). No `message_attachments` (D-P9-10) | IMPLEMENTED |
| T02 Drizzle and migrator tests | `schema.ts` (`conversations`, `messages`, the four enums, `M7_MESSAGING_TABLES`); `migrator.test.ts` "0010 messaging": pair unique, new, active, declined, closed and decline-before-reply checks, note length, message kinds, 4,000 limit, 500 for call links, system lines without a sender, replay index, marker cleared when its message goes, grants, messages hold their conversation | IMPLEMENTED |
| T03 Contracts 0.22.0 | `packages/contracts/src/conversations.ts`: settings shapes, enums, `Counterpart` (professional or homeowner, never a phone or id), `ConversationSummary`, `ConversationList` (meta `unread_conversations`, `new_total`), `ConversationDetail`, `Message` (with `call_link`), `MessagesQuery` (cursor or since), `CreateConversation`, `SendMessage` (text or call link), `MarkRead`, `DeclineEnquiry` (note for other), error details. `refs.ts` split out of `discovery.ts` (D-P9-39). `ProfileViewer.conversation_status` and `HomeFeed.conversations` typed. Server events `enquiry_created`, `message_sent`, `enquiry_declined`. OpenAPI: seven routes registered (they answer 404 until 4.2 and 4.3) and the document regenerated | IMPLEMENTED |
| T04 Settings keys | `SETTING.messagingLimits` (`limits.messaging`), `SETTING.callLinkHosts` (`consult.call_link_hosts`), `limits.professional.first_reply_min_sample` and `limits.rate.messages_read_per_min` in their schemas; `settings-keys.test.ts` parses the seeds | IMPLEMENTED |
| T05 Rules | `packages/core/src/conversations.ts`: `sendRefusal` (P9-PLAN §5.2 order), `readOnlyReason`, `canDecline`, `isFirstReply` (a call link is not a first reply), `enquiryOutcome` (create, append, reopen, refuse), `reenquiryAfter`, `enquiryWindowStart`, `enquiryLimitResetsAt` | IMPLEMENTED |
| T06 Phone detector | `packages/core/src/phone-in-text.ts`: `findPhoneNumbers`, `containsPhoneNumber`, `maskPhoneNumber` | IMPLEMENTED |
| T07 Call-link validator | `packages/core/src/call-link.ts`: `validateCallLink` returning the broken rule, `callLinkHostLabel` | IMPLEMENTED |
| T08 Copy | `packages/core/src/messaging-notifications.ts` (NTF-16, 17, 18 in-app copy and dedupe keys, the NTF-16 push strings for P11, both decline label sets) and `message-preview.ts` (row previews and the reserved Amendment A strings) | IMPLEMENTED |
| T09 Records | This record; `decision-log.md` D-P9-01 to D-P9-41 and D-P12-01 to D-P12-07 | IMPLEMENTED |

### Index check (EXPLAIN, a temporary database with 3,000 users, 300 professionals, 2,700 conversations and 54,000 messages)

| Query | Plan |
|---|---|
| Professional inbox, newest first | `conversations_pro_idx` |
| Homeowner inbox, newest first | `conversations_ho_idx` |
| New enquiries, oldest first | `conversations_new_enquiry_idx` (partial) |
| History page | `messages_conv_idx` |
| Poll since a time | index-only scan backward on `messages_conv_idx` |
| Enquiry limit (24 hours) | `conversations_ho_idx` with a filter |
| L-20 messages in the last hour | index-only scan on `messages_sender_idx` |

`conversations_ho_created_idx` and `attachments_file_idx` from 07 are not created (D-P9-38).

### Tests added

| Suite | Count | Covers |
|---|---|---|
| `packages/db` migrator "0010 messaging" | 3 | Constraints, kinds, replays, markers, grants |
| `packages/contracts` `conversations.test.ts` | 8 | Settings, no files, send shapes, cursor or since, decline note, message and detail shapes, viewer and home feed, events without text |
| `packages/contracts` OpenAPI paths | updated | The five P9 paths |
| `packages/core` `messaging.test.ts` | about 70 cases | Send rules (14 rows), read-only reasons, decline, first reply, enquiry outcomes and windows, phone numbers (7 found, 9 ignored), call links (4 accepted, 21 refused, percent-decoding, wa.me), notification copy, previews |
| `apps/api` `settings-keys.test.ts` | 2 new keys | Seeds parse |

### Facts for later phases

- The call-link validator relies on the WHATWG `URL` the runtime provides: Node in the API, and Expo's built-in `URL` in the app. The server is the authority; the app only explains.
- `SharedInAppCopy` in `@tatva/core` covers the verification and ops groups; messaging copy uses its own `MessagingInAppCopy` with group `messages`. The API's catalogue adds NTF-16, 17 and 18 in 4.2 and 4.3.
- `HomeFeed.conversations` is typed but the API still returns `[]` until 4.4; `ProfileViewer` conversation fields stay null until 4.4.

## Phase 4.2 (25 October 2026): start an enquiry and read conversations

| Task | What was built | Status |
|---|---|---|
| T10 Module | `apps/api/src/modules/conversations` (`ConversationsModule` after `LeadsModule`): controller, service and `conversation-views.ts` (one SQL column list per conversation for a viewer, the summary, detail and message mappers). Five routes added to the route-coverage surface | IMPLEMENTED |
| T11 `POST /conversations` | Homeowner role, active state, `Idempotency-Key` through `IdempotencyService.run` (scope `POST /conversations`, replay re-reads the message). Unknown professional 404, own profile 422 `SELF_TARGET`, not public 422 `PRO_NOT_ACCEPTING`, inactive category or locality 400, first message shorter than `min_first_message_chars` 400 with `min`. An advisory lock per pair, then `enquiryOutcome`: create 201, append 200, reopen 201 after the wait (system line `enquiry_reopened`), refuse 409 `CONVERSATION_CLOSED` with `reason` and `reenquiry_after`. L-18 from the table (new and reopened in 24 hours) with `retry_after_s`, `resets_at` and `Retry-After`; L-20 from the table (messages in the last hour). The homeowner's marker moves to their message. NTF-16 (new, reopened) or NTF-17 (append); audit `conversation.enquiry_created` or `conversation.reopened` without text; event `enquiry_created` on 201 and 200 | IMPLEMENTED |
| T12 `GET /conversations` | Active role scope (homeowner side or professional side); `all` newest activity first, `new` (professional only) oldest first; `consultations` and `new` for a homeowner 400; signed cursor bound to side and filter; rows with counterpart, category, last message (snippet 100), unread count, `can_send`; meta `unread_conversations`, `new_total` (professional) | IMPLEMENTED |
| T13 `GET /conversations/{id}` | Participant in the active role (other role 403 `ROLE_REQUIRED` with `required_role`), non-participants 404; detail with locality, `declined`, `reenquiry_after` (homeowner), `read_only_reason`, `can_decline` | IMPLEMENTED |
| T14 `GET .../messages` | History by signed cursor (30 per page, newest page first, oldest first within), poll by `since` (at most 50, oldest first); both 400; `server_time` 10 s behind the clock (D-P9-43); L-19 from `messages_read_per_min`; `client_msg_id` on own messages only; call links mapped with host label and `replaced` | IMPLEMENTED |
| T15 `POST .../read` | Moves only the caller's marker, forward only; a message of another conversation 400; marks the caller's NTF-16 and NTF-17 rows for the conversation read (D-P9-17) | IMPLEMENTED |
| T16 Access suite | `apps/api/test/conversations-access.e2e.test.ts` | IMPLEMENTED |

### Tests added

| Suite | Tests | Covers |
|---|---|---|
| `apps/api/test/conversations.e2e.test.ts` | 10 | E2E-20 at the API level (create, replay, key reuse, NTF-16, audit and event without text), append (200, NTF-17, no audit), validation (minimum length, files, unknown, unverified, own profile), role and signed out, re-enquiry inside and after the wait, closed pairs, the 24-hour limit with appends not counted, lists per role with unread, filters and badge meta, read markers forward only and notification rows cleared, history pages, polls, cursor and since together, tampered cursor, no phone or counterpart id in lists |
| `apps/api/test/conversations-access.e2e.test.ts` | 7 | Participants read; other homeowner and professional 404 on every id route and lists; other active role `ROLE_REQUIRED`; suspended reads but cannot start, and the professional sees `counterpart_unavailable`; deletion pending refused; signed out 401 on all five routes; staff session 401 |
| `apps/api/test/conversations.ts` | helper | Verified professionals, homeowners, enquiries; clears the OTP buckets before each member |
| `apps/api/test/route-coverage.test.ts` | updated | Five P9 routes |

## Phase 4.3 (25 October 2026): send, decline and call links

| Task | What was built | Status |
|---|---|---|
| T17 `POST /conversations/{id}/messages` | Participant in the active role, active state. A replay of the sender's `client_msg_id` returns the stored message with `Idempotent-Replayed: true` and nothing else (D-P9-47); the same id in another conversation 400. `sendRefusal` with both members' states; L-20 from the table; the sender's marker moves to their message; the professional's first text sets `first_reply_at` and `status = active` (ENQUIRY-005); NTF-17 to the other side; `message_sent` with `is_first_reply` and `seconds_since_enquiry`. J-19 is enqueued from 4.4 (hook comment in place) | IMPLEMENTED |
| T18 Send rules end to end | Counterpart suspended 409 `counterpart_unavailable`; counterpart deleted 409 `closed` and shown as a former member; closed 409; declined 409 with `reenquiry_after` for the homeowner; suspended sender 403 at the gate; non-participant 404; a professional with suspended verification keeps messaging while new enquiries to them answer `PRO_NOT_ACCEPTING` (MVP-D-056, D-P9-06) | IMPLEMENTED |
| T19 Call links (P12.1-4) | `kind: call_link` with `url`: professional only (`ROLE_REQUIRED` for the homeowner), validated against `consult.call_link_hosts` (422 `CALL_LINK_INVALID` with `rule`), stored normalised (D-P12-08), never fetched; does not accept the enquiry (D-P12-03); older cards come back `replaced` | IMPLEMENTED |
| T20 `POST /conversations/{id}/decline` | Professional role and side; `status = new` only (409 `DECLINE_NOT_ALLOWED` with `current_status`, so a second call is 409); note required for `other`; system line `enquiry_declined` with the code; audit without the note (D-P9-48); NTF-18 with the thread label; `enquiry_declined` with `has_note` and `hours_since_enquiry`; answers the detail | IMPLEMENTED |
| T21 Notifications and events | NTF-17 one unread row per burst, a new row after reading; NTF-18 label only | IMPLEMENTED |
| T22 Privacy | `logger.test.ts` adds a messaging request (body, phone, call link and note never logged); `sentry-scrub.ts` and its test (D-P9-49); contract tests from 4.1 refuse free-text event props; canary checks in the e2e suite | IMPLEMENTED |

### Tests added

| Suite | Tests | Covers |
|---|---|---|
| `apps/api/test/conversations-send.e2e.test.ts` | 24 | E2E-21 (both sides, first reply accepts, events, polls), replay (one row, one event; reuse elsewhere refused), NTF-17 bursts, L-20 from settings with `Retry-After`, send rules (counterpart suspended, deleted, closed), MVP-D-056, non-participant and suspended sender, E2E-22 for all five reasons (detail, homeowner and professional refusals, NTF-18 label, system line, audit and event without the note, second decline 409), note for other, decline of an active enquiry, homeowner decline, call links (Meet and Zoom, no fetch, replaced, no link in notifications, audit or events), eight invalid link classes, homeowner call link, canary text never outside the thread |
| `src/common/logging/logger.test.ts` | +1 | Messaging request log |
| `src/common/logging/sentry-scrub.test.ts` | 1 | Sentry drops body, cookies, headers, query |
| `apps/api/test/route-coverage.test.ts` | updated | Seven P9 routes |

## Phase 4.4 (25 October 2026): lifecycle and wiring

| Task | What was built | Status |
|---|---|---|
| T23 System lines | API `systemLine` (4.2) for `enquiry_reopened` and `enquiry_declined`; `standing-lines.ts` `professionalStandingLine` for verification changes; the worker writes `member_left` the same way | IMPLEMENTED |
| T24 Former member, counterpart unavailable | Built in 4.2 and 4.3 (`is_former_member`, `counterpart_unavailable`); tested again through J-10 | IMPLEMENTED |
| T25 J-10 conversation step | `apps/worker/src/jobs/deletion.ts` `closeConversations` (D-P9-52); `deletion.service.ts` preview counts new and active conversations on either side | IMPLEMENTED |
| T26 J-19 | `@tatva/storage` `FIRST_REPLY_STATS_JOB`, `firstReplyStatsJobId`; `apps/worker/src/jobs/first-reply.ts` (median with `percentile_cont`, sample always, median from 10); registered in `apps/worker/src/main.ts`; the API enqueues after commit (D-P9-50) | IMPLEMENTED |
| T27 Verification hooks | `apps/api/src/cli/verification.ts` revoke and reinstate write the standing lines (D-P9-53) | IMPLEMENTED |
| T28 Viewer fields | `public.service.ts` `viewerConversation` and `viewerOf` (D-P9-54) | IMPLEMENTED |
| T29 Home feed | `GET /home` `conversations` (up to 3) and `is_first_run` (D-P9-55) | IMPLEMENTED |
| Shutdown fix | `apps/api/src/infra/infra.module.ts` waits for the queues before closing them (D-P9-56) | IMPLEMENTED |
| P9.11 (API part) | The P-10 count is `GET /conversations?filter=new` meta `new_total` (built in 4.2, D-P9-35) | IMPLEMENTED |

### Tests added

| Suite | Tests | Covers |
|---|---|---|
| `apps/worker/test/p9-jobs.test.ts` | 3 | J-10 closes with `member_left`, keeps messages and the other marker, tombstones the user; a pair erased whole when both have left; J-19 sample 9 gives no median, 10 gives 55 minutes, repeat runs change nothing |
| `apps/api/test/conversations-lifecycle.e2e.test.ts` | 5 | Viewer fields through new, declined inside and after the wait, own profile unchanged; Home first run then three recent; J-19 queued only after the professional's first reply; revoke and reinstate lines with the thread continuing; deletion preview count |
| `src/modules/discovery/public.service.test.ts` | +3 | `viewerOf` with open, waiting, after-wait and closed conversations |

## Phase 4.5 (25 October 2026): messaging kit

Nothing ran on the laptop (founder rule): every part is proved by jest and shown in the gallery (`app/dev/kit.tsx`, "Messaging (P9, P12)") for the TestFlight check.

| Task | What was built | Status |
|---|---|---|
| T30 Rows, bubbles, renderer | `components/messaging/ConversationRow.tsx` (51.1: name, verified mark, preview from `messagePreview`, time from `inboxTime`, one pill replacing the preview, bronze count, former member, screen-reader name); `ThreadParts.tsx` (`MessageBubble` text only and selectable with no data detectors, `DeliveryLine` sending, sent and failed with retry, `SystemLine`, `DaySeparator`, `NewMessagePill`, `copyText`); `MessageRenderer.tsx` (registry for text, system and call links, `systemText` per viewer side, decline note line, safe fallback for unknown kinds) | IMPLEMENTED |
| T31 Composer, header, footer | `Composer.tsx` (51.5: leading slot, field to six lines, Send 44 by 44, empty refusal, counter from 3,500, stop at 4,000, paused notice); `ConversationHeader.tsx` (51.6); `ReadOnlyFooter.tsx` (declined with date, re-enquiry, declined by you, former member per side, unavailable, suspended; action off when offline) | IMPLEMENTED |
| T32 Notice and decline | `PhoneNumberNotice.tsx` (sheet and banner fallback); `DeclineSheet.tsx` (five reasons, note required for Other with counter from 450, submitting, 409 and 403 leave Close, network keeps input, offline reason) | IMPLEMENTED |
| T33 Call link | `CallLink.tsx`: `CallLinkSheet` (Paste, clear, validation on blur or send, the one invalid sentence, the host confirmation, network, 429, closed, offline, Send new link), `CallLinkCard` (host text, Join with the external cue, Copy, Edit on the sender's latest card, sending, failed retry, replaced collapse, closed without buttons, offline reason, the receiver's recovery line), `JoinCallDialog` | IMPLEMENTED |
| T34 Badge and polling | `TabIcon` gains `badge` (9+); `Badge` gains `cap`; `lib/use-polling.ts` (D-P9-61); `lib/dates.ts` `dayLabel`, `inboxTime` | IMPLEMENTED |
| T35 Gallery | `components/messaging/MessagingKit.tsx` in `app/dev/kit.tsx` | IMPLEMENTED |

### Tests added

| Suite | Tests | Covers |
|---|---|---|
| `src/components/kit-p9.test.tsx` | 36 | Row name, unread, own prefix, Call link preview, pills, former member, New and 99+; tab badge 9+; hostile text stays text; hidden placeholder; registry and fallback; system lines per side; decline note; delivery states and retry; composer empty, counter, limit, paused; header link and former member; all seven footers and offline; phone notice; decline sheet (reasons, Other note, submit, 409, offline); call-link sheet (blur validation, paste and send, network, 429, closed, offline); card (host only, Join, recovery line, sending, Edit, failed retry, replaced, closed, offline); leaving dialog; pill; gallery |
| `src/lib/use-polling.test.tsx` | 4 | Immediate and 10 s polls, disable, background and return, no overlap, backoff and reset |

## Phase 4.6 (25 October 2026): M-03 and the Message action

| Task | What was built | Status |
|---|---|---|
| T36 Data | `apps/mobile/src/lib/messaging.ts`: `messagingApi` (create, detail, messages), `enquiryKeys` (D-P9-67), `enquiryProblem` (every answer to a state), `drafts` (D-P9-68), `phoneNotice` | IMPLEMENTED |
| T37 M-03 | `app/messages/new/[slug].tsx` and `components/messaging/EnquiryScreen.tsx`: strip (skeleton while loading), trade and area pickers (optional, trade prefilled), "Your message" with the countdown under 20 and the counter from 3,500, privacy line with or without the area, Send enquiry and Sending, draft restored, offline (the global banner, Send off with its reason), enquiry limit with "Go to messages", declined inside the wait, closed, 429, send failed (text kept, same key), not accepting and not found replacing the form, discard dialog, phone notice once, the professional-role offer. Success replaces with `/messages/{id}` (interim M-02, D-P9-64) | IMPLEMENTED |
| T38 Message action | `MessageAction.tsx` (`messageTarget`, guests return to M-03, homeowners to M-02 or M-03, professionals to the role offer; H-34 reads the profile on tap); `ContactBar` `open` and `waiting`; H-32 derives them from the viewer fields; `isReturnPath` accepts `/messages/new/{slug}` | IMPLEMENTED |
| T39 Maestro | `apps/mobile/.maestro/enquiry-start.yaml` written, not run (D-P9-30) | IMPLEMENTED |
| API | `ENQUIRY_LIMIT` details carry `limit` (D-P9-65); contract and e2e updated | IMPLEMENTED |

### Tests added

| Suite | Tests | Covers |
|---|---|---|
| `src/lib/enquiry-screens.test.tsx` | 16 | Default with prefilled trade and privacy line; countdown and too short; send with the trade, key, replace to the conversation and draft cleared; network failure keeps text and reuses the key and `client_msg_id`; limit with time and "Go to messages"; wait date; 422 and 404 replace the form; role offer; draft restored; discard dialog; phone notice then send as typed; `messageTarget`; contact bar open and waiting; return path; error mapping |
| `src/lib/profile-screens.test.tsx` | 3 updated | P8 placeholders replaced: the homeowner opens M-03, guests return to M-03 from H-32 and H-34 |

## Phase 4.7 (25 October 2026): the inbox, the tab badge, P-10 and H-11

| Task | What was built | Status |
|---|---|---|
| Contract and API | `ConversationSummary` gains `locality` and `enquiry_at` (D-P9-72); `toSummary` fills both; OpenAPI regenerated; e2e asserts the list fields and that a reopened enquiry waits from the reopening | IMPLEMENTED |
| Data | `apps/mobile/src/lib/inbox.ts`: `inboxApi.list`, `useInbox(owner, filter)` (focus, foreground and pull; Load more; in-memory snapshot per member and side, D-P9-71), the badge store (`useUnreadBadge`, `refreshBadge`, `useBadgeRefresh`, `markConversationRead`), D-P9-75 | IMPLEMENTED |
| M-01 | `components/messaging/InboxScreen.tsx` on `(tabs)/messages.tsx`: homeowner list; professional chips "All" and "New enquiries {n}" (opened on New by `?filter=new`); first run per role and verification; New cleared; six skeleton rows; refresh failed per role; error per role (code TVA-MSG-503 for professionals); offline with and without rows; Load more. `app/messages/on-hold.tsx` from A-17 (D-P9-74) | IMPLEMENTED |
| Row | `ConversationRow`: "Enquiry" tag, context line, "Waiting {age}" (`waitingAge` in `lib/dates.ts`), tabular time (D-P9-73) | IMPLEMENTED |
| Tab badge | `(tabs)/_layout.tsx` passes the unread count to `TabIcon` (9+) | IMPLEMENTED |
| P-10 | `components/messaging/EnquiryBlock.tsx` in the `enquiries` slot (D-P9-76) | IMPLEMENTED |
| H-11 | `conversations` slot first in `HomeownerHome` (D-P9-77) | IMPLEMENTED |
| Opened from | Rows push `/messages/[id]` with `from` M-01, P-10 or H-11 for `conversation_opened` in 4.8 | IMPLEMENTED |
| Maestro | `apps/mobile/.maestro/inbox.yaml` written, not run (founder rule) | IMPLEMENTED |

### Tests added

| Suite | Tests | Covers |
|---|---|---|
| `src/lib/inbox-screens.test.tsx` | 21 | Homeowner default and badge, first run, loading, open row (read at once, badge drop, `from`), error, offline empty, refresh failed, offline cached, cache per member, Load more; professional chips, tag and context, New with Waiting, `?filter=new` and Show all, empty verified and not verified, error code, refresh failed; on-hold inbox; badge refresh; P-10 block and its offline Reply |
| `src/components/kit-p9.test.tsx` | 1 changed, 1 added | Enquiry tag with preview and context; Waiting and no empty context line |
| `src/lib/home-screens.test.tsx` | 1 added | P-10 with new enquiries (focus mock now runs on mount) |
| `src/lib/home-h10.test.tsx` | 2 added | H-11 rows, `from`, All messages; absent without conversations |
| `src/lib/suspended.test.tsx` | 1 changed | "Read your messages" opens the read-only inbox |
| `src/lib/discover-screens.test.tsx` | 1 changed | Tab sets compared as sets (the badge refresh re-renders) |
| `apps/api/test/conversations.e2e.test.ts` | 2 changed | `locality`, `enquiry_at` and the reopened wait |

## Phase 4.8 (25 October 2026): M-02 and the call link

| Task | What was built | Status |
|---|---|---|
| T46 Thread data | `apps/mobile/src/lib/thread.ts` `useThread`: detail and newest page, earlier pages by cursor, 10 s `since` poll through `usePolling` while focused and in front, `mergeMessages` (D-P9-80); `messagingApi.send`, `markRead`, `decline` in `lib/messaging.ts` | IMPLEMENTED |
| T47 Send, retry, drafts, read | Optimistic bubbles with one `client_msg_id`, retry, 429 countdown, refusals with Edit (D-P9-81); draft per conversation; read marker at the bottom (D-P9-82) | IMPLEMENTED |
| T48 Homeowner face | `components/messaging/ConversationScreen.tsx` on `app/messages/[id].tsx`: default, enquiry-sent line, loading, no messages, gone 404, could not load, sending, not sent, not sent with a reason, limit, long and plain-text messages, earlier messages, arrival at the bottom and scrolled up (pill), offline, phone notice, declined (five reasons, note), re-enquiry open, declined while typing, former member, counterpart unavailable, not taking new enquiries, own suspension (D-P9-83, D-P9-85, D-P9-86, D-P9-89) | IMPLEMENTED |
| T49 Professional face | Strip and its variants, Decline, helper, "Reply to {first}", first reply collapsing the strip, active, send failed, 429, counter and limit, loading, failed with TVA-MSG-504, gone, former member, verification paused, re-enquiry line; DeclineSheet from the header with the 409 answer (D-P9-84) | IMPLEMENTED |
| T50 Call link | Composer button for the professional only while sending is allowed, CallLinkSheet (also "Edit link"), card on both sides, Join with the leaving dialog, could not open, copy, read-only threads | IMPLEMENTED |
| T51 Event and flows | `conversation_opened` (D-P9-88); M-03 success passes `from=M-03`; `.maestro/conversation-reply.yaml`, `decline.yaml`, `call-link.yaml` written, not run | IMPLEMENTED |
| Composer | `placeholder` option ("Reply to {first}") | IMPLEMENTED |

Not built: see D-P9-87.

### Tests added

| Suite | Tests | Covers |
|---|---|---|
| `src/lib/conversation-screens.test.tsx` | 40 | `mergeMessages`; homeowner: default with read marker and event, deep link source, loading, gone, could not load, empty guard, optimistic send, not sent and retry with the same id, limit countdown, declined while typing with Edit, plain and hostile text, earlier messages, 10 s poll, scrolled-up pill, declined with note, re-enquiry, former member, counterpart unavailable, not taking enquiries, own suspension, offline, draft restored, phone notice, Copy text, call link received (Join, open, copy) and could not open; professional: strip, strip with neither, first reply, decline and its 409, 429 and failed words, counter and limit, call link sent with Edit link, call link closed, failed and gone, verification paused, former member, re-enquiry line |
| `src/lib/enquiry-screens.test.tsx` | 1 changed | M-03 success opens M-02 with `from=M-03` |

## Phase 4.9 (25 October 2026): verify, deploy, TestFlight and records

| Task | What was done | Status |
|---|---|---|
| T52 Access sweep | `apps/api/test/messaging-sweep.e2e.test.ts` (9 tests): the 7 routes plus the call-link send for signed out, the homeowner and the professional participant, non-participants (404 on every id route; the decline route answers a homeowner 403 `ROLE_REQUIRED` first, D-P9-91), both roles with each active, suspended (reads and marks read, never writes; the professional's side closes), deletion pending (403 everywhere), a deleted counterpart after J-10 (D-P9-92) and a staff session (401 everywhere) | IMPLEMENTED |
| T53 Privacy | `apps/api/test/messaging-privacy.e2e.test.ts` (2 tests): `enquiry_created`, `message_sent` and `enquiry_declined` carry exactly their catalogue props; canaries in an enquiry, a reply, a decline note and a call link never reach notifications, audit rows or server events; `conversation_opened` is accepted with its five props and refused (`EVENT_INVALID`) with anything more. The request log and Sentry payloads are covered with the same canaries by `logger.test.ts` and `sentry-scrub.test.ts` (phase 4.3) | IMPLEMENTED |
| Bypass suite (SEC-07) | Already green from phase 4.3: core `messaging.test.ts` refuses 22 links (http, javascript:, data:, userinfo both ways, a backslash trick, a port, four IP forms, a trailing dot, over 480 characters, look-alike and suffix hosts, punycode and a homoglyph, a subdomain of Meet, wa.me even when configured) and decodes a percent-encoded host before checking; the API refuses 8 with `CALL_LINK_INVALID` and its rule, never fetches a link, and refuses a homeowner's link | GREEN |
| Maestro | `enquiry-start`, `inbox`, `conversation-reply`, `decline`, `call-link`: `maestro check-syntax` OK for all five; not run, replaced by the founder's TestFlight walk (D-P9-93) | WRITTEN |
| T54 Stand-in script | `scripts/staging-act.mjs` and `scripts/staging-act.test.mjs` (4 tests, `pnpm test:scripts`, now part of `pnpm check`, D-P9-94); staging host and test numbers only; not run against staging (D-P9-90) | IMPLEMENTED |
| T55 Full check | See the counts below | GREEN |
| T56 Push and deploy | `main` pushed at `4e51768`; CI green (secret scan, workflows, lint/typecheck/test/build, web smoke); staging deployed itself | DONE |
| T57 TestFlight | EAS build `782bc822-cfad-4f68-8390-db86cb9d9fb8`, version 0.1.0 build **4**, FINISHED; auto-submitted to TestFlight (submission `df93b0f5-e312-4e97-ad13-8587ee4d9085`); the preview environment points at `edge-staging-32ac` | DONE |
| T58 Records | `phases/PART-4-TEST-SCRIPT.md`; this record; decisions D-P9-90 to D-P9-94; `development-phases.md` and `05-STATUS-AND-SEQUENCE.md` P9 and P12 rows | DONE |

### Counts (`pnpm check`, 25 Oct 2026)

| Suite | Tests |
|---|---|
| API (vitest, real Postgres and Valkey) | 436 passed (P9 adds 70 since Part 3's 366) |
| Mobile (jest) | 898 passed |
| Web (vitest) | 225 passed |
| Worker | 48 passed |
| Core | 84 passed |
| Contracts | 56 passed |
| DB | 28 passed |
| Storage | 6 passed |
| Tokens | 4 passed |
| Scripts (`node --test`) | 4 passed |
| Web Playwright (production build, desktop and Pixel 7) | 176 passed, 10 skipped; 6 failed: `hosts.spec.ts` needs Node to resolve `admin.localhost` (machine setting, phase 3.5 record) |

Test environment notes: the project's local stack was down at the start (`bash infra/local/up.sh` starts Postgres 16 on 5433, Valkey on 6380 and SeaweedFS on 9002); a stale SeaweedFS failed 80 upload tests until it was restarted (phase 3.x note); Playwright needed `npx playwright install chromium` for its current browser build.

### Staging (25 Oct 2026, `4e51768`)

| Service | Deployment |
|---|---|
| api | SUCCESS; pre-deploy log "applied: 0010" |
| worker | SUCCESS |
| web | SUCCESS |
| edge | SUCCESS |
| edge-admin | SUCCESS |

| Smoke | Result |
|---|---|
| `GET /healthz`, `GET /api/v1/health` | 200, 200 |
| `GET /api/v1/conversations` signed out | 401 `UNAUTHENTICATED` |
| `POST /api/v1/conversations` signed out | 401 |
| Part 3: `GET /api/v1/taxonomy/categories?listed=true`, `GET /api/v1/professionals`, `/robots.txt`, `/professionals/nobody-here` | 200, 200, 200, 404 |
| Console `edge-admin` `/healthz` | 200 |

### Bypasses still on

- `OTP_TEST_NUMBERS` and `OTP_TEST_CODE` on staging (test sign-in, D-P0-01).
- Search engines off on staging (`PUBLIC_INDEXING`).
- App links blocked until the Apple team id, Android signing and the domain exist (Part 3).

### Founder decisions (every REVIEW row of Part 4)

D-P9-01 re-enquiry after 30 days reopens the same conversation; D-P9-02 phone numbers sent as typed after a one-time notice (MVP-D-010 pending); D-P9-03 links are plain text; D-P9-04 the decline note is optional except for "Other"; D-P9-06 lost verification keeps conversations open; D-P9-12 no inbox timer, 10 s thread poll; D-P9-13 no "Asking for a call" chip; D-P9-28 `conversation_opened` only; D-P9-29 the stand-in script; D-P9-31 "Message {first}"; D-P9-32 no AI reads messages; D-P9-36 and D-P9-55 up to 3 home conversations (H-11 shows 2, D-P9-77); D-P9-37 card kinds added later; D-P12-03 only professionals send call links and a link is not a first reply; D-P9-57 `expo-clipboard`; D-P9-58 PROPOSED copy; D-P9-66 M-03 prefills the trade; D-P9-69 "Open conversation"; D-P9-71 inbox cache in memory only; D-P9-73 the "Enquiry" tag and "Waiting {age}"; D-P9-74 the read-only inbox from A-17; D-P9-77 H-11 slot; D-P9-78 and D-P9-87 what is not built; D-P9-81 optimistic sends; D-P9-83 banners; D-P9-85 no business name in headers and rows; D-P9-86 the phone notice sheet; D-P9-89 a closed thread without a former member; D-P9-92 declining before J-10 runs.

## For Part 5

- P10 safety (block and report) fills the reserved places: `read_only_reason = blocked`, the Blocked pill on M-01, the overflow and "Report message" on M-02, `sendRefusal` already orders the block check.
- P11 push sends NTF-16, 17 and 18 (copy and dedupe keys are in `packages/core/src/messaging-notifications.ts`); a push should refresh the badge (`refreshBadge`) and open `/messages/{id}`.
- The counterpart has no business name; adding it to `Counterpart` closes D-P9-78 and D-P9-85.
- Walk `PART-4-TEST-SCRIPT.md` on the iPhone before Part 5 starts; fold any finding into a 4.x fix.

## For phase 4.9 (done)

- The app now polls `GET /conversations/{id}/messages?since=` every 10 s per open thread; the L-29 budget and the staging smoke should include one open thread.
- `scripts/staging-act.mjs` stands in for the second phone: reply, decline (with each reason) and a call link from the professional side, so the founder sees M-02 change within 10 s on the iPhone.
- The test script should walk: enquiry from M-03, M-02 awaiting reply, the professional's reply (act script), the read marker clearing the badge, the declined footer, the call link card and Join.
- Every REVIEW row from D-P9-71 to D-P9-89 goes into the founder's list.

## For phase 4.8 (done)

- Replace the interim `app/messages/[id].tsx` with full M-02; read the `from` param for `conversation_opened`.
- Rows opened from M-01, P-10 and H-11 already call `markConversationRead`; M-02's `POST /read` keeps the server in step, and `refreshBadge()` after it keeps the tab honest when M-02 is opened from elsewhere (a link, M-03).
- On a suspended account M-02 opened from `/messages/on-hold` is read-only (`can_send` false from the API).

## For phase 4.7 (done)

- The inbox reads `GET /conversations` (add `messagingApi.list`), its rows are `ConversationRow`, the tab badge is `TabIcon badge` from `meta.unread_conversations`.
- `/messages` is the tab route (M-03's "Go to messages" replaces to it).
- The interim `app/messages/[id].tsx` is replaced in 4.8; the inbox already links to `/messages/{id}`.

## For phase 4.6 (done)

- M-03 uses `Composer` only if its frames draw it; the M-03 sheet draws its own field with the minimum-length line ("Write at least 20 characters so {first} understands what you need."): build that on `TextField` in the screen.
- `PhoneNumberNotice` with `findPhoneNumbers` before the first send; remember "shown" per conversation (or per professional on M-03) on the device.
- The Message action should open `/messages/new/[professionalId]` or `/messages/[id]` (D-P9-25) from the viewer fields.
- `expo-clipboard` is in `package.json` but not in the installed TestFlight build 3; 4.9 builds a new one.

## For phase 4.5 (done)

- The app now receives: `ProfileViewer` conversation fields (`conversation_id`, `conversation_status`, `can_contact`, `contact_disabled_reason` with `declined_wait`, `reenquiry_after`); `HomeFeed.conversations` (up to 3 `ConversationSummary`) and `is_first_run`; the inbox, detail, history and polls; send, decline and call links.
- System line types the renderer must show (copy in the app): `enquiry_declined` (with `reason_code`, labels in `@tatva/core` `DECLINE_REASON_LABEL`), `enquiry_reopened`, `professional_unavailable`, `professional_available`, `member_left`.
- A message with an unknown `kind` must render the safe fallback (renderer registry, P9.10-5).
- Previews: `@tatva/core` `messagePreview` (null for system lines: show the status pill).
- Phone notice: `@tatva/core` `findPhoneNumbers` and `maskPhoneNumber`; call-link entry: `validateCallLink` and `callLinkHostLabel`.
- Never run the app on the laptop: jest only.

## For phase 4.4 (done)

- Enqueue J-19 where `send()` sets `first_reply_at` (the comment marks the spot), following `apps/api/src/modules/verification/sla-job.ts`.
- `systemLine(tx, id, { type })` writes the lines; 4.4 adds `professional_unavailable`, `professional_available` (CLI revoke and reinstate) and `member_left` (J-10, in the worker: write the row there with the same shape).
- Former members already read as `is_former_member` from `users.status = 'deleted'` or `professionals.deleted_at`.
- `ProfileViewer` and `HomeFeed.conversations` still return the Part 3 values.

## For phase 4.3 (done)

- `ConversationsService` already has `insertText`, `systemLine`, `notifyMessage` (NTF-17 keyed by the recipient's first unread message) and `checkMessageRate` (L-20 from the table): reuse them for `POST .../messages`.
- Send rules: `sendRefusal` from `@tatva/core` with the sender's and counterpart's states from `conversation-views.ts` (`memberState`, `counterpartState`); lock the conversation with `loadConversation(tx, id, me, true)`.
- First reply: `isFirstReply` (a call link is not one, D-P12-03); set `first_reply_at`, `status = active`, and enqueue J-19 in 4.4 (leave a hook).
- The read route already clears NTF-16 and NTF-17 rows; decline adds NTF-18 and a system line `enquiry_declined` with `reason_code`.
- Tests create messages with `conversationKit(...).insertMessage` until the send route exists; switch the read tests to the route where it helps.

## For phase 4.2 (done)

- Build `apps/api/src/modules/conversations` on the 4.1 pieces: `sendRefusal`, `enquiryOutcome`, `enquiryLimitResetsAt`, `canDecline` and `isFirstReply` from `@tatva/core`; `SETTING.messagingLimits` for the first-message minimum (20), the 24-hour cap (10) and the wait (30 days); `SETTING.rateLimits` `messages_read_per_min` for L-19.
- `POST /conversations` must use `IdempotencyService.run` (its comment already names this route). Appends answer 200, new and reopened 201 (D-P9-16).
- Unknown professional 404; not public or not accepting 422 `PRO_NOT_ACCEPTING` (D-P9-05).
- Add every route to `apps/api/test/route-coverage.test.ts`; the OpenAPI paths already exist.
- The `since` value is the last `server_time` (D-P9-11); the inbox meta needs `unread_conversations` and, for the professional, `new_total`.
