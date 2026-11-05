# Track B Part 3 (TB-3): design brief, AI moodboard and sharing a brief, on the fake adapter

Prompts: `TATVA-DOCS/17-BUILD-ROADMAP/phases/TRACK-B-PART-3/`. Plan: `TATVA-DOCS/17-BUILD-ROADMAP/phases/TB3-PLAN.md`. Decisions D-TB-23 to D-TB-37 in `docs/decision-log.md`, all REVIEW.

## For the planning prompt (5 Nov 2026)

- Ran `30-DIAGNOSIS-AND-TRACKS/03-TRACK-B-AI-PROMPT.md` with "next": TB-3 is the first Part in report 06 that can start without a founder decision. The Part folder `TRACK-B-PART-3/` holds the README, common context, facts and decisions, design sources and phase prompts TB3.0 to TB3.7.
- Numbers reserved in `RESERVATIONS.md`: migrations 0027 and 0029, seed 021; contracts at merge (0.43.0 if nothing else lands). The same edit recorded TC-2's contracts 0.42.0 as merged in `373a2ac`.

## For phase TB3.0 (5 Nov 2026)

- Plan written: `phases/TB3-PLAN.md`, all sixteen sections plus the questions.
- Found: an app that has not taken the TB-3 update fails the whole conversation, and its inbox row, on one message of an unknown kind (`apps/mobile/src/lib/api/client.ts:115-116`, strict `MessageList` and `LastMessage`). The app version header is the native version and does not change with an over-the-air update. D-TB-31 therefore adds a header `x-tatva-message-kinds` sent by updated bundles; other requests see a brief message as a plain text line.
- The migrator applies any unapplied file in order (`packages/db/src/migrator.ts:57-94`), so 0027 can land after 0028 on staging.
- D-TB-23 to D-TB-37 added to the decision log. No code changed.
- Questions: TB3-Q1 (staging with test answers, default yes), TB3-Q2 (no budget question, default yes), TB3-Q3 (existing conversations only, default yes).
