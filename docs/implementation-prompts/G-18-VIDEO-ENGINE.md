# G-18: Video engine foundation (image-to-video)

| Field | Value |
|---|---|
| Track / branch | G / `track-g/g-18-video-engine` |
| Worktree | `/Volumes/Crucial/Tatva/.wt-g-18` |
| Depends on | G-10 (project spine and `project_assets`); G-11 for the run columns (`project_id`, `credits_charged`) if done, otherwise add the ones this prompt needs |
| Gate | **D-G-07** (video provider, key, spend cap, photos leaving India) for live runs only. Everything else builds and is tested on the fake video adapter |
| Numbers | Reserve at build time from `TATVA-DOCS/30-DIAGNOSIS-AND-TRACKS/RESERVATIONS.md`: expect two or three migrations (enum values in their own files: `ai_capability` gains `image_to_video`, `file_purpose` gains the video purposes; then `video_jobs` and the purpose-aware size check), one seed (settings, prompt row, flags), contracts minor bump |
| Flags | `features.video` (the video panel and jobs) and `features.video_ai` (kind A, image-to-video); both seeded off, on for local and staging only |
| Docs to read | `docs/11_ANIMATION_VIDEO.md` (all); `docs/database/DATA_MODEL.md` sections 3, 6, 11, 12; `docs/api/API_PLAN.md` sections 1, 6; `docs/ai-engine/PROVIDERS_AND_CAPABILITIES.md`; `docs/testing/TEST_STRATEGY.md` sections 3, 5, 9; `docs/13_BACKEND.md` sections 4, 5, 9; TD-12, TD-17, TD-26 |

## 1. Objective
A member picks an image from their project, chooses a motion, sees the price, submits, follows the stages, previews the result with a poster frame and its honesty label, and downloads a real MP4 or saves it to the project. The provider sits behind a port with start, poll and cancel. Storage understands MP4 and WebM, makes posters, signs URLs for playback and download, and sweeps old results. Without a configured video key, the AI card says "not set up yet". Live runs happen only after D-G-07.

## 2. Inspect first
- Port and registry: `packages/contracts/src/ai.ts` (`AiProvider`, `AiOperation`, `ProviderFeatures`, `fitImageRequest`), `packages/ai/src/registry.ts` (`PHOTO_CAPABILITIES`, `dataLeavesIndia`, training refusal), `packages/ai/src/adapters.ts`, `packages/ai/src/fake.ts`.
- Gateway: `apps/api/src/modules/ai/gateway.service.ts` (envelope, quota, one active per capability, `ai.max_active_runs_per_user`), `gateway-reserve.test.ts`.
- Worker AI: `apps/worker/src/ai/run.ts` (J-30 dispatch, `mapError`, `attempts: 1`), `ai/reaper.ts` (J-42), `ai/retention.ts` (J-31).
- Storage: `packages/storage/src/sniff.ts` (images only), `derivatives.ts`, `storage.ts` (`READ_TTL_S`, content type, disposition), `packages/storage/src/jobs.ts` (queue names).
- Files: `packages/contracts/src/files.ts`, `apps/api/src/modules/files/files.service.ts`, `apps/worker/src/media/process-file.ts`, `media/ai-tag.ts`, `media/ai-output.ts`; `files_size_ck` in `packages/db/migrations/0006*`.
- Worker process: `apps/worker/src/main.ts` (five workers, `failed` handlers), `infra/compose/Dockerfile.node` (Node 22 slim, no ffmpeg).
- Ownership trigger `ai_file_is_owned_by_project()` in `packages/db/migrations/0067_ai_engine_schema.sql`.
- Record: exact port shape, the enum migration pattern used by 0066, whether G-11 added the run columns, and the image's package manager for adding ffmpeg.

