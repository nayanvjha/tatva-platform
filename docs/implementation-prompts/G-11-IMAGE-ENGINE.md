# G-11: Image engine completion

| Field | Value |
|---|---|
| Track / branch | G / `track-g/g-11-image-engine` |
| Worktree | `/Volumes/Crucial/Tatva/.wt-g-11` |
| Depends on | G-10 (spine project for `ai_runs.project_id`) |
| Gate | Image key D-EC-03 (Gemini or OpenAI image) for **live** runs only. The build proceeds without it: local and test use the `fake` adapter; staging without a key answers "not set up yet". Segmentation (`room_segment`) stays gated until a provider that does not train on inputs is chosen (TD-19) |
| Numbers | Reserve at build time from `TATVA-DOCS/30-DIAGNOSIS-AND-TRACKS/RESERVATIONS.md`: two migrations (enum values in their own file first, then columns), one seed (capability switches, routes, prompts, settings), one contracts minor bump |
| Flags | `features.image_edit`, `features.image_generate`, `features.image_outpaint`, `features.image_enhance`, `features.image_upscale` (all new, seeded off), each backed by its `ai.capabilities.<capability>` switch (false). Existing `ai_workspace_edits` flag becomes `built: true` when masked edits work |
| Docs to read | `docs/10_IMAGE_ENGINE.md` (all), `docs/database/DATA_MODEL.md` section 3, `docs/api/API_PLAN.md` sections 1, 4, `docs/08_STUDIO.md` sections 6, 7, `docs/13_BACKEND.md` sections 2.1, 2.2, 9, `docs/reverse-engineering/TECHNICAL_DEBT.md` TD-17 to TD-24, `docs/testing/TEST_STRATEGY.md` rows G-11 and section 5 |

## 1. Objective
Complete the image engine on the existing provider port, without a second gateway: dispatch `room_edit` in J-30, convert stored masks to the port's RGBA form, add the composite step that keeps every pixel outside the mask (D-ARD-10), and add outpaint, enhance (deterministic and AI tiers), upscale, text-to-image and variations. Add the generation-record fields `project_id`, `negative_prompt`, `mask_file_id`, `credits_charged`. Every capability is live only with the image key; without it, "not set up yet". The `fake` adapter runs only in local and test.

## 2. Inspect first
- Port and shapes: `packages/contracts/src/ai.ts` (`AiProvider` around lines 680 to 695, `ImageEditRequest` 496 to 532, roles 444 to 456, `ProviderFeatures` 564 to 583, mask comment 487 to 494), `packages/contracts/src/files.ts` (`ai_mask` server-only comment near lines 46 to 47).
- Worker: `apps/worker/src/ai/run.ts` (`OPERATION` at line 52; no `room_edit`; `mapError`; retry ladder; cancellation checks; signed input TTL near line 514), `fit-request.ts` (line 14 names the missing composite), `reaper.ts`, `retention.ts`, `settings.ts`; `apps/worker/src/media/ai-output.ts`, `ai-tag.ts`, `process-file.ts`.
- Adapters: `packages/ai/src/gemini.ts`, `openai-image.ts`, `fal.ts`, `fake.ts`, `registry.ts` (`dataLeavesIndia`, training refusal), `png.ts`, `redact.ts`, `pii.ts`.
- API: `apps/api/src/modules/ai/gateway.service.ts` (`reserve()`, enqueue `j30-{runId}`), `runs.service.ts`, `redesign-versions.service.ts`; `apps/api/src/modules/workspace/` (`workspace.controller.ts` generations route, no edits route).
- DB: `packages/db/migrations/0020_ai_platform.sql`, `0066_ai_engine_enums.sql` (enum pattern), `0067_ai_engine_schema.sql` (`workspace_edits` with `mask_file_id`, kinds and scope; `ai_file_is_owned_by_project()`), seed `055_ai_engine_routes.sql`.
- Record: exact `OPERATION` list, `ProviderFeatures` for each adapter, whether either vendor documents a text-to-image and a negative-prompt field (verify from vendor docs at build time; never guess field names), and the current reaper minutes.

## 3. Dependencies and gates
- G-10 DONE (for `home_projects` FK). If G-10 stopped, add `ai_runs.project_id` nullable without FK only if the note in G-10 said so; otherwise skip that column and list it.
- No image key: build and test everything on `fake` in local and test; on staging every new capability answers `503 AI_DISABLED` with `details.reason = 'not_set_up'` and the UI shows "Not set up yet". Record "no live run: key not supplied".
- With a key on staging: one live run per adapter per capability, scripted, capped by `ai.envelope_paise_month`, only with the founder's go-ahead in this session. Record model ids, latency, `cost_paise` (an adapter estimate, label it so) and `outside_changed_px`.
- Upscale beyond provider limits needs a third adapter chosen by a written bake-off; until then only the deterministic "enlarged, no detail added" tier ships.

