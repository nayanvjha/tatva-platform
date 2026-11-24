# Current feature inventory

Written 24 Nov 2026 for Track G (`docs/00_MASTER_PLAN.md`). Planning only: no code changed. Source: the five audits behind `EXISTING_SYSTEM_AUDIT.md` (this folder) at `main` `f8cf4ddf`, plus the HEAD spot-check at `2b77fd8a`.

## How to read the status column

| Status | Meaning in this file |
|---|---|
| Working | Code, a real back end and tests exist and nothing gates it. No feature here is phone-confirmed: no founder phone walk is recorded for any Part since 2 Nov 2026 (`TATVA-DOCS/31-STUDIO-EVIDENCE-AND-EXECUTION/06-EXECUTION-PLAN.md`, `TATVA-DOCS/30-DIAGNOSIS-AND-TRACKS/report/00-SUMMARY.md`), so the label is always "Working (code and tests), not phone-confirmed" or "not confirmed live" |
| Partially working | Built but behind a flag never confirmed live, or missing a key, a decision, a surface or a piece of the flow. Flags default on in local and staging and off in production (`packages/contracts/src/feature-flags.ts` `resolveFeatureFlags`) |
| Broken | Code exists but cannot work as configured |
| UI-only | Screens or controls without a live back end |
| Missing | No code |
| Technically outdated | Works on an old pattern or version that should be replaced |

Surfaces: W = public web host, C = staff console, P = phone app, A = API, K = worker. Tests were not run for this file; "tests" means test files exist.

## 1. Design Discovery

| Area | Feature | Surfaces | Status | Evidence | Gating flag or key | Notes |
|---|---|---|---|---|---|---|
| Ideas | Ideas feed, search, trending, related, recently viewed | P, A, K | Partially working | `apps/api/src/modules/ideas` (7 routes), `apps/mobile/src/components/ideas/IdeasFeed.tsx`, `ideas*.e2e.test.ts`, J-23 feed order | `features.canvas`, `inspiration_feed` | Feed order is a materialised view refreshed by J-23 |
| Ideas | Ideas pages on the web | W, A | Partially working | `apps/web/src/app/site/ideas/page.tsx`, `ideas/[id]/page.tsx`, `src/lib/web-ideas.ts` | `features.studio_web` via `GET /app/features` | No e2e; not linked from the homepage or shell |
| Ideas | Idea detail with who made it and related ideas | P, W, A | Partially working | `apps/mobile/src/components/ideas/IdeaScreen.tsx`, `apps/web/src/app/site/ideas/[id]/page.tsx` | as above | No spec block for finish or material (38 matrix row 39) |
| Design Studio | Studio feed, design detail, category, search, facets | P, A | Partially working | `apps/api/src/modules/studio` (18 routes), `apps/mobile/src/app/studio/*`, `studio*.e2e.test.ts` | `features.studio`, `studio_facets`; `GET /studio/status` | No web Studio pages |
| Design Studio | For You | P, A | Partially working | `features.studio_foryou`, `modules/community/README.md` | `studio_foryou`; D-VD-05 for personalisation | Personal data in the feed is a founder decision |
| Community | Community switch, hide a design or idea, interests | P, A | Partially working | `modules/community` (5 routes), `apps/mobile/src/components/community/InterestsScreen.tsx`, `community.e2e.test.ts` | `features.community` | |
| Curation | Staff Studio categories, designs and candidates | C, A | Working (code and tests), not confirmed live | `admin-content` (25 routes), `apps/web/src/app/console/(app)/studio/page.tsx`, `StudioDialogs.tsx` | staff role | |
| Licensed library | Sources, licences, assets, imports, expiry and review sweeps | C, A, K | Partially working | `modules/library` (19 routes), `content_licences` guard trigger, J-34, J-35, J-36, `library*.e2e.test.ts` | `features.licensed_content` (`testingDefault: false`) | J-36 has only a `FixtureProvider` and refuses production |
| Licensed library | Licence dry run against Pixabay and Openverse | script | Partially working | `scripts/content/licence-dry-run.mjs` | `PIXABAY_API_KEY`, `OPENVERSE_TOKEN` | Downloads nothing, writes CSV only |
| Takedowns | Removal requests, fingerprints, purge | C, A, K | Working (code and tests), not confirmed live | `removal_requests`, `removed_fingerprints`, `removal-purge`, `removal-sla-sweep`, console `/removal-requests` | staff role | |
| Visual taxonomy | Tags, synonyms, styles, file features, colour families | A, K | Working (code and tests), not confirmed live | migrations 0017, 0032; J-33, J-38 | `media.features.enabled` | |
| Collections | Named Livspace-style collections, 28 categories, style, colour and material collections, spec block, filters and sort on curated pages | none | Missing | No `collections` or `collection_items` table; the flag id `collections` exists but means Boards (`packages/contracts/src/feature-flags.ts` line 232) | D-G-02 | G-05 to G-09; flag id name clash to resolve in G-05 |
| Similar and photo search | Visual similarity, search by photo | none | Missing | No `pgvector`, no embeddings (`TATVA-DOCS/34-VISUAL-DISCOVERY/00-README.md`) | D-VD-01, D-VD-02 | G-07 ships facet-based similar; embeddings stay gated |
| Discovery front door | Homepage links to discovery | W | UI-only | `apps/web/src/app/site/page.tsx` (20 lines, one sentence), `PublicShell.tsx` | none | G-03, G-04 |

