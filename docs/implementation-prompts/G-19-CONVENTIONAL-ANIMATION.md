# G-19: Conventional animations (slow zoom, pan, before/after wipe, day-to-night crossfade)

| Field | Value |
|---|---|
| Track / branch | G / `track-g/g-19-conventional-animation` |
| Worktree | `/Volumes/Crucial/Tatva/.wt-g-19` |
| Depends on | G-18 (`video_jobs`, `video` queue, J-51, video purposes, sniff, poster, player, signed URLs, ffmpeg in the worker image) |
| Gate | none. No AI and no outside provider |
| Numbers | Reserve at build time from `TATVA-DOCS/30-DIAGNOSIS-AND-TRACKS/RESERVATIONS.md`: expect no migration (G-18 made `video_jobs` with kind `animation`), one seed (settings, flag), contracts minor bump |
| Flags | `features.video_animation`, seeded off, on for local and staging only. Requires `features.video` |
| Docs to read | `docs/11_ANIMATION_VIDEO.md` sections 2, 3, 5, 7, 9, 10, 11; `docs/database/DATA_MODEL.md` section 6; `docs/api/API_PLAN.md` section 6; `docs/testing/TEST_STRATEGY.md` sections 3, 4.1 (step 7), 9; G-18 record |

## 1. Objective
A member turns real pictures into short clips without AI: a slow zoom in or out, a pan, a before/after wipe between two pictures, and a day-to-night crossfade between two real pictures of the same room. Output is deterministic for the same inputs and settings. Every clip is labelled as an **animation**, never as AI video; a clip made from an AI picture also carries the "Made with AI" chip because its source does.

## 2. Inspect first
- G-18 output: J-51 (`apps/worker/src/...`, recorded in the G-18 record), the `video` queue, the label burn and poster code, the ffmpeg build in `infra/compose/Dockerfile.node` and its recorded licence position, the video panel components in `apps/web/src/components/`.
- Source images: stored masters and `display` derivatives (`packages/storage/src/derivatives.ts`); AI provenance on files (`apps/worker/src/media/ai-tag.ts`, `ai-output.ts`) and on `project_assets` (G-10).
- Redesign before and after pairs: `redesign_versions` (0047, 0067) kinds `original` and `ai_redesign`; the web `apps/web/src/components/wall-studio/CompareSlider.tsx` for the existing before/after idea.
- Tokens for the neutral letterbox colour and label colours: `packages/tokens/src/tatva-tokens.json`.
- Label wording: `docs/11_ANIMATION_VIDEO.md` section 2 says "Animated from your pictures. No new content added."; `docs/03_PRODUCT_ARCHITECTURE.md` (honesty labels table, near line 206) says "Animated from your image". Use the 11 wording and record the conflict.
- Record: J-51 entry point, ffmpeg version string, encoder in use, determinism flags available.

