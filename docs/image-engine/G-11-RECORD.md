# G-11 record: image engine completion

Date: 25 Nov 2026. Branch `claude/track-g-11-image-engine`, cut from `main` `59edb933`, in the single Track G session.
Prompt: `docs/implementation-prompts/G-11-IMAGE-ENGINE.md`. Numbers: migrations **0074** (enum values) and **0075** (columns), seed **073**, contracts **0.144.0**.

## 1. What was inspected (section 2)

- `OPERATION` (J-30, `apps/worker/src/ai/run.ts`) before G-11: `room_analysis` analyseImage, `room_redesign` editImage, `design_brief`, `moodboard`, `pro_brief`, `boq_draft`, `client_update` generateText, `plan_render` editImage. `room_edit` had no entry. After G-11: plus `room_edit`, `image_outpaint`, `image_enhance` editImage, `image_generate` generateImage, `image_upscale` upscale (enhance basic and upscale run no provider).
- `ProviderFeatures` per adapter (from code): gemini `ops [editImage]`, mask `none`, seed false, 2048 long edge, 1 per call; openai-image `ops [editImage]`, mask `guidance`, seed false, 1536, 4 per call; fal `ops [segment]`, `trains_on_inputs: true` (refused for member photos); anthropic `ops [analyseImage, generateText]`; fake `ops [analyseImage, generateText, editImage, segment, generateImage]`, mask `exact`, seed true.
- Text to image and a negative-prompt field on Gemini or OpenAI image: **not verified from vendor docs in this session** (no vendor page was read). Following "never guess field names", neither adapter gained `generateImage`, and the negative prompt is folded into the instruction (`negative_folded`) for every adapter. `image_generate` therefore has no route in seed 073 and answers "not set up yet" outside local and test.
- Reaper: `ai.reaper.stale_minutes` 15 (seed 053) before; G-11 adds `per_capability` (room_edit, generate, outpaint 10; enhance 6; upscale 5 minutes; estimates: the capability timeout plus a margin).
- `ai_mask` was server-only; the port's mask comment (`ImageEditRequest`) defines RGBA with alpha 0 = change.

## 2. What was built

