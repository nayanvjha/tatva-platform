# G-20: 3D camera-path walkthrough rendering

| Field | Value |
|---|---|
| Track / branch | G / `track-g/g-20-walkthrough-rendering` |
| Worktree | `/Volumes/Crucial/Tatva/.wt-g-20` |
| Depends on | G-18 (video jobs, `video` queue, `video_capture` purpose, transcode, poster, player); G-22 (saved cameras and walk path recording in Plan Studio) |
| Gate | none for browser capture. Server rendering with Blender is gated on **F-8** and is not built here |
| Numbers | Reserve at build time from `TATVA-DOCS/30-DIAGNOSIS-AND-TRACKS/RESERVATIONS.md`: expect no migration (G-18 made `video_jobs` with kinds `walkthrough_browser` and `walkthrough_server`), one seed (settings, flag), contracts minor bump |
| Flags | `features.video_walkthrough`, seeded off, on for local and staging only. Plan Studio flags read from env in `apps/web/src/lib/web-features.ts` may also need an env twin; follow the pattern found there |
| Docs to read | `docs/11_ANIMATION_VIDEO.md` sections 2, 3, 6, 7, 9, 10; `docs/12_FLOORPLAN_3D.md` sections 1, 6; `docs/database/DATA_MODEL.md` section 6; `docs/api/API_PLAN.md` section 6; `docs/testing/TEST_STRATEGY.md` sections 3, 9; G-18 and G-22 records |

## 1. Objective
From a saved plan version, a member picks a camera path (entry to living, room by room, orbit outside, or a path drawn on the 2D plan), and the browser records the existing three.js 3D view moving along it into a video. The capture is uploaded, transcoded on the worker to MP4 with a poster, and played back with the label "A walkthrough of your plan's 3D model. Not a photo." The camera never passes through a wall. Blender rendering stays for later (F-8).

## 2. Inspect first
- `apps/web/src/components/plan-studio/View3D.tsx`: renderer setup (`preserveDrawingBuffer: true` near line 290), modes `orbit`, `iso`, `walk` (line 44), eye height 1,600 mm (line 131), `resolveWalkStep` collision (around line 596), the render loop and how frames are scheduled, the isometric fallback when the first frame is slow.
- `apps/web/src/components/plan-studio/View3DPresets.tsx` (camera presets), linked cameras for compare.
- G-22 output: `cameras[]` in `PlanScene` and the walk path recording format (record exact type names).
- `apps/web/e2e/plan-3d.spec.ts`, `plan-compare-3d.spec.ts` (how 3D is tested in Playwright today, and whether WebGL runs headless in the CI config `apps/web/playwright.config.ts`).
- G-18: J-51 transcode entry point, `video_capture` upload limits, sniff for WebM and MP4.
- Browser support: `HTMLCanvasElement.captureStream`, `CanvasCaptureMediaStreamTrack.requestFrame`, `MediaRecorder.isTypeSupported` for WebM and MP4 in Chromium, Firefox and Safari on the build date (record from current documentation, not memory).
- Record: frame scheduling in View3D, the G-22 path format, and the supported containers per browser.

## 3. Dependencies and gates
- Stop if G-18 is not DONE. If G-22 is not DONE, build preset paths only (entry, room by room, orbit) from `PlanScene` rooms and openings, and list the drawn path and saved cameras as skipped.
- F-8 not recorded: kind `walkthrough_server` stays in the enum and every create with it answers `501 NOT_SET_UP`.
- Phone: no 3D in the app (F-7); the phone shows "Open on the web to make a walkthrough".

## 4. Tasks
1. **Path model** in `packages/design` (framework-free): keyframes of position and look-at in plan millimetres; generators for `entry_to_living`, `room_by_room` (doorway to doorway through `PlanScene` openings), `orbit_outside`; a sampler that walks the path at a fixed speed and passes every step through `resolveWalkStep` so the camera never crosses a wall or window.
2. **Drawn path.** In Plan Studio 2D, a "Draw a walk" tool places points; the path is validated with the same collision rule and saved with the plan version (G-22 format).
3. **Frame-locked capture.** A capture controller beside `View3D.tsx` (new file, do not grow the 1,317-line component): `captureStream(0)`, advance the camera by a fixed time step, render, `requestFrame()`, repeat. A slow device gives a slower capture, not a jerky video. Where `requestFrame` is missing, fall back to a fixed-rate stream with a recorded note.
4. **Capture UI.** Hide editor overlays, fix the canvas size to the chosen aspect and long edge, show progress and a cancel button, keep the tab awake message ("Keep this tab open while we record").
5. **Upload.** The blob goes through `POST /files` as `video_capture` with its sniffed type (WebM or MP4); then `POST /video/jobs` kind `walkthrough_browser` with `capture_file_id`, `source_plan_id` and `source_plan_version`.
6. **J-51 kind `walkthrough_browser`.** Probe, transcode to MP4 H.264 with a fixed frame rate, burn the label in the first and last second, poster, register the output, delete the capture after success (or keep it per a retention setting).
7. **Label** `label_kind = 'model_walkthrough'`; the wording never says "photo" or "render".
8. **Limits.** Maximum seconds, capture bytes and long edge from settings (measured values, written in the seed with a comment); one active walkthrough per member.
9. **Entry points.** Plan Studio 3D toolbar "Make a walkthrough"; the video panel card "Walk through your plan (3D model)" when a plan exists in the project.
10. **Events.** Reuse G-18 video events with `kind: 'walkthrough_browser'`.