## 3. Dependencies and gates
- Stop if G-18 is not DONE, or if G-18 did not ship ffmpeg in the worker image (record and stop; adding ffmpeg belongs to G-18's licence review).
- No founder gate. If the recorded ffmpeg licence position was left open in G-18, do not ship the image change; build and test locally and list the shipping step.

## 4. Tasks
1. **Presets (contracts, closed list).** `zoom_in`, `zoom_out`, `pan_left`, `pan_right`, `pan_up`, `pan_down` (one image); `wipe_left_to_right`, `wipe_right_to_left`, `wipe_top_to_bottom` (two images, before then after); `crossfade_day_to_night` (two images). Duration from a short closed list in settings; aspect 16:9, 9:16, 1:1.
2. **Filter graphs** in a pure module `apps/worker/src/video/animation-graph.ts` that turns a preset and settings into an ffmpeg argument list (no shell strings): `zoompan` for zoom and pan, an overlay with a moving crop for the wipe, `xfade` for the crossfade, scale and pad for letterboxing on the neutral token colour.
3. **Determinism.** Pin threads, use bitexact flags where the encoder supports them, fixed frame rate, fixed pixel format; same input bytes and settings give the same output hash within the pinned ffmpeg version.
4. **Two-image rules.** Both images must belong to the member's project; different aspects are letterboxed, never stretched; very different sizes are scaled to the smaller long edge.
5. **Day-to-night honesty.** Only crossfades between two real images the member supplies, or two versions of the same room. Never synthesise a night picture. The panel offers "Make a night version with AI" only as a link to the image engine (G-11 lighting edit) when that feature is on.
6. **J-51 kind `animation`.** Claim `queued` to `preparing`; read the masters from storage (never re-fetch from outside); render; check `cancel_requested_at` between stages; burn the label in the first and last second; set `label_kind` to `animation` or `animation_of_ai` when any source is AI-made; poster; register output.
7. **Limits.** One active animation job per member (unique index from G-18), daily limit in settings, maximum seconds and long edge in settings (values measured on the worker, written in the seed with a comment).
8. **API.** `POST /video/jobs` accepts kind `animation` with one or two `source_file_ids`; validation per preset; no AI envelope and no `ai_runs` row. Cost for kinds B and C is decided under D-G-10 in G-24; here they are free and limited.
9. **Web.** Add the "Animate your pictures" card to the G-18 panel, with a second-image picker for wipe and crossfade and a live preview of the motion path drawn on the still (a CSS preview, labelled "Preview").
10. **Canvas.** The "Animate" item on an image element offers this kind first when `features.video_animation` is on.
11. **Events.** Reuse G-18 video events with `kind: 'animation'`.

Files likely touched (confirm in section 2; names are proposals):
- `packages/contracts/src/video.ts` (presets and settings schemas).
- `apps/worker/src/video/animation-graph.ts` and test, the J-51 dispatcher from G-18.
- `apps/api/src/modules/video/` validation for kind `animation`.
- Web: the "Animate your pictures" card, two-image picker, motion preview.
- Seed for `video.animation.daily_limit`, `video.animation.durations`, `features.video_animation`.

Preset to filter map (for the reviewer):

| Preset | Inputs | ffmpeg idea |
|---|---|---|
| `zoom_in`, `zoom_out` | one image | `zoompan` with a fixed zoom step per frame |
| `pan_left` to `pan_down` | one image | `zoompan` with fixed zoom and moving x or y |
| `wipe_*` | before and after | overlay of the after image through a moving crop |
| `crossfade_day_to_night` | day and night | `xfade` with `fade` transition |

## 5. Front end
- Card: "Animate your pictures (no AI)". Kind A and kind B cards look plainly different (icon, title, label line) so a member always knows which one they chose.
- Picker: one or two images from the project; wipe and crossfade ask "Before" and "After" (or "Day" and "Night").
- Settings: preset, direction, duration, aspect; a note when images differ in shape: "We will add bands so nothing is stretched."
- Result: player with the label "Animated from your pictures. No new content added." and, for AI sources, the "Made with AI" chip.
- States: loading, running stages, failed with reason, cancelled, daily limit reached.
- Screens at 375, 768, 1280 px.

## 6. Back end and database
- No new table. `video_jobs.kind = 'animation'`, `label_kind` in `animation` or `animation_of_ai`.
- Contracts: `AnimationPreset`, settings schema per preset, two-source rule.
- Route behaviour as G-18's `POST /video/jobs`, same `@Access` and `@RateLimit` (`video.job.create`), strict bucket not required for kind B but kept for one rule set (record).
- Errors: `VIDEO_SOURCE_NOT_ALLOWED`, `VIDEO_TOO_LONG`, `VIDEO_ACTIVE_LIMIT`, plus `VIDEO_SOURCES_COUNT` if no existing code fits.
- Deletion and sweep coverage inherited from G-18; confirm in the J-10 test with an animation fixture.

## 7. AI or provider
None. This kind must never call the AI gateway, never create an `ai_runs` row and never set `data_left_india`. Assert this in tests.

## 8. Security and privacy
- ffmpeg runs with an argument array, never a shell; inputs are local temp files written from storage, deleted after the job.
- Input limits enforced before ffmpeg starts (pixel count, file size) to avoid decode bombs.
- Outputs private; signed URLs as G-18.

## 9. Errors and edge cases
Source image deleted after submit (job fails `VIDEO_SOURCE_NOT_ALLOWED`); two images with one held by moderation (refuse at create); ffmpeg exits non-zero (failed with code, stderr summary in logs without file paths of other members); job exceeds the capability deadline (killed, failed); worker restart mid-encode (job re-claimed or ended by J-52); identical before and after images (allowed, note in the result).

## 10. Tests
- Worker unit: `apps/worker/src/video/animation-graph.test.ts` (argument lists per preset, letterbox maths, no shell metacharacters). `pnpm --filter @tatva/worker test -- animation`.
- Worker integration with ffmpeg present: determinism test (same input, same output hash within the pinned version); label burn-in check by frame sampling at first and last second; `animation_of_ai` when a source is AI-made. Skip with a recorded reason if ffmpeg is not installed locally; CI has it per `docs/testing/TEST_STRATEGY.md` section 4.1.
- API: `apps/api/test/video-animation.e2e.test.ts` (one and two sources, refusals, no `ai_runs` row). `pnpm --filter @tatva/api test -- video-animation`.
- Web: Playwright `apps/web/e2e/video-animation.spec.ts` against the stub API. `pnpm --filter @tatva/web e2e -- video-animation`.

## 11. Acceptance
Done when:
1. Zoom, pan, wipe and crossfade each produce a playable MP4 with a poster from real fixture images.
2. Running the same job twice gives the same output hash (pinned ffmpeg version recorded).
3. No animation job creates an AI run; labels read "Animated from your pictures. No new content added." and AI sources add the AI chip.
4. Encode time and peak memory per preset are measured and recorded.
5. Screenshots of the card, picker, settings and player at 375, 768 and 1280 px.

## 12. Out of scope
AI image-to-video (G-18); walkthroughs (G-20); making a night image (G-11); music or sound; multi-image slideshows beyond two pictures; phone playback.

## 13. Stop-and-explain points
- If determinism cannot be reached with the shipped encoder, record what varies and ask before relaxing the test.
- Any change to the worker image licence position recorded in G-18.

## 14. Reporting
Technical report, then "What happened, in plain words" per `/Volumes/Crucial/Tatva/CLAUDE.md`. Update the G-19 row in `docs/implementation-prompts/00_RUN_ORDER.md`. Record numbers in `TATVA-DOCS/30-DIAGNOSIS-AND-TRACKS/RESERVATIONS.md`. Merge into local `main` only; never push without the founder's explicit go-ahead, because a push to GitHub `main` is a staging deploy once CI passes.
