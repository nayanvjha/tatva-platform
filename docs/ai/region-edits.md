# Region edits and J-44 composite (ARD 09)

Date: 24 Nov 2026. Prompt: `TATVA-DOCS/AI-ROOM-DESIGN-ENGINE/03-IMPLEMENTATION-PROMPTS/09-PHASE-8-LOCALIZED-EDITING.md`.

## Routes
- `POST /workspace/projects/:id/edits` (202 `{ edit_id, run_id }`, `EditRegionRequest`). Order: flag `ai_workspace_edits` (404), owner (404), body (400), same nonce replays, gateway preflight `room_edit` (503, 403), base version (404), reference (404), selection or mask (400 `selection_required`, `mask_empty`, `mask_too_large_for_local`, `mask_size_mismatch`), quota (429), edit row, run (a refused run marks the edit `refused`).
- `POST /workspace/projects/:id/segments` (202 `{ run_id }`): flag `ai_workspace_segmentation` (404), preflight `room_segment`; labels default to the room reading (wall, floor, ceiling, window, door, furniture); a run for the same version and labels within 30 days is answered again.
- `POST /files` with `purpose = 'ai_mask'`: PNG only, at most 2 MiB, while `features.ai`, `ai_workspace_edits` and `room_upload` are on.
- `GET /workspace/projects/:id` adds `edits_state`, `edits` (last 20), `edit_uses`, `segments`, `limits.edit_feather_px`.

## Mask format (canonical)
Single-channel 8-bit PNG at the base display's width and height, white 255 = edit, black 0 = keep, nothing else (thresholded at 128). Clients send vectors (`MaskSelection`: brush, box, lasso, segment, composite in paint order); the worker renders `selectionToSvg` (`packages/contracts/src/workspace-mask.ts`) with sharp (`apps/worker/src/media/mask-raster.ts`) and stores it as an `ai_mask` file linked by `workspace_edits.mask_file_id`. The port mask (03B) is made per run: RGBA PNG at the master's size, alpha 0 = edit, written to `ai-runs/{runId}/port-mask.png` and removed when the run ends.

## J-30 stages (`room_edit`)
`preparing_mask`, `calling_provider`, `compositing`, `checking`, `saving` (events and `progress.stage`). An adapter whose `features.mask` is `none` never receives a mask: the compiler (`packages/ai/src/prompt-engine/edit.ts`, fragments in `ai_prompts ('room_edit','e1')`, seed 066) describes the region in words. The base is the version's `ai_master`, or for a photo version its stored original variant; never the display.

## J-44 composite (`apps/worker/src/media/composite.ts`)
Reject G when its aspect differs from B's by more than one pixel of rounding on the short edge (`CHECK_FAILED`); resize G to B; scale the mask nearest neighbour to B (hard M). `f = edit_feather_px * master width / display width`; `A = boxblur(erode(M, f), f) * M`; `O = B * (1 - A) + G * A` on raw RGB; lossless PNG master (`storeAiOutput(..., losslessOnly)`). `checks.outside_mask`: `provider_mad`, `provider_changed_ratio`, `final_changed_pixels` (decoded again after encoding; non-zero fails the run), `mask_coverage`, `feather_px`, `adapter_mask_mode`. Whole edits (Lighting without a selection, or a full-frame mask) store G as made, `outside_mask: null`.

## Saving
`redesign_versions` `kind = 'ai_edit'`, `source_version_id = base`, `edit_id`, `run_id`, `original_file_id` from the base; `design_projects.current_redesign_version_id` moves only if it still equals the base, otherwise `checks.current_moved = true` ("Your edit is ready", "Show it"). Any failure: edit `failed` with the run's code, use returned, no version, current pointer and base bytes unchanged.

## `room_segment`
Masks per label at display size, each an `ai_mask` file with normalised bounds and a 96-column run-length hit grid in `ai_runs.output.segments`. The routed adapter (fal) allows training on inputs, so the registry refuses it for member photos: tap-to-select answers not set up until a no-training segmentation service exists.
