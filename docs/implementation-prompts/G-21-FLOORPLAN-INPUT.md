# G-21: Floor-plan input from PDF, image, sketch and DXF, with confidence and correction

| Field | Value |
|---|---|
| Track / branch | G / `track-g/g-21-floorplan-input` |
| Worktree | `/Volumes/Crucial/Tatva/.wt-g-21` |
| Depends on | G-10 (project spine; uploaded drawings become project assets) |
| Gate | AI reading suggestions need the Anthropic key (present on staging, expires 20 Dec 2026) and the existing AI consent; every deterministic path is ungated. DWG needs a conversion vendor (D-AE-07): not built |
| Numbers | Reserve at build time from `TATVA-DOCS/30-DIAGNOSIS-AND-TRACKS/RESERVATIONS.md`: expect two migrations (`file_purpose` gains `plan_source` in its own file; `home_plans.source_file_id`, plan import rows, purpose-aware DXF cap if G-18 did not generalise it), one seed (settings, flags, a `plan_read/p1` prompt row), contracts minor bump |
| Flags | `features.plan_input` (upload, read, confidence, correction) and `features.plan_input_ai` (AI suggestions); both seeded off, on for local and staging only. Plan Studio also reads env flags in `apps/web/src/lib/web-features.ts`; follow that pattern |
| Docs to read | `docs/12_FLOORPLAN_3D.md` sections 1 to 4, 8; `docs/database/DATA_MODEL.md` sections 8, 11, 12; `docs/api/API_PLAN.md` section 7; `docs/ai-engine/PROVIDERS_AND_CAPABILITIES.md` (plan reading row); `docs/testing/TEST_STRATEGY.md` section 3 (G-21 row); TD-27; `/Volumes/Crucial/Tatva/TATVA-DOCS/37-AI-ENGINE-AND-CANVAS/15-IMPLEMENTATION-PROMPTS/AE-09-DXF-ROUNDTRIP-AND-UNDERLAY.md` (DXF round trip ideas, folded in here) |

## 1. Objective
A homeowner or professional uploads a plan as a PDF, JPG, PNG, a photo of a hand sketch, or a DXF file, and gets an editable Plan Studio plan in which every wall, opening and room shows how sure the reading is (high, check, low). They correct what is wrong, then pass the existing SI-003 confirm gate (scale, boundaries, room types, entrance, north). No measurement, BOQ, Vastu or spatial score shows until the plan is confirmed. The result saves as a normal plan version marked "from upload".

## 2. Inspect first
- Browser upload and underlay: `apps/web/src/components/plan-studio/upload.ts` (PNG, JPEG, PDF page 1 via `pdfjs-dist`, nothing sent to a server today).
- Wall finder: `packages/design/src/plan/detect.ts` (horizontal and vertical walls, confidence per wall, provenance `extracted`).
- Capture and confirm (SI-003): `packages/design/src/capture/scale.ts`, `capture/confirm.ts`; web `apps/web/src/components/plan-studio/SpatialCaptureConfirm.tsx`, `spatial-capture.ts`, `spatial-capture-client.ts`; table `spatial_captures` (`packages/db/migrations/0069_spatial_captures.sql`); routes `GET|PUT /plans/:id/spatial-capture` in `apps/api/src/modules/plans/plans.controller.ts`; calibration `GET|PUT /admin/spatial/calibration` (`apps/api/src/modules/admin-ops/spatial-calibration-admin.service.ts`).
- PDF text hints: `apps/web/src/components/plan-studio/pack/pdf-text.ts`.
- DXF: `packages/design/src/dxf/` (`writer.ts`, `layers.ts` with the DS-062 layer standard, `furniture.ts`, fixtures), `packages/design/src/export-dxf.ts`, `packages/design/src/plan/dxf.ts`. There is no reader yet.
- Plan model: `packages/contracts/src/plan.ts` (`PlanScene`, schema `plan-2`, around line 404); `docs/adr/0009-plan-scene-is-the-home-record.md`; commands `packages/design/src/plan/commands.ts`.
- File processing: `apps/worker/src/media/process-file.ts` (PDF refused at J-12 today), `packages/storage/src/sniff.ts`.
- AI vision: `analyseImage` on the Anthropic adapter (`packages/ai/src/anthropic.ts`), gateway consent checks.
- Record: how confidence is represented today, which `PlanScene` fields can take optional `confidence` and `provenance`, and whether any addition would force `plan-3`.

