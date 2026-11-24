# G-23: Professional exports (IFC4, BOQ spreadsheet, and the precision sentence everywhere)

| Field | Value |
|---|---|
| Track / branch | G / `track-g/g-23-professional-exports` |
| Worktree | `/Volumes/Crucial/Tatva/.wt-g-23` |
| Depends on | G-22 (dimensions, ceilings, furniture binding, finishes in `PlanScene`) |
| Gate | **D-G-08** (IFC route). Default: write IFC4 from `PlanScene` with `web-ifc` (MPL-2.0) in the Node worker. If the founder changes it to a Python worker (OD-13-1), skip the IFC part and list it |
| Numbers | Reserve at build time from `TATVA-DOCS/30-DIAGNOSIS-AND-TRACKS/RESERVATIONS.md`: expect one migration (`plan_exports_kind_ck` gains `ifc` and `boq_xlsx`), one seed (flags, settings), contracts minor bump |
| Flags | `features.plan_export_ifc`, `features.plan_export_boq_xlsx`; both seeded off, on for local and staging only |
| Docs to read | `docs/12_FLOORPLAN_3D.md` sections 1, 2, 7, 8; `docs/database/DATA_MODEL.md` section 8; `docs/api/API_PLAN.md` section 7; `docs/testing/TEST_STRATEGY.md` section 3 (G-23 row); `docs/00_MASTER_PLAN.md` section 8 (D-G-08); G-22 record |

## 1. Objective
A professional (or a homeowner) exports a plan as an IFC4 file that opens in a free IFC viewer, and as an XLSX bill of quantities with one sheet per floor and a summary. Existing SVG, PDF sheets, DXF and PNG exports gain the precision sentence and running dimensions where missing. Every export says plainly that Tatva plans are conceptual and must be checked by a registered professional.

## 2. Inspect first
- Plan exports: `apps/api/src/modules/plans/plan-exports.service.ts`; `packages/db/migrations/0043_plan_exports.sql` and `0068_spatial_snapshot_export.sql` (`plan_exports_kind_ck` currently `sheets`, `spatial_snapshot`; stages, failure reasons, one active per kind); worker `apps/worker/src/jobs/plan-sheets.ts`, `apps/worker/src/exports/plan-sheets-pdf.ts`, `jobs/spatial-snapshot.ts`.
- Browser exports: `apps/web/src/components/plan-studio/ExportDialog.tsx`; DXF writer `packages/design/src/dxf/writer.ts`, `layers.ts`; `packages/design/src/export-dxf.ts`; `packages/design/src/export-gltf.ts` (pattern only).
- Quantities: `packages/design/src/plan/boq.ts`, `packages/design/src/quantities.ts`; web `BoqView.tsx`, `boq-print.ts`; rate cards `rate_cards` (staff publish, two-person rule in `apps/web/src/app/console/(app)/studio/rate-cards/[id]/RateCardActions.tsx`).
- Spreadsheet reading: `packages/storage/src/sheet.ts` (XLSX reader; use it for round-trip tests).
- `PlanScene` (`packages/contracts/src/plan.ts`) with G-21 provenance and confidence and G-22 ceilings and bindings.
- Dependency check: `web-ifc` current version, licence as read from its package on the build date, Node support, bundle size; for XLSX either a small writer beside `sheet.ts` (zip with Node `deflateRawSync`) or a vetted library (record licence and maintenance state).
- Record: D-G-08 state, chosen XLSX route and why, and which existing exports lack the precision sentence.

## 3. Dependencies and gates
- Stop if G-22 is not DONE; if only ceilings or bindings are missing, export what exists and record.
- D-G-08 changed away from `web-ifc`: build BOQ XLSX and the precision work; skip IFC and list it.
- Prices: no prices in the BOQ unless a published rate card is attached by staff (D-EC-0601 still holds for homeowner prices; record which audience sees rates).

## 4. Tasks
1. **Migration.** `plan_exports_kind_ck` gains `ifc` and `boq_xlsx` (drop and add the constraint in one file, as 0068 does).
2. **IFC writer** `apps/worker/src/exports/plan-ifc.ts` using `web-ifc` in the worker: `IfcProject`, `IfcSite`, `IfcBuilding`, `IfcBuildingStorey` per level, `IfcWallStandardCase` with `IfcOpeningElement` and hosted `IfcDoor` and `IfcWindow`, `IfcSpace` per room with name and area, `IfcSlab` for floors, `IfcFurnishingElement` boxes for furniture; property set `Pset_TatvaProvenance` with provenance and confidence; units in millimetres; a header comment with the precision sentence. No IDS validation is claimed.
3. **IFC job** on the `exports` queue (kind `ifc`), deterministic jobId, claim `queued` to `preparing`, stages, cancel check, file purpose `plan_export` (0043), sweep by J-39 rules.
4. **BOQ XLSX writer** in `packages/storage` (or the chosen library): sheet per floor plus a summary; columns item code, description, unit, quantity, room, source (measured from plan or assumed); first row the precision sentence; rates columns only when a published rate card is attached; numbers as numbers, not text.
5. **BOQ job** (kind `boq_xlsx`) on `exports` with the same pattern.
6. **Precision sentence** added where missing: DXF title block, SVG footer, PDF sheets title block, PNG caption on print, spatial snapshot. Sentence text from `docs/12_FLOORPLAN_3D.md` section 1, held once in contracts or copy and imported everywhere.
7. **Running dimensions in DXF** when the G-22 toggle is on (dimension layer from DS-062).
8. **Export dialog.** Add IFC and BOQ spreadsheet to the Plan Studio export dialog (or the shared dialog from G-15 if it was adopted), with server progress and download.
9. **Project assets.** Each server export registered as a `project_assets` row of kind `export`.
10. **Exports `failed` handler.** If G-26 has not yet added it to the `exports` worker (TD-13), add it here and mark the row closed early.
11. **Events** `plan_exported` with `kind`.