Files likely touched (confirm in section 2; names are proposals):
- `packages/design/src/walkthrough/` (`path.ts`, `presets.ts`, `sampler.ts`, tests and fixtures).
- `apps/web/src/components/plan-studio/walkthrough/` (`CaptureController.ts`, `WalkthroughPanel.tsx`, `DrawWalkTool.tsx`), a small hook into `View3D.tsx` for camera control.
- `apps/web/src/lib/web-features.ts` (flag twin), Plan Studio copy file.
- J-51 dispatcher from G-18 for kind `walkthrough_browser`; worker WebM fixture.
- `apps/api/src/modules/video/` validation for walkthrough kinds.
- Seed for `video.walkthrough.max_seconds`, `video.walkthrough.speed_mm_per_s`, `video.capture.max_bytes` (if G-18 left it unset).

## 5. Front end
- Plan Studio: path picker (presets plus "Draw a walk"), duration, aspect, quality; preview of the path on the 2D plan as a line with direction arrows.
- Capture overlay: progress (frames done of total), cancel, plain message if the browser cannot record ("This browser cannot record the 3D view. Try a recent Chrome, Edge or Firefox.").
- Result in the shared player with the label "A walkthrough of your plan's 3D model. Not a photo."
- Precision sentence from `docs/12_FLOORPLAN_3D.md` section 1 appears under the player.
- Screens at 375, 768, 1280 px (narrow screens show the "open on a larger screen" note if capture is not practical; record).

## 6. Back end and database
- No new table. Uses `video_jobs` kinds `walkthrough_browser` and `walkthrough_server`.
- `POST /video/jobs` validation: plan read access (`apps/api/src/modules/plans/plan-access.ts`), the plan version exists, the capture file belongs to the member and is processed.
- Errors: `VIDEO_CAPTURE_INVALID` (wrong type, too large, no video stream), `VIDEO_TOO_LONG`, `NOT_SET_UP` for `walkthrough_server`.
- Rate limit bucket `video.job.create` (from G-18).
- Deletion: capture and output files follow G-18 coverage; confirm in the J-10 test with a walkthrough fixture.

## 7. AI or provider
None. No AI and no outside provider; this kind never creates an `ai_runs` row.

## 8. Security and privacy
- The capture contains only the 3D model of the member's plan; it is uploaded as a private file.
- Probe refuses audio streams and non-video payloads in a capture.
- Plan access is checked at create and again in the worker before transcoding.

## 9. Errors and edge cases
Browser lacks `MediaRecorder` for WebGL (message, no upload); tab hidden mid-capture (pause and resume with fixed steps; if the browser throttles, warn); WebGL context lost (stop, offer retry); path blocked by walls (generator skips the room and notes it); plan with no doors (orbit only); capture larger than the cap (refuse before upload with a clear message); upload fails (retry; the blob stays in memory until the page closes).

## 10. Tests
- Design: `packages/design/src/walkthrough/path.test.ts` (paths never cross walls on fixture plans; fixed-speed sampling; fake clock frame timing). `pnpm --filter @tatva/design test -- walkthrough`.
- Web unit: capture controller with a fake canvas and fake recorder. `pnpm --filter @tatva/web test -- walkthrough`.
- Playwright in Chromium: `apps/web/e2e/video-walkthrough.spec.ts` captures a short walkthrough of a fixture plan, uploads to the stub, and checks the job flow. `pnpm --filter @tatva/web e2e -- video-walkthrough`.
- Worker: transcode of a committed WebM fixture to MP4, poster exists, label burned. `pnpm --filter @tatva/worker test -- walkthrough`.
- API: `apps/api/test/video-walkthrough.e2e.test.ts` (plan access refusals, `walkthrough_server` answers `NOT_SET_UP`). `pnpm --filter @tatva/api test -- video-walkthrough`.

## 11. Acceptance
Done when:
1. In Chromium, a walkthrough of a sample plan is captured, uploaded, transcoded and plays with a poster and the label.
2. The path tests prove the camera never crosses a wall on every fixture plan.
3. Capture duration matches the requested duration on a throttled run (fake clock test and one manual slow run recorded).
4. `walkthrough_server` is refused with "not set up".
5. Browser support findings (WebM or MP4 per browser) are written in the record.
6. Screenshots of the path picker, capture overlay and result at 375, 768 and 1280 px.

## 12. Out of scope
Blender or any server renderer (F-8); photographic materials; furniture models beyond what G-22 provides; phone 3D (F-7); sound; AI enhancement of frames.

## 13. Stop-and-explain points
- A server renderer, a GPU host, or a Python worker: not here; any pull towards it is written as a note for F-8.
- If capture needs changes inside `View3D.tsx` that alter interactive behaviour, stop and record the options first.

## 14. Reporting
Technical report, then "What happened, in plain words" per `/Volumes/Crucial/Tatva/CLAUDE.md`. Update the G-20 row in `docs/implementation-prompts/00_RUN_ORDER.md` (list Blender as skipped on F-8). Record numbers in `TATVA-DOCS/30-DIAGNOSIS-AND-TRACKS/RESERVATIONS.md`. Merge into local `main` only; never push without the founder's explicit go-ahead, because a push to GitHub `main` is a staging deploy once CI passes.