## 2. AI Interior Design Studio

| Area | Feature | Surfaces | Status | Evidence | Gating flag or key | Notes |
|---|---|---|---|---|---|---|
| AI hub | Design with AI hub | W, P, A | Partially working | `apps/web/src/components/ai-helpers/AiHub.tsx`, `apps/mobile/src/components/ai/AiHub.tsx` | `features.ai`, `WEB_MEMBER_SIGNIN` | Phone group registered only while `ai` is on |
| Room photos | Upload, photo sets, room reading | W, P, A, K | Partially working | `modules/ai/rooms.controller.ts`, `capabilities/room-analysis.ts`, `apps/mobile/src/lib/photo-intake.ts`, `ai-room-analysis.e2e.test.ts` | `room_upload`, `photo_analysis`; `ANTHROPIC_API_KEY` | Real with Claude on staging per doc (`36/30-AI-SWITCH-ON-STAGING.md`); not confirmed live |
| Brief | Design brief questions and document | W, P, A, K | Partially working | `capabilities/design-brief.ts`, `BriefForm.tsx`, `apps/mobile/src/app/ai/brief/*`, `ai-brief.e2e.test.ts` | `design_brief`; Anthropic key | |
| Moodboard | AI moodboard in words and colour values | W, P, A, K | Partially working | `capabilities/moodboard.ts`, `MoodboardView.tsx`, `ai-moodboard.e2e.test.ts` | `moodboard`; Anthropic key | No pictures; save as board exists |
| Redesign | Room redesign from a photo | P, A, K | Partially working | `modules/ai/redesign.controller.ts`, `apps/mobile/src/app/ai/redesign/[id].tsx`, `room-redesign*.e2e.test.ts` | `ai_redesign`; `GEMINI_API_KEY` or `OPENAI_API_KEY` (D-EC-03, not supplied) | 503 `AI_DISABLED` or "not set up" without an image key |
| Redesign | Product-aware redesign, products in a redesign | P, A, K | Partially working | `redesign-products.service.ts`, `room_redesign_products` (0062), `apps/mobile/src/app/ai/redesign/products/[id].tsx` | `product_matching`; image key | Web page and swap with re-render are 36/010 stage 2 |
| Versions | Versions, restore, duplicate, before and after | W, P, A | Partially working | `redesign-versions.controller.ts`, `apps/mobile/src/components/ai/RedesignVersions.tsx`, `BeforeAfter.tsx`, `VersionList.tsx` | `redesign_variations` | |
| Exports | PNG export with "Made with AI" mark | W, P, A, K | Partially working | J-41 `apps/worker/src/jobs/redesign-export.ts`, `redesign_exports` (0063) | `design_exports` | Results-screen download is 36/011a stage 2 |
| Sharing | Redesign share links and send to a professional | W, P, A | Partially working | `redesign-shares.controller.ts`, `apps/web/src/app/site/shared/room/[token]/page.tsx`, `sharing.e2e.test.ts` | `sharing` | No e2e for `/shared/room` |
| Workspace | AI Redesign workspace on the web (ARD 04A) | W, A | Partially working | `apps/web/src/components/ai-workspace/*`, `modules/workspace`, `workspace-web.e2e.test.ts`, 3 Playwright specs | `ai_workspace`, `WEB_MEMBER_SIGNIN`; image key | Canvas is an image viewer only |
| Workspace | AI Redesign workspace on the phone (ARD 04B) | P, A | Partially working | `apps/mobile/src/app/ai/workspace/*`, `WorkspaceScreens.tsx` | `ai_workspace`; image key | Newest code; no phone check recorded |
| Workspace | References, mask edits, chat, segmentation, scene | none | Missing | Flags `built: false`; tables in 0067 have no writers | `ai_workspace_references`, `_edits`, `_chat`, `_segmentation`, `_scene` | G-11, G-12 |
| Wall Studio | Wall photo, design words, results, compare | W, A, K | Partially working | `apps/web/src/components/wall-studio/*`, `wall-studio.test.tsx` | `WEB_MEMBER_SIGNIN`; image key | No e2e; real output needs a Gemini key (`TATVA-DOCS/35-WALL-STUDIO/04-BUILD-RECORD.md`) |
| AI history | My AI designs | P, A | Partially working | `apps/mobile/src/app/ai/history.tsx`, `ai/designs/[id].tsx` | `features.ai` | |
| Room designer assistant | Assistant chat over the room scene | P, A, K | Partially working | `modules/design/design-orchestrator.service.ts`, `assistant-turn.ts`, `apps/mobile/src/app/design/[id]/assistant.tsx` | `design_assistant`; Anthropic key | Closed tool list run by code |

