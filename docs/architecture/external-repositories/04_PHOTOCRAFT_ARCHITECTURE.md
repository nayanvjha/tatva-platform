# 04 PhotoCraft architecture

| Field | Value |
|---|---|
| Repository | https://github.com/storytold/photocraft, archive 0.10.0, head `03d0c7e3…` (20 Oct 2026) |
| Full audit | `TATVA-DOCS/19-OPEN-SOURCE-AUDIT/03_PHOTOCRAFT_AUDIT.md` |
| Confidence | high for the engine path below (built, tested, run) |

## 1. In plain English

PhotoCraft is a Photoshop clone written in Rust. Its screens are a desktop toolkit (egui) that cannot go inside Tatva's phone app or website. Underneath the screens sits a separate engine that holds a layered image document, runs every action as a named command, and can be driven from the command line with no window at all. Tatva can run that engine on its server.

## 2. Layers (enforced upstream by `cargo xtask layers`)

| Layer | Crates | Role |
|---|---|---|
| L0 | `geom`, `cms`, `color`, `raster`; standalone `psd`, `codecs`, `raw`, `heif`, `affinity` | geometry, colour management, pixel formats, tiled copy-on-write surfaces, file codecs |
| L1 | `doc` | the document: layers, masks, adjustments, text, shapes, smart objects, notes |
| L2 | `ops`, `algo`, `paint`, `text`, `vector` | history; filters, selection, inpainting, perspective; brushes; type; vectors |
| L3 | `compose`, `gpu`, `format` | CPU compositor (reference), GPU compositor, `.pcraft` format |
| L4 | `io`, `plugins` | import and export orchestration; wasm plug-ins |
| L5 | `engine` | `Session`, about 566 command registrations, jobs, view models |
| L6 | `ui-egui`, `automation` | desktop UI; MCP and JSON control |
| L7 | apps | desktop, CLI, web |

Nothing below L6 depends on a UI toolkit. That is the property that makes the engine reusable.

## 3. Traced workflow: crop then hue adjustment, headless

What we ran (20 Oct 2026, audit Mac): `photocraft-cli run demo.jpg --cmd image.crop --params '{"x":100,"y":100,"width":1200,"height":800}' --cmd image.adjustments.hueSaturation --params '{"hue":20,"saturation":-30}' --out demo-crop.jpg --quality 85`. Result: 1.03 s, byte-identical output on two runs.

| Step | File and line | What happens |
|---|---|---|
| CLI entry | `apps/photocraft-cli/src/lib.rs:298` `run_cmds` | parses `--cmd` and `--params`, creates `Headless::trusted_local()` (line 300) |
| Open | `crates/automation/src/headless.rs:76` `Headless::open` | reads the file through `photocraft-io` into a `Document` |
| Command dispatch | `crates/engine/src/lib.rs:649` `Session::execute` | looks up the command id in the registry and runs it inline; history and journal are recorded by the dispatcher |
| Crop handler | `crates/engine/src/image_cmds.rs:459` `crop` | validates `x`, `y`, `width`, `height` (lines 465 to 471), builds the target |
| Crop algorithm | `crates/engine/src/image_cmds.rs:330` `crop_doc`, calling `photocraft_algo::resample::crop_surface` (`crates/algo/src/resample.rs:474`) on every layer surface (line 338) | crops each tiled surface |
| Adjustment parameters | `crates/engine/src/adjust_params.rs:120` | maps `hueSaturation` JSON to typed parameters |
| Adjustment maths | `crates/compose/src/adjust.rs:663` `hue_saturation` | per-pixel transform; test `hue_saturation_matches_photoshop` at line 1873 |
| Export | `crates/io/src/lib.rs:359` `export` | encodes to JPEG with the requested quality |
| Save editable | `crates/automation/src/headless.rs:220` `save` with `.pcraft` | manifest plus content-addressed tiles (`crates/format`) |

```mermaid
sequenceDiagram
  participant CLI as photocraft-cli run_cmds (lib.rs:298)
  participant H as Headless (automation/headless.rs)
  participant S as Session::execute (engine/lib.rs:649)
  participant A as algo resample::crop_surface (resample.rs:474)
  participant C as compose adjust::hue_saturation (adjust.rs:663)
  participant IO as io::export (io/lib.rs:359)
  CLI->>H: open(path) line 76
  CLI->>S: image.crop {x,y,width,height}
  S->>A: crop_doc per layer (image_cmds.rs:330)
  CLI->>S: image.adjustments.hueSaturation {hue,saturation}
  S->>C: typed params (adjust_params.rs:120)
  CLI->>IO: export jpeg quality 85
```

## 4. Engineering decisions and what they mean for Tatva

| Decision upstream | Why (inferred from code and docs) | Effect for Tatva |
|---|---|---|
| Everything is a command with JSON parameters | one dispatch for UI, CLI, MCP and tests | Tatva's worker can drive the engine with the same command ids instead of linking deep internals |
| CPU compositor is the reference, GPU is checked against it | determinism | the worker can run without a GPU and still produce exact results |
| Copy-on-write 256-pixel tiles | cheap undo and incremental saves | maps cleanly to content-addressed blobs in S3 |
| `.pcraft` is a JSON manifest plus hashed tiles | lossless, diffable, incremental | Tatva's image-document versions follow the same shape (Tatva owns its own subset schema) |
| Face-detection weights compiled into `algo` | convenience for one feature | Tatva carries the BSD-3 notice even though it never calls the code |

Tightly coupled pieces (do not extract): `engine` holds view models and UI-oriented state; `ui-egui` is 205k lines of desktop UI; `tablet` uses `unsafe` AppKit code. What breaks if embedded without change: nothing in the engine crates assumes a window, but `Headless::trusted_local()` assumes local file paths, so Tatva's worker passes bytes, not user paths.

## 5. Capability maturity

| Capability | Status | Evidence |
|---|---|---|
| Decode and encode common formats | Verified implemented | CLI convert 0.25 s; `io` tests |
| Layered document, adjustments, history | Verified implemented | 89 tests in `format` and `ops`; editable save reopened with an adjustment layer |
| Mask refinement, inpainting, perspective | Partially verified (compiled, not run in isolation) | source read; upstream tests |
| AI generation | Planned, not found (no ML runtime, upstream gap G15) | `docs/gaps.md` |
| PSD exchange | Partially implemented (Photoshop does not always accept written PSDs) | `docs/gaps.md` G1 |