Files likely touched (confirm in section 2; names are proposals):
- `packages/db/migrations/<next>_plan_exports_ifc_boq.sql`.
- `apps/worker/src/exports/plan-ifc.ts`, `apps/worker/src/exports/plan-boq-xlsx.ts`, `apps/worker/src/jobs/plan-ifc.ts`, `jobs/plan-boq.ts`, `apps/worker/src/main.ts` (dispatch on kind).
- `packages/storage/src/sheet-write.ts` (if the small writer is chosen) and test.
- `packages/design/src/dxf/writer.ts` (title block sentence, dimension layer), SVG export, `apps/worker/src/exports/plan-sheets-pdf.ts`.
- `apps/api/src/modules/plans/plan-exports.service.ts` and controller; contracts; OpenAPI register for plans.
- Plan Studio `ExportDialog.tsx`.

## 5. Front end
- Export dialog rows: SVG, PNG, DXF, PDF sheets (existing), IFC4 (new, "For BIM software"), BOQ spreadsheet (new, "Opens in Excel, Google Sheets or LibreOffice").
- Each server export shows stages, cancel, retry, and the precision sentence above the download button.
- Professional view shows rate columns only when a rate card is attached; homeowner view follows D-EC-0601.
- Screens at 375, 768, 1280 px.

## 6. Back end and database
- Routes (`docs/api/API_PLAN.md` section 7): `POST /plans/:id/exports/ifc`, `POST /plans/:id/exports/boq-xlsx` (MEMBER +web, plan read via `plan-access.ts`, bucket `plans.export`, idempotency key); existing `GET /plans/:id/exports/:exportId` returns the new kinds.
- Contracts: `BoqExportOptions` (floors, include assumed items, rate card id when allowed).
- Errors: reuse plan export codes; add `PLAN_EXPORT_KIND_OFF` only if no existing code fits.
- Deletion: plan exports already covered by J-10 and the J-39 sweep; confirm the new kinds in tests.
- Route coverage and OpenAPI register for the plans module (it has none today, TD-09; add at least these routes).

## 7. AI or provider
None. Exports are deterministic from the plan.

## 8. Security and privacy
- Export files are private, signed with the existing plan export TTL setting.
- IFC and XLSX contain the plan and room names only; no member name or phone unless the member typed it into a label.
- Rate cards appear only when published and attached by staff.

## 9. Errors and edge cases
Plan not confirmed (exports allowed, but every export states "Not confirmed" in the header); curved walls (segmented with a note in the property set); furniture without a binding (generic box with name); a floor with no rooms (storey written, BOQ sheet says "No rooms"); very large plans (job time and memory measured; fail with reason above the deadline); `web-ifc` WASM fails to load in the worker (failed with code; record runtime needs).

## 10. Tests
- Worker: IFC writer tests (entity counts, storeys, hosted openings, spaces with areas) and a parse-back with `web-ifc`. `pnpm --filter @tatva/worker test -- plan-ifc`.
- Storage or worker: XLSX round trip with `packages/storage/src/sheet.ts`; precision sentence in row 1; numbers typed as numbers. `pnpm --filter @tatva/storage test -- sheet`.
- Design: precision sentence present in DXF and SVG output; running dimensions on the dimension layer. `pnpm --filter @tatva/design test -- dxf`.
- API: `apps/api/test/plan-exports-ifc-boq.e2e.test.ts` (access, kinds, one active per kind). `pnpm --filter @tatva/api test -- plan-exports`.
- Web: Playwright `apps/web/e2e/plan-export-pro.spec.ts` against the stub. `pnpm --filter @tatva/web e2e -- plan-export`.

## 11. Acceptance
Done when:
1. An IFC4 export of a fixture plan opens in at least one free IFC viewer chosen at build time, named with its version in the record, with storeys, walls, openings and spaces visible.
2. The BOQ XLSX opens in a spreadsheet program and round-trips through `sheet.ts`.
3. Every export kind carries the precision sentence (test per kind).
4. Screenshots of the export dialog with the new rows at 375, 768 and 1280 px.

## 12. Out of scope
DWG export; IDS validation claims; a `PlanScene` glTF writer (optional in the plan; list as a follow-up); prices for homeowners; structural or services data.

## 13. Stop-and-explain points
- D-G-08 changed to a Python worker: a new always-on service; stop and write options.
- A dependency with a licence that conflicts with distribution in the worker image.

## 14. Reporting
Technical report, then "What happened, in plain words" per `/Volumes/Crucial/Tatva/CLAUDE.md`. Update the G-23 row in `docs/implementation-prompts/00_RUN_ORDER.md` (name the IFC viewer used). Record numbers in `TATVA-DOCS/30-DIAGNOSIS-AND-TRACKS/RESERVATIONS.md`. Merge into local `main` only; never push without the founder's explicit go-ahead, because a push to GitHub `main` is a staging deploy once CI passes.
