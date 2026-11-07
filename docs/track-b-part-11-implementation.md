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