## 4. Tasks
1. Migration A (own file): `ALTER TYPE ai_capability ADD VALUE` `image_generate`, `image_outpaint`, `image_enhance`, `image_upscale` (and `image_to_video` only if G-18 has not; DATA_MODEL section 3 lists it). Migration B: `ai_runs.project_id`, `negative_prompt` (length check 1000), `mask_file_id` (RESTRICT), `credits_charged` (default 0, check non-negative), indexes per DATA_MODEL section 3 (including `ai_runs_parent_idx`), column grants for `tatva_ai`, `mask_file_id` registered in `ai_file_is_owned_by_project()`, J-31 retention marks masks with the run.
2. Contracts: `ImageGenerateRequest`, `UpscaleRequest` (10_IMAGE_ENGINE section 3.1), `negative` on `ImageEditRequest`, `ProviderFeatures.ops` gains `generateImage` and `upscale`, `fitImageRequest` notes `negative_folded` and `factor_clamped:<n>`, error codes `MASK_EMPTY`, `MASK_FULL`, `MASK_SIZE`; documented `params` shape per capability.
3. Mask intake: open `ai_mask` for client upload through `POST /files`; J-12 accepts PNG only, checks size against the base (nearest-neighbour scale with note `mask_scaled` if drawn on a derivative), refuses all-black or all-white.
4. `apps/worker/src/ai/mask.ts`: read stored single-channel mask and the base **master** (`ai_master`, never the tagged copy); resize nearest neighbour; build RGBA (RGB from base, alpha 255 minus mask); write a short-lived private object signed for the call with a TTL longer than the capability timeout (fixes TD-24); delete at run end. Gemini (`mask: 'none'`) gets a described region and note `mask_described`.
5. `apps/worker/src/ai/composite.ts` (runs after each concept, before `ai-output.ts`): resize to base size (note `output_resized:<w>x<h>`), fail beyond the aspect tolerance (set at build, record the value as an estimate), feather by `ai.edit.feather_px`, blend, verify `outside_changed_px` (outside the dilated mask) is exactly 0 or fail with `INTERNAL`, write it and `structure_overlap` (Sobel edge overlap; no threshold set, record first staging values) to `ai_run_outputs.checks`, store the composite as master.
6. Dispatch in `OPERATION`: `room_edit`, `image_generate`, `image_outpaint` (pad step plus generated mask plus composite), `image_enhance` (tier `basic` is a deterministic sharp pipeline with no provider and the label "Adjusted, no AI"; tier `ai` uses `editImage` with an "improve light and clarity, change nothing" template), `image_upscale` (deterministic Lanczos with label "Enlarged, no detail added" until an adapter exists). Variations: `room_redesign` with `parent_run_id`, 2 to 4 concepts, label "Variations are not reproducible" where `seed: false`.
7. Adapters: `generateImage` on Gemini and OpenAI image only where the vendor documents it (verified at build); negative folded into the instruction unless a field is documented. Fake adapter: deterministic outputs plus scripted failures (TEST_STRATEGY section 5), including a fake that repaints the whole image so the composite test is meaningful.
8. API per `API_PLAN.md` section 4: `POST /workspace/projects/:id/edits` (writes a `workspace_edits` row and the run; moves it `queued` to `running` to `done` or `failed` with the run; result `redesign_versions` row of kind `ai_edit`), `GET /workspace/projects/:id/edits/:editId`, `POST /workspace/projects/:id/variations`, `POST /ai/images/generate`, `POST /ai/images/:outputId/outpaint`, `/enhance`, `/upscale`. All `HOMEOWNER +web`, strict (fail-closed) rate-limit buckets (`ai.edit.create`, `ai.variation.create`, `ai.generate.create`, and ids for the others), idempotency keys, reserve against the envelope and `ai.limits` before the row exists.
9. Write `ai_runs.project_id` on every run created from a spine project; write `project_assets` rows (kind `ai_output` or `redesign_version`) with provenance (`ai_run_id`, `model`, `data_left_india`, `parent_asset_id`).
10. `credits_charged` stays 0 until G-24 writes it; the column exists now.
11. Cancellation: in-flight call completes, output discarded, cost still counted; member message "Stopping after the current picture". Reaper: per-capability stale minutes for image capabilities (capability timeout plus a margin) (TD-17).
12. Prices: move adapter price lines into setting `ai.prices` with source page and read date; code tables stay the fallback (10_IMAGE_ENGINE section 8). No price is invented: if a vendor page is not read, keep the existing table and say so.
13. Eval: a Tatva-owned fixture set (room photos with hand-drawn masks and its own licence record, never member photos) and `scripts/ai-eval.mjs` cases per capability with deterministic metrics.

## 5. Front end
Minimal here; the Studio UI is G-12. Add only what is needed to exercise routes in the AI workspace behind the flags, using G-01 primitives and G-02 icons, or none if G-12 follows immediately (record the choice). No placeholder buttons.

