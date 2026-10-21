# Implementation decisions

Earlier records ADR-EXT-01 to 07 are in `12_INTEGRATION_DECISION_RECORDS.md`. The records below follow the native-adaptation brief of 21 October 2026. Status **Proposed** means awaiting the product owner; **Implemented** means code on branch `poc/native-image-derivatives`, uncommitted.

## IMP-01 First capability: one Tatva-owned derivative module

- **Status:** Implemented, pending review.
- **Decision:** move the JPEG derivative ladder and crop arithmetic into `apps/worker/src/media/derivatives.ts`. Both J-12 and the crop render call it.
- **Why this one:**
  - It is the lowest-risk change: behaviour is preserved and proven byte-identical.
  - It is high value: it removes duplication, reports derivative sizes for SEO-004 in Part 3, and refuses bad crop input before the decoder.
  - It needs no new dependency.
- **Alternatives rejected:**
  - Rust worker first (a new toolchain and deployable with no Part 3 need).
  - An `ImageProcessingService` class (one caller package; a function set is enough).
  - An AI contract (no approved phase yet).
- **Evidence:** `COMPATIBILITY_AND_BENCHMARKS.md`.

## IMP-02 Rust only on measured need

- **Status:** Proposed. It amends ADR-EXT-02 and the "first PoC" in `13`.
- **Decision:** image work stays in TypeScript on `sharp` until a required operation is missing from libvips or measured too slow. The Rust worker becomes the home for retained Rust dependencies (DXF first), not the default for pixels.
- **Consequence:** PoC-1 `image.apply` (Rust) is deferred. PoC-N1 replaces it as the first proof of concept.

## IMP-03 Retain codecs, rewrite workflow

- **Status:** Proposed.
- **Decision:** never reimplement decoders, encoders, colour management or DXF parsing. Retain libvips (through `sharp`) and, later, the CADCraft DXF crates. Tatva writes the workflow, validation, limits and contracts.

## IMP-04 Crop render decodes with the J-12 pixel limit

- **Status:** Implemented.
- **Decision:** `renderCrop` now passes `limitInputPixels: MAX_INPUT_PIXELS` (50 MP) instead of sharp's default of 268 MP.
- **Risk:** none for valid data, since the `original` it reads is a J-12 output of at most 50 MP.

## IMP-05 Storage of derivative sizes is Part 3's decision (P3-D1)

- **Status:** Proposed. Decide in P8.1.
- **Options:**
  - (a) A `files.variants_meta` jsonb `{ display: { w, h }, ... }`.
  - (b) Width and height keys inside `files.variants`. This breaks its `Record<Variant, string>` type.
- **Recommendation:** (a).

## Quality gates for IMP-01

| Gate | State |
|---|---|
| Requirements and boundaries documented | yes (`TATVA_NATIVE_DESIGN.md` section 1) |
| Strategy justified | yes (IMP-01) |
| Dependencies and licences reviewed | yes, no new dependency (`DEPENDENCY_AND_LICENSE_AUDIT.md`) |
| Interfaces follow Tatva conventions | yes: same file layout, comment style, vitest, prettier |
| Automated tests pass | yes: 42 of 42 worker tests, typecheck, lint, format |
| Existing functionality intact | yes: byte-identical outputs; all previous tests unchanged and passing |
| Security checks | input limits kept and tightened (IMP-04); no new input surface |
| Predictable errors | `CropGeometryError` for invalid geometry |
| Build and deploy compatibility | macOS verified; **Linux and Railway not run** (unresolved) |
| Limitations documented | yes |
| Owner | worker media |