## 3. Dependencies and gates
- Stop if G-10 is not DONE.
- AI suggestions: build behind `features.plan_input_ai`; without the key or with the capability off, the reading is deterministic only and says so ("Read without AI").
- DWG: show "DWG: not available yet. Save as DXF or PDF from your drawing program." No vendor call; list as skipped (D-AE-07).
- If an addition to `PlanScene` cannot be optional, stop (section 13).

## 4. Tasks
1. **Contracts.** Optional `confidence` (0 to 1) and `provenance` (`extracted`, `ai_suggested`, `import`, `user`) on walls, openings, rooms and labels in `PlanScene`; keep `plan-2` if all are optional. Import contracts per `docs/api/API_PLAN.md` section 7.
2. **PDF.** Page picker for multi-page files; a vector path that reads line operators from the chosen page with `pdfjs-dist` (`getOperatorList`) into segments, with scale from the person's reference line; raster fallback through the wall finder. Text on the page is used only as hints for room names, never as dimensions.
3. **Images and sketches.** Greyscale copy into the wall finder; a sketch mode with a lower thickness threshold and angle snapping; low confidence expected and shown.
4. **DXF reader** `packages/design/src/dxf/read.ts` (TypeScript, browser-safe): LINE, LWPOLYLINE, POLYLINE, ARC, INSERT (with block expansion), TEXT, MTEXT, DIMENSION; units from `$INSUNITS`; layer names matched to DS-062 first, then common names; walls inferred from parallel line pairs; openings from blocks on door and window layers. Exact scale when units are set; otherwise the person sets scale.
5. **Confidence bands.** Map 0 to 1 to three bands with cut-offs in settings, calibrated through the existing spatial calibration page; show band by colour, icon and word, never a raw number.
6. **Correction step.** Reuse the SI-003 capture session and confirm gate as the correction flow: list elements in "check" and "low" first; any edit sets provenance `user` and confidence 1; "Mark as correct" sets `user` without moving it.
7. **AI suggestions (gated).** Capability `plan_read` (new `ai_capability` value in its own migration) calls `analyseImage` with the rendered page; output is structured JSON of room names, room types, door and window positions; merged as `ai_suggested`; never sets a dimension or scale. Prompt row `plan_read/p1`, fake fixture for local and test.
8. **Server storage (account save).** New purpose `plan_source` for the original drawing: PDF accepted only for this purpose with its own sniff (`%PDF-` header) and size cap; DXF text sniff (`0\nSECTION`); the worker rasterises page 1 to a thumbnail with page count and pixel caps (TD-27) and never runs scripts or forms. `home_plans.source_file_id` links it.
9. **Import rows and routes.** `POST /plans/imports`, `GET /plans/imports/:id`, `POST /plans/imports/:id/accept` as in the API plan; the accepted scene becomes a `home_plan_versions` row with note "from upload" and the capture state in `spatial_captures`.
10. **Precision label** on every uploaded plan: "Read from your drawing. Check every wall against the real home." plus the sentence in `docs/12_FLOORPLAN_3D.md` section 1.
11. **Project asset.** The upload and the resulting plan are registered in `project_assets` with provenance.
12. **Events** `plan_input_started`, `plan_input_confirmed` with the input kind.

Files likely touched (confirm in section 2; names are proposals):
- `packages/contracts/src/plan.ts` (optional fields), new `plan-import.ts`, `errors.ts`, `events.ts`.
- `packages/design/src/dxf/read.ts` and fixtures; `packages/design/src/plan/detect.ts` (sketch mode); `packages/design/src/capture/` (bands).
- `apps/web/src/components/plan-studio/input/` (`StartFromDrawing.tsx`, `PdfPagePicker.tsx`, `PdfVectorReader.ts`, `ReviewBands.tsx`), wiring in `upload.ts`.
- `packages/storage/src/sniff.ts` (PDF and DXF for `plan_source` only).
- `apps/worker/src/media/plan-source.ts` (thumbnail with caps).
- `apps/api/src/modules/plans/plan-imports.controller.ts`, `plan-imports.service.ts`.
- Migrations and seed; `schema.ts` mirror; `apps/worker/src/jobs/deletion.ts`.

Settings: `plans.input.band_high`, `plans.input.band_low` (cut-offs, calibrated, not assumed), `plans.input.max_pdf_pages`, `plans.input.max_dxf_bytes`, `plans.input.max_dxf_entities`.

