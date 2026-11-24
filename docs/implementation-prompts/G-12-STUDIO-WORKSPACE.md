# G-12: Studio workspace upgrade (web, then phone)

| Field | Value |
|---|---|
| Track / branch | G / `track-g/g-12-studio-workspace` |
| Worktree | `/Volumes/Crucial/Tatva/.wt-g-12` |
| Depends on | G-10 (spine), G-11 (image engine) |
| Gate | none to build. Live image runs need the image key (D-EC-03); without it every generate and edit path shows "Not set up yet". Tap-to-select needs segmentation (gated in G-11) and stays absent |
| Numbers | Reserve at build time from `TATVA-DOCS/30-DIAGNOSIS-AND-TRACKS/RESERVATIONS.md`. Expected: one seed (flag), one contracts minor bump. No migration expected (`workspace_references`, `workspace_edits`, `workspace_turns` exist since 0067) |
| Flags | `features.studio_workspace_v2` (new, seeded off; registry id `studio_workspace_v2`). Existing `ai_workspace_references` and `ai_workspace_edits` flip to `built: true` when their parts work. `ai_workspace_chat`, `ai_workspace_segmentation`, `ai_workspace_scene` stay unbuilt |
| Docs to read | `docs/08_STUDIO.md` (all), `docs/10_IMAGE_ENGINE.md` sections 3, 4, 7, `docs/api/API_PLAN.md` section 4, `docs/04_DESIGN_SYSTEM.md` section 11.1, `docs/06_APPLICATION.md` section 6, `docs/03_PRODUCT_ARCHITECTURE.md` section 8, `docs/reverse-engineering/TECHNICAL_DEBT.md` TD-11, G-10 and G-11 records, `docs/testing/TEST_STRATEGY.md` row G-12 |

## 1. Objective
Turn the AI workspace into a professional Studio: Studio projects live inside spine projects; a references panel with licence checks; a mask layer (brush, eraser, lasso, box) with masked edits; contextual toolbars; version history with instruction, model and AI label; prompts history; an assets panel from the project; export to project; and phone parity for references, masks and history. The original photo is never destroyed.

## 2. Inspect first
- Web: `apps/web/src/components/ai-workspace/` (`WorkspacePages.tsx` 989 lines, `WorkspaceShell.tsx`, `WorkspaceFrame.tsx`, `DesignCanvas.tsx` 233 lines, `SettingsPanel.tsx`, `GenerateBar.tsx`, `StageIndicator.tsx`, `ConceptStrip.tsx`, `VersionList.tsx`, `ContextPanel.tsx`, `ReadingPanel.tsx`, `ShareDialog.tsx`, `ExportDialog.tsx`, `workspace-model.ts` and its test, `workspace-client.ts`, `useWorkspaceProject.ts`, `useWorkspaceData.ts`, `workspace.module.css`), `apps/web/src/app/site/studio/ai/workspace/`, `apps/web/src/components/wall-studio/CompareSlider.tsx`.
- Phone: `apps/mobile/src/app/ai/workspace/index.tsx`, `[projectId].tsx`, `history/`, `apps/mobile/src/components/ai-workspace/WorkspaceScreens.tsx` (1,011 lines), `apps/mobile/src/components/ai/BeforeAfter.tsx`, `apps/mobile/src/lib/editor/gestures.ts` (one finger paints, two fingers pan and zoom), `apps/mobile/src/lib/use-polling.ts`.
- API: `apps/api/src/modules/workspace/` (generations, keep version, reading, styles, room types), G-11 routes (edits, variations), `apps/api/src/modules/ai/redesign-versions.controller.ts` (restore, duplicate), `redesign-shares.controller.ts`, `redesign-exports.service.ts` (J-41 PNG with mark).
- Pollers per feature (TD-11): `useWorkspaceProject.ts` (2 s doubling, stalled after 10 minutes), `wall-studio/WallResult.tsx`, phone `use-polling.ts`.
- Record: how a redesign project links to a spine project after G-10's backfill, and which workspace flags are on in local and staging.

