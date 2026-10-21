# 05 CADCraft architecture

| Field | Value |
|---|---|
| Repository | https://github.com/storytold/cadcraft, archive 0.9.0, head `0b32c2e6…` (20 Oct 2026), release v0.8.0 |
| Full audit | `TATVA-DOCS/19-OPEN-SOURCE-AUDIT/04_CADCRAFT_AUDIT.md` |
| Confidence | high for the path below (built, tested, run) |

## 1. In plain English

CADCraft is an AutoCAD clone for 2D technical drawings. It knows exact lengths, units, layers, dimensions and the DXF file format architects use. It does not know what a wall or a room is: walls are just lines on a layer named `A-WALL`. It has no 3D. Tatva can use its engine on the server to turn a Tatva room record into a real drawing and to measure areas.

## 2. Layers

| Layer | Crates | Role |
|---|---|---|
| L0 | `geom`, `dxf` | 2D maths, intersections, region tracing; DXF tag reader and writer with hostile-input caps |
| L1 | `color`, `doc` | colour index; the drawing database (entities, layers, blocks, styles, layouts, constraints) |
| L2 | `fonts`, `render`, `constraints` | text; display lists and CPU raster; parametric solver |
| L3 | `io`, `dwg` | DXF, SVG, PDF, PNG mapping; DWG through `acadrust` (MPL-2.0) |
| L4 | `engine` | `Session`, 295 commands, snaps, selection, grips, undo, units |
| L5 | `ui-egui`, `mcp` | desktop UI; MCP server |

## 3. Traced workflow: draw a room, measure it, save DXF, headless

What we ran: `cadcraft-cli run --metric --script 'rectang 0,0 4200,3600' --save room.dxf --cmd 'shapes {}'`. Result: DXF written; area 15,120,000 mm² (15.12 m²), perimeter 15,600 mm.

| Step | File and line | What happens |
|---|---|---|
| CLI entry | `apps/cadcraft-cli/src/main.rs:317` `run` | creates `Session::empty()` (line 318), collects `--script`, `--cmd`, `--save`, `--export` (lines 335 to 342) |
| Script and commands | `main.rs:354` `s.script`, `main.rs:358` `s.execute` | each step runs through the engine |
| Dispatch | `crates/engine/src/lib.rs:887` `Session::execute` | runs the command under `catch_unwind` (about line 896), pushes an undo snapshot when the command is undoable |
| Rectangle command | `crates/engine/src/cmd/draw.rs:36` registers `rectang` to `draw2::run_rectang2` | builds a closed polyline from `p1` and `p2` |
| Store | `crates/doc/src/lib.rs:335` `Drawing::add` | appends the entity to model space with a handle |
| Area query | `crates/engine/src/cmd/inquiry.rs:47` registers `shapes`; handler `cmd/inquiry/shapes.rs:25` | perimeter, area, centroid, winding, self-intersection for closed shapes |
| Save | `crates/io/src/lib.rs:80` `write` picks DXF; `crates/io/src/dxf_write.rs:1713` `tags` builds group-code tags; `cadcraft_dxf::write_ascii_as` serialises | DXF R2000 structure at the chosen version |

```mermaid
sequenceDiagram
  participant CLI as cadcraft-cli run (main.rs:317)
  participant S as Session::execute (engine/lib.rs:887)
  participant R as rectang to draw2::run_rectang2 (cmd/draw.rs:36)
  participant D as Drawing::add (doc/lib.rs:335)
  participant Q as shapes (cmd/inquiry/shapes.rs:25)
  participant IO as io::write (io/lib.rs:80)
  CLI->>S: script "rectang 0,0 4200,3600"
  S->>R: run under catch_unwind, undo snapshot
  R->>D: closed polyline entity
  CLI->>S: shapes {}
  S->>Q: area 15120000 mm2, perimeter 15600 mm
  CLI->>IO: save room.dxf (dxf_write.rs:1713 tags)
```

## 4. Engineering decisions and what they mean for Tatva

| Decision upstream | Effect for Tatva |
|---|---|
| DXF is the native path; anything not modelled is kept as raw tags | Tatva can round-trip architect files without silently dropping unknown content, but must treat what CADCraft "kept raw" as uneditable |
| One absolute tolerance (`EPS = 1e-9`) | keep drawings in millimetres near the origin; never use survey coordinates |
| No semantic objects | Tatva owns a room model (rooms, walls with thickness, openings) and compiles it to layers and blocks |
| Web build with `?host=parent` postMessage bridge (`apps/cadcraft-web/src/host.rs`) | the professional workspace can embed the editor later and keep storage and permissions in Tatva |
| DWG via `acadrust`, never checked in AutoCAD | DWG import only, after counsel; no DWG export |

## 5. Capability maturity

| Capability | Status | Evidence |
|---|---|---|
| Precision 2D geometry, units, dimensions, layers, blocks | Verified implemented | 204 tests; CLI |
| DXF read and write | Verified implemented (lossy for unmodelled entities) | CLI round trip |
| SVG, PDF, PNG export | Verified implemented | CLI exports |
| Constraints | Verified implemented (tests) | `crates/constraints` tests |
| DWG | Partially implemented | upstream `docs/file-format-parity.md` |
| Walls, doors, rooms as objects; 3D; IFC | Planned, not found | source search |