## 3. Dependencies and gates
- Stop if G-10 is not DONE.
- **D-G-07 not recorded:** build everything with the fake adapter; register no real video adapter; the AI card shows "not set up yet" on staging. List "live video runs" as skipped in `00_RUN_ORDER.md`.
- **D-G-07 recorded:** build the chosen primary and comparison adapters, verify field names against the vendor's current documents on the build date, and do one capped staging run with Tatva-owned images only. Member photos stay out until counsel D-RW-01 is recorded.
- The bake-off note (`docs/11_ANIMATION_VIDEO.md` section 4.4) is written only when keys exist; no price, model name or limit is stated without a source and read date.

## 4. Tasks
1. **Contracts.** `AiOperation` gains `startVideo`; optional `startVideo`, `pollVideo`, `cancelVideo` on `AiProvider`; `VideoStartRequest`, `VideoStartResult`, `ProviderJobRef`, `VideoPollResult`; `ProviderFeatures.video`; `fitVideoRequest` with degrade notes (`seconds_clamped:<n>`, `motion_described`). Video job contracts from `docs/api/API_PLAN.md` section 6. Closed preset lists per kind.
2. **Fake adapter.** Start returns a ref; poll walks `running` then `done` with a tiny deterministic MP4 fixture committed under `packages/ai/src/__fixtures__/` (generate it once with ffmpeg and record the command); scripted failures for the cases in `docs/testing/TEST_STRATEGY.md` section 5, including "never finishes".
3. **Registry.** Add `image_to_video` to `PHOTO_CAPABILITIES` so training adapters are refused; `dataLeavesIndia` recorded per run.
4. **Enum migrations.** `ai_capability` gains `image_to_video`; `file_purpose` gains `video_output`, `video_render`, `video_capture`, `video_poster` (own files, as 0066 does).
5. **`video_jobs` migration** exactly as `docs/database/DATA_MODEL.md` section 6, plus a purpose-aware `files_size_ck` (images stay 15 MiB; video caps from settings). Teach `ai_file_is_owned_by_project()` (or a sibling) about `video_jobs` outputs and posters.
6. **Sniff and probe.** MP4 (`ftyp` box at offset 4, brand allow-list) and WebM (EBML `1A 45 DF A3`, DocType `webm`) in `packages/storage/src/sniff.ts`; declared type must equal sniffed type. `ffprobe` in the worker refuses non H.264 or VP8/VP9 video and strips audio.
7. **ffmpeg in the worker image.** Add `ffmpeg` and `ffprobe` to `infra/compose/Dockerfile.node` (worker target). Record the build's licence position (LGPL or GPL, which encoders) before shipping; see section 13.
8. **Queue `video`** (concurrency 1) in `packages/storage/src/jobs.ts` and `apps/worker/src/main.ts`, with a `failed` handler that reports to Sentry and marks the job failed.
9. **J-50 `j50-video-ai`** on `ai`: start the provider job, store the ref, re-queue itself with a delay (start 5 s, doubling to 30 s, from settings) until done, failed, cancelled or the capability deadline. On done: store the private master, then hand to J-51.
10. **J-51 `j51-video-render`** on `video`, stage `finalise` for kind A: probe, burn the label and "Made with AI" chip into the first and last second, write `©cmt` metadata, make the poster (JPEG from the first frame after any fade) as a `video_poster` file with `display` and `thumb` derivatives, register the output.
11. **J-52 `j52-video-sweep`** on `maintenance` every 15 minutes: delete unsaved outputs past a setting age; end stuck jobs as `STALE_JOB`. Heartbeat-based staleness for video runs (TD-17).
12. **Cancellation.** `POST /video/jobs/:id/cancel` sets `cancel_requested_at` on the job and run; the next poll calls `cancelVideo` if present, marks `cancelled`, keeps any cost the provider reports; without cancel support, stop polling and discard a late result.
13. **API module** `apps/api/src/modules/video/` with the routes in section 6; create goes through the gateway for kind A (envelope, sub-cap `ai.video.envelope_paise_month`, quota `ai.limits.image_to_video`, one active per kind).
14. **Signed URLs.** Inline `video/mp4` for preview, `attachment` for download; TTL from `video.url_ttl_seconds`; verify range requests (`206`) on SeaweedFS in an API test and list the Railway bucket check for the first staging run.
15. **Save to project.** A done job can be saved as a `project_assets` row of kind `video` with provenance.
16. **Events** `video_job_created`, `video_job_done`, `video_downloaded` in `packages/contracts/src/events.ts`.

