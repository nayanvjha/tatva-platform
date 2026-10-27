# Phase MB-1 (moodboard Canvas and Boards kit): implementation record

Prompt: `TATVA-DOCS/22-MOODBOARD-ROADMAP-PROMPTS/02_PRODUCT_AND_UX_SPECIFICATION_PROMPT.md` (code half). Branch `mb-1-kit-canvas-boards` from `main` at `f8de663`, not merged. Baseline report: `TATVA-DOCS/22-MOODBOARD-ROADMAP-PROMPTS/MB-0_BASELINE_REPORT.md`. The documents of this phase (design resolutions page 71, personas and journeys, the W1 input note) are written in `TATVA-DOCS` and `DESIGN`, not here.

## Scope

Ten reusable app components for the moodboard and the Ideas feed, with tests and a gallery section, so MB-3 (boards) and MB-4 (feed) assemble screens from tested parts. No screen, route, API call, flag, migration or contract change. `expo-image`, FlashList and every native module are left to MB-2.

| Task | What | Status |
|---|---|---|
| MB-1-T01 | Inspection: kit patterns (`ImageGrid`, `Overlays`, `Display`, `kit-p9.test.tsx`), theme tokens, token lint, reduced-motion pattern in `ImageViewer` | DONE |
| MB-1-T04 | `canvas/copy.ts` (keys C01, C04, B01, B02, B05, AI) and `copy.test.ts` | DONE |
| MB-1-T05 | `canvas/masonry-layout.ts`: `columnsFor`, `clampAspect`, `columnWidth`, `distribute`, `toColumns`; tests at 360, 390, 768, 1024 | DONE |
| MB-1-T06 | `canvas/placeholder.ts` (thumbhash decode) and the `thumbhash` dependency | DONE |
| MB-1-T07 | `MasonryGrid`, `IdeaTile`, `EmptyFeed` (and `AITag`) with tests | DONE |
| MB-1-T08 | `SaveSheet`, `BoardCard`, `PaletteStrip`, `NoteCard`, `SwatchChip`, `FilterChips`, `BoardMessageCard` with tests | DONE |
| MB-1-T09 | Gallery section "Canvas and boards" (`CanvasKit.tsx`, mounted in `app/dev/kit.tsx`) with OD-13 markers | DONE |
| MB-1-T10 | `pnpm --filter @tatva/mobile lint`, typecheck, test, then `pnpm check` | DONE, see below |
| MB-1-T12 | This record, `D-MB1-01` to `D-MB1-12`, the design-system section | DONE |

## Files

New under `apps/mobile/src/components/canvas/`: `AITag`, `BoardCard`, `BoardMessageCard`, `CanvasKit`, `EmptyFeed`, `FilterChips`, `IdeaTile`, `MasonryGrid`, `NoteCard`, `PaletteStrip`, `SaveSheet`, `SwatchChip` (all `.tsx`), `colour.ts`, `copy.ts`, `masonry-layout.ts`, `placeholder.ts`, `use-delayed.ts`, `test-utils.tsx` and one test file per component, plus `kit-gallery.test.tsx`. New `apps/mobile/src/lib/use-reduced-motion.ts` and its test. Changed: `apps/mobile/src/app/dev/kit.tsx` (one section appended), `apps/mobile/package.json` (`thumbhash`, jest allow-list), `pnpm-lock.yaml` (`thumbhash` only), `docs/`.

## Checks (26 Oct 2026)

| Command | Result |
|---|---|
| `pnpm --filter @tatva/mobile lint` | token lint clean, eslint clean |
| `pnpm --filter @tatva/mobile typecheck` | clean |
| `pnpm --filter @tatva/mobile test` | 57 suites, 1,112 tests passed (main at the same base: 41 suites, 949 tests) |
| `pnpm check` | exit 0, 32 of 32 tasks successful; api 471, worker 49, web 225, contracts 60, core 98, db 32, storage 6, tokens 4, mobile 1,112 |

Not run: Maestro (no screens exist), TestFlight (not requested; the kit is walked through MB-3's build at `/dev/kit`), the app on a laptop (founder rule). A worker-exit warning appeared once in the full mobile run under turbo and two unnamed failures appeared once on a clean `main` run; neither repeated in later full runs on either side, so they are recorded as intermittent and unattributed.

## For the next phases

- MB-2: install `expo-image` and swap `IdeaTile`, `BoardCard` and `BoardMessageCard` images behind the same props (`placeholderHash` goes to `placeholder`); decide FlashList (see D-MB1-06).
- MB-3: `BoardCard` and `SaveSheet` take plain props (`BoardOption`); the screen owns data, requests, flags and the `saveKey`.
- Design owner: sign `DESIGN/01-DESIGN-PROMPTS/71-AMENDMENT-A-DESIGN-RESOLUTIONS.md`; the gallery prints which rows each piece depends on. QA-24 asks for 360 wide frames of C-04, B-03, B-05, B-07 (not drawn).
- Main moved to `72d193e` (P11 6.1) while this branch was open; it will need a rebase or merge by whoever integrates.
