# Track B Part 9 (TB-9): orchestrator and conversational brief on the fake adapter

Prompts: `TATVA-DOCS/17-BUILD-ROADMAP/phases/TRACK-B-PART-9/`. Plan: `phases/TB9-PLAN.md`. Decisions D-TB-68 to D-TB-83, all REVIEW.

## For the planning prompt and TB9.0 (6 Nov 2026)

- Ran `03-TRACK-B-AI-PROMPT.md` with "next": after TB-8, TB-9 is the next Part that can start (fake adapter only; a real model needs F-6, F-9 and X-4). Part folder `TRACK-B-PART-9/` with TB9.0 to TB9.5.
- Found on `main` at `f8a97ed`: `design_assistant` is in no capability list; the fake adapter refuses provider tools; the TB-3 brief is a one-shot form not read by the design engine; adapt ranks by DNA only; there is no AI chat or turn store.
- Settled: a `design_assistant` capability through the existing gateway, turns run inline in the API with the tool loop in code (8 calls, 2 retries), a `design_assistant_sessions` list, a typed step with no coordinate or size field (AC-05), number and phrase guards, brief weights in adapt, clashes checked before layouts, an eval set of at least 20 briefs with its pass bar written now. Reserved migration 0036 and seed 028. No code changed.
