# Reverse engineering of the Storytold sources

| Field | Value |
|---|---|
| Date | 21 October 2026 |
| Branch | `poc/native-image-derivatives` (from `main` at `7727b8a`) |
| Sources verified present | all five archives under `/Volumes/Crucial/Tatva/` (`lightcraft-main.zip`, `photocraft-main.zip`, `cadcraft-main.zip`, `craft-libs-main.zip`, `craft-ai-integrations-main.zip`), hashes in `01_REPOSITORY_INVENTORY.md`; extracted read-only copies in `/Volumes/Crucial/Tatva/open-source-research/` |
| Detail per repository | `02` to `07` in this folder; this page is the per-feature summary the native work is built from |

Label key: **Verified** means run or tested on the audit Mac; **Read** means source read only; **Upstream claim** means taken from upstream docs and not checked.

## 1. Tatva baseline (inspected before any external code)

| Area | What exists | Where |
|---|---|---|
| Stack | NestJS API, BullMQ worker on Valkey, Next.js 16 web, Expo SDK 57 mobile, PostgreSQL 16, S3 (SeaweedFS locally, Railway buckets on staging) | `apps/*`, `packages/*`, `infra/local/up.sh` |
| Deployment | Railway staging. Terraform for AWS Mumbai is written and never applied; CloudWatch, CloudTrail, Secrets Manager are not live | `infra/railway`, `infra/terraform` |
| Image pipeline | J-12 `processFile`: size, checksum, magic bytes, full decode with a 50 MP limit, EXIF orientation, strip all metadata, three JPEG derivatives, moderation, quarantine delete. Crop render (D-P6-20) re-derives two cropped JPEGs | `apps/worker/src/media/process-file.ts`, `crop-render.ts` |
| Image library | `sharp` 0.35.5 (libvips 8.18.7) | `apps/worker/package.json` |
| AI | none | |
| CAD or geometry | none | |
| Baseline checks (21 Oct) | worker `typecheck` and `lint` clean; worker tests 35 of 35 pass once the local S3 stand-in was restarted (it had been up since 17 Oct and returned `InternalError`) | `evidence/poc-image-derivatives/worker-tests-baseline.log` |
| Part 3 | roadmap P8 Discovery and public web; no image-editing, CAD or AI work items | `TATVA-DOCS/17-BUILD-ROADMAP/02-MASTER-ROADMAP.md` lines 1346 to 1485 |

## 2. Feature traces

### F-1 Crop to a rectangle (PhotoCraft) [Verified]

