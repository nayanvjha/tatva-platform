# 11 Animation and video (G-18, G-19, G-20)

Written 24 Nov 2026 for Track G (`docs/00_MASTER_PLAN.md`). Planning only: no code changed. Everything here is **Proposed** unless it names an existing file. Numbers are reserved at build time.

## 1. Ground truth

- No video code exists. Grep for `video`, `mp4`, `webm` finds nothing in `apps/worker/src`, `packages/ai/src`, `packages/storage/src`, `packages/contracts/src/ai.ts` or `contracts/src/files.ts` (audit `audit-worker-ai-infra.md` section 2.5).
- Storage sniffing accepts JPEG, PNG and WebP only (`packages/storage/src/sniff.ts`); the `Variant` type is images only.
- No `ffmpeg` binary or library in any package or image (`infra/compose/Dockerfile.node` is Node 22 slim).
- The web 3D view exists: `apps/web/src/components/plan-studio/View3D.tsx` (1,317 lines, three 0.187) with modes `orbit`, `iso`, `walk` (line 44), camera presets (`View3DPresets.tsx`), linked cameras for compare (`LinkedCamera`, line 97), walk collision through `resolveWalkStep`, lighting presets. It is interactive only; nothing records it.
- No earlier plan covers video (`existing-plans` survey: "Animation and video generation: No plan").

## 2. Three kinds, kept separate

The three kinds share one job record, one storage path and one player, but they are never mixed in the interface or in labels. A member always knows which kind they are looking at.

| Kind | What it is | Where it runs | AI? | Label on the video and card | Gate |
|---|---|---|---|---|---|
| **A. AI image-to-video** | A provider animates a still (room photo, redesign, render) into a short clip | Worker calls a video provider through the port | Yes | "Made with AI. Motion is imagined, not filmed." plus the "Made with AI" chip burned into the first and last second | D-G-07 (provider, key, spend cap, data leaving India) for live runs; builds and tests on the fake adapter |
| **B. Conventional animation** | Deterministic motion over real images: slow zoom (Ken Burns), pan, before/after wipe, day-to-night crossfade between two real images | Worker, `ffmpeg` | No | "Animated from your pictures. No new content added." If either source image is AI-made, the AI chip also shows | None (G-19) |
| **C. 3D camera-path walkthrough** | A camera moves through the plan's 3D model | Browser now: three.js `View3D` captured with `MediaRecorder`. Server later: Blender, gated on F-8 | No | "A walkthrough of your plan's 3D model. Not a photo." | None for browser capture; F-8 for Blender (G-20) |

Why separate: kind A spends AI budget, sends a picture out of India and can invent things; kinds B and C cannot. Mixing them would make the honesty labels and the credit rules unreadable.

## 3. Workflow (all kinds)

| Step | What the member does | System |
|---|---|---|
| 1 Select source | Pick one image (A, B zoom and pan), two images (B wipe and crossfade), or a saved plan version (C) from the project asset library (G-10) | Sources must be project assets the member may read; AI kind refuses images whose licence forbids AI use (`content_licences.allowed_ai_features`) |
| 2 Choose type | A, B or C, shown as three plainly different cards | Kind A card shows "not set up yet" without a key (rule 5) |
| 3 Camera and motion | A: motion preset (push in, pan left, pan right, orbit, static with light change) plus optional text. B: zoom in or out, pan direction, wipe direction, crossfade. C: preset path (entry to living, room by room, orbit outside) or a path drawn as points on the 2D plan | Presets are a closed list in contracts; free text only for A |
| 4 Duration and quality | Duration from a short closed list; quality `draft` or `final`; aspect 16:9, 9:16, 1:1 | Limits are settings (`video.max_seconds`, `video.max_long_edge`), values set at build from provider limits, not assumed here |
| 5 Submit | Sees the credit price (A only; B and C free or a small fixed price, decided under D-G-10) before confirming | API reserves envelope for A as image runs do |
| 6 Track | Sees stages: queued, preparing, rendering, encoding, done | Polling `GET /video/jobs/:id` (no realtime until D-G-06) |
| 7 Preview | Plays the result with its poster frame and label | Signed URL, `video/mp4` |
| 8 Regenerate | Same settings, new job linked by `parent_job_id`; A only re-charges | Reuses the source |
| 9 Export | Download MP4; save to project assets; add to a Canvas board | Download uses a signed URL with `attachment` disposition |

