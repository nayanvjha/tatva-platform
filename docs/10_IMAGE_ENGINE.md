# 10 Image engine (G-11)

Written 24 Nov 2026 for Track G (`docs/00_MASTER_PLAN.md`). Planning only: no code changed. Facts carry paths; everything marked **Proposed** is a design for G-11 to inspect and adapt. Migration, seed and contracts numbers are reserved at build time from `TATVA-DOCS/30-DIAGNOSIS-AND-TRACKS/RESERVATIONS.md`, never from this file.

## 1. Principle: extend the port, do not replace it

The provider port already exists and is sound. G-11 adds capabilities to it; it does not write a second gateway.

| Piece | Where | State |
|---|---|---|
| Port `AiProvider` (`analyseImage`, `generateText`, `editImage`, optional `segment`, `estimate`, `health`, `features`) | `packages/contracts/src/ai.ts` lines 680 to 695 | Exists |
| `ImageEditRequest` (instruction up to 4000 chars, 1 to 8 role-tagged images, exactly one `room` or `base` first, 1 to 4 concepts, optional PNG mask the base's size, seed, output aspect and long edge, closed options) | `ai.ts` lines 496 to 532 | Exists |
| Image roles `room`, `base`, `reference_style`, `reference_colour`, `reference_material`, `reference_furniture`, `reference_lighting`, `reference_layout`, `product`, `guide` | `ai.ts` lines 444 to 456 | Exists |
| `ProviderFeatures` (ops, mask `exact`/`guidance`/`none`, seed, `max_refs`, aspects, `max_long_edge`, `n_per_call`, `trains_on_inputs`, terms) | `ai.ts` lines 564 to 583 | Exists |
| `fitImageRequest` (degrade with a machine note, never silently) | `apps/worker/src/ai/fit-request.ts` | Exists |
| Registry with per-capability routes, fallback, and the photo-capability training refusal | `packages/ai/src/registry.ts` | Exists |
| J-30 run job with retry ladder, fallback, cancellation, progress, events | `apps/worker/src/ai/run.ts` | Exists |
| AI output storage: private master, tagged copy with "Made with AI" chip and XMP, derivatives | `apps/worker/src/media/ai-output.ts`, `media/ai-tag.ts` | Exists |
| Workspace edits record (kind `material`, `colour`, `replace`, `remove`, `add`, `lighting`; scope `local`/`whole`; `mask_file_id`) | `packages/db/migrations/0067_ai_engine_schema.sql` lines 106 to 131 | Table exists, no writer |

## 2. Gaps found in the code (24 Nov 2026)

1. `OPERATION` in `apps/worker/src/ai/run.ts` lines 50 to 62 lists `room_analysis`, `room_redesign`, `design_brief`, `moodboard`, `pro_brief`, `boq_draft`, `client_update`, `plan_render`. **`room_edit` is not dispatched**, so no masked edit can run.
2. No code converts a stored `ai_mask` file to the port's RGBA convention, although the comment at `ai.ts` lines 487 to 494 says the worker does it with sharp.
3. **The composite step that keeps outside pixels (D-ARD-10) is missing.** `fit-request.ts` line 14 refers to it; nothing implements it. Today a Gemini edit drops the mask (`mask_described`) and nothing stops the model repainting the whole room.
4. `room_segment` has no J-30 dispatch, and the only segment adapter (`fal`) reports `trains_on_inputs: true`, so the registry refuses it for every member photo.
5. No text-to-image path: `ImageEditRequest` requires a base image.
6. No outpainting, upscaling or enhancement code (grep finds none).
7. Both image adapters are untested against a live key (`packages/ai/src/gemini.ts` line 30, `openai-image.ts` line 29). Keys are not supplied (D-EC-03).

## 3. Capability list

Column "Port" says which method serves it. "Enum" is the `ai_capability` value; new values need their own migration (Postgres `ADD VALUE` cannot run in the same transaction that uses it, the 0066 pattern). All new values are **Proposed**.

| # | Capability | Enum | Port | Mask | Providers that can serve it today | Gap to close in G-11 |
|---|---|---|---|---|---|---|
| 1 | Text-to-image | `image_generate` (new) | `generateImage` (new, optional) | none | Neither adapter implements it. Both vendors publish text-only image generation (to be verified at build time) | New request shape, new optional port method, adapter code |
| 2 | Image-to-image | `room_redesign` (exists) | `editImage` | none | Gemini, OpenAI image | Live key |
| 3 | Room redesign | `room_redesign` (exists) | `editImage` | none | Gemini primary, OpenAI image fallback (seed `055_ai_engine_routes.sql`) | Live key, eval |
| 4 | Style transfer | `room_redesign` with `reference_style` image | `editImage` | none | Gemini, OpenAI image (`max_refs` decides how many) | Instruction template per role |
| 5 | Variations | `room_redesign` with `parent_run_id` and 2 to 4 concepts | `editImage` | none | Both; neither honours a seed (`seed: false`), so variations differ by sampling only | Label "variations are not reproducible" |
| 6 | Material replacement | `room_edit`, `workspace_edits.kind = 'material'` | `editImage` | required | OpenAI image (guidance mask); Gemini (described) | Dispatch, mask, composite |
| 7 | Furniture replacement | `room_edit`, kind `replace`, `product` or `reference_furniture` image | `editImage` | required | As 6 | As 6, plus catalogue product image as input |
| 8 | Object removal | `room_edit`, kind `remove` | `editImage` | required | As 6 | As 6 |
| 9 | Object addition | `room_edit`, kind `add`, `product` image | `editImage` | required | As 6 | As 6, plus placement box to mask |
| 10 | Inpainting (free instruction) | `room_edit`, kind `colour` or `lighting`, scope `local` | `editImage` | required | As 6 | As 6 |
| 11 | Outpainting | `image_outpaint` (new) | `editImage` on a padded base with a generated mask | generated | OpenAI image (guidance); Gemini (described) | Pad step, generated mask, composite |
| 12 | Enhancement | `image_enhance` (new) | Two tiers: deterministic sharp pipeline (no AI) or `editImage` with an "improve light and clarity, change nothing" instruction | none | Deterministic tier needs no provider | Honest label per tier |
| 13 | Upscaling | `image_upscale` (new) | `upscale` (new, optional) | none | None today. Gemini long edge is capped at 2048 and OpenAI at 1536 (`GEMINI_FEATURES`, `OPENAI_IMAGE_FEATURES`) | A third adapter chosen by bake-off, or deterministic Lanczos resize labelled "enlarged, no detail added" |

### 3.1 Request shapes (Proposed, `packages/contracts/src/ai.ts`)

```
ImageGenerateRequest = {
  capability: 'image_generate', model_id, prompt_version,
  instruction (<= 4000), negative (<= 1000, optional),
  references: AiImageInput[] (0 to 4, roles reference_* only),
  concepts: 1..4, seed?, output?: ImageOutput, options?: ImageOptions, test?
}

UpscaleRequest = {
  capability: 'image_upscale', model_id, prompt_version,
  image: AiFileRef, factor: 2 | 4, max_long_edge (<= 8192), test?
}
```

`ImageEditRequest` gains one optional field, `negative` (up to 1000 chars). Adapters that have no negative-prompt field fold it into the instruction ("Do not ...") and add the note `negative_folded`. Whether either vendor accepts a separate negative field is not verified; the fold is the safe default.

`ProviderFeatures.ops` gains `generateImage` and `upscale`. `fitImageRequest` gains rows for `negative` (`negative_folded`) and for `factor` above an adapter's limit (`factor_clamped:<n>`).

The edit kinds stay the closed list in `workspace_edits_kind_ck`. Outpaint and enhance are capabilities, not edit kinds, because they do not take a member mask.

## 4. Mask handling

### 4.1 Stored mask (exists as a convention)
`ai_mask` file purpose exists (0066). Canonical stored form (comment, `ai.ts` lines 487 to 494): single channel PNG, white 255 = edit, black 0 = keep, same size as the base. No writer exists.

### 4.2 Mask intake (Proposed)
- Client draws the mask (brush, lasso, or box) on the base version at display size, then uploads it as an `ai_mask` file through `POST /files` (purpose opened for client upload in G-11; today it is server-only, comment at `packages/contracts/src/files.ts` lines 46 to 47).
- J-12 accepts PNG only for `ai_mask`, checks the size against the base file's width and height (or scales it with nearest neighbour when the client drew on the display derivative, recording `mask_scaled`), and refuses a mask that is all black or all white (`MASK_EMPTY`, `MASK_FULL`, new error codes).
- An auto-mask from segmentation (`room_segment`) stays gated: no segment adapter may receive a member photo while its terms allow training.

### 4.3 RGBA conversion (Proposed, `apps/worker/src/ai/mask.ts`)
1. Read the stored single-channel mask and the base master (`ai_master`, never the tagged display copy).
2. Resize the mask to the base's exact pixel size (nearest neighbour; no new grey values).
3. Build the port mask: RGBA PNG, RGB copied from the base, alpha = 255 minus mask value (alpha 0 marks the region to change). This matches `ai.ts` R-07.
4. Write the port mask to a short-lived private object, sign it for the call only (`READ_TTL_S` 300 s), delete it when the run ends.
5. Adapter with `mask: 'guidance'` (OpenAI image) receives it; adapter with `mask: 'none'` (Gemini) receives an instruction that names the region ("change only the area outlined: ...") and the note `mask_described` is written, as today.

### 4.4 Composite step that keeps outside pixels (Proposed, currently missing)
Runs in J-30 after each concept returns and before `ai-output.ts` stores it:
1. Resize the returned image to the base's exact size if the provider changed it (note `output_resized:<w>x<h>`). Aspect mismatches beyond a small tolerance (to be set at build, estimate 1 per cent) fail the concept with `EMPTY_OUTPUT` rather than stretch.
2. Feather the mask edge (Gaussian blur of a few pixels; radius a setting, `ai.edit.feather_px`).
3. Result = base where feathered mask is 0, provider output where it is 255, a linear blend in the band.
4. Verify: count pixels outside the dilated mask that differ from the base. The count must be zero. Record it in `ai_run_outputs.checks.outside_changed_px`. A non-zero count is a bug and fails the concept with `INTERNAL`.
5. Store the composite as the master and run the normal tagging and derivatives.

The composite is what makes "keep the original untouched" true regardless of provider behaviour. It also makes Gemini usable for local edits even though it ignores masks.

## 5. Spatial consistency

| Risk | Approach | State |
|---|---|---|
| Walls, windows and camera shift in a whole-room redesign | Instruction template keeps structure ("same walls, windows, doors, ceiling, camera"); OpenAI `input_fidelity: 'high'` where supported; output aspect locked to the base | Template exists (prompt rows in `ai_prompts`); option exists in `ImageOptions` |
| Local edit spills outside the region | Composite step (section 4.4) | Missing |
| Drift across successive edits | Every edit uses the untagged master of the version it edits (`ai_runs.base_version_id`, `redesign_versions.file_id` master), never a re-encoded display copy | Master stored (`ai-output.ts`); edit path not built |
| Structure check | **Proposed**: deterministic edge-map comparison between base and output (sharp greyscale plus Sobel, then overlap ratio), written to `checks.structure_overlap`; outputs below a threshold get a "this may have changed the room's shape" label. Threshold set from the first staging eval, not invented here | Missing; `room_check` capability enum exists (0066), not built |
| Guide images (line overlays from a plan) | Role `guide`, dropped with `guide_dropped` for adapters that cannot use it | Exists |
| Plan-to-render consistency (`plan_render`) | Render from the 3D view's picture as `base`, so geometry comes from the plan, not the model | Exists as a capability; eval missing |

## 6. Providers today and routing

| Adapter | Ops | Mask | Seed | Long edge | Concepts per call | Trains on inputs | Live-key run recorded |
|---|---|---|---|---|---|---|---|
| `gemini` (`packages/ai/src/gemini.ts`) | `editImage` | none | no | 2048 | 1 (loops) | false | No |
| `openai-image` (`openai-image.ts`) | `editImage` | guidance | no | 1536 | up to 4 | false | No |
| `fal` (`fal.ts`) | `segment` | n/a | n/a | n/a | n/a | true (refused for photos) | No |
| `anthropic` (`anthropic.ts`) | `analyseImage`, `generateText` | n/a | n/a | n/a | n/a | false | Staging key present (expires 20 Dec 2026, master plan section 2) |

Proposed routes are in `docs/ai-engine/PROVIDERS_AND_CAPABILITIES.md` section 4.

## 7. Async processing, retries, status, cancellation

Existing J-30 behaviour (`apps/worker/src/ai/run.ts`, audit `audit-worker-ai-infra.md` section 1.2):
- API creates the `ai_runs` row and enqueues `j30-{runId}` on the `ai` queue (`gateway.service.ts` line 412), priority 1 or 10, BullMQ `attempts: 1`.
- Internal ladder 5 s, 20 s, 60 s on `rate_limited` and `unavailable`; then the fallback adapter with the same ladder; `policy`, `bad_request`, `input_rejected`, `refused`, `malformed` never retry.
- Per-capability concurrency through advisory lock `ai_cap:{capability}`; a full capability delays the job 3 s.
- Status `queued`, `running`, `partial`, `done`, `failed`, `cancelled`, `blocked_policy`, `unclear_photo`; progress in `ai_runs.progress`; one `ai_run_events` row per step.
- Cancellation: `POST /ai/runs/:id/cancel` sets `cancel_requested_at`; J-30 checks it at start and before each concept; finished concepts are kept.
- Reaper J-42 ends stale runs after `ai.reaper.stale_minutes` (15) as `STALE_RUN` and returns the use.

Gaps and proposals for G-11:
1. Add `room_edit`, `image_generate`, `image_outpaint`, `image_enhance`, `image_upscale` to `OPERATION`, each with its own handler that calls the shared mask and composite helpers.
2. Write `workspace_edits` rows from the API (`workspace` module) and move them `queued` to `running` to `done` or `failed` in step with the run, writing `result_version_id` to a new `redesign_versions` row of kind `ai_edit` (kind exists since 0067).
3. Cancellation during a provider call: the in-flight call completes (it is already paid for); its output is discarded when `cancel_requested_at` is set, and `cost_paise` still counts it. State this to the member ("stopping after the current picture").
4. A worker crash mid-run still waits up to 15 minutes for the reaper. **Proposed**: lower `ai.reaper.stale_minutes` for image capabilities to the capability timeout plus a margin, read per capability.
5. Idempotency: keep `j30-{runId}` job ids and the `started_at IS NULL` use guard; a re-run writes `restarted: true` as today.

## 8. Cost and envelope

- Price per call comes from each adapter's `estimate()` (hard-coded tables at 95.71 INR per USD in four files). `cost_paise` on `ai_runs` is that estimate summed per attempt, not an invoice figure.
- The API reserves the estimate against `ai.envelope_paise_month` before the row exists (`gateway.service.ts` `reserve()` lines 485 to 519) and refuses with 503 `AI_DISABLED` when full. Per-member quota is `ai_usage` against `ai.limits`.
- **Proposed** for G-11: move price lines into a setting `ai.prices` (per adapter, model and size line, with the source page and read date) so a price change is a settings change, not a deploy; keep the code tables as the fallback; add a monthly reconciliation note in the console (staff type the invoice total; the page shows the difference). No figure is assumed here.
- Credits (G-24, D-G-10): each capability gets a credit price; `credits_charged` is written on the run (section 10). Failed runs that store nothing charge nothing, matching the existing use-return rule (`USE_RETURN_STATUSES`).

## 9. Data leaving India

- Every real adapter reports `region: 'global'`, so `dataLeavesIndia()` is true and `ai_runs.data_left_india` is true for every real run (`packages/ai/src/registry.ts`).
- Member photos may leave India only under D-EC-03 and the consent version recorded on the run (`consent_version`). Counsel on cross-border transfer is open (D-RW-01).
- Rules kept: adapters with `trains_on_inputs: true` never receive a member photo; signed input links live 5 minutes; URLs are never logged (`packages/ai/src/redact.ts`).
- The intake screen must say, before the first run, that the photo is sent to a provider outside India.

## 10. The generation record

Every brief field mapped to what exists. "Add" items are **Proposed** columns for G-11 (G-24 for credits), DDL in `docs/database/DATA_MODEL.md` section 3.

| Brief field | Existing column | Note | Action |
|---|---|---|---|
| User | `ai_runs.user_id` (0020) | `ON DELETE RESTRICT`; J-10 handles deletion | Keep |
| Project | none on `ai_runs`. Indirect: `room_redesigns.project_id` (0046), `workspace_edits.project_id` (0067), `ai_runs.base_version_id` to `redesign_versions.project_id` | Three paths, none universal | **Add `ai_runs.project_id`** (nullable, FK to the G-10 spine project, D-G-04) |
| Input asset | `ai_runs.input_file_ids uuid[]`, `reference_file_ids uuid[]` (0062), `base_version_id` (0067), `workspace_edits.mask_file_id` | Arrays have no FK; ownership checked by `ai_file_is_owned_by_project()` | Keep; add `mask_file_id` to `ai_runs` so the mask is on the run itself |
| Prompt | `ai_runs.params.instruction`, `instruction_hash` (0067), `prompt_version` with the template in `ai_prompts` (0020) | Member text and template are separate, as they should be | Keep |
| Negative prompt | none | | **Add `ai_runs.negative_prompt text`** (up to 1000 chars, PII stripped like the instruction) |
| Provider | `ai_runs.provider` | J-30 overwrites with the adapter actually used | Keep |
| Model | `ai_runs.model_id` | Same | Keep |
| Parameters | `ai_runs.params jsonb`, `seed`, `nonce` (0067), `ai_run_events.detail` (fit notes) | | Keep; document the `params` shape per capability in contracts |
| Status | `ai_runs.status`, `progress`, `attempt`, `started_at`, `finished_at`, `latency_ms` | | Keep |
| Output asset | `ai_run_outputs.file_id` (tagged), `master_file_id` (0067), `kept`, `checks`, `seed_used`, `concept_label` | | Keep; `checks` gains `outside_changed_px`, `structure_overlap` |
| Error | `ai_runs.error_code`, `ai_run_events.outcome` | Codes from `mapError` (`run.ts` lines 169 to 197) | Keep; add new codes `MASK_EMPTY`, `MASK_FULL`, `MASK_SIZE` |
| Credits consumed | none (`cost_paise` is platform cost, not member credits) | | **Add `ai_runs.credits_charged integer NOT NULL DEFAULT 0`** (G-24 writes it) |
| Created at | `ai_runs.created_at` | | Keep |

## 11. Evaluation

Exists: `ai_eval_runs` (0020), `ai_eval_ratings` pairwise staff ratings (0067), `scripts/ai-eval.mjs` and the CI `ai-eval` job (fake adapter only), `ai_run_outputs.kept` and `feedback`.

**Proposed** for G-11:
- A fixed image eval set per capability: Tatva-owned room photos with hand-drawn masks, stored as a fixture set with its own licence record. Not member photos.
- Deterministic metrics computed in the worker: `outside_changed_px` (must be 0), `structure_overlap`, output size and aspect, latency, cost per kept output.
- Human metrics: staff pairwise ratings in `ai_eval_ratings` (`left`, `right`, `tie`, `both_bad`) between primary and fallback adapters on the same case.
- Staging-only eval runs on a live key are scripted, capped by the envelope, and recorded with `run_by`. No pass thresholds are set in this plan; G-11 records the first staging results and proposes thresholds for the founder.

## 12. Acceptance for G-11 (summary)

A masked edit on staging (with a key) or local (fake) changes only the masked region, proven by `outside_changed_px = 0`; the original version is untouched; every run carries the section 10 fields; capabilities without a configured key show "not set up yet"; every new capability is behind its `ai.capabilities` switch and a `features.*` flag, off in seeds.
