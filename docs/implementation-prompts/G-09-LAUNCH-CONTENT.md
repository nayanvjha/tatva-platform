# G-09: Launch content set (licensed and original collections)

| Field | Value |
|---|---|
| Track / branch | G / `track-g/g-09-launch-content` |
| Worktree | `/Volumes/Crucial/Tatva/.wt-g-09` |
| Depends on | G-06 (console, ingestion, tagging); G-07 helps for previews |
| Gate | D-G-03 (content budget and sources). Default sources apply (Tatva editorial, professional portfolios with consent, licensed providers that pass the dry run, AI originals labelled), but **spending money on photography or licences is the founder's call**. AI originals need the image key (D-EC-03) and a recorded rule 7 decision row |
| Numbers | Reserve at build time from `TATVA-DOCS/30-DIAGNOSIS-AND-TRACKS/RESERVATIONS.md`. Expected: none, or one seed if content settings change. No migration |
| Flags | none new. Content is published through G-06 under `features.design_collections` |
| Docs to read | `docs/07_COLLECTIONS.md` sections 3, 4, 8.2, 10, 11, 15, `docs/00_MASTER_PLAN.md` sections 7 (phase B), 8 (D-G-03), `TATVA-DOCS/34-VISUAL-DISCOVERY/04-DATASET-AND-LICENSING.md` (AI rule 7), `docs/reverse-engineering/LIVSPACE_COLLECTIONS_ANALYSIS.md` sections 10.1 and 10.3 (taxonomy only), `docs/10_IMAGE_ENGINE.md` sections 3, 9, `docs/testing/TEST_STRATEGY.md` row G-09 |

## 1. Objective
Fill enough live nodes for launch with images Tatva has the right to show: Tatva editorial photography, consented professional portfolio work, licensed images that pass the licence dry run, and (only with the image key and a recorded decision) AI-generated originals labelled "Made with AI". This prompt is **mostly a content operation run by people**. The agent prepares the plan, the tracking, the checks and the prompt sets, imports what already exists with rights on file, and reports honestly what is still missing.

## 2. Inspect first
- G-05, G-06 records; live node list and counts: `SELECT kind, status, count(*) FROM taxonomy_nodes GROUP BY 1, 2`.
- Rights already on file: `content_sources`, `content_licences` (`allowed_display`, `allowed_ai_features`, `attribution`, `expires_at`), `library_assets` by status, `portfolio_projects` with `rights_confirmed_at` and not `moderation_hidden_at`, `portfolio_project_styles`.
- `scripts/content/licence-dry-run.mjs` and `licence-dry-run.test.mjs`.
- AI: whether an image key exists on staging (D-EC-03), `ai.capabilities` switches, the `studio_designs_ai_label_ck` constraint (`0025_studio.sql`) and the `ai_concept` source kind.
- Rule 7 text in `TATVA-DOCS/34-VISUAL-DISCOVERY/04-DATASET-AND-LICENSING.md` (AI content kept out of Ideas and public profiles).
- Record: per node, how many items with rights exist today and how many are needed to meet the thin-page rule (target 12 from `collections.min_live_items`).

## 3. Dependencies and gates
Which parts need people, and which the agent does:

| Part | Who | Needs |
|---|---|---|
| Content plan per node (shot list, counts, sources) | Agent drafts, founder approves | Nothing |
| Tatva editorial photography | **People**: photographer, homes to shoot, model and property releases | Founder budget (D-G-03), release forms |
| Professional portfolio items | **People**: professionals opt in to collections use | Consent recorded per project |
| Licensed provider images | **People**: founder signs the licence; agent runs the dry run and import | Licence on file; provider terms allow display |
| AI-generated originals | Agent generates, **staff review each output** | Image key (D-EC-03), rule 7 decision row, envelope budget |
| Tagging and spec fields | Staff in the G-06 queue (AI suggestions only as suggestions) | G-06 |
| Writing titles, notes, SEO descriptions | Agent drafts, staff edit and publish | G-06 |

- No budget recorded: do the agent rows only; list the people rows under "What you need to do".
- No image key: generate nothing; write "AI originals not made: image key not supplied (D-EC-03)".
- No rule 7 decision row: no AI original is published even with a key.