## 4. Video provider port (kind A)

### 4.1 New port methods (Proposed, `packages/contracts/src/ai.ts`)
The port stays one interface. Video is asynchronous at every vendor checked by name in the bake-off list, so the port has start, poll and cancel, not one blocking call.

```
AiOperation adds 'startVideo'

interface AiProvider {
  ...existing...
  startVideo?(req: VideoStartRequest): Promise<VideoStartResult>;
  pollVideo?(ref: ProviderJobRef): Promise<VideoPollResult>;
  cancelVideo?(ref: ProviderJobRef): Promise<{ accepted: boolean }>;
}

VideoStartRequest = {
  capability: 'image_to_video', model_id, prompt_version,
  image: AiImageInput (role 'room' | 'base'), end_image?: AiImageInput,
  motion: 'push_in' | 'pull_out' | 'pan_left' | 'pan_right' | 'orbit' | 'static_light',
  instruction (<= 1000), negative? (<= 500),
  seconds: int, aspect: '16:9' | '9:16' | '1:1', quality: 'draft' | 'final',
  seed?, test?
}
VideoStartResult = { ref: ProviderJobRef, provider, model_id, region, eta_s?: int }
ProviderJobRef = { provider, id (<= 200 chars, opaque) }
VideoPollResult =
  | { state: 'running', progress?: 0..1 }
  | { state: 'done', video: { bytes: Uint8Array, mime: 'video/mp4', width, height, seconds }, usage, notes }
  | { state: 'failed', kind: AiProviderErrorKind, notes }
```

`ProviderFeatures` gains `video: { max_seconds, aspects, end_frame: boolean, seed: boolean, motion_presets: string[] }`. `fitVideoRequest` mirrors `fitImageRequest`: degrade with a note (`seconds_clamped:<n>`, `motion_described`), never silently.

### 4.2 Polling versus webhook
**Recommendation: poll from the worker.** Reasons: the API has no public webhook receiver for AI today; a webhook needs a signed callback endpoint open to the internet and secret rotation; polling reuses the J-30 pattern and needs no inbound traffic. A J-50 poll job re-queues itself with a delay (start 5 s, doubling to 30 s, settings) until done, failed, cancelled or the capability timeout. A webhook can be added later as an optimisation that only wakes the poll job early.

### 4.3 Cancellation
API sets `cancel_requested_at` on the run (existing column). The next poll calls `cancelVideo` if the adapter has it, marks the run `cancelled`, and keeps any cost the provider reports as spent. If the adapter has no cancel, the job stops polling and discards a late result.

### 4.4 Candidate providers for the D-G-07 bake-off
Named as **candidates to be verified at build time**. This plan states no price, model name, limit or term as fact.

| Candidate | Why it is on the list | Verify before building |
|---|---|---|
| Google video generation through the Gemini API | Same vendor as the image route; one key (`GEMINI_API_KEY`) | Image-to-video availability, terms on training, region, price, clip length |
| OpenAI video generation API | Same vendor as the fallback image route | API availability to this account, organisation verification (403 today maps to `NO_ADAPTER`), terms |
| Runway API | Long-running image-to-video API | Terms on training on inputs, region, price |
| Kling, direct API | Seen in a competitor's product copy (`ref-buildflow.md` line 355) | Direct API access from India, terms, data handling |
| Luma API | Image-to-video with camera motion | Terms, price, region |
| Any of the above through fal | One integration for many models | fal reports `trains_on_inputs: true` in `packages/ai/src/fal.ts`, so the registry refuses member photos through it; usable only if its terms change or for Tatva-owned images |

Bake-off method: the same 10 Tatva-owned images (not member photos) through each candidate on staging, staff pairwise ratings in `ai_eval_ratings`, latency and reported cost recorded, written up as a decision note for the founder. One primary and one comparison adapter are built (D-G-07).