## 3. Creative Canvas

| Area | Feature | Surfaces | Status | Evidence | Gating flag or key | Notes |
|---|---|---|---|---|---|---|
| Boards | Boards list, create, edit, detail, items | P, A | Partially working | `modules/boards` (27 routes), `apps/mobile/src/components/boards/*`, `boards.e2e.test.ts` | `features.boards` (flag id `collections`) | |
| Boards | Board share links and shared view | P, A | Partially working | `board_shares`, `apps/mobile/src/app/boards/shared/*` | `features.boards` | Board links on web are 36/018 stage 2 |
| Board canvas | A4 board editor: place, move, resize, crop, align, distribute, labels, undo, redo | P, A | Partially working | `apps/mobile/src/components/editor/*`, `src/lib/editor/reducer.ts`, `a4-editor-reducer.test.ts`, `board-canvas.e2e.test.ts` | `features.boards`, `features.canvas` | Fixed A4 page; no layers panel, shapes or drawing |
| Board canvas | Debounced save, conflict dialog, offline copy | P, A | Partially working | `src/lib/editor/save.ts`, `canvas-store.ts`, `a4-save-machine.test.ts` | as above | |
| Board export | Board PDF export and present mode | P, A, K | Partially working | J-25 `apps/worker/src/jobs/board-export.ts`, `PresentScreen.tsx`, `board-exports.e2e.test.ts` | `features.board_export` | |
| Board canvas on web | Web board editor | none | Missing | 38 matrix row 46; no web route | none | G-13 |
| Infinite canvas | Infinite zoomable multi-artboard canvas, layers, shapes, text, frames | none | Missing | No code (`TATVA-DOCS/37-AI-ENGINE-AND-CANVAS/04-*` plan only) | D-G-05 | G-13 to G-15 |
| Canvas comments | Comments and versions on a canvas | none | Missing | No table | none | G-15; plan threads exist for plans only |
| Collaboration | Presence, cursors, concurrent editing | none | Missing | No realtime (section Platform) | D-G-06 | G-16 |

## 4. AI Image Generation

| Area | Feature | Surfaces | Status | Evidence | Gating flag or key | Notes |
|---|---|---|---|---|---|---|
| Image to image | Room redesign generation through Gemini or OpenAI | K | Partially working | `packages/ai/src/gemini.ts`, `openai-image.ts`, J-30 `apps/worker/src/ai/run.ts` | `GEMINI_API_KEY`, `OPENAI_API_KEY` | Never run against a live key (`gemini.ts` line 30, `openai-image.ts` line 29) |
| Plan render | Picture of a plan | K | Partially working | `plan_render` in J-30 `OPERATION` | image key | |
| Text to image | Generate from words only | none | Missing | `ImageEditRequest` requires a base image (`packages/contracts/src/ai.ts`) | image key | G-11 |
| Variations | Several concepts per run (1 to 4) | K | Partially working | `ImageEditRequest` concepts, `ai_run_outputs.variant_index` | image key | |
| Provenance | Run record: provider, model, prompt version, input hash, seed, cost, data left India | A, K | Working (code and tests), not confirmed live | `ai_runs`, `ai_run_outputs`, `ai_run_events` (0020, 0067) | none | Cost is an estimate (TD in `TECHNICAL_DEBT.md`) |
| Labelling | Burned-in "Made with AI" chip and XMP manifest | K | Working (code and tests), not confirmed live | `apps/worker/src/media/ai-tag.ts`, `ai-output.ts` | none | |
| Spend control | Per-member quota, monthly envelope, reservation, reaper | A, K | Working (code and tests), not confirmed live | `gateway.service.ts` `reserve()`, seed 052, J-32, J-42 | `ai.limits`, `ai.envelope_paise_month` | Internal caps, not member credits |
| Staff AI view | AI run list and AI settings | C, A | Working (code and tests), read only on console | `apps/web/src/app/console/(app)/ai/runs/page.tsx`, `modules/ai/admin-ai.controller.ts` | ops role | Settings changes through API or CLI, no console editor |
| Tag suggestions | Vision tags for uploaded images | K | Partially working | `apps/worker/src/ai/tag-suggest.ts` | `ai.tagging.enabled`; Anthropic key | |

## 5. AI Image Editing

