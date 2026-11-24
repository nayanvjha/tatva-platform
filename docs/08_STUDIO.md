# 08 Studio: the photo-based room workspace

Written 24 Nov 2026 for Track G. Planning only: no code changed. Built by G-12 (Studio workspace upgrade, web then phone) on top of G-10 (project spine) and G-11 (image engine, `10_IMAGE_ENGINE.md`). Honesty words: 002 spec section 2 and `03_PRODUCT_ARCHITECTURE.md` section 8.

## 1. What "Studio" means here

Three things in the repository carry the word "Studio". This document is about the first.

| Name | What it is | Where | Covered by |
|---|---|---|---|
| **Studio** (this doc) | Photo in, AI concepts, edits, versions of a real room | ARD 04A web `apps/web/src/components/ai-workspace/`, ARD 04B phone `apps/mobile/src/components/ai-workspace/`, Wall Studio, AI helpers | G-12 |
| Plan Studio | Floor plans, 2D editor, 3D, Vastu, BOQ | `apps/web/src/components/plan-studio/` | G-21 to G-23 |
| Design Studio (Track C) | The curated design feed and categories | `studio` API module, phone `studio/*` | Becomes Collections, `07_COLLECTIONS.md` |

The member-facing name stays "Studio". Route names keep today's paths (`/studio/ai/workspace`), which `src/proxy.ts` never indexes.

## 2. What exists

### 2.1 Web (ARD 04A, 24 files, 6,555 lines)

| Part | File | What it does |
|---|---|---|
| Pages | `WorkspacePages.tsx` (989 lines) | Home (designs list), project page; `?new=1`, `?sample=<file>`; guest preview reading only the public styles and room types |
| Shell | `WorkspaceShell.tsx`, `WorkspaceFrame.tsx` | Responsive layout by media query state |
| Intake | `PhotoIntake.tsx` | Drop zone, four samples from `public/wall-samples` |
| Stage | `DesignCanvas.tsx` (233 lines) | One image, zoom 1x to 4x, pan, double-click fit, compare slider. An image viewer: no selection, no layers, no undo |
| Controls | `SettingsPanel.tsx` (769 lines) | Room type, style, preservation mode, concept count |
| Run | `GenerateBar.tsx`, `StageIndicator.tsx`, `ConceptStrip.tsx` | Start, real stages, concept picker |
| History | `VersionList.tsx` | Restore, duplicate, delete versions |
| Context | `ContextPanel.tsx`, `ShareDialog.tsx`, `ExportDialog.tsx` | Room facts, share, PNG export (J-41 with the "Made with AI" mark) |
| Model | `workspace-model.ts` (417 lines, unit tested) | Polling delays and Generate rules; twin on the phone |
| Client | `workspace-client.ts`, `useWorkspaceProject.ts` | `/workspace/projects`, `/rooms/versions/:id/{restore,duplicate}`, `/rooms/projects/:id/sharing`, `/rooms/exports`; one poller per open project, 2 s doubling, stalled after 10 minutes |

### 2.2 Phone (ARD 04B)

`ai/workspace/index.tsx` (home with four bundled sample rooms), `ai/workspace/[projectId].tsx` (`WorkspaceScreens.tsx`, 1,011 lines with `DesignCanvas`, `ConceptStrip`, `GenerateBar`, `SettingsPanel`, `StageIndicator`, `WorkspaceSheet`, `PhotoIntake`, `VersionList`), `ai/workspace/history/[projectId].tsx` (restore, compare, duplicate). Pinch 1x to 4x, double tap fit or 2x, before/after divider (`components/ai/BeforeAfter.tsx`). No phone check recorded in the repository for this part.

### 2.3 Wall Studio and AI helpers

Wall Studio (`/studio/wall/*`, 13 files): intro, photo, design words, result polled every 3 s, `CompareSlider.tsx`. AI helpers (`/studio/ai/*`): room reading, design brief, moodboard in words and colour values. All connected to the API and behind `WEB_MEMBER_SIGNIN`.

### 2.4 Server

| Piece | Where |
|---|---|
| Workspace routes | `apps/api/src/modules/workspace/` (`POST /workspace/projects/:id/generations`, keep version, styles, room types) |
| Redesign routes | `apps/api/src/modules/ai/redesign.controller.ts`, `redesign-versions.controller.ts`, `redesign-shares.controller.ts` |
| Tables | `room_photo_sets`, `room_findings`, `room_redesigns`, `redesign_versions` (kinds `original`, `ai_redesign`, `copy`, `ai_edit`; `original_file_id`, `source_version_id`, `edit_id`, `spec_id`, `label`), `redesign_exports`, `redesign_shares`, `workspace_specs`, `workspace_references`, `workspace_edits` (`mask_file_id`, `selection`, `kind`, `scope`, `instruction`), `workspace_turns`, `ai_run_events` |
| Worker | J-30 dispatches `room_analysis` and `room_redesign`; **not** `room_edit` or `room_segment` (`apps/worker/src/ai/run.ts` `OPERATION`); AI output stored as private master plus tagged copy (`media/ai-output.ts`, `media/ai-tag.ts`) |
| Flags not built | `ai_workspace_references`, `ai_workspace_edits`, `ai_workspace_chat`, `ai_workspace_segmentation`, `ai_workspace_scene` (`built: false` in `packages/contracts/src/feature-flags.ts`) |
| Keys | Image keys not supplied (D-EC-03); Claude key on staging until 20 Dec 2026 |