## 5. Conventional animation (kind B, G-19)

- Runs on a new `video` queue in the worker with `ffmpeg` added to the worker image (static binary from the distribution's package; licence and build flags checked in G-19: an LGPL build without non-free codecs, H.264 through the system's libx264 is GPL, so the image's licence position must be recorded before shipping).
- Inputs are the stored masters or `display` derivatives; never re-fetched from outside.
- Filters (all deterministic, same input gives the same bytes within an ffmpeg version): `zoompan` for zoom and pan, `xfade` for crossfade, an overlay with a moving crop for the wipe, an optional text card for the label.
- Two-image animations require the same aspect; otherwise both are letterboxed on a neutral token colour, never stretched.
- Day-to-night only crossfades between **two real images** the member supplies or two versions of the same room; it never synthesises the night image. If the member wants a night image made by AI, that is an image engine edit (kind `lighting`) first, labelled as AI.

## 6. 3D camera-path walkthrough (kind C, G-20)

### 6.1 Browser capture now
- `View3D` renders to a `<canvas>`; `canvas.captureStream(fps)` plus `MediaRecorder` records it. Output container is WebM on Chromium and Firefox and MP4 on Safari where `MediaRecorder` supports it; the browser decides, so both must be accepted.
- The camera follows a path of keyframes (position, look-at) sampled from a preset or a drawn polyline on the plan, eye height 1,600 mm as in walk mode (`View3D.tsx` line 131), with walls enforced through `resolveWalkStep` so the camera never passes through a wall.
- Rendering is frame-locked: the recorder advances the camera by a fixed time step per frame, not wall-clock time, so a slow phone gives a slower capture, not a jerky video.
- The captured blob is uploaded through `POST /files` as purpose `video_capture` (new), then the worker transcodes it to MP4 H.264 with a poster frame (same `video` queue).
- Phones: web capture only works where the browser supports `MediaRecorder` on a WebGL canvas; the phone app has no 3D (F-7), so on the phone kind C is "open on the web".

### 6.2 Server render later
Blender in a worker (D-AE-08 small Python worker) gives real lighting and fixed quality. Gated on F-8 (Blender renderer), counsel X-6 and a GPU host decision. Not built in G-20; G-20 leaves the job kind `walkthrough_server` in the enum, unused and refused with `NOT_SET_UP`.

## 7. Storage

| Item | Proposal |
|---|---|
| File purposes (new) | `video_output` (AI result), `video_render` (B and C results), `video_capture` (browser upload before transcode), `video_poster` (JPEG poster) |
| Sniffing | Extend `sniff.ts` with MP4 (`ftyp` box at offset 4 with an allow-list of brands) and WebM (EBML header `1A 45 DF A3` with DocType `webm`). Declared type must equal sniffed type, as for images |
| Probing | `ffprobe` in the worker reads duration, width, height, codec; refuse anything that is not H.264 or VP8/VP9 video, refuse audio streams for B and C (none are made) and strip audio from A unless the provider's audio is wanted later |
| Size caps | Upload of `video_capture` capped by a setting `video.capture.max_bytes`; output capped by `video.output.max_bytes`. `files_size_ck` today caps at 15 MiB (0006); video needs a per-purpose cap, so the check becomes purpose-aware (migration). Values set at build from measured captures, not assumed |
| Poster frame | JPEG from the first frame after any fade, stored as a separate `video_poster` file with `display` and `thumb` derivatives through the image pipeline |
| Keys | `files/{id}/video.mp4`, `files/{id}/poster.jpg` |
| Signed URLs | `GET` with `ResponseContentType: video/mp4`, inline for preview, `attachment` for download. TTL longer than images because a video plays for its whole length: a setting `video.url_ttl_seconds`; the player re-signs on 403 |
| Range requests | S3 and SeaweedFS serve ranges on signed GETs; the player relies on that for seeking. Verify on the Railway bucket in G-18 |
| Retention | AI results follow J-31 (`ai/retention.ts`); renders follow a new sweep like J-41's; unsaved results deleted after a setting age; saved-to-project results live as long as the project asset |
| Moderation | Video outputs stay `visibility = 'private'` (as `files_ai_engine_private_ck` for AI); no public video in G-18 to G-20 |

## 8. Tables: recommendation

**Recommended: one new `video_jobs` table for every video, with an `ai_run_id` link for kind A only.** Kind A also creates an `ai_runs` row with a new capability `image_to_video`, so the envelope, quota, reaper, retention, run events and the console AI runs page all keep working unchanged.

Why not only `ai_runs`: kinds B and C are not AI. Putting them in `ai_runs` would count them against the AI envelope, set `data_left_india`, show them on the AI monitoring page and make "Made with AI" labelling depend on a capability check. Why not only `video_jobs`: kind A would then need its own envelope, quota, reaper and cost path, duplicating J-30 and J-42.

DDL sketch: `docs/database/DATA_MODEL.md` section 6. Summary of columns: `id`, `user_id`, `project_id`, `kind` (`ai_image_to_video`, `animation`, `walkthrough_browser`, `walkthrough_server`), `preset`, `settings jsonb`, `source_file_ids uuid[]`, `source_plan_version`, `status`, `stage`, `progress`, `ai_run_id`, `output_file_id`, `poster_file_id`, `seconds`, `width`, `height`, `label_kind`, `parent_job_id`, `credits_charged`, `error_code`, `cancel_requested_at`, timestamps.

## 9. Queues and jobs

| Job | Queue | Trigger | Notes |
|---|---|---|---|
| J-50 `j50-video-ai` | `ai` | API after create; jobId `j50-{runId}` | Starts the provider job, then re-queues itself with delay to poll |
| J-51 `j51-video-render` | `video` (new, concurrency 1) | API after create; jobId `j51-{jobId}` | ffmpeg for kind B; transcode for kind C |
| J-52 `j52-video-sweep` | `maintenance` | every 15 min | Deletes unsaved outputs past age; ends stuck jobs as `STALE_JOB` |

The `video` queue is separate so a long ffmpeg encode never blocks PDF exports or AI runs. Because the worker is one process today (audit risk 1), G-18 must also measure peak memory of an encode and decide with the founder whether the `video` queue needs its own Railway service (a stop-and-explain point: new always-on service).

## 10. Honesty labels

- Every video carries its label in three places: burned into the video (first and last second, small, token colours), on the card, and in the file's XMP or MP4 metadata (`©cmt` tag) where supported.
- AI video always also carries the "Made with AI" chip, like AI images (`media/ai-tag.ts`).
- A walkthrough never says "photo" or "render"; it says "3D model".
- A conventional animation of an AI image is labelled AI because the source is.
- No sound is added in G-18 to G-20, so no stock music licence is needed.

## 11. Cost controls

- Kind A is priced by the adapter's `estimate()` and reserved against `ai.envelope_paise_month` before the row exists, as image runs are. A separate sub-cap `ai.video.envelope_paise_month` (value decided under D-G-07) stops video from eating the whole envelope.
- Per-member daily limit for kind A in `ai.limits` (`image_to_video`), and `ai.max_active_runs_per_user` still applies.
- Draft quality first: the interface offers `draft` by default and `final` as an explicit choice.
- Kinds B and C cost compute only; a per-member concurrent limit of one job per kind and a daily limit in settings protect the single worker.
- Failed jobs that store nothing charge no credits (D-G-10, same rule as images).

## 12. Acceptance (summary)

G-18: on local with the fake video adapter, a member selects an image, chooses motion, submits, tracks stages, previews and downloads a real MP4 (the fake adapter returns a tiny deterministic MP4 fixture); the run appears on the console AI runs page; without a key the card says "not set up yet". G-19: zoom, pan, wipe and crossfade produce MP4s from real images, deterministic for the same input. G-20: a walkthrough of a sample plan is captured in Chromium in the Playwright suite, uploaded, transcoded and played back. All behind `features.video_ai`, `features.video_animation`, `features.video_walkthrough`, off in seeds.