- **Entry:** `apps/photocraft-cli/src/lib.rs:298` `run_cmds` to `crates/engine/src/lib.rs:649` `Session::execute("image.crop", params)`.
- **Validation:** `crates/engine/src/image_cmds.rs:459` `crop`. Every number is read through `int_i32`, which refuses values beyond 32-bit instead of letting them wrap. Width and height must be above 0, and each side is capped at `MAX_CROP_SIDE = 300_000` (line 456). A far edge that would overflow is an error, not a silent saturation (upstream issues #959, #960 cited in comments).
- **Algorithm:** `crop_doc` (line 330) runs `photocraft_algo::resample::crop_surface` (`crates/algo/src/resample.rs:474`) on every layer surface, then moves the origin to (0, 0). An explicit rectangle may extend past the canvas; the Background is filled with the background colour there.
- **Data:** tiled copy-on-write `Surface` per layer inside a `Document`.
- **In plain English:** PhotoCraft checks the numbers strictly before touching pixels, then cuts every layer the same way. It refuses impossible requests loudly.
- **Tatva lesson:** validate geometry before decoding and refuse non-finite or empty input with a typed error. Tatva's crop is a single flattened photo and never extends past the image, so the layer and extension logic is not needed.

### F-2 Adjustments, for example hue and saturation (PhotoCraft) [Verified via CLI]

- **Path:** `crates/engine/src/adjust_params.rs:120` maps JSON to typed parameters, then `crates/compose/src/adjust.rs:663` `hue_saturation(c, hue, s, l, colorize)` runs per pixel. The test `hue_saturation_matches_photoshop` is at line 1873.
- **Tatva lesson:** a named operation with typed, validated parameters and a reference test. Tatva has no adjustment requirement before Amendment A.

### F-3 Export (PhotoCraft) [Verified]

- **Path:** `crates/io/src/lib.rs:359` `export`. The crop plus hue CLI run took 1.03 s and gave byte-identical output on two runs.
- **Tatva lesson:** determinism is testable. Tatva now asserts it for its own encoder settings (`derivatives.test.ts`).

### F-4 Precision 2D geometry (CADCraft) [Verified]

- **Path:** `apps/cadcraft-cli/src/main.rs:317` to `crates/engine/src/lib.rs:887` `Session::execute`, which runs under `catch_unwind` and pushes an undo snapshot. `rectang` is registered at `cmd/draw.rs:36`; `shapes` is at `cmd/inquiry/shapes.rs:25`, with area from `crates/geom/src/curve.rs:511`.
- **Units and precision:** drawing units are unitless doubles. With `--metric`, units are millimetres. There is one absolute tolerance, `EPS = 1e-9`.
- **Result:** a 4200 by 3600 rectangle gives an area of 15,120,000 mm² and a perimeter of 15,600 mm.
- **Tatva lesson:** keep plans in integer or fixed-point millimetres near the origin, compute area with the shoelace formula, and test winding and self-intersection. There is no Tatva requirement until CAD Studio.

### F-5 DXF read and write (CADCraft) [Verified]

- **Path:** `crates/io/src/lib.rs:62` `read`, `:80` `write`; `dxf_write.rs:1713` `tags`.
- **Behaviour:** unmodelled entities are kept as raw tags. The reader has caps against hostile input.
- **Tatva lesson:** retain as a dependency when needed. A DXF parser is costly and risky to rewrite.

### F-6 Link and path safety (craft-libs `craft-docpath`) [Verified]

- **Path:** `crates/docpath/src/lib.rs:141` `classify`, `:149` `is_local`, `:160` `resolve_absolute`.
- **How it works:** purely lexical classification that refuses UNC paths, device paths and non-file URLs.
- **Tatva lesson:** a TypeScript rule set for any user-typed URL (backlog EXT-102).

### F-7 Atomic writes (craft-libs `craft-atomic`) [Verified]

- **How it works:** same-directory staging, fsync, then rename.
- **Tatva lesson:** not needed, because Tatva writes to S3 with single PUTs.

### F-8 AI contract and provider safety (craft-ai-integrations) [Verified by tests; adapters never run against a real provider, per upstream `docs/STATUS.md`]

- **Contract path:**
  - `crates/ai-client/src/client.rs:313` `status`, `:455` `plan`, `:484` `start`;
  - `crates/ai-core/src/request.rs:86` `validate`;
  - `crates/ai-core/src/consent.rs:140` `grant`, `:145` `grant_until`.
- **Adapter path:** `crates/ai-openai/src/lib.rs:191` `submit`, `:216` `poll`, `:223` `cancel`.
- **HTTP rules:** `crates/ai-openai/src/http.rs:42` sets `max_redirects(0)`; `:209` `map_status`.
- **Tatva lesson:** the contract shape and safety rules, rebuilt in NestJS when an AI phase starts.

### F-9 Edit settings and previews (LightCraft) [Read]

- **Path:** `crates/develop/src/settings.rs` holds relative coordinates plus a process version, and `crates/preview` builds the previews.
- **Tatva lesson:** an edit is data, never a changed picture. Tatva's `portfolio_images.crop` with `cropVersion` already follows this.

## 3. What was not verified

- Linux builds of any Craft crate.
- The CADCraft web host bridge at runtime.
- Any AI adapter against a real provider.
- LightCraft beyond `cargo check`.