## 3. Dependencies and gates
- G-10 and G-11 DONE (or PARTIAL with masked edits working on `fake`). If G-11 has no `room_edit` dispatch, skip the mask parts and list them.
- "Send to Canvas" needs G-13; "Animate" needs G-18; the cost line needs G-24. Each is **absent** until its prompt ships (no disabled placeholder).
- Without the image key, Generate and Edit show the 08 section 10 "Not set up yet" words and save the settings.

## 4. Tasks
1. Spine link: a new Studio project is created inside a chosen spine project (picker, default the last active); existing redesign projects appear through the G-10 assets, never moved.
2. Shared job-status hook: one hook per app (`apps/web/src/lib/use-job-status.ts`, phone equivalent built on `use-polling.ts`) used by the workspace, keeping `workspace-model.ts` delay rules; migrate Wall Studio's poller only if low risk (TD-11).
3. References panel (`ai_workspace_references`): add from project assets, Collections items (G-07 "Open in Studio" now appears on detail pages when `allowed_edit` and `allowed_ai_features` are true), uploads and catalogue products; role per reference (`reference_style`, `reference_colour`, `reference_material`, `reference_furniture`, `reference_lighting`, `product`); up to the provider's `max_refs` with the dropped-reference note shown in words; licence re-checked server-side at run time.
4. Controls: palette (named palettes from Collections colours, words plus hex), lighting preset (daylight, evening), preservation help text per mode, advanced section for seed (shown only where the provider honours it).
5. Mask layer on the stage (`DesignCanvas.tsx` grows a mask canvas): brush and eraser with size, lasso, box; undo and redo for mask strokes only; mask drawn at display size and uploaded as `ai_mask` (G-11 scales it); overlay at 40 per cent opacity in a token colour; keyboard alternatives (B brush, E eraser, L lasso, M box, [ and ] size, Cmd or Ctrl plus Z undo stroke, Escape clear selection).
6. Contextual toolbars: on a mask, Edit (free instruction), Remove, Replace material (Collections material or catalogue finish), Place product (catalogue product image plus mask), Clear; on a version, Keep, Compare, Make variations, Extend frame (outpaint), Enhance, Upscale (each present only when its G-11 flag and capability are on).
7. History panel: version strip with kind, label, instruction summary, model, date, "Made with AI"; restore creates a new version; compare any two (divider, side by side at 1024 px and above); delete hides; the original is never deletable.
8. Prompts panel: read-only history of past instructions from `workspace_turns` and runs with "Use again".
9. Assets panel: project assets usable as references (G-10).
10. Export: PNG (existing J-41 with the mark), JPG, "Add to project exports" (project asset of kind `file` or `export` as G-10 allows); share link as today.
11. Room reading labels: sizes **Estimated**, **Calibrated**, **Site verified** or **No size yet** (08 section 4); no area or product fit while **No size yet**.
12. Layout per 08 section 8 on `StudioShell` (G-01 panel widths: rail 48, left 280, inspector 320); tablet drawer and right sheet; phone sheet.
13. Phone parity: references, mask drawing (one finger paints, two fingers pan and zoom), masked edit actions, history with metadata. Keep `WorkspaceScreens.tsx` behaviour and its twin model rules.
14. Events: `studio_reference_added`, `studio_mask_edit_started`, `studio_version_kept`, `studio_export_added`.

## 5. Front end
- Web: AI workspace screens on `@tatva/ui-web` (`IconButton` with `Tooltip` on tool rails, `Menu`, `Sheet`, `SegmentedControl`, `ImageFrame`) and G-02 icons (`mask-brush`, `eraser`, `variation`, `image-generate`). No placeholder buttons.
- Phone: pushed screens and sheets as today; 44 pt targets; mask stroke preview without lag on the low-end Android phone (measure; record).
- States: every state and word in 08 section 10, including "Stopping after the current picture" on cancel.

