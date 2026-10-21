# Reuse versus rewrite

Strategy key: **1** native rewrite, **2** algorithm adaptation, **3** interface redesign, **4** selective dependency, **5** independent implementation, **6** reject.

This page supersedes the "link the Craft engines into a Rust worker first" plan in `12` (ADR-EXT-02) for everything Tatva needs before CAD Studio; see IMP-02 in `IMPLEMENTATION_DECISIONS.md`.

| Capability | Source | Strategy | Tatva location | Justification | Status |
|---|---|---|---|---|---|
| JPEG derivatives (original, display, thumb) with a size ladder | Tatva's own J-12 and crop code; PhotoCraft export determinism (F-3) | 1, with 4 for the codec | `apps/worker/src/media/derivatives.ts` | the ladder was duplicated in two files; one Tatva-owned definition, deterministic and tested | **Implemented, verified** |
| Normalised crop to pixels | PhotoCraft F-1 validation discipline | 2 | `cropToPixels` in the same file | same arithmetic as before, plus refusal of non-finite numbers and empty images (PhotoCraft refuses impossible input before decoding) | **Implemented, verified against PhotoCraft as oracle** |
| Decode, resize, encode | libvips through `sharp` | 4 | existing dependency | a codec rewrite is unsafe and pointless; `sharp` is already in production, Apache-2.0 (libvips LGPL-3.0, dynamically linked prebuilt) | retained |
| Link safety for user-typed URLs | `craft-docpath` (F-6) | 2 | `packages/core` (proposed) | lexical refusal rules ported to TypeScript, only if a link field is ever added | parked: no user-typed URL field exists (checked `packages/contracts/src/professionals.ts` and all migrations, 21 Oct 2026) |
| Recorded derivative size for `og:image:width` and `og:image:height` (SEO-004) | none (Tatva need) | 5 | `files.variants` or a sibling column, decided in P8 | `encodeDerivative` already returns width and height; storage is P8's decision | proposed |
| Adjustments (exposure, hue and saturation) | PhotoCraft `compose/adjust.rs` | 2, or 4 (sharp `modulate`, `linear`) | worker | only when Amendment A A3 or A4 asks for edits; first check what `sharp` covers | future |
| Layered editable image document | PhotoCraft `doc`, `format` (`.pcraft`) | 5 (Tatva subset schema) or 4 (link the crates) | worker | decide on measured need in A3 and A4; a full layered editor is not a Tatva requirement | future |
| Inpainting, perspective | PhotoCraft `algo` | 4 (Rust, isolated) or a hosted API | worker | expensive algorithms; retain rather than rewrite | future, A4 or later |
| Floor-plan domain model (rooms, walls, openings) | CADCraft has none | 5 | `packages/core/plan` (proposed) | Tatva owns its spatial model; CAD internals do not fit the database | future, CAD Studio |
| Polygon area, perimeter, validity, snapping | CADCraft `geom` (F-4) | 2 | same | small, well-known algorithms (shoelace, segment intersection); TypeScript is enough | future |
| DXF import and export | CADCraft `dxf`, `io` (F-5) | 4 (Rust crates, isolated process) | worker | a robust DXF parser is costly to rewrite; avoid `cadcraft-io` because it pulls `acadrust` (MPL-2.0) | future, CAD Studio |
| DWG | CADCraft via `acadrust` | 6 for now | | counsel first | rejected for now |
| AI provider abstraction, jobs, consent, safety | craft-ai-integrations (F-8) | 3 | `apps/api/src/modules/ai`, `packages/contracts/src/ai.ts` (proposed) | Tatva-owned contract in zod and NestJS; adapters behind it | future, A8 and A9 |
| Atomic local writes | `craft-atomic` (F-7) | 6 | | Tatva writes to S3 | rejected |
| RAW development, catalogue | LightCraft | 6 | | not a Tatva requirement | rejected |
| Edit-as-data model | LightCraft `develop/settings.rs` (F-9) | 2 | already followed by `portfolio_images.crop` | no work | done (pre-existing) |
| Desktop UIs, MCP servers, keychain stores | all | 6 | | do not fit mobile or web | rejected |
| ICC colour management | PhotoCraft `cms`, `craft-cms` | 4 (libvips) | | `sharp` output is sRGB JPEG; the input ICC is applied during decode | retained via sharp |

Provenance of the implemented code: `derivatives.ts` is a restructuring of Tatva's own code at `7727b8a`. No Storytold source was copied. The PhotoCraft influence is the validation approach and the determinism test, an adapted technical approach rather than copied expression.