Files likely touched (confirm in section 2; names are proposals):
- `packages/contracts/src/ai.ts`, `files.ts`, new `video.ts`, `errors.ts`, `events.ts`, `feature-flags.ts`, an OpenAPI register file.
- `packages/ai/src/fake.ts`, `registry.ts`, `adapters.ts`, `__fixtures__/` (MP4).
- `packages/storage/src/sniff.ts`, `derivatives.ts`, `storage.ts`, `jobs.ts`.
- `packages/db/migrations/<next>_video_enums.sql`, `<next>_video_jobs.sql`; `schema.ts` mirror; seed for settings and the inactive prompt row.
- `apps/worker/src/video/` (`j50-video-ai.ts`, `j51-video-render.ts`, `j52-video-sweep.ts`, `ffmpeg.ts` argument builder, `probe.ts`), `apps/worker/src/main.ts`, `apps/worker/src/jobs/deletion.ts`.
- `infra/compose/Dockerfile.node` (worker target only).
- `apps/api/src/modules/video/` (module, controller, service), `app.module.ts`.
- Web: video panel, job view, player component, Canvas "Animate" wiring.

Settings (values set at build from provider limits and measurement, each with a source comment): `video.max_seconds`, `video.max_long_edge`, `video.url_ttl_seconds`, `video.output.max_bytes`, `video.capture.max_bytes`, `video.poll.start_s`, `video.poll.max_s`, `video.unsaved_retention_hours`, `ai.video.envelope_paise_month`, `ai.limits.image_to_video`.

## 5. Front end
- Web video panel (Studio and project library): source picker from project assets; one card per **built** kind (only AI image-to-video in this prompt; G-19 and G-20 add theirs; no placeholder cards); motion preset, optional instruction, duration from the closed list, quality (draft default), aspect; price line before confirm (credits if G-24 is done, otherwise the run limit wording already used for images).
- Job view: stages queued, preparing, rendering, encoding, done; cancel button while running; error states with plain reasons.
- Player: poster first, then inline playback; re-signs on 403; label under the player: "Made with AI. Motion is imagined, not filmed."; Download and Save to project buttons.
- "Not set up yet" card when the feature is on but no video adapter is registered.
- Canvas context menu "Animate" (G-13) opens this panel with the image selected, only when `features.video` is on.
- Phone: out of scope here (no video player module installed); the phone shows video jobs as "Open on the web" links if the project library lists them.

## 6. Back end and database
- Routes (`docs/api/API_PLAN.md` section 6): `POST /video/jobs` (HOMEOWNER +web, strict bucket `video.job.create`, idempotency key), `GET /video/jobs`, `GET /video/jobs/:id`, `POST /video/jobs/:id/cancel`, `POST /video/jobs/:id/regenerate` (new job with `parent_job_id`), `GET /video/jobs/:id/download`, `DELETE /video/jobs/:id`, `GET /video/presets` (OPTIONAL), `GET /admin/video/jobs` (STAFF ops, list only; the full page is G-25).
- Check whether professionals should also create videos; the API plan says HOMEOWNER. Record the choice.
- Errors: `VIDEO_SOURCE_NOT_ALLOWED`, `VIDEO_TOO_LONG`, `VIDEO_CAPTURE_INVALID`, `VIDEO_ACTIVE_LIMIT`, plus the existing `AI_DISABLED` with `details.reason = 'not_set_up'`.
- Sources must be project assets the member may read; refuse images whose licence forbids AI (`content_licences.allowed_ai_features`).
- Deletion: J-10 deletes `video_jobs` then files; J-15 purges bytes; J-52 sweeps by age (`docs/database/DATA_MODEL.md` section 12).
- Route coverage, rate-limit coverage, OpenAPI register file for the module.

