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
| 4.2 | Start an enquiry and read conversations, API (T10 to T16) | NOT STARTED |
| 4.3 | Send, decline and call links, API (T17 to T22) | NOT STARTED |
| 4.4 | Lifecycle and wiring (T23 to T29) | NOT STARTED |
| 4.5 | Kit additions (T30 to T35) | NOT STARTED |
| 4.6 | M-03 and the Message action (T36 to T39) | NOT STARTED |
| 4.7 | M-01, tab badge, P-10 block, H-11 slot (T40 to T45) | NOT STARTED |
| 4.8 | M-02, decline and call link (T46 to T51) | NOT STARTED |
| 4.9 | Verify, deploy, TestFlight, records (T52 to T58) | NOT STARTED |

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

## For phase 4.2

- Build `apps/api/src/modules/conversations` on the 4.1 pieces: `sendRefusal`, `enquiryOutcome`, `enquiryLimitResetsAt`, `canDecline` and `isFirstReply` from `@tatva/core`; `SETTING.messagingLimits` for the first-message minimum (20), the 24-hour cap (10) and the wait (30 days); `SETTING.rateLimits` `messages_read_per_min` for L-19.
- `POST /conversations` must use `IdempotencyService.run` (its comment already names this route). Appends answer 200, new and reopened 201 (D-P9-16).
- Unknown professional 404; not public or not accepting 422 `PRO_NOT_ACCEPTING` (D-P9-05).
- Add every route to `apps/api/test/route-coverage.test.ts`; the OpenAPI paths already exist.
- The `since` value is the last `server_time` (D-P9-11); the inbox meta needs `unread_conversations` and, for the professional, `new_total`.