## 3. Entry points

| From | Action | Result |
|---|---|---|
| Home | "Redesign a room I have" | New Studio project in a chosen spine project, photo intake |
| Collections detail | "Open in Studio" (licence allows edit and AI) | Studio project with the design as a style reference; asks for the member's room photo |
| Library or project assets | "Open in Studio" on an image | Image becomes the base photo or a reference (member chooses) |
| Canvas | "Edit in Studio" on an image element | Opens the source version; the result can be sent back as a new element |
| Plans | "Picture this room" on a plan room (`plan_render` capability exists) | Studio project linked to the plan room (`plan_room_links`) |
| Website | "Try it" on `/studio` | Guest preview with samples; sign in to upload |

## 4. Room analysis: measured versus AI estimate

| Fact | Source | Label |
|---|---|---|
| Room type, features, lighting, existing items | `room_analysis` run, `room_findings.details` | "Made with AI" on the reading |
| Sizes read from a photo | `room_findings` | **Estimated**; if none read, **No size yet** |
| Sizes typed by the member | `room_findings.user_edits` | **Estimated** (typed by the person) |
| Sizes from a linked plan with a known scale | `plan_room_links`, `home_plan_versions` | **Calibrated** |
| Sizes confirmed on site | `site_measurements` | **Site verified** |
| North and facing | Plan or member input; photos have no north (Prompt 015 note) | Vastu panels show **Not evaluated** until set |

Rule: no area, quantity or product fit is shown on a room whose sizes are **No size yet**; the panel asks for two wall lengths first (002 spec 2.4). Edits to the reading are kept with provenance (`room_findings.provenance`).

## 5. Generation controls

| Control | Values | Exists | Change in G-12 |
|---|---|---|---|
| Room type | From `GET /workspace/room-types` | Yes | none |
| Style | From `GET /workspace/styles` | Yes | Styles link to the matching Collections style node |
| Preservation | Keep layout, keep walls and windows, free (existing modes) | Yes | Plain-language help per mode |
| Concepts | 1 to 4 (port limit) | Yes | none |
| References | Up to the provider's `max_refs` (Collections items, uploads, products) | Flag `ai_workspace_references` not built | Build, with licence check per reference |
| Products to include | Catalogue records (`room_redesign_products`, 0062) | Yes | Results show **Exact product** only when the record was an input |
| Palette | Named palettes from Collections colours | No | Add as an instruction input (words plus hex values, as moodboards do) |
| Lighting | Daylight, evening (instruction preset) | No | Add; pairs with the website toggle (`05_WEBSITE.md` section 6) |
| Free text | Instruction up to 4,000 characters (port limit) | Yes (`params.instruction`) | Prompt history panel (section 7) |
| Seed | Optional | Port supports; providers vary | Shown only in an advanced section |
| Cost | Credits for this run | No | Shown before Generate (G-24, D-G-10); until credits exist, today's limit and remaining count from `ai.limits` |

Generate is disabled with a reason, not hidden, when the member has reached the limit ("You've used today's designs. More from {time}."). When no image key exists, the result area shows "Not set up yet" and the settings are saved.

## 6. Editing operations

Engine detail is in `10_IMAGE_ENGINE.md`. Each operation creates a new version; none changes an existing file.

| Operation | Input | Capability | State today | Prompt |
|---|---|---|---|---|
| Restyle whole room | Base version, style, references | `room_redesign` | Built (needs image key) | exists |
| Edit a masked area | Base version, mask, instruction | `room_edit` | Port and `workspace_edits.mask_file_id` exist; not dispatched; no mask conversion; no composite | G-11 |
| Select by tapping an object | Point or box | `room_segment` | fal adapter refused for member photos (`trains_on_inputs: true`) | G-11 (needs a provider that does not train on inputs) |
| Remove an object | Mask | `room_edit` with a remove instruction | Not built | G-11 |
| Replace material or colour of a surface | Mask plus material from Collections or catalogue finish | `room_edit` | Not built | G-11 |
| Place a product | Product image as a reference, mask for location | `room_edit` with reference | Not built | G-11 |
| Extend the frame | Base plus target aspect | Outpaint | Not built | G-11 |
| Upscale | Version | Upscale | Not built (long edge capped at 2048 and 1536 by provider features) | G-11 |
| Variation | Parent version | `room_redesign` with `parent_run_id` | Built | exists |

The "keep the outside" composite (D-ARD-10) is required for masked edits: pixels outside the mask are copied from the base so the edit cannot drift the rest of the room. G-11 builds it in the worker with sharp.

## 7. Versions: the original is never destroyed

