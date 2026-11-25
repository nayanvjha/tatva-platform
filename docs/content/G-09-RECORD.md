# G-09 record: launch content set

Date: 25 Nov 2026. Branch `claude/track-g-09-launch-content`, cut from `main` `a4bac385`, in the single Track G session.
Prompt: `docs/implementation-prompts/G-09-LAUNCH-CONTENT.md`. **No numbers taken** (no migration, no seed, no contracts change).

This prompt is mostly a content operation run by people. The agent rows are done; the people rows are listed under "What you need to do".

## 1. Inspect first

- **Nodes**: 96 nodes from seed 081, all `draft`; no node is live. On a freshly migrated database the launch check reports 0 live nodes and 0 nodes meeting the thin-page rule (12 live items, a target). Staging was **not read**: this session has no staging access, and the prompt allows a read-only staging check only when the founder asks.
- **Rights on file**: in this repository and on a fresh database there are no licensed sources, no licence rows and no published library assets; professional portfolio images exist only where professionals published them on staging (not read here). No professional has a collections opt-in yet (the opt-in form is a draft).
- **Licence dry run**: `node --test scripts/content/licence-dry-run.test.mjs` passes. The dry run itself for Pixabay and Openverse printed **SKIPPED** (no `PIXABAY_API_KEY`, no `OPENVERSE_TOKEN`); nothing was requested. So no licensed provider is usable.
- **AI originals**: no image key on file (D-EC-03), so **AI originals not made: image key not supplied (D-EC-03)**. Because none is published, no rule 7 decision row was written; it must be written before the first AI original (07 section 10.2 point 5: AI concept collections only, labelled on every card and detail, filterable, never in Ideas or on a profile).
- `studio_designs_ai_label_ck` and the 0071 guard already force the "Made with AI" mark on any AI concept item.

## 2. What was produced

| Task | Output |
|---|---|
| 1. Content plan | `docs/content/LAUNCH_CONTENT_PLAN.md`: every node, target 12 (labelled a target), sources in priority order, shot list per family, spec fields per node, search words. For the founder to approve |
| 2. Source register | `docs/content/SOURCE_REGISTER.md`: Tatva editorial and professional portfolios waiting on people; Pixabay and Openverse dry runs SKIPPED; AI originals not made |
| 3. Import what has rights | Nothing to import: no source with a licence on file and no professional opt-in |
| 4. Forms | `docs/content/forms/property-release.md`, `photographer-licence.md`, `professional-collections-opt-in.md`, each marked "Draft for counsel review"; not signed, not sent |
| 5. AI originals | Not made (no image key, no rule 7 decision row) |
| 6. Writing | Title pattern and note pattern in the plan; per-item titles wait for real items |
| 7. Check | `scripts/content/launch-check.mjs` (read only) and `apps/api/test/collections-rights.e2e.test.ts` |
| 8. Publish nodes | None meets the thin-page rule; all stay draft and unlinked |

## 3. Checks

| Check | Result |
|---|---|
| `node --test scripts/content/licence-dry-run.test.mjs` | pass |
| Licence dry run, Pixabay and Openverse | SKIPPED (no keys); nothing requested |
| `collections-rights.e2e.test.ts` (live licensed item passes and is counted; never-list source refused; third-party file address reported) | 3 passed |
| `launch-check.mjs` on a fresh migrated and seeded database | `ok=true`, 0 unlabelled, 0 never-list, 0 external files, 96 nodes, 0 live, 0 meeting the rule (12) |
| Staging check | not run (needs the founder's ask) |
| AI runs | none (cost 0) |
| Screenshots | none: no node is live |

## 4. Status

PARTIAL: the plan, register, forms and checks are done; the content itself needs people (budget, photographer, releases, licences, professional opt-ins) and, for AI originals, the image key and a rule 7 decision.
