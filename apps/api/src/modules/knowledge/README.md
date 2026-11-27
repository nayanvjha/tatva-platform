# Knowledge module (AI3-04)

The Tatva knowledge engine: structured, sourced design knowledge that AI workflows retrieve
(TATVA-DOCS/43-TATVA-AI-3, AI3-04; schema from TATVA-DOCS/42-TATVA-AI-2.0/03 section 3).

- Data: migration `0089_knowledge_items.sql` (`knowledge_items`, one row per kind, key, region and
  version; generated english `tsv` over title, body and tags with a GIN index). Seed 094 is printed
  by `packages/db/scripts/gen-ai3-knowledge-seed.mjs` from `KNOWLEDGE_SEED_ITEMS` in `packages/ai`
  (material cards, palette roles, style specs and their lighting approach), all `active`, basis
  `assumption`; a test keeps the seed equal to the code.
- `KnowledgeService.search` (internal): `websearch_to_tsquery` with `ts_rank` plus small filter
  boosts (room type, style, shared materials, budget band, region), active rows only, `kind` a hard
  filter, stable tie-break. No usable words: filter matches only; nothing at all: empty.
  `get(kind, key, region?)` is the exact lookup.
- `knowledgeContextBlock(items)` in `packages/ai` formats retrieved items into one cache-stable
  prompt block. Not wired into a live prompt yet: the AI3-05 router will (`lookup_knowledge`).
- No member route. Review reuses the rulebook order: draft, tested, approved, active, retired.
- **pgvector is not added.** Trigger: add it only when a retrieval eval shows full-text search
  missing items it should find (knowledge or catalogue past the size keyword search covers).

| Method and path (under `/api/v1`) | Access | Notes |
|---|---|---|
| `GET /admin/ai/knowledge` | staff `ops`, `super_admin` | latest version per item; `kind`, `status`, `key` |
| `GET /admin/ai/knowledge/search` | as above | what a workflow would retrieve; `text`, `kind`, `room_type`, `style`, `materials` (comma list), `budget_band`, `region`, `limit` |
| `GET /admin/ai/knowledge/:kind/:key` | as above | every version; `region` |
| `POST /admin/ai/knowledge/:kind/:key/versions` | as above; `X-Action-Reason` | a new draft version |
| `PATCH /admin/ai/knowledge/items/:id` | as above; reason | edits a draft; 409 `INVALID_STATE` past draft |
| `POST /admin/ai/knowledge/items/:id/status` | `tested`: ops and super admin; the rest super admin; reason | one step; approving names the reviewer; activating retires the old active version |