### Database
- 0074: `ai_capability` gains `image_generate`, `image_outpaint`, `image_enhance`, `image_upscale`, `image_to_video` (G-18's value, listed in DATA_MODEL section 3 with the others).
- 0075: `ai_runs.project_id` (home_projects, SET NULL), `negative_prompt` (1000 characters, PII stripped by the API), `mask_file_id` (files, RESTRICT), `credits_charged` (0, not negative; G-24 writes it); indexes `ai_runs_project_idx`, `ai_runs_parent_idx`, `ai_runs_mask_idx`; the J-15 guard counts a live run's mask; `tatva_ai` gets column UPDATE on the four columns.
- Seed 073: five `features.image_*` stored off; capability switches off; routes for outpaint, enhance, upscale on the room_edit route (openai-image, fallback gemini) and none for generate; limits, timeouts, concurrency, reaper windows; `ai.edit` (feather 4 px, aspect tolerance 2 per cent, estimates); inactive p1 prompts. `image_to_video` gets a limit row (5 per 7 days) so every capability has one.

### Worker
- `apps/worker/src/ai/mask.ts`: stored mask to 0/255; empty and full refused; nearest-neighbour scaling to the base (`mask_scaled`) or `MASK_SIZE`; the port's RGBA PNG (RGB from the base master, alpha = 255 minus the mask); outpaint padding and its mask.
- `apps/worker/src/ai/composite.ts`: brings the output to the base size (`output_resized:<w>x<h>`), fails beyond the aspect tolerance (`CHECK_FAILED`), feathers inside the mask only, blends, and proves `outside_changed_px` is 0 (else `INTERNAL`); writes `structure_overlap` (Sobel edges kept; no threshold set; first staging values to be recorded) to `ai_run_outputs.checks`. The composite is stored as the master.
- `apps/worker/src/ai/image-engine.ts`: the dispatcher. room_edit (masked or whole), outpaint (pad, mask, edit, composite), enhance (`basic` fixed sharp pipeline, labelled "Adjusted, no AI", no AI mark; `ai` an edit call with the "change nothing" template), upscale (fixed Lanczos, "Enlarged, no detail added", factor clamped to 4096 px long edge with `factor_clamped:<n>`), text to image (`generateImage` where the adapter has it, else "not set up"). Port objects (padded base, RGBA mask) are private, signed for the capability timeout plus two minutes (TD-24), and removed when the run ends. A room_edit writes a new `ai_edit` version (the original's bytes never change) and the edit row follows the run (queued, running, done, failed, refused, cancelled). Results join the run's spine project as `project_assets` with provenance (`ai_run_id`, `model`, `data_left_india`).
- Gemini (mask `none`) gets the region described in words (`mask_described`); the composite still keeps everything outside the mask.
- J-12 (`process-file.ts`): `ai_mask` uploads are PNG only, kept as 0/255 single-channel PNG; empty or full masks are blocked and the reason kept for the API (MASK_EMPTY, MASK_FULL).
- J-31 marks a deleted run's mask deleted; J-42 uses the per-capability window.
- `storeAiOutput` gains `aiMade` (false for the fixed tiers) and a null source for text to image (no `derivation`, because `files_derived_ck` needs a source for derived files).

### API
- Routes (API_PLAN section 4): `POST /workspace/projects/{id}/edits`, `GET /workspace/projects/{id}/edits/{editId}`, `POST /workspace/projects/{id}/variations`, `POST /ai/images/generate`, `POST /ai/images/{outputId}/outpaint|enhance|upscale`, plus `GET /ai/images/runs/{runId}` (a typed read of the result and its labels; not in API_PLAN, added so a client can poll one run). Homeowner, web session, Idempotency-Key required (used as the run nonce, so a replay returns the same run).
- Strict, fail-closed buckets (`ai.edit.create`, `ai.variation.create`, `ai.generate.create`, `ai.outpaint.create`, `ai.enhance.create`, `ai.upscale.create`, 10 a minute each, targets): `RateLimitPolicy.strict` makes the guard answer 503 when the rate store is down (TD-10 for these routes).
- Checks in order: flag (404 FEATURE_OFF), the gateway preflight (503 AI_DISABLED capability_off, not_set_up, paused; 403 consent), ownership (404), mask (MASK_EMPTY, MASK_FULL from J-12's reason, MASK_SIZE for another shape, "not ready" while J-12 runs), spine project (`projectAccess(edit)`, 404 PROJECT_NOT_FOUND), then the gateway's limit and envelope before the row exists. The gateway now writes `project_id`, `negative_prompt` and `mask_file_id`.
- `POST /files` accepts `ai_mask` (PNG only) while `features.image_edit` is on.
- Flags `image_edit`, `image_generate`, `image_outpaint`, `image_enhance`, `image_upscale` (built, stored off, testingDefault false). `ai_workspace_edits` is now built and follows `image_edit`. Each flag is backed by its feature switch only, because a second backing would read as "on" when either is on; the capability switch is checked by the gateway on every request.

### Front end
None in this prompt: G-12 (Studio workspace) follows immediately and builds the brush, results and labels. No placeholder buttons were added.

## 3. Tests and results

- `@tatva/worker` `g11-image-engine.test.ts` 15 passed: mask golden values (threshold, RGBA alpha and RGB, scaling, shape refusal, outpaint padding); composite with an output that repaints everything (`outside_changed_px` 0, outside pixels equal the base, resize note, aspect refusal); J-30 room_edit end to end on the fake (only the mask region changes, new ai_edit version, edit row done, spine asset with provenance, `negative_folded`, port objects removed, original bytes unchanged); a mask of another shape fails the run and the edit; outpaint (427 x 240, outside 0); upscale (640 x 480, `enlarged_no_detail`, no provider); enhance basic and ai; text to image (no source); an adapter without text to image ends "not set up"; reaper per capability; J-12 mask processing and refusal reason; the J-15 guard for run masks. Existing AI suites (ard-run, ard-provider, ard-retention, ard-use-return, ard-workspace-generate, ard-room-reading, ard-reaper, ds042, deletion) pass; deletion-diff fails only on the known `spatial_captures.updated_by_user_id`.
- `@tatva/ai` 214 passed. `@tatva/contracts` 524 passed (OpenAPI paths, flag owners 39 features and 13 capabilities, capability count 24, `ai_mask` open).
- `@tatva/db` `image-engine-schema.test.ts` 3 passed (enum values, parity, checks, indexes, seed off, no fake routes, inactive prompts); migrator passes except the known "TB-2 seed 020" never-says line.
- `@tatva/api` `image-engine.e2e.test.ts` 8 passed (flag off, switch off, not set up without an adapter, missing key, edit with mask, negative and spine project on the run, replay, MASK_SIZE, MASK_EMPTY, ownership 404, generate, outpaint, enhance and upscale with labels, variations as a child run, spine 404, envelope pause, member limit 429). Route, rate-limit (strict buckets asserted) and event coverage pass; ai, ai-active-runs, ai-room-analysis, ai-intake, room-redesign, redesign-versions, workspace, workspace-generate, files and project-access pass.
- Not run: the full `pnpm check` (one at a time; suites run per package).

## 4. Live runs

**No live run: key not supplied** (D-EC-03). No model id, latency, cost or `outside_changed_px` from a real provider is recorded. On staging without the key every new capability answers 503 `AI_DISABLED` with reason `not_set_up`.

## 5. Gaps and decisions left

- **Text to image on real adapters**: not added (vendor fields not verified). Adding it needs one read of the Gemini and OpenAI image docs, `generateImage` on the adapter, and a route.
- **Prices** (task 12): the adapter price tables are unchanged and not moved to `ai.prices`; no vendor price page was read in this session, so nothing was changed or invented.
- **Eval** (task 13): no Tatva-owned fixture set with hand-drawn masks yet (needs photos with a licence record; the G-09 content plan is where they come from) and `scripts/ai-eval.mjs` has no image cases. The deterministic metrics (`outside_changed_px`, aspect, size) are proved in the worker suite instead.
- **Third adapter for upscale**: needs a written bake-off and founder approval; only the fixed tier ships.
- **Cancellation message** ("Stopping after the current picture") is client copy for G-12; the worker already discards an in-flight concept's sequel and counts its cost.
- `EditRegionRequest` (selection geometry in `workspace.ts`) is unused: the route takes an uploaded mask; G-12's brush rasterises to that mask.
- `structure_overlap` has no threshold; record the first staging values when the key arrives.
