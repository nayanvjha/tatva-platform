# Track B Part 6 (TB-6): connect boards and AI, on the fake adapter

Prompts: `TATVA-DOCS/17-BUILD-ROADMAP/phases/TRACK-B-PART-6/`. Plan: `phases/TB6-PLAN.md`. Decisions D-TB-38 to D-TB-45, all REVIEW.

## For the planning prompt and TB6.0 (6 Nov 2026)

- Ran `03-TRACK-B-AI-PROMPT.md` with "next": TB-6 is the first Part in report 06 that can start (TB-4 and TB-5 wait on founder decisions). Part folder `TRACK-B-PART-6/` (README, context, facts and decisions, design sources, TB6.0 to TB6.4).
- Scope cut (D-TB-38): preferences are already built (MB-7) and `ai_design` items and compare need image outputs (TB-5), so TB-6 is board context, the related rail and the AI mark. Size 2.5 developer-days, estimate, against the connect phase's 4 PROPOSED.
- Found: the recipient's shared-board view is built by `toCard` and always says `shared`; an `AiRun` has no params, so the app knows a moodboard's room only from the screen that opened it.
- No migration or seed; contracts at merge. No code changed.
