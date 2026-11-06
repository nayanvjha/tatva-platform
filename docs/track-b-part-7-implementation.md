# Track B Part 7 (TB-7): living room and bench in the app

Prompts: `TATVA-DOCS/17-BUILD-ROADMAP/phases/TRACK-B-PART-7/`. Plan: `phases/TB7-PLAN.md`. Decisions D-TB-46 to D-TB-54, all REVIEW.

## For the planning prompt and TB7.0 (6 Nov 2026)

- Ran `03-TRACK-B-AI-PROMPT.md` with "next": after TB-6, TB-7 is the next Part that can start (no AI provider, behind `features.design_studio`). Part folder `TRACK-B-PART-7/` with TB7.0 to TB7.5.
- Found on `main` at `52a2d1f`: no route or screen reaches `proposeBenchOptions`; `adaptRoom` answers bedrooms only; `set_material` does not recheck the span; no plywood, steel or TV unit in the demo library; CEIL-02 and CEIL-03 have no tests; the room form has no scale-reference prompt; no design analytics events (D-AID-17).
- Out of scope: analytics (F-1), steel (F-11), kitchens. No migration or seed; contracts at merge. No code changed.

## For phase TB7.1 (6 Nov 2026)

- Branch `track-b/tb7-living-room-bench` in worktree `.wt-track-b`, from `main` at `94df807`.
- `sizing.ts`: `BenchRequest.segment {from_mm, to_mm}` limits the bench to part of a wall (TC-03, TC-04 had no way to say "north of the TV"); an option whose best position adds an error is no longer a fit (`object` null, D-TB-47), and `shortfall_mm` says by how much it is longer than the clear run, also in its first warning; `benchSpanFinding(bench, from, to)` reruns the span check for a material change and says before and after as a screening check (D-TB-49).
- `adapt.ts`: living rooms (D-TB-48) with two strategies ("Gather round": sofa on the longest solid wall; "Open floor": the next wall): sofa, coffee table at the preferred LIV-01 distance, TV unit facing the sofa, a bench from the bench engine on a side wall when one fits; every candidate validated; a room where the sofa cannot fit gives no candidate.
- `library.ts`: `tv-unit-1800` (demo). D-TB-50 changed in the build: no plywood material, because `LibraryMaterial.family` has no board family and adding one would change a response installed apps parse strictly; the veneered board (`ash-veneer`) already takes the board panel, so TC-11 runs solid oak to board.
- Tests: `packages/design/src/tb7.test.ts` (9: living candidates with no errors and no LIV-01, none for a 1.8 m room; TC-03 north of the TV; TC-04 shortfalls 64 and 369 mm and never recommended; TC-11 and AC-16 before and after; not a bench or an unknown material is null; TC-07 CEIL-02 error asking 1,799 mm; TC-08 CEIL-03 measured 450 required 300; TC-14 photo stays estimated and concept only, and a tape value counts only when confirmed on site). The old "bedrooms only" test now checks a kitchen. `packages/design` 40 tests green (31 before).

## For phase TB7.2 (6 Nov 2026)

- Contracts (`packages/contracts/src/design.ts`): `BenchRequest` (wall, people 1 to 6, storage, material, a segment whose end is after its start), `BenchSpanCheck`, `BenchOption` (with `shortfall_mm`; `object` null when it does not fit), `BenchProposal` (exactly three options; the assumptions with their source line). CHANGELOG under "Unreleased (track B, part 7)". OpenAPI unchanged (the design routes are not in it).
- `POST /design/projects/{id}/bench-options` (owner only, rate `L_DESIGN`, 200): the engine's proposal for the current scene, validated against the contract; nothing saved. `DESIGN_ROOM_REQUIRED` before a room exists; 404 for another person or the switch off. `adapt` answers living rooms through the engine change.
- Tests: `apps/api/test/design-bench.e2e.test.ts` (4: three options with one recommended and no version written; TC-04 beside a TV, shortfalls 64 and 369 mm and neither recommended; a bad wall and a reversed segment 400, another person 404 `DESIGN_PROJECT_NOT_FOUND`, an empty project `DESIGN_ROOM_REQUIRED`, switch off 404; living-room adapt candidates with a sofa and a coffee table and no errors). The design suite and route coverage stay green.

## For phase TB7.3 (6 Nov 2026)

- Engine: a `place` command puts a fully specified object (a bench option) into the scene with undo.
- App (EAS Update only): `components/design/BenchSizer.tsx` in DS-04: pick a wall, "Show bench sizes" (disabled with "Save your changes first" while the plan has unsaved edits, because the route reads the saved scene), three option cards with seats, space in front, reasons and "Suggested"; an option that does not fit reads "Does not fit: {n} mm too long for the clear run." and has no place button (D-TB-47); "Place this bench" runs `place` and selects it. The add list gains sofa, coffee table and TV unit for living rooms (D-TB-52). The Inspector shows the span line after a material change on a bench (D-TB-49). The room form shows "Measure one wall with a tape" and an optional taped width for a photo estimate; given, the width becomes a tape measurement confirmed on site and the rest stays estimated (D-TB-51). The DS-02 note now names bedrooms and living rooms.
- Tests: `src/lib/design-tb7-screens.test.tsx` (4: the sizer waits for a save then lists and places; a miss shows its shortfall and no button; the span line before and after; the scale reference). `lib/design.ts` gains `benchOptions`.
- Check: full `pnpm check` alone, 40 of 40 tasks green (api 1,078, mobile 1,901, web 276, worker 113, core 208, contracts 159, db 117, ai 43, design 40, storage 6, tokens 4, scripts 22).

## For phase TB7.4 (6 Nov 2026)

- Merged `track-b/tb7-living-room-bench` into `main` as `e3f88ca` (no fast forward), after a rebase over Track C (changelog kept both sides) and a full check on the combined code, 40 of 40 tasks green. Contracts 0.47.0 (RESERVATIONS row). No migration or seed. Pushed.
- CI for `e3f88ca` was cancelled because later Track C commits superseded it; staging deployed `eecf713`, which contains `e3f88ca`, and all five services reached SUCCESS. `/healthz` 200.
- EAS update `66c9fef5-d2dc-40b3-8a35-9f6646a55d98` on the preview channel, runtime 0.3.0.
- Staging smoke on a test homeowner: design switch on; bench options for the west wall A 914, B 1,219 (suggested), C 1,067; a run of 850 mm beside the TV gives A and B as misses by 64 and 369 mm and C fits; living-room adapt gives 2 candidates (Gather round, Open floor) with no errors; test project deleted; signed out.
- Walk tracker published: "Tatva living room and bench walk", https://claude.ai/artifact/GEq8hPTsKVD7nBrdvv8Cps (12 steps, db round trip checked). Link added to `WALK-TB7.md`.

## For phase TB7.5 (6 Nov 2026)

- Status: development-phases row "Living room and bench (Track B, TB-7)", 05-STATUS TB-7 row READY FOR FOUNDER WALK, report 06 (B19 living rooms, B21 route and editor, TB-7 done note). Analytics events (D-AID-17) stay out of scope, waiting on F-1.
- Worktree `.wt-track-b` removed when clean; branch kept.
- Next Track B Part that can start: TB-8 (scene v2 and editor P1).
