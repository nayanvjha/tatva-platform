# 06 LightCraft architecture

| Field | Value |
|---|---|
| Repository | https://github.com/storytold/lightcraft, archive 0.9.1, head `d999e382…` |
| Full audit | `TATVA-DOCS/19-OPEN-SOURCE-AUDIT/02_LIGHTCRAFT_AUDIT.md` |
| Decision | not integrated (ADR-EXT-05 in `12`) |

## In plain English

LightCraft is a Lightroom clone: it develops camera RAW photos and keeps a photo library. Phone photos of rooms are JPEG or HEIC, not RAW, so its biggest part (36,508 lines of RAW decoders) has no Tatva use. It contains no 3D code at all. Its one good idea for Tatva is how it stores edits: a settings object with coordinates relative to the original image and a process version, never a changed picture.

## Layers

L0 `geom`, `color`, `raster`, `tiff`, `fetch`, `sysmem`; L1 `raw`, `codecs`, `meta`, `develop`, `denoise`, `faces`, `scenes`, `heif`; L2 `pipeline`; L3 `catalog`, `gpu`, `preview`, `merge`, `segment`; L4 `engine`; L5 `ui-egui`, `mcp`.

## Relevance check for Tatva's media workflows

| Tatva need | LightCraft | Better source |
|---|---|---|
| Upload preview and derivatives | `crates/preview`, `engine/export.rs` | existing `sharp` path in `apps/worker/src/media` |
| Exposure and colour fixes | `crates/pipeline` | PhotoCraft adjustments |
| Dehaze, local tone mapping | `pipeline/local_tone.rs` | the only distinctive piece; deferred |
| Object masks | SAM 3 in `crates/segment`, native only, weights under Meta SAM License | hosted segmentation API |
| Object removal | `crates/inpaint` (a port) | PhotoCraft `algo/src/inpaint.rs` (the original) |
| Edit storage model | `crates/develop/src/settings.rs` | reference for Tatva's schema |

Verified: core crates (`develop`, `pipeline`, `inpaint`, `codecs`) pass `cargo check --locked`.
