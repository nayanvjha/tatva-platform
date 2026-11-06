# Track B Part 8 (TB-8): scene v2 and editor P1

Prompts: `TATVA-DOCS/17-BUILD-ROADMAP/phases/TRACK-B-PART-8/`. Plan: `phases/TB8-PLAN.md`. Decisions D-TB-55 to D-TB-67, all REVIEW.

## For the planning prompt and TB8.0 (6 Nov 2026)

- Ran `03-TRACK-B-AI-PROMPT.md` with "next": after TB-7, TB-8 is the next Part that can start (no AI provider, no founder decision, behind `features.design_studio`). Part folder `TRACK-B-PART-8/` with TB8.0 to TB8.5.
- Found on `main` at `ca6cc38`: the scene is schema 1, strict, one rectangle on four walls; installed apps parse design responses strictly; stored scenes are re-parsed on every read with no upgrade path; every engine module reads the room as W by D; overrides change values with no reason and are never passed by the API; the plan has no zoom, no dimension lines and single selection.
- Settled: v2 reaches only apps that send `x-tatva-scene-versions: 2`; older apps get a lossless v1 or `scene: null`, and cannot save over a v2-only scene (409). The room shape is a rectangle with corner notches (keeps every shape convex). Out: general polygons, free rotation, copy finish, north bearing, Skia, a reviewer role, analytics. No migration or seed; contracts at merge. No code changed.