## 4. Tasks
1. Content plan `docs/content/LAUNCH_CONTENT_PLAN.md`: for every node in 07 section 3.1, target item count (labelled a target), sources in priority order, shot list (room, angle, light, what must be visible for the spec fields), and the spec fields each item must fill.
2. Source register: list every source with its `content_sources` id, licence id, allowed uses, attribution text, expiry, and dry-run result. A source without a passing dry run is not used.
3. Import what already has rights: published consented portfolio images into `studio_designs` (existing path) and then collection items via G-06; licensed assets via the J-36 import for registered sources.
4. Release and consent forms: draft plain templates for property release, photographer licence to Tatva and professional collections opt-in, marked "Draft for counsel review". The agent does not sign or send them.
5. AI originals (only when the gate is met): write a decision row for rule 7 in the decision log first (07 section 10.2 point 5: AI concept collections only, labelled on every card and detail, filterable, never in Ideas or on a professional profile). Then a prompt set per node in `docs/content/ai-originals/<node>.md` (instruction, negative, references Tatva owns, aspect), run through the real gateway on staging with the founder's go-ahead and within the envelope, store prompts on the run, staff review every output, publish only approved ones with `source_kind = 'ai_concept'` and `made_with_ai = true`.
6. Writing: titles in the pattern "{Style} {room or unit} with {feature}", short "What we like" and "Things to check" notes, node SEO descriptions without counts or month stamps.
7. Check script `scripts/content/launch-check.mjs` (and a SQL test in `apps/api/test/collections-rights.e2e.test.ts`): every live collection item has a displayable licence or is an AI original with the label; no item's file came from a source on the never list; no file URL from a third-party site exists in `files`; report counts per node versus the thin-page rule.
8. Publish nodes that meet the rule through G-06 with reasons; leave the rest draft and list them.

## 5. Front end
No code change expected. Previews in the console and on the web at 375 and 1280 widths for each published node.

## 6. Back end and database
No migration. Data is inserted only through existing routes and jobs (G-06 console, J-36, J-12). No direct SQL inserts into content tables on staging.

## 7. AI
- Real provider only, on staging, only with the key and the founder's go-ahead in this session; the `fake` adapter never produces launch content.
- Every output labelled "Made with AI" in the image (existing tag step), the card and the detail page.
- `allowed_ai_training` is never used; nothing is trained.
- Inputs for AI originals are text and Tatva-owned references only, never member photos and never licensed images whose licence forbids AI use.

## 8. Security and privacy
- No image copied from Livspace or any website; the reference study informs taxonomy and page structure only.
- People in photos: no identifiable faces without a model release; staff remove or crop otherwise.
- Home addresses and city only with the owner's consent.

## 9. Errors and edge cases
- Licence expires during the operation: item hides (J-35); plan updated.
- Professional withdraws consent: item unpublished the same day through removal paths.
- AI output shows a brand logo or text: reject in review.
- A node cannot reach the rule: stays draft and unlinked; never padded with weak items.

## 10. Tests
Only one `pnpm check` at a time across all worktrees. If local SeaweedFS is still broken (TD-70), storage-bound suites and the full turbo check cannot run locally: record each skipped suite and why.
- `node --test scripts/content/licence-dry-run.test.mjs` and the dry run itself for each source (output in the record).
- `pnpm --filter @tatva/api test -- collections-rights` (the rights SQL test).
- `node scripts/content/launch-check.mjs` against local and, if the founder asks, staging (read only).

## 11. Acceptance
Done when (or PARTIAL with the people items listed):
1. The content plan and source register exist and the founder has seen them.
2. Every live item passes the rights check; the check output is in the record.
3. The record lists, per node, live count versus the target, and which nodes are live.
4. AI originals are either published with labels under a recorded rule 7 decision, or the record says why not.
5. Screenshots of at least one live node and one detail page at 375, 768 and 1280 widths, if any node is live.

## 12. Out of scope
New code paths; scraping; paying vendors; legal advice (templates are drafts for counsel); embedding similarity.

## 13. Stop-and-explain points
- Any source whose terms are unclear about display on a commercial site: stop and ask the founder.
- Any request to use images from a competitor or a social network: refuse and record.

## 14. Reporting
1. Technical report: plan and register paths, imports run, items per node, check results, AI runs (count, cost from `ai_runs.cost_paise`, labelled an estimate), screenshots.
2. "What happened, in plain words" with every heading in `/Volumes/Crucial/Tatva/CLAUDE.md`; "What you need to do" lists the people tasks (budget, photographer, releases, licences, professional opt-ins).
3. Update the G-09 row in `docs/implementation-prompts/00_RUN_ORDER.md`.
4. Record any numbers taken in `TATVA-DOCS/30-DIAGNOSIS-AND-TRACKS/RESERVATIONS.md`.
5. Merge into local `main` only. Never push without the founder's explicit go-ahead: a push to GitHub `main` is a staging deploy once CI passes.
