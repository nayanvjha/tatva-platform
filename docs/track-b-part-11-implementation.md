# Track B Part 11 (TB-11): professional AI on the fake adapter

Plan: `TATVA-DOCS/17-BUILD-ROADMAP/phases/TB11-PLAN.md` and `phases/TRACK-B-PART-11/`. Decisions D-TB-97 to D-TB-113. Branch `track-b/tb11-pro-ai`, cut from `main` `8cf1698`.

## For phase TB11.0

Plan only, no code. Founder decisions recorded 7 Nov 2026 from the chat ("Use the defaults"): MVP-D-003 zero user-facing AI in the MVP (so TB-11 is built switched off and does not ship), AI-07 option 2 (the professional's notes and shared boards only, no chat reading). Numbers: migration 0037 and seed 029 (the gap left for Track B); contracts at merge.

## For phase TB11.1

Data, contracts, AI package and worker. Commit `7a35d08`.

- Migration `0037_pro_documents.sql`: message kind `document`, enum `pro_tool`, table `pro_documents` (checks on title, body, version, sent; one document per AI run; grants). The widened `messages_card_ck` and the new `messages_document_ck` compare `kind::text`, so the new enum value is never used as an enum inside the transaction that adds it (a migrator test inserts a `document` message).
- Seed `029_pro_ai.sql`: `ai.capabilities.pro_brief`, `boq_draft`, `client_update` false (only when missing), fake routes, three inactive `p1` prompts whose schemas equal the contracts (test). Seed 030 already held the caps (10, 5, 10 per 7 days).
- Contracts `pro-tools.ts`: `ProTool`, model outputs `ProBriefDraft`, `QuotationDraft` (description and unit only), `ClientUpdateDraft`; bodies; `quotationTotals` and `quotationGaps` in paise from the professional's figures; `ProDocument`, `ProToolsStatus`, `DocumentCardPayload`, `DOCUMENT_FALLBACK_TEXT`. `MessageKind` gains `document`, `Message` an optional `document` key under the `x-tatva-message-kinds` rule (as `brief`), `AiCapabilitiesSetting` three optional keys.
- AI package: `fake-pro.ts` (outputs built from the notes and board names), `pro-tools.ts` grounding as the J-30 copy step and the hooks (D-TB-102, D-TB-114). Worker `OPERATION` gains the three; `STAGING_AI_CAPABILITIES` lists them; J-10 deletes the person's documents (deletion diff seeded).
- Tests: db migrator 133 + 2 (seed 029), sample-content 14, contracts 220, ai 60 (9 new), worker mb8-ai 26 (3 new), deletion diff 3. Typecheck and lint clean for contracts, ai, db, worker.

## For phase TB11.2

API. Commit `f208d64`.

### Routes (professional role; D-TB-103)

| Route | What it does |
|---|---|
| `GET /conversations/:id/pro-tools` | `ProToolsStatus`: available or the reason (`not_professional`, `not_verified`, `conversation_closed`, `blocked`), the client's name, each tool's status (switch, usage left, reset), the boards shared in the conversation |
| `POST /conversations/:id/pro-tools/:tool/drafts` | 202 `AiRun` through `AiGatewayService.createRun` (consent, switch, limits, PII strip). The user text holds `Client`, `Tone`, `Notes`, the ticked boards' text (`resolveShared`, names, notes, swatch names, labels, idea titles) and, for a quotation, the professional's own brief document; never a message. `params.source_figures` holds the figures found there |
| `POST /conversations/:id/pro-documents` | From a done run (one per run, 201 then 200) or blank ("Write it myself", no AI consent needed) |
| `GET /conversations/:id/pro-documents`, `GET`, `PATCH`, `DELETE /pro-documents/:id` | The author's own documents; a sent document is locked (`PRO_DOCUMENT_LOCKED`) |
| `POST /pro-documents/:id/new-version` | Copies a sent document to version n + 1 with `replaces_document_id` |
| `POST /pro-documents/:id/send` | Needs `reviewed: true`; a quotation needs every line priced or "To be confirmed", a GST mode and rate, and a valid-until date (`PRO_DOCUMENT_INCOMPLETE` with `gaps`). `ConversationsService.shareDocument` writes the `document` card snapshot, read marker, inbox order and NTF-17 in one transaction and locks the document. An empty brief budget is sent as "Not stated by the client." |

New error codes: `PRO_TOOLS_UNAVAILABLE` 422, `PRO_DOCUMENT_NOT_FOUND` 404, `PRO_DOCUMENT_LOCKED` 409, `PRO_DOCUMENT_INCOMPLETE` 422. `AiGatewayService.capabilityStatus` gives one capability's status as `GET /ai/status` does for the live four (that response is unchanged). The message view and the inbox preview treat `document` as `brief`: the card for an app that lists `document` in `x-tatva-message-kinds`, else the fallback line. OpenAPI: new tag "Professional AI", nine operations.

### Tests

`pro-tools.e2e` 10: tools and shared board for the verified professional; switch off, homeowner ROLE_REQUIRED, stranger 404; verification suspended hides the tools and refuses a draft; client brief reads the notes and board, not the earlier message, budget empty, one document per run, send without the tick 400, card with "Not stated by the client.", locked after send; a board from another conversation 404; consent needed to draft but not to write it myself; quotation with injected rates removed, gaps, priced totals (₹9,500 x 14 plus 18% GST), card total, homeowner card and older-app fallback line, version 2; wrong body and a fraction of a paisa 400; client update title and card; homeowner 403 and delete. Eval `pro-tools-eval` 27 (three sets of eight plus set checks): pass bar D-TB-110 met on the fake. Also passing: route-coverage, rate-limit-coverage, settings-keys, ai, ai-share, ai-brief, conversations, conversations-send, messaging-privacy, conventions, design-assistant, boards e2e (`ai.e2e` now counts eight inactive p1 prompts). Contracts 220. API and contracts typecheck and lint clean.

## For phase TB11.3

App. Commit `e059521`. Not run on a phone or simulator.

- `ComposerMenu`: under the eyebrow "Draft with AI", rows "Client brief", "Quotation", "Client update" (67.4 lines) for the professional, only for the tools `GET /conversations/:id/pro-tools` says are on; never a dead row. `ConversationScreen` reads that status for the professional side only and opens `/pro-tools/{conversationId}/{tool}`.
- `app/pro-tools/[conversationId]/[tool].tsx` and `components/pro-tools/ProToolScreen.tsx`: one pushed screen per tool. Input: the scope line (option 2: "Only your notes and the boards you tick are sent to the AI service. No messages are read."), the PII line, open drafts to continue, notes (2,000 characters), the shared boards as checkboxes (brief), the own briefs or "Start from notes" (quotation), tone chips (update), the usage meter. "Draft" asks for AI consent first when it is not given (`useAiConsent`, the AIConsentSheet), then shows `GenerationProgress` until the run ends, then creates the document. "Write it myself" or "Start with an empty document" makes the same document without an AI call. Editing: title, the tool editor, the Banner when figures were removed, "Review before sending" (saves first), "Discard draft" with a confirm. Review: the document as the client sees it, the missing items for a quotation, the line on what the client will see, the required tick in the file 67 wording per tool, "Send to {first name}" (off until ticked, while offline, or while a quotation has gaps), "Back to editing".
- `Editors.tsx`: the eight brief sections (lists one per line; the budget hint, D-TB-114); the quotation lines with description, unit chips, the professional's Qty and Rate ₹, the line amount only from both, "To be confirmed", add and delete line, GST pair with no default and the rate, subtotal and total from `quotationTotals`, inclusions, exclusions, terms and valid until (typed as YYYY-MM-DD; the kit has no date picker); the update text.
- `DocumentMessageCard.tsx` (in `MESSAGE_RENDERERS` as `document`) and `DocumentView.tsx`: the card with the tool icon, "Draft quotation from {business}" for a quotation with its caption and "Total ₹... excl. GST", the AI tag when made with AI, "Open" to a read-only sheet with the author line and, for a quotation, the counsel footer placeholder. No accept, pay or approve control. Long press opens the thread's message menu (report), as for a brief.
- `lib/pro-tools.ts`: the client, `rupees` (Indian grouping) and the typed-figure parsers. `screen-ids`: the route records AI-07, AI-08 or AI-09 itself. The app now lists `document` in `x-tatva-message-kinds` (from `EXTRA_MESSAGE_KINDS`), so an updated app draws the card and an older one keeps the fallback line.
- Tests `pro-tools-tb11-screens` 6: menu rows for the professional only; brief sends notes and the ticked board then opens the draft with the removed-figures Banner; write it myself makes no draft call and send waits for the tick; quotation amount from the professional's figures and send off while unpriced; quotation card label, total and footer with no pay control. Also passing: screen-ids, messaging suites. Mobile typecheck, token lint and eslint clean.
- Not built (D-TB-106 to D-TB-108): "Put in message" for an update, voice, a private card, Portfolio > Tools and the conversation picker, PDF download, "Replaced by version 2" on the old card.

## For phase TB11.4

Merge, deploy, app update and smoke. 7 November 2026.

- Full check on the branch: format clean; 37 of 40 tasks passed. `@tatva/design#test` timed out on six tests while the machine load average was about 8 (the package is untouched by TB-11; alone it passed 127 of 127). `@tatva/mobile#lint` (two `any` member reads in the new screen test) and `@tatva/mobile#test` (two older tests that pinned the message kinds header and the renderer list) were fixed in `76cf7f7`; the three tasks then passed (mobile 2,070 tests).
- Contracts 0.55.0 with a CHANGELOG entry. Merged into `main` with `--no-ff` as `06bc306` and pushed. CI `ci` and `images` success on `06bc306`.
- Staging: `STAGING_FEATURES` on api gains `ai.capabilities.pro_brief`, `ai.capabilities.boq_draft`, `ai.capabilities.client_update` (fake adapter only, allowed by the staging guard). api, worker, web, edge and edge-admin SUCCESS on `06bc306`; `/healthz` 200.
- EAS update on preview, runtime 0.3.0: group `44a781ae-089b-4d78-9c40-6ad770148e51`.
- Smoke: none of the staging test numbers 9000000001 to 9000000010 holds the professional role, so the drafting path (draft, document, send) could not run on staging; it is covered by `pro-tools.e2e` (10) and the eval (27) locally. Staging shows: as a homeowner, `GET /conversations/{id}/pro-tools` and `GET /pro-documents/{id}` answer 403 ROLE_REQUIRED (the routes are live), and `GET /ai/status` lists only the four homeowner capabilities (unchanged shape). Ten sign-ins in a row met the sign-in rate limit; the homeowner check ran after it cleared.
- Walk: `phases/WALK-TB11.md`, R-701 to R-713. The tracker page files are in `phases/tb11-pages/walk/`; publishing failed because the artifact tools stopped working in this session, so the page waits for a new session.

## For phase TB11.5

Records: `docs/development-phases.md` TB-11 row; `05-STATUS-AND-SEQUENCE.md` TB-11 row; report 06 TB-11 status; `RESERVATIONS.md` 0037, 029 and 0.55.0 merged (next free migration 0040, seed 032, contracts 0.56.0); decisions recorded from the founder's chat in `14-MVP-DEFINITION/01` §7 and `17` (MVP-D-003), `17-BUILD-ROADMAP/02` and `03` (AI-07, NB-15).

Open: a staff-verified staging test professional for the drafting smoke and the walk; the founder's walk; the walk page; signing MVP-D-003; counsel wording (TB11-Q3); TB11-Q1, Q2, Q4, Q5 kept at their defaults. Track B has no further Part that can start: the later work in report 06 waits on outside inputs.