| Area | Feature | Surfaces | Status | Evidence | Gating flag or key | Notes |
|---|---|---|---|---|---|---|
| Mask edit | Inpaint a selected area (`room_edit`) | none | Missing | J-30 `OPERATION` omits `room_edit` (`run.ts` line 50); no mask conversion; `workspace_edits.mask_file_id` unused | `ai_workspace_edits` (`built: false`) | Port supports masks; G-11 |
| Segmentation | Select objects by point or box (`room_segment`) | K | Broken | `packages/ai/src/fal.ts` has `trains_on_inputs: true`, so `registry.ts` refuses it for every member photo; no J-30 dispatch | `FAL_KEY` | Needs a non-training provider; G-11 |
| Outpaint | Extend an image | none | Missing | grep finds no code | none | G-11 |
| Upscale | Super resolution | none | Missing | grep finds no code; long edge capped 2048 (Gemini) and 1536 (OpenAI) | none | G-11 |
| Background and object removal | Remove a piece and redraw | none | Missing | 38 Report 4 | none | G-11 |
| Composite | Keep the outside of the mask untouched | none | Missing | Referenced in `apps/worker/src/ai/fit-request.ts` line 14, not implemented | none | G-11 |
| Crop | Portfolio crop render | P, A, K | Working (code and tests), not phone-confirmed | `crop-render` job, `apps/mobile/src/components/pro/CropSheet.tsx` | none | Not an AI edit |

## 6. Animation Generation

| Area | Feature | Surfaces | Status | Evidence | Gating flag or key | Notes |
|---|---|---|---|---|---|---|
| Before and after | Interactive compare slider | W, P | Partially working | `apps/web/src/components/wall-studio/CompareSlider.tsx`, `apps/mobile/src/components/ai/BeforeAfter.tsx` | redesign flags | Interactive only, not a rendered clip |
| Conventional animation | Pan, zoom, before and after, day to night clips | none | Missing | No code | none | G-19 |
| Motion assets | Any animated export (GIF, MP4) | none | Missing | `sniffImage` images only; no encoder | none | G-19 |

## 7. Video Generation

| Area | Feature | Surfaces | Status | Evidence | Gating flag or key | Notes |
|---|---|---|---|---|---|---|
| Image to video | AI video from a design image | none | Missing | No `video`, `mp4`, `webm` in worker, ai, storage or contracts | D-G-07 | G-18 |
| Video storage | File purpose, sniff, variants, player | none | Missing | `packages/storage/src/derivatives.ts` images only | none | G-18 |
| Video jobs | Queue, progress, cancel | none | Missing | Five queues, none for video | none | G-18 |

## 8. Floor Plan Studio

