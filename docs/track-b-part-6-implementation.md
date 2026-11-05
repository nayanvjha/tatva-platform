# Track B Part 6 (TB-6): connect boards and AI, on the fake adapter

Prompts: `TATVA-DOCS/17-BUILD-ROADMAP/phases/TRACK-B-PART-6/`. Plan: `phases/TB6-PLAN.md`. Decisions D-TB-38 to D-TB-45, all REVIEW.

## For the planning prompt and TB6.0 (6 Nov 2026)

- Ran `03-TRACK-B-AI-PROMPT.md` with "next": TB-6 is the first Part in report 06 that can start (TB-4 and TB-5 wait on founder decisions). Part folder `TRACK-B-PART-6/` (README, context, facts and decisions, design sources, TB6.0 to TB6.4).
- Scope cut (D-TB-38): preferences are already built (MB-7) and `ai_design` items and compare need image outputs (TB-5), so TB-6 is board context, the related rail and the AI mark. Size 2.5 developer-days, estimate, against the connect phase's 4 PROPOSED.
- Found: the recipient's shared-board view is built by `toCard` and always says `shared`; an `AiRun` has no params, so the app knows a moodboard's room only from the screen that opened it.
- No migration or seed; contracts at merge. No code changed.

## For phase TB6.1 (6 Nov 2026)

- Branch `track-b/tb6-boards-and-ai` in worktree `.wt-track-b`, from `main` at `c3adbd4`.
- Contracts: `CreateMoodboard.from` also accepts `{board_id, include_notes?}`; CHANGELOG under "Unreleased (track B, part 6)". Contract test for the new source and a mixed source refused.
- `capabilities/moodboard.ts`: the board source reads the person's own board through `serialiseBoardContext` (up to 40 newest items; tags and colours; notes only when ticked), takes the board's room and stores `board_id` in params.
- `boards/shares.service.ts` (Track C seam, D-TB-41): for the person a board is shared with, an AI-made board answers `tag: made_with_ai`; the owner's views keep `shared`.
- Tests: `apps/api/test/ai-boards-context.e2e.test.ts` (3): a board a professional shared into the homeowner's conversation opens for them but is 404 `NOT_FOUND` as context for a brief and a moodboard, and no run is created; a moodboard from an own board reads it, takes its room, leaves notes out unless ticked and ends done; the recipient sees `made_with_ai` on a shared AI board while the owner sees `shared`, and a plain shared board still reads `shared`. The moodboard, boards and share suites stay green.

## For phase TB6.2 (6 Nov 2026)

- App (EAS Update only): `components/ai/RelatedIdeasRail.tsx` (up to 6 ideas from `GET /ideas` by room and style, hidden without a room or ideas, a tap opens C-02) on AI-03 (room and first style of the reading) and AI-06 (the room the opening screen passed); `components/ai/BoardMoodboardRow.tsx` ("Make a moodboard from this board" on the owner's B-02 while `moodboard` is on); the AITag under the board name on B-02 and B-06 when `tag` is `made_with_ai`; AI-05 gains the optional board step "Use one of your boards?" (own boards from `GET /boards`, "Include my notes" off until ticked, "Skip"), and the review lists the board.
- Tests: `src/lib/brief-moodboard-screens.test.tsx` now 18 (the TB-3 flow passes the optional step; the board step sends `board_id` and `include_notes`; the rail query, tap and both hidden cases; the board moodboard row on and off).
- Check: full `pnpm check` alone with `--continue`; every test task green (api 1,074, mobile 1,897, web 276, worker 113, core 208, contracts 159, db 117, ai 43, design 31, storage 6, tokens 4); one api type error in the new e2e fixed, then the api typecheck, lint, the e2e, format and `test:scripts` (22) rerun green.