1. The uploaded photo is version 0, kind `original`. Its `files` row is never deleted while any version references it (`ai_file_is_owned_by_project`, RESTRICT foreign keys since 0067).
2. Every AI result is a new `redesign_versions` row pointing at its `source_version_id` and `run_id`, with `made_with_ai` true. The untagged master stays private (`ai_master`); members see the tagged copy.
3. Restore makes a new version that copies the chosen one (`/rooms/versions/:id/restore`); it does not rewind history.
4. Delete hides a version from the list; the original and any version that others depend on are kept until project deletion (J-10 deletion job, J-31 AI retention).
5. Compare works between any two versions (before/after divider, side by side on desktop).
6. Each version shows: kind, label, the instruction summary, model and date, and the AI label.

## 8. Panels

```
Desktop (>= 1024 px)
+-------------------------------------------------------------------------------+
| < Project name            Studio: Kitchen        [Share] [Export] [Send to Canvas] |
+-----------+-------------------------------------------------+-----------------+
| Sidebar   |                                                 | Controls        |
| rooms in  |              Workspace (stage)                  | room, style,    |
| project,  |      image, mask overlay, compare divider       | preservation,   |
| versions  |                                                 | references,     |
| thumbnails|   [contextual toolbar floats near selection]    | palette, cost   |
|           |                                                 | [Generate]      |
+-----------+-------------------------------------------------+-----------------+
| History: version strip with kind and AI label   | Prompts | Assets | Export    |
+-------------------------------------------------------------------------------+
```

| Panel | Content | Exists | G-12 change |
|---|---|---|---|
| Workspace | Stage with zoom, pan, fit, compare | `DesignCanvas.tsx` | Add mask layer (brush, eraser, lasso, tap-select when segmentation is available), selection outline, undo and redo for mask strokes only |
| Sidebar | Rooms in this project and their versions | Partly (`VersionList.tsx` per project) | Rooms list from the spine project |
| Controls | Section 5 | `SettingsPanel.tsx` | References, palette, lighting, cost line |
| History | Version strip, restore, duplicate, delete, compare | `VersionList.tsx`, phone history screen | Show instruction summary and model per version |
| Prompts | Past instructions with re-use, turns (`workspace_turns`) | Table exists; chat flag not built | Read-only history first; chat only when `ai_workspace_chat` is built |
| Assets | Project assets that can be references: Collections saves, uploads, products | No | Reads `project_assets` (G-10) |
| Export | PNG with "Made with AI" mark (J-41), share link | `ExportDialog.tsx`, `ShareDialog.tsx` | Add "Add to project exports"; JPG; size options within provider output |
| Contextual toolbars | On a mask: Edit, Remove, Replace material, Clear. On a version: Keep, Compare, Make variations, Send to Canvas, Animate (G-18) | No | Build |

Tablet (768 to 1023 px): sidebar collapses to a drawer; controls become a right sheet. Phone: stage full width, controls in the existing `WorkspaceSheet`, history as a horizontal strip, contextual toolbar docked above the sheet; mask drawing uses one finger to paint and two fingers to pan and zoom (matches the board editor gesture rules in `apps/mobile/src/lib/editor/gestures.ts`).

## 9. What changes, in order (G-12)

1. Studio projects live inside spine projects (G-10); existing redesign projects are linked, not migrated destructively.
2. References panel and licence checks (`ai_workspace_references`).
3. Mask layer and masked edits on web, then phone (needs G-11 `room_edit` dispatch).
4. Version metadata in the history panel.
5. Send to Canvas and Animate actions (land when G-13 and G-18 ship; hidden until then).
6. Cost line before Generate (lands with G-24).
7. Phone parity for items 2 to 4.

Kept as they are: `workspace-model.ts` rules and its phone twin (shared case table), polling (one poller per open project), the guest preview, Wall Studio (becomes a Studio preset "Wall only" once mask edits exist; until then it stays as is).

## 10. States

| State | Where | Words |
|---|---|---|
| No photo yet | Stage | "Add a photo of your room to start." Action: Add photo, or Try a sample |
| Uploading and checking | Stage | Phases from `lib/upload.ts`: preparing, uploading, checking (J-12 scan) |
| Reading the room | Context panel | Real stage from `ai_runs.progress` |
| Generating | Stage | Stage text per concept ("Concept 2 of 3"); leaving is safe |
| Taking longer | Stage | "We'll tell you when it's ready." |
| Not set up yet | Result area | "AI designs aren't switched on for this test version yet. Your photo and choices are saved, and you can continue as soon as it's ready." |
| Limit reached | Generate bar | "You've used today's designs. More from {time}." |
| Refused | Result area | Existing refusals (people, document, not a room, unsafe, imitation) with "Try another photo" |
| Failed | Result area | "Your photo and settings are saved." Try again |

## 11. Acceptance (summary)

1. A saved collection design opens in Studio as a reference, with the licence checked.
2. A masked edit changes only the masked area (composite verified by a pixel test on a fixture) and creates a new version.
3. The original photo can always be restored and compared; no operation deletes it.
4. Every output carries "Made with AI" in the image, the alt text and the version list.
5. Sizes in Studio carry measurement labels; nothing shows an area while sizes are **No size yet**.
6. Without an image key, every generate and edit path answers "Not set up yet" and never a fake image (the `fake` adapter runs only in local and test).