## 7. AI or provider
- Capability `image_to_video`, prompt row `image_to_video/p1` (motion phrasing only), seeded inactive until D-G-07.
- The fake adapter runs only in local and test. On staging without a key: "not set up yet".
- Live adapters only under D-G-07, each with a recorded first run (date, model id as returned, latency, reported cost, region).

## 8. Security and privacy
- Keys only in the worker; never in the API response, console or client.
- Every kind A run records `data_left_india`; the panel shows "Your picture is sent to a service outside India to make this video" before submit (wording reviewed with the existing AI consent copy).
- Outputs private; no public video in G-18 to G-20.
- Provider job refs and signed URLs never logged (`packages/ai/src/redact.ts`).

## 9. Errors and edge cases
Provider never finishes (deadline, `TIMED_OUT`, late result discarded); provider returns a non-MP4 or audio track (probe refuses or strips); output above the size cap (failed, no charge); key revoked mid-poll (`NO_ADAPTER`, capability "not set up"); member deletes the source mid-run (job finishes, output stays private to the member); two creates at once (one active per kind); worker restart mid-poll (poll job resumes from the stored ref).

## 10. Tests
- Contracts and ai: port contract tests for the fake (start, poll states, cancel, failures). `pnpm --filter @tatva/ai test -- video`.
- Storage: MP4 and WebM sniff tests with real fixture headers and spoofed ones. `pnpm --filter @tatva/storage test -- sniff`.
- Worker: J-50 poll ladder with fake timers, cancel, deadline; J-51 poster and label burn by frame sampling; J-52 sweep; `failed` handler. `pnpm --filter @tatva/worker test -- video`.
- API: `apps/api/test/video-jobs.e2e.test.ts` (happy path, access refusals, validation, envelope and sub-cap, one active per kind, range request `206`). `pnpm --filter @tatva/api test -- video`.
- Web: Playwright `apps/web/e2e/video-panel.spec.ts` against the stub API (stages, player, not set up). `pnpm --filter @tatva/web e2e -- video`.
- Record suites blocked by local SeaweedFS (TD-70).

## 11. Acceptance
Done when:
1. On local with the fake adapter, a member selects an image, chooses motion, submits, tracks stages, previews and downloads a real MP4 with a poster and the AI label burned in.
2. The run appears on the console AI runs page with capability `image_to_video` and `data_left_india` recorded.
3. On staging without a key the card says "not set up yet".
4. Cancel stops a running fake job and charges nothing.
5. Encode peak memory is measured and written in the record for the worker split decision.
6. Screenshots of the panel, stages, player and not-set-up card at 375, 768 and 1280 px.

## 12. Out of scope
Conventional animation (G-19); walkthroughs (G-20); credits pricing (G-24); console video page (G-25); phone playback; webhooks; audio; public video links.

## 13. Stop-and-explain points
- **Provider choice and data leaving India (D-G-07):** no real adapter and no live run until the founder records the provider, key, spend cap and the decision on sending pictures out of India.
- **ffmpeg licence:** if the only practical H.264 encoder in the image is GPL (libx264), write the options before shipping the image.
- **Separate video worker service:** if measured encode memory threatens the single worker, write the options (a new always-on service needs the founder's approval).

## 14. Reporting
Technical report, then "What happened, in plain words" per `/Volumes/Crucial/Tatva/CLAUDE.md`. Update the G-18 row in `docs/implementation-prompts/00_RUN_ORDER.md` (list live runs as skipped if D-G-07 is open) and TD-12, TD-17, TD-26 state. Record numbers in `TATVA-DOCS/30-DIAGNOSIS-AND-TRACKS/RESERVATIONS.md`. Merge into local `main` only; never push without the founder's explicit go-ahead, because a push to GitHub `main` is a staging deploy once CI passes.