## 6. Back end and database
- No migration expected. If the references panel needs a column on `workspace_references` (for example role), stop and explain before a migration.
- Uses G-11 routes; adds none unless `GET /workspace/projects/:id/assets` is needed (prefer G-10's `GET /home-projects/:id/assets`). Any new route: `@Access` `HOMEOWNER +web`, `@RateLimit`, route and rate-limit coverage, OpenAPI.
- Deletion: no new tables.

## 7. AI
- Uses G-11 capabilities only. No fake outside local and test. "Not set up yet" without a key, with settings saved.
- Every output labelled "Made with AI" in the image, alt text and version list.
- References that the licence forbids for AI are refused before the run with a plain reason.

## 8. Security and privacy
- Masks and references must belong to the project (`projectAccess(edit)`); viewers can compare and export only if the share role allows.
- The intake tells the member, before the first run, that photos are sent to a provider outside India.
- No member photo is sent to a provider with `trains_on_inputs: true`.

## 9. Errors and edge cases
- Mask upload fails: the stroke stays local, retry banner; nothing runs.
- Base version deleted from the list while an edit runs: edit completes against the stored master.
- Provider drops a reference: note shown ("1 reference was not used by this AI service").
- Two tabs on one project: one poller per open project (existing rule); second tab reads the same status.
- Limit reached: Generate disabled with the reason and the time.

## 10. Tests
Only one `pnpm check` at a time across all worktrees. If local SeaweedFS is still broken (TD-70), storage-bound suites and the full turbo check cannot run locally: record each skipped suite and why.
- `pnpm --filter @tatva/web test`: mask tool state machine (strokes, undo, clear, keyboard), toolbar items present only with their flags, history metadata, references limit and dropped note, "Not set up yet" path, shared job-status hook delays match `workspace-model.ts`.
- `pnpm --filter @tatva/web e2e`: Studio journey on the stub (photo, reference, generate, mask edit, keep, compare, restore, export) at 375, 768, 1280; axe on the workspace.
- `pnpm --filter @tatva/mobile test`: phone mask gestures, references sheet, history screen.
- `pnpm --filter @tatva/api test`: licence re-check refusal at run time; any new route.

## 11. Acceptance
Done when:
1. A saved collection design opens in Studio as a reference with the licence checked.
2. A masked edit (fake locally, or live with the key) changes only the masked area and creates a new version; the original can be restored and compared.
3. Every output shows "Made with AI" in image, alt text and history.
4. Without an image key, every generate and edit path answers "Not set up yet" and never shows a fake image.
5. Screenshots of the workspace (empty, generating, mask drawn with toolbar, history compare) at 375, 768 and 1280 widths.
6. Founder phone walk (iPhone TestFlight and the low-end Android phone, after a build the founder asks for): open a project, open Studio, add a reference from a saved design, paint a mask on a wall with one finger, pan with two fingers, tap Replace material and pick a finish, run (or see "Not set up yet" without a key), open history, compare with the original, restore the original.

## 12. Out of scope
Chat (`ai_workspace_chat`), segmentation tap-select, scene mode; Send to Canvas (G-14 wires it when G-13 exists); Animate (G-18); credits (G-24); Wall Studio merge into a preset (after mask edits are proven; list it).

## 13. Stop-and-explain points
- A schema change to `workspace_*` tables.
- Replacing `workspace-model.ts` rules rather than extending them.

## 14. Reporting
1. Technical report: files by area (web, phone, API), numbers taken, flags flipped to built, tests and results, screenshots, phone walk status.
2. "What happened, in plain words" with every heading in `/Volumes/Crucial/Tatva/CLAUDE.md`, with the walk steps.
3. Update the G-12 row in `docs/implementation-prompts/00_RUN_ORDER.md`.
4. Record numbers taken in `TATVA-DOCS/30-DIAGNOSIS-AND-TRACKS/RESERVATIONS.md`.
5. Merge into local `main` only. Never push without the founder's explicit go-ahead: a push to GitHub `main` is a staging deploy once CI passes. No EAS build or update unless the founder asks.