## 6. Back end and database
- Migrations in task 1 with 0065-style headers; Drizzle mirror and parity test.
- Every new route in `route-coverage.test.ts`, `rate-limit-coverage.test.ts` (strict buckets asserted), OpenAPI register.
- Deletion: no new user-owned table; `mask_file_id` is covered by the existing J-10 run path and J-31; verify in `apps/worker/test/deletion.test.ts` that mask files are released and purged.
- Seed: `ai.capabilities.image_*` false, routes to `fake` for local only (staging routes point at real adapters but stay switched off), inactive `p1` prompt rows, `ai.edit.feather_px`, per-capability timeouts and reaper minutes.

## 7. AI
- No fake outside local and test (assert in a test that staging and production configs never route to `fake`).
- Without a key: `503 AI_DISABLED`, reason `not_set_up`; UI "Not set up yet".
- Adapters with `trains_on_inputs: true` never receive a member photo; `fal` stays refused for photos.
- Every output tagged "Made with AI" (existing tag step), the untagged master private.
- Before the first run, the intake states the photo is sent to a provider outside India (D-EC-2202 line).

## 8. Security and privacy
- Port masks and signed inputs are private, short-lived and deleted at run end; URLs never logged (`redact.ts`).
- Instruction and negative prompt pass PII stripping as the instruction does today.
- Ownership: base version, mask and references must belong to the actor's project (`ai_file_is_owned_by_project()` plus `projectAccess(edit)`).
- Strict rate limits on spend routes (fail closed, TD-10 for these routes).

## 9. Errors and edge cases
- Mask empty or full: `MASK_EMPTY`, `MASK_FULL`; wrong size and not scalable: `MASK_SIZE`.
- Provider returns a different aspect: resize within tolerance, else fail the concept.
- Provider repaints outside the mask: composite restores it; `outside_changed_px` stays 0.
- Licence withdrawn on a reference between save and run: refused at run creation.
- Envelope full: `503 AI_DISABLED`; limit reached: existing `AI_LIMIT_REACHED`.
- Worker crash mid-run: reaper ends it within the per-capability window and returns the use.

## 10. Tests
Only one `pnpm check` at a time across all worktrees. If local SeaweedFS is still broken (TD-70), storage-bound suites and the full turbo check cannot run locally: record each skipped suite and why.
- `pnpm --filter @tatva/worker test`: mask conversion golden PNGs; composite with a fake that repaints everything gives `outside_changed_px = 0`; dispatch for every new capability; cancellation between concepts; notes written; reaper per capability; scripted failure matrix (429, 5xx ladder and fallback, both down, timeout, policy, input rejected, 401 or 403, malformed, wrong size).
- `pnpm --filter @tatva/ai test`: adapter request shapes (negative fold, factor clamp), training refusal.
- `pnpm --filter @tatva/api test`: edit, variation, generate, outpaint, enhance, upscale e2e (happy, not set up, limit, envelope, wrong owner 404, bad mask); route and rate-limit coverage; `workspace_edits` state follows the run.
- `pnpm --filter @tatva/db test`: migrations and parity.
- `node scripts/ai-eval.mjs` on `fake` in CI.

## 11. Acceptance
Done when:
1. A masked edit locally (fake) or on staging (with key) changes only the masked region, proven by `outside_changed_px = 0`, and creates a new `ai_edit` version; the original file's sha256 is unchanged.
2. Every new run carries `project_id` (when from a spine project), `negative_prompt` when given, `mask_file_id` for edits, and `credits_charged` (0 for now).
3. Without a key, every new capability answers "not set up yet" on staging and in the UI; never a fake image.
4. Each capability is behind its `ai.capabilities` switch and `features.*` flag, off in seeds.
5. The record lists live-run results or says "no live run: key not supplied".

## 12. Out of scope
Studio UI (G-12); credits pricing and charging (G-24); segmentation provider choice; video (G-18); staff provider pages (G-25).

## 13. Stop-and-explain points
- A third image or upscale vendor: written bake-off and founder approval before adding an adapter that holds member photos.
- Any change that would let a model's output replace the stored original: stop.

## 14. Reporting
1. Technical report: migrations, seed and contracts numbers, files by area, routes, tests and results, eval output, live-run results or reason none.
2. "What happened, in plain words" with every heading in `/Volumes/Crucial/Tatva/CLAUDE.md`.
3. Update the G-11 row in `docs/implementation-prompts/00_RUN_ORDER.md`.
4. Record numbers taken in `TATVA-DOCS/30-DIAGNOSIS-AND-TRACKS/RESERVATIONS.md`.
5. Merge into local `main` only. Never push without the founder's explicit go-ahead: a push to GitHub `main` is a staging deploy once CI passes, and it would apply both migrations on staging.