## 5. Front end
- Plan Studio "Start from a drawing": choose file; type detected; PDF page picker; set scale by drawing a line over a known length (existing capture step); reading progress.
- Review screen: plan with band colours and icons; a side list "Check these" ordered low first; tap an element to fix or mark correct; a legend in words.
- Confirm step: the existing `SpatialCaptureConfirm` flow.
- States: unsupported file, DWG not available, file too large, reading found nothing ("We could not find walls. Try drawing them over the picture."), AI not set up.
- Screens at 375, 768, 1280 px; touch rules from the existing Plan Studio phone specs.

## 6. Back end and database
- Migrations: `file_purpose` gains `plan_source`; `home_plans.source_file_id` (FK `files` ON DELETE SET NULL); `plan_imports` (owner, plan, source file, format, status, proposed scene jsonb, created and finished times), or reuse `spatial_captures` if it already fits (decide after inspection and record).
- Routes: MEMBER +web with plan read or owner checks via `plan-access.ts`; rate limit bucket `plans.import`; AI path through the gateway with consent.
- Errors: `PLAN_SOURCE_UNSUPPORTED`, `PLAN_SOURCE_TOO_LARGE`, `PLAN_IMPORT_EMPTY`, `NOT_SET_UP` for DWG (501 per the API plan).
- Deletion: J-10 removes `plan_imports` with the member's plans; J-15 purges `plan_source` bytes.

## 7. AI or provider
- `plan_read` on Anthropic through the gateway, suggestions only. Fake in local and test. Without the key: "Read without AI". `data_left_india` recorded per run; the consent wording already used for room photos applies.
- The Anthropic staging key expires 20 Dec 2026; if it has expired at build time, record it and test with the fake only.

## 8. Security and privacy
- Uploaded drawings are private; never public, never used for training (registry refusal for adapters that train).
- PDF handling on the server is rasterise-only with caps; no PDF is rendered to members from the server except the thumbnail.
- DXF parsing is bounded (entity count, block depth, file size) to stop parser bombs.

## 9. Errors and edge cases
Scanned PDF with no vectors (raster path); rotated drawing (offer rotate before reading); multiple floors on one page (person crops or marks areas; record if out of reach); DXF without `$INSUNITS` (ask for scale); DXF in paper space only (read model space; warn); curved walls (approximate with segments, low confidence); text hints that contradict scale (ignored, noted).

## 10. Tests
- Design: golden tests for the DXF reader (units, layers, blocks, arcs) with committed fixtures; PDF vector reading on fixtures; confidence band mapping; provenance on edits; confirm gate refuses measurements until confirmed. `pnpm --filter @tatva/design test -- dxf capture detect`.
- API: `apps/api/test/plan-imports.e2e.test.ts` (access, sniff refusals, accept writes a version). `pnpm --filter @tatva/api test -- plan-imports`.
- Worker: page 1 thumbnail with caps; hostile PDF fixtures refused. `pnpm --filter @tatva/worker test -- plan-source`.
- Web: Playwright `apps/web/e2e/plan-input.spec.ts` (PDF, image, DXF, correction, confirm) against the stub. `pnpm --filter @tatva/web e2e -- plan-input`.

## 11. Acceptance
Done when:
1. A PDF, JPG, PNG, sketch photo and DXF fixture each become an editable plan with a band on every element.
2. Measurements, BOQ and Vastu stay hidden until the confirm gate passes.
3. DWG shows "not available yet".
4. AI suggestions, when on, appear as `ai_suggested` and never change a dimension.
5. Screenshots of upload, review, correction and confirm at 375, 768 and 1280 px.

## 12. Out of scope
DWG conversion (D-AE-07); editor gaps and 3D (G-22); exports (G-23); phone plan editing; multi-page set assembly beyond one page per floor.

## 13. Stop-and-explain points
- A `PlanScene` change that is not optional (would need `plan-3` and an upgrader): the plan is the scene source of truth.
- Any outside vendor for DWG or OCR holding member drawings.

## 14. Reporting
Technical report, then "What happened, in plain words" per `/Volumes/Crucial/Tatva/CLAUDE.md`. Update the G-21 row in `docs/implementation-prompts/00_RUN_ORDER.md` (DWG listed as skipped) and TD-27 state. Record numbers in `TATVA-DOCS/30-DIAGNOSIS-AND-TRACKS/RESERVATIONS.md`. Merge into local `main` only; never push without the founder's explicit go-ahead, because a push to GitHub `main` is a staging deploy once CI passes.
