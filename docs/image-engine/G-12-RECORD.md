# G-12 record: Studio workspace upgrade (web first)

Date: 25 Nov 2026. Branch `claude/track-g-12-studio-workspace`, cut from `main` `1f6ba3b5`, in the single Track G session.
Prompt: `docs/implementation-prompts/G-12-STUDIO-WORKSPACE.md`. Numbers: seed **074**, contracts **0.145.0**; no migration.

## 1. Inspected

- The AI workspace web screens (`WorkspacePages.tsx`, `DesignCanvas.tsx`, `VersionList.tsx`, `useWorkspaceProject.ts`, `workspace-model.ts`): the project poller rules (2 s doubling to 15 s, five failures stop, 10 minutes unchanged is "stalled") live in `workspace-model.ts`.
- No `workspace_references` routes exist (the 03C placeholder `WorkspaceReference` contract only), and the compiler-2 generation sends `references: []` ("References arrive with P08").
- How a redesign project links to a spine project after G-10: J-55 links each room design's current version into the owner's "My designs" project as a `redesign_version` asset; nothing is moved.
- Workspace flags in local and staging: `ai_workspace` on where built; `ai_workspace_references`, `_chat`, `_segmentation`, `_scene` unbuilt; `ai_workspace_edits` built since G-11 (follows `image_edit`).

## 2. Built

- **Flag** `studio_workspace_v2` (seed 074, stored off; on in local and staging; requires `ai_workspace`). Client event `studio_mask_edit_started` (edit or remove).
- **Shared job-status hook** `apps/web/src/lib/use-job-status.ts` with the `workspace-model.ts` rules (pure `pollStep`, tested). Used by the Studio tools' edit and image runs. The project page keeps its own poller (one per open project); Wall Studio's poller was not migrated (not low risk without its own tests here).
- **Mask layer** (`mask-tool.ts`, `StudioTools.tsx`): brush, eraser, lasso, box; size; undo and redo of strokes only; keyboard B, E, L, M, [ and ], Cmd or Ctrl Z (Shift redoes), Escape (stroke, then selection); overlay at 40 per cent of the selection colour token; strokes kept as shares of the picture and rasterised at the picture's natural size; empty and full masks refused before upload; uploaded as `ai_mask` PNG; the edit waits for J-12 (`mask_not_ready`) up to six tries.
- **Contextual toolbars**: on a mask, Edit (free words), Remove, Clear; on a version, Make variations (not on the original), Extend frame, Enhance (basic tier), Upscale (2x). Each tool is present only when `studio_workspace_v2` and its own G-11 flag are on; nothing disabled is shown in its place; no Send to Canvas, no Animate.
- **States and words**: "Not set up yet. Your settings are saved." (AI_DISABLED), the limit line, MASK_EMPTY and MASK_FULL words, "Changing the painted part", "Done. The change is saved as a new version.", stalled and failed lines, and the result labels ("Made with AI", "Adjusted, no AI", "Enlarged, no detail added", "Variations are not reproducible").
- **API**: the G-11 image routes now also take one of the caller's own version ids as `{outputId}`, so Extend, Enhance and Upscale work on any version, the original included.
- **e2e stub**: a `studio` workspace scenario with the Studio and G-11 flags on (the other scenarios unchanged).

## 3. Tests and results

- `@tatva/web`: `studio.test.tsx` 8 passed (mask strokes, undo and redo, eraser, box, lasso, Escape, keyboard map, size limits, empty and full refusal, poll rules incl. failure limit and stall, tools present only with their flags, no variations on the original, mask layer opens). The ai-workspace folder: 120 passed. Typecheck and lint clean.
- `@tatva/web` e2e (`AI_WORKSPACE_E2E=on`): `ai-workspace-studio.spec.ts` passed: create from a sample, generate, keep, open a version, four version tools, no serious axe findings, no sideways scroll, mask drawn, undo with Ctrl Z, instruction field. Screenshots in `docs/image-engine/G-12-shots/` (empty, generating, mask-drawn at 1280, 768, 375 px; the stub's stand-in picture).
- `@tatva/api` `image-engine.e2e.test.ts` 9 passed (new: version id accepted, another member's version 404). `@tatva/contracts` 524 passed. `@tatva/db` migrator: settings 136.

## 4. Not built (PARTIAL), with what unblocks each

- **Phone parity** (references, one-finger mask with two-finger pan and zoom, masked actions, history metadata): not built in this session; the phone keeps today's workspace. Next step: a phone `MaskScreen` on `lib/editor/gestures.ts` reusing `mask-tool.ts` rules (copy into the app as the twin model files are).
- **References panel** (`ai_workspace_references`): needs `workspace_references` routes and the compiler-2 generation to send references; the licence re-check exists (`mayUse`, G-10). Not built; the flag stays unbuilt. "Open in Studio" on Collections detail pages therefore stays absent.
- **Spine link on create** (picker, default the last active project): not built; redesign projects reach spines through J-55 and the G-11 `home_project_id` on runs.
- **History metadata** (instruction summary and model per version), **prompts panel**, **assets panel**, **export to project**, **palette and lighting controls**, **room reading size labels**, **08 section 8 layout on `StudioShell`**: not built.
- **Compare screenshot**: the existing compare-two view was not captured in this run.
- Founder phone walk not possible until phone parity exists.