| Area | Feature | Surfaces | Status | Evidence | Gating flag or key | Notes |
|---|---|---|---|---|---|---|
| Editor | 2D plan editor (Advanced), walls, openings, rooms, columns, levels, annotations, site | W | Partially working | `apps/web/src/components/plan-studio/Editor.tsx`, `Canvas2D.tsx`, 45 Playwright specs | `PLAN_STUDIO` (`plan_generation`) | Browser-only editing; off in production |
| Editor | Simple mode and conversation flow | W | Partially working | `SimpleWorkspace.tsx`, `conversation/*`, beginner e2e projects | `PLAN_STUDIO_SIMPLE` | |
| Editor | Undo and redo | W | Partially working | `undoDesign`, `redoDesign` in `Editor.tsx` lines 58 and 60, `UndoToast.tsx` | `PLAN_STUDIO` | |
| Storage | IndexedDB projects, named versions (20), upload kept locally | W | Partially working | `project-db.ts`, `save-queue.ts`, `upload.ts` | `PLAN_STUDIO` | localStorage copy kept one release (D-BF-0802) |
| Account | Save to account, projects, sessions | W, A | Partially working | `account/outbox.ts`, `move-to-account.ts`, `plan-account-save.spec.ts` | `WEB_MEMBER_SIGNIN` | |
| Generation | Brief wizard and generate from requirements (browser engine) | W | Partially working | `BriefWizard.tsx`, `generateFromRequirements` in `@tatva/design` | `PLAN_STUDIO` | |
| Generation | Generator v2 | W, A | Partially working | `engine-default.ts`, `plan-engine-default.ts` | `features.plan_generator_v2`, `PLAN_GENERATOR_V2` | |
| AI | Plan brief read, interpret, generate, assistant, explain | W, A, K | Partially working | `modules/plans/plan-ai.service.ts`, `plan-interpret.service.ts`, `model-path.tsx` | `plan_ai`; Anthropic key; `PLAN_STUDIO_MODEL_PATH` | |
| Input | Plan image or PDF underlay | W | Partially working | `upload.ts` (pdfjs first page) | `PLAN_STUDIO` | Never sent to a server; no recognition of walls; G-21 |
| Input | PDF, photo, sketch, DXF to editable plan with confidence | none | Missing | DXF import planned only (AE-09) | AI key | G-21 |
| Options | Options, compare, regenerate, cannot-fit card | W | Partially working | `options/OptionCards.tsx`, `CompareView.tsx` | `PLAN_STUDIO` | |
| Exports | SVG, PNG, DXF per floor, JSON, print, architect pack ZIP | W | Partially working | `ExportDialog.tsx`, `@tatva/design` `export-dxf.ts`, `pack/build-pack.ts` | `PLAN_STUDIO` | |
| Exports | Server drawing sheets PDF | W, A, K | Partially working | J-39 `apps/worker/src/jobs/plan-sheets.ts`, `DrawingSheetsCard.tsx` | `features.plan_sheets` | |
| Exports | IFC4, BOQ spreadsheet | none | Missing | IFC "not built (DS-065 study, SD-24)" | D-G-08 | G-23 |
| Vastu | Vastu engine v1 and v2, zones, settings | W, C | Partially working | `vastu-engine.ts`, `plan-vastu.spec.ts`, console `/vastu` read only | `PLAN_VASTU_ENGINE`, `vastu` | Furniture rules `not_modelled_yet` |
| BOQ | Quantities by room and trade, print | W | Partially working | `BoqView.tsx`, `EstimateView.tsx`, `boq-print.ts` | `cost_estimation` | Quantities only, no member prices (D-EC-0601) |
| Estimates | Estimate bands, rate cards, vendor quotes | W, C, A | Partially working | `modules/plan-estimates` (13 routes), console `/studio/rate-cards`, `plan-quotes.e2e.test.ts` | `plan_estimates_display`, rate source D-DS-071 | Rate cards must be published by a second staff member |
| Collaboration | Plan shares, members, threads and comments, send to a conversation | W, A | Partially working | `plans-sharing.e2e.test.ts`, `plan-comments.e2e.test.ts`, `plans-send.e2e.test.ts` | `WEB_MEMBER_SIGNIN` | Asynchronous only |
| Review | Professional plan review, approval | W, A | Partially working | `modules/plan-reviews` (14 routes), `review/*` | `plan_review`; counsel wording | Off "until counsel reads the wording" (`modules/settings/keys.ts`) |
| Site visits | Measured site visit, execution approval | W, P, A | Partially working | `modules/site-visits` (13 routes), `apps/mobile/src/app/plans/visit/[visitId].tsx` | `plan_site_visit`, `plan_execution_approval`; counsel | 38 notes the visit screen sits behind the wrong switch (not verified) |
| Spatial intelligence | Index, findings, recommendations, simulation, report, capture, snapshot export, calibration | W, C, P, A, K | Partially working | `Spatial*.tsx`, `spatial-index.ts`, `j39-spatial-snapshot`, console `/spatial`, migrations 0068 to 0070 | `spatial_*` (seven), `SPATIAL_*` env | No `spatial*.e2e.test.ts`; `spatial_ai` not built |
| Spatial explain | Model rewords an engine explanation | W, A, K | Partially working | `modules/plans/spatial-explain.service.ts`, seed 061 (at HEAD) | switch seeded off; Anthropic key | Newest code |
| Room links | Plan room to room design link, push changes with preview | W, P, A | Partially working | `plan_room_links` (0052), 36/012 stages 1 and 2 | `editor_2d` | Furniture mapping later (D-EC-1210) |
| Phone viewer | Plans list, 2D and iso plan, rooms, checks, estimate, conversation sheet, Spatial panel | P, A | Partially working | `apps/mobile/src/components/plans/*`, `src/lib/plans.ts` | `plan_app_viewer` | Read-only by design; `PlanTooNewError` for newer scenes |

## 9. 3D Visualisation

| Area | Feature | Surfaces | Status | Evidence | Gating flag or key | Notes |
|---|---|---|---|---|---|---|
| Web 3D | Whole-house 3D view, presets, light moods, isometric fallback | W | Partially working | `apps/web/src/components/plan-studio/View3D.tsx` (three 0.187), `plan-3d.spec.ts` | `PLAN_STUDIO` | Interactive orbit and walk; falls back to iso when the first frame is slow |
| Web 3D | glTF export | W | Partially working | `packages/design/src/export-gltf.ts` | `PLAN_STUDIO` | |
| Phone | Iso views for plans and room designs | P | Partially working | `PlanIso.tsx`, `IsoView.tsx` on `react-native-svg` | `plan_app_viewer`, `design_canvas` | Drawings, not 3D |
| Phone 3D | Real 3D on the phone | none | Missing | No `expo-gl` or three on phone | F-7 | G-22 |
| 3D editor | Edit in 3D | none | Missing | `editor_3d` `built: false` | none | G-22 |
| Rendered walkthrough | Camera path rendered to video | none | Missing | No code | F-8 for Blender | G-20 |
| Photoreal render | Blender or scene-guided render | none | Missing | AE-12 gated | F-8 | |
| Product 3D models | 3D slots on catalogue products | C | UI-only | console product page shows 3D slots (`studio/catalogue/products/[id]`) | none | No model files or viewer (36/013 stage 2) |

## 10. Furniture and Material Library

