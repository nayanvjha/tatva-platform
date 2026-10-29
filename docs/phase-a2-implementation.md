# Phase A2 (Canvas and Ideas close-out): implementation record

Plan: `TATVA-DOCS/17-BUILD-ROADMAP/phases/A2-PLAN.md` (29 Oct 2026, phase 9.0) and its frame audit `phases/.a2-frame-audit.txt`. Built as Part 9, phases 9.1 and 9.2; checked in 9.3. Prompts: `phases/PART-9/`. Decisions continue as `D-A2-NN` in `docs/decision-log.md` (D-A2-01 to 19 opened in 9.0, all REVIEW).

## Scope

A2 was mostly built by the moodboard phases. Part 9 proves every A2 rule with a test and brings C-01 to C-04 to the design frame by frame, or records a decision where the build differs on purpose.

Already built (not rebuilt here):
- MB-3 (`docs/phase-mb-3-implementation.md`): boards and the C-04 save sheet;
- MB-4 (`phase-mb-4-implementation.md`): the `ideas` view, `GET /ideas`, detail, C-01, C-02, P-14 tagging;
- MB-5 (`phase-mb-5-implementation.md`): `POST /ideas/search`, related ideas, C-03;
- MB-6 (`phase-mb-6-implementation.md`): styles and staff exclusion;
- MB-7 (`phase-mb-7-implementation.md`): Canvas preferences and the Canvas events.

| Part 9 phase | What | Status |
|---|---|---|
| 9.0 | Plan, frame audit (84 frames), decisions | DONE |
| 9.1 | Proof and analytics (T-A01 to T-A09) | IMPLEMENTED |
| 9.2 | Screen gaps (T-C01 to T-G03) | NOT STARTED |
| 9.3 | Verify, deploy, update, records | NOT STARTED |

## Phase 9.1: proof and analytics

| Task | What was done | Proof |
|---|---|---|
| T-A01 | This record | |
| T-A02 to T-A05 | The eligibility sweep gains a photo whose file scan is `pending`, one whose scan is `blocked` (the schema's scan states are `pending`, `clean`, `blocked`), a project deleted through the owner's `DELETE` route (a deleted project cannot stay `published`, `portfolio_deleted_ck`), a `tatva_owned` file of a professional who is not a sample, and an `ai_output` file (D-A2-19). Each runs against the feed, search, related (404 and absent from the rail) and detail (the unknown-id 404). No view change was needed: all five were already refused | `apps/api/test/ideas.e2e.test.ts` cases "2 to 12", "MB-5", "13" |
| T-A06 | Guests on `GET /ideas/{id}` and `/related` are limited by IP through the route buckets (D-A2-06) | case "17b": 429 `RATE_LIMITED` with `Retry-After` on both; a member is unaffected |
| T-A07 | `ideas_filter_applied` (counts per group, `pairs_only`, `with_text`) from the C-03 sheet on apply; `ideas_end_reached` (`scope`, `pages`) from C-01 and search results when the last page arrives after scrolling | `packages/contracts/src/events.test.ts` (registry, no-PII gate over every prop); `apps/mobile/src/lib/ideas-screens.test.tsx` "A2 analytics and the Message path" (props parsed against the strict catalogue; the room value never appears) |
| T-A08 | `CreateConversation.origin` (`'idea'`), copied to `enquiry_created` (schema version 2). C-02's Message opens `/messages/new/{slug}?from=idea&idea={id}` (ids only); M-03 sends `origin: 'idea'` only for a well-formed idea id. The guest sign-in return path stays the bare M-03 path (`isReturnPath`) | `apps/api/test/conversations.e2e.test.ts` "records an enquiry started from an idea"; `enquiry-screens.test.tsx` two origin tests; `ideas-screens.test.tsx` "C-02 Message opens M-03" |
| T-A09 | Contracts 0.36.0, CHANGELOG, OpenAPI regenerated (one optional request property) | CI OpenAPI diff |

A difference from the plan: `ideas_filter_applied` carries counts for every group in one event, not one `filter_kind` per event, because the sheet applies all groups at once.

### Event names (D-A2-04, for the analytics spec and W1)

| Ideas study | Built |
|---|---|
| `idea_opened` | `idea_opened` (client) |
| `idea_saved` | `idea_saved` (client), `board_item_added` (server) |
| `idea_unsaved`, `idea_moved` | the board item events |
| `ideas_search_performed` | `ideas_search_submitted` (client), `ideas_search_results` (server) |
| `ideas_filter_applied` | `ideas_filter_applied` (client, 9.1) |
| `ideas_end_reached` | `ideas_end_reached` (client, 9.1) |

## For phase 9.2

- The screen tasks are in `A2-PLAN.md` section 11 (T-C01 to T-G03), each from a gap line of `.a2-frame-audit.txt`.
- The C-02 Message route already carries the idea id (T-A08). T-D07 adds the M-03 draft line "Hi {first name}, I saw your project '{title}' on Tatva." from that id, and the existing-thread draft.
- `ideas_end_reached` fires from `IdeasFeed.more()`. T-C01 changes how the next page loads and fails, so keep that test green.
- New jest tests go in `apps/mobile/src/lib/ideas-screens.test.tsx` (or a file next to it), named after the frame.
