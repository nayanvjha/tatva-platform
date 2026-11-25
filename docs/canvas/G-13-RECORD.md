# G-13 record: Creative Canvas engine (web)

Date: 25 Nov 2026. Branch `claude/track-g-13-canvas-engine`, cut from `main` `3199f219`, in the single Track G session.
Prompt: `docs/implementation-prompts/G-13-CANVAS-ENGINE.md`.

## 1. Options note (D-G-05 stop-and-explain), written before the migrations

### Evidence

- Boards today: `board_canvases` (0024) holds one A4 page per board as a `placements` JSON array (`ItemPlacement`: an image from a board item with crop and caption; `LabelPlacement`: text with font, size, colour, alignment) with a whole-document `version`. The phone A4 editor (`apps/mobile/src/lib/editor/`) saves the whole array after a 1 s debounce. There is no element table and no infinite canvas.
- `packages/core/src/canvas.ts` holds page geometry (`PAGE` 842 x 595, `MIN_SIDE`, `DUPLICATE_OFFSET`, zoom 25 to 400 per cent): useful for the A4 frame size and the mapping.
- `design_canvas` in the flag registry is the phone room designer (`features.design_studio`), unrelated; `canvas_prefs` is the board preferences setting. The new flag is `canvas_web`.
- `apps/web/package.json` had no canvas library. Konva 10.9.1 (published 31 Oct 2026) is MIT (npm registry metadata, read 25 Nov 2026). `react-konva` 19.3.2 needs React 19.3 while the app is on 19.2.3, so Konva is driven directly (imperative stage inside a React component), with no `react-konva`.
- tldraw: its SDK licence requires a paid business licence for production and shows a "made with tldraw" watermark otherwise (tldraw licence page, as known on the read date; not re-read in this session, so treated as a reason to prefer A, not as evidence for a new decision). Excalidraw (MIT) has a hand-drawn style and its own scene format, which do not fit Tatva's design tokens or element rows.

### Options

| Option | For | Against |
|---|---|---|
| A. Own scene model in `packages/core`, Konva renderer, `canvas_documents` and `canvas_elements` (the default) | Framework-free model shared with the phone (G-17); element rows match DATA_MODEL; MIT | We write snapping, groups and undo ourselves |
| B. tldraw with a commercial licence | Mature editor | Licence cost and watermark; its own store does not map to element rows |
| C. Excalidraw | MIT | Hand-drawn look; scene JSON blob, not rows |
| D. Extend `board_canvases` | No new tables | One JSON blob per page; no infinite canvas; whole-document saves; would change a table the phone uses |

### Answers

(a) **Konva** (A). (b) **`z numeric`** as DATA_MODEL says: a new element takes the midpoint between its neighbours; when the gap falls under 1e-9 the document's z values are renumbered in one op batch. (c) The **DATA_MODEL element list**: image, text, shape, line, frame, group, sticky, swatch, product, plan_snapshot, video (G-13 draws image, text, shape, line, frame, group, sticky; the others are G-14 and G-18). (d) **Board mapping**: each board with a `board_canvases` row becomes one `board_a4` document with one frame of the page size; `ItemPlacement` becomes an `image` (or `product` when the board item is a catalogue product) inside the frame with its crop in props; `LabelPlacement` becomes a `text` with the same font, size, colour token and alignment. The board rows are only read. (e) **`canvas_versions` waits for G-15** (named versions UI), so it is not created here.

### Choice

**Option A** (the D-G-05 default, DECIDED in master plan 8.1). No column of `boards` or `board_canvases` changes; the migration only reads them. No new always-on service. No stop for the founder.