| Area | Feature | Surfaces | Status | Evidence | Gating flag or key | Notes |
|---|---|---|---|---|---|---|
| Catalogue | Browse, category, product page, similar and goes-with rails | W, P, A | Partially working | `modules/catalogue` (7 public routes), `apps/web/src/app/site/products/*`, `apps/mobile/src/app/products/*`, `catalogue*.e2e.test.ts` | `catalogue`, `features.plan_catalogue` | "0 products listed on staging" (`36/29-PROMPT-022-RELEASE.md`); no prices by D-EC-0601 |
| Catalogue | Text search | W, P, A | Partially working | `apps/web/src/app/site/products/search/page.tsx`, migration 0061 | `product_search` | Photo search not set up |
| Catalogue admin | Makers, products, variants, prices, availability, finishes, rights, merge | C, A | Working (code and tests), not confirmed live | `admin/studio/catalogue` controllers, 10 console pages, `catalogue-screens.test.tsx` | staff role | |
| Ingestion | CSV import, supplier sheet or feed ingestion, held-sheet sweep | C, A, K | Partially working | J-40 `apps/worker/src/catalogue/ingest.ts`, `IngestForm.tsx` | D-EC-05 written permission | Real imports wait on a supplier's permission |
| Suppliers | Supplier portal: products, imports, enquiries, profile, team | W, A | Partially working | `apps/web/src/app/site/supplier/*`, `modules/supplier` (26 routes), `supplier-portal.e2e.test.ts` | `WEB_MEMBER_SIGNIN`, `supplier_onboarding` | No web e2e |
| Suppliers | Public supplier page | W, A | Partially working | `apps/web/src/app/site/suppliers/[slug]/page.tsx` | API | No e2e |
| Enquiries | Ask the supplier, enquiry threads | W, P, A | Partially working | `catalogue_supplier_enquiries`, `apps/mobile/src/app/products/enquiries/*` | `WEB_MEMBER_SIGNIN`, `catalogue` | |
| Plan furniture | Furniture picker and panels in Plan Studio | W | Partially working | `FurniturePicker.tsx`, `FurniturePanels.tsx` | `PLAN_STUDIO_FURNITURE`, `furniture_placement` | Not bound to catalogue products |
| Materials | Room designer finishes, demo materials | P | Partially working | `apps/mobile/src/components/design/RoomFinishes.tsx`, `DEMO_MATERIALS` in `@tatva/design` | `design_canvas`, `material_editing` | Demo set, not a library |
| Prices and cart | Prices to homeowners, cart, checkout | none | Missing | D-EC-0601, D-EC-12 | founder decisions | Outside Track G (38 Phases 4 to 10) |

## 11. Professional Workspace

| Area | Feature | Surfaces | Status | Evidence | Gating flag or key | Notes |
|---|---|---|---|---|---|---|
| Onboarding | Professional onboarding P-01 to P-07 | P, A | Working (code and tests), not phone-confirmed | `apps/mobile/src/app/onboarding/pro/*`, `pro-onboarding.test.tsx`, `professionals.e2e.test.ts` | none | |
| Profile | Profile edit with GSTIN validation | P, A | Working (code and tests), not phone-confirmed | `apps/mobile/src/app/pro/profile.tsx` | none | |
| Portfolio | Portfolio projects, images, tags, stages, moderation | P, A, K | Working (code and tests), not phone-confirmed | `modules/portfolio` (11 routes), `apps/mobile/src/app/pro/portfolio/[projectId].tsx` (1,629 lines) | `features.portfolio.pairing` for pairs | |
| Verification | Documents, submission, staff decisions, COA check, SLA | P, C, A, K | Working (code and tests), not phone-confirmed | `modules/verification`, `admin-verification`, `CaseWorkspace.tsx`, J-08 | staff role | |
| Public profile | Profile and project pages with SEO | W, P, A | Partially working | `apps/web/src/app/site/professionals/*`, `e2e/public-profile.spec.ts`, `web-vitals.spec.ts` | `PUBLIC_INDEXING` off | Not indexed yet |
| Find a professional | Discover with area and trade search, offline cache | P, A | Working (code and tests), not phone-confirmed | `apps/mobile/src/app/(tabs)/index.tsx`, `src/lib/discovery.ts`, `discovery*.e2e.test.ts` | none | No web directory page |
| Messaging | Enquiries, threads, decline, tools menu | P, A | Working (code and tests), not phone-confirmed | `modules/conversations`, `apps/mobile/src/components/messaging/*` | none | 10 s polling |
| Pro tools | AI drafts: brief, BOQ draft, client update; documents | P, A, K | Partially working | `modules/pro-tools`, `apps/mobile/src/app/pro-tools/*`, `pro-tools.e2e.test.ts` | `pro_brief`, `boq_draft`, `client_update`; Anthropic key | |
| Pro home | Professional home tiles and continue list | P, A | Working (code and tests), not phone-confirmed | `apps/mobile/src/components/home/ProfessionalHome.tsx` | none | |
| Plan review | Reviewing professional workspace | W, A | Partially working | `apps/web/src/app/site/studio/plan/review/*` | `plan_review`, `PLAN_STUDIO_SIMPLE`, sign-in | |
| Leads | Website lead form | W, A | Working (code and tests), not confirmed live | `modules/leads`, `leads-sitemap.e2e.test.ts` | `WEBSITE_ORIGINS` CORS | Form lives on the separate website |

## 12. Project Management

| Area | Feature | Surfaces | Status | Evidence | Gating flag or key | Notes |
|---|---|---|---|---|---|---|
| Project record | Project from a conversation, estimates, changes, editor, events | P, C, A | Partially working | `modules/project-record` (18 routes), `apps/mobile/src/app/record/*`, `project-record*.e2e.test.ts` | `features.project_record`, `project_management` | PR-2 and PR-3 not built |
| Home projects | Containers, steps, people and roles | W, P, A | Partially working | `modules/home-projects` (13 routes), `HomeProjectScreen.tsx`, `/studio/plan/projects` | sign-in | |
| Continue | Continue where you left off | P, A | Working (code and tests), not phone-confirmed | `modules/home` (`home/continue`) | none | |
| Project spine | One project with every asset and provenance | none | Missing | Three project concepts (`EXISTING_SYSTEM_AUDIT.md` section 5.2) | D-G-04 | G-10 |
| Milestones, bookings, payments | Milestones, site progress, tickets, bookings, invoices | none | Missing | 38 Report 4 | MVP-D-002 | Outside Track G |

## 13. Platform

| Area | Feature | Surfaces | Status | Evidence | Gating flag or key | Notes |
|---|---|---|---|---|---|---|
| Auth | Phone OTP sign-in, sessions, logout, logout-all | P, A | Working (code and tests), not phone-confirmed | `modules/auth`, `apps/mobile/src/app/sign-in/*`, `auth.e2e.test.ts` | `SMS_PROVIDER`, `MSG91_*` | SMS disabled on staging, test numbers only (D-RW-08); MVP-D-018 DLT open |
| Auth | Web member sign-in (cookie, CSRF) | W, A | Partially working | `web-auth.controller.ts`, `web-session.e2e.test.ts`, `apps/web/src/app/site/sign-in/page.tsx` | `features.web_member_signin`, `WEB_MEMBER_SIGNIN` (`testingDefault: false`) | On staging since 20 Nov 2026 per D-EC-07 |
| Auth | Staff password plus TOTP, RBAC | C, A | Working (code and tests), not confirmed live | `modules/staff`, `staff.e2e.test.ts`, `admin-rbac-matrix.e2e.test.ts` | staff accounts by CLI | |
| Consent | Consent capture, notices, withdrawal | P, A | Working (code and tests), not phone-confirmed | `modules/me`, `apps/mobile/src/app/onboarding/consent.tsx`, `consent.e2e.test.ts` | counsel text | Legal pages carry a Draft banner |
| Deletion | Account deletion with OTP and grace, data requests | P, A, K | Working (code and tests), not phone-confirmed | `modules/deletion`, J-10, `deletion.e2e.test.ts` | none | |
| Account | Phone account hub, details, privacy, blocked, help | P, A | Working (code and tests), not phone-confirmed | `apps/mobile/src/app/(tabs)/account.tsx`, `account/*` | `EXPO_PUBLIC_SUPPORT_EMAIL`, `EXPO_PUBLIC_SITE_URL` | Support email placeholder when unset |
| Account | Web member account (profile, saved, notifications) | none | Missing | Only `/studio/plan/account` sessions page | none | G-03, G-04 |
| Notifications | In-app notifications, preferences, badges | P, A | Working (code and tests), not phone-confirmed | `modules/notifications`, `NotificationCentre.tsx`, `notifications-*.e2e.test.ts` | none | |
| Push | Expo push with retries, receipts, sweep | P, A, K | Partially working | `apps/worker/src/jobs/push.ts`, `apps/mobile/src/lib/push.ts` | `PUSH_PROVIDER` (default disabled), `EXPO_ACCESS_TOKEN`, `GOOGLE_SERVICES_JSON` | Android FCM file not committed |
| Email and WhatsApp | Notices by email or WhatsApp | none | Missing | 38 item 33 | accounts | Outside Track G |
| Sharing | Signed-out share links for plans, rooms, boards | W, P, A | Partially working | `plan_shares`, `redesign_shares`, `board_shares`, `/studio/plan/shared/[token]`, `/shared/room/[token]` | `sharing` | 38 reports possible lower-casing break; proxy keeps token case; not verified; G-03 |
| Safety | Report, block, moderation, staff reports | P, C, A | Working (code and tests), not phone-confirmed | `modules/safety`, `admin-ops`, `ReportCase.tsx`, `reports.e2e.test.ts` | none | |
| Files | Presigned upload, complete, status, processing, variants | W, P, A, K | Working (code and tests), not phone-confirmed | `modules/files`, J-12, `files.e2e.test.ts`, `packages/storage/src/*.test.ts` | S3 variables | No antivirus by design |
| Image delivery | Public image bytes, signed private links, web proxy | W, P, A | Working (code and tests), not confirmed live | `public-reads.controller.ts`, `apps/web/src/app/site/images/*` | `media.public_delivery.mode` | No CDN (D-VD-07) |
| Web images | Optimised images on the web | W | Technically outdated | 33 plain `<img>`, 0 `next/image` | none | G-03 |
| Phone images | Image cache and blur-up | P | Technically outdated | RN `Image` only, no `expo-image`; `PrivateImage.tsx` refetches per mount | none | G-08 or G-17 (inference) |
| Moderation | Staff image review, duplicates; Rekognition | C, A, K | Partially working | console `/images`, `apps/worker/src/media/moderation.ts` | `MODERATION_PROVIDER` | Rekognition has no credential variables (Broken if selected) |
| Feature flags | Registry, `GET /app/features`, staff status page | P, W, C, A | Working (code and tests), read only on console | `packages/contracts/src/feature-flags.ts`, `feature-flags.e2e.test.ts`, console `/features` | settings rows | Changes are CLI only; G-25 |
| Admin | Today, people, records, reports, verifications, images, ideas, removal | C, A | Working (code and tests), not confirmed live | `apps/web/src/app/console/(app)/*`, 13 console unit tests, console e2e specs | staff roles | |
| Admin | Audit, data requests, staff, settings screens | none | Missing (CLI only) | `(app)/[...section]/page.tsx` comment | none | G-25 |
| Admin | Queue and job monitoring | none | Missing | No `bull-board`, no job count endpoint | none | G-25, G-26 |
| Admin | Homepage and collections curation, user and provider management | none | Missing | No pages | none | G-06, G-25 |
| Analytics | First-party events, screen views, retention | P, A, K | Working (code and tests), not phone-confirmed | `apps/mobile/src/lib/analytics.ts`, `modules/events`, `analytics-retention` | none | No staff analytics page |
| Payments | Payments, subscriptions, top-ups | none | Missing | grep finds no provider code; no tables | MVP-D-002 | G-24 payment part gated |
| Credits | Member AI credits and plans | none | Missing | Only internal caps | D-G-10 | G-24 |
| Realtime | Live updates, presence | none | Missing (polling by design) | No WebSocket or SSE in any app | D-G-06 | G-16 |
| Website | Marketing site in the platform | W | UI-only | `apps/web/src/app/site/page.tsx`; marketing site lives in `tatva-website` (Vite, Vercel) | D-G-01 | G-04 |
| SEO | Sitemaps, robots, metadata, JSON-LD | W, A, K | Partially working | `src/lib/sitemap.ts`, `robots.ts`, `seo.ts`, `sitemap-refresh` job | `PUBLIC_INDEXING` | robots names routes that do not exist |
| Help | Static help on AI and labels | W, P | Working (code and tests), not phone-confirmed | `apps/web/src/app/site/help/page.tsx`, `apps/mobile/src/app/account/help.tsx` | none | |
| Web errors | Error pages and reporting | W, C | Partially working | 2 `error.tsx` only, no root or console boundary, no Sentry on web | none | G-03 |
| Phone errors | Crash screen, Sentry | P | Partially working | `src/app/_layout.tsx` `ErrorBoundary`, Sentry when DSN set | `EXPO_PUBLIC_SENTRY_DSN`, `SENTRY_ORG`, `SENTRY_PROJECT` | |
| Offline | Offline banner, write gating, read cache | P | Partially working | `src/lib/connection.ts`, `offline-cache.ts` | none | No write queue (MVP-D-053) |
| OTA updates | EAS Update | P | Partially working | `expo-updates` installed; no in-app check | `EAS_PROJECT_ID` | |
| App links | Universal links and Android app links | none | Missing | No `associatedDomains`; templates BLOCKED | Apple membership and domain | |
| Dark mode | Dark theme | none | Missing | `tatva-tokens.css` line 8, `userInterfaceStyle: 'light'` | D-G-09 | G-01 adds tokens, ships off |
| Devanagari | Hindi text fonts in apps | none | Missing | No Devanagari `@font-face` in apps; PDFs only | none | G-01 (inference) |
| Maintenance | Maintenance mode and force update | P, A | Working (code and tests), not phone-confirmed | `maintenance.guard.ts`, `apps/mobile/src/lib/version.ts` | `settings.maintenance.enabled` | iOS store link needs `EXPO_PUBLIC_IOS_APP_STORE_ID` |
| Rate limits, audit, idempotency | Platform controls | A | Working (code and tests), not confirmed live | `rate-limit-coverage.test.ts`, `admin-audit-coverage.e2e.test.ts` | Valkey | Rate limits fail open when Valkey is down (except OTP) |
| Deploy | Staging on Railway; production | A, K, W | Partially working | `docs/deploy.md`, D-RW-14 | founder go-ahead | Production has no services |
| Observability | Metrics, queue visibility, worker health | none | Missing | grep finds no metrics or worker health check | none | G-26 |
