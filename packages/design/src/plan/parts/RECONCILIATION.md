# Part spec reconciliation (AHS-P02.2, D-AHS-03)

What a furniture part spec needs, and which existing record already expresses it. A field is added to `PartSpec` only where the "Already expressed by" cell says "nothing". These references were checked against the code on 11 Dec 2026.

| Need | Already expressed by | Decision |
|---|---|---|
| Overall width, depth, height | `PlanFurniture.size` (`PlanFurnitureSize`, `packages/contracts/src/plan.ts`) | Reused. A code path sets `size` from `envelope`. The spec's `params` keep no second overall size field: `envelope` is computed from the parts, never typed. |
| A member's stated values and their origin | `furniture_specs.dims` with `FurnitureValueOrigin` `specified` or `proposed` (`packages/contracts/src/furniture-spec.ts`, migration `packages/db/migrations/0106_furniture_specs.sql`), in a workspace project | Reused as a **seed** only. A later code path may build `params` from a linked row (`0052_plan_room_links.sql`). Never the reverse, and never a copy kept in sync. |
| Materials and finish per part | `furniture_specs.materials` (ids); `finishById` (`packages/design/src/plan/finishes.ts`) | Reused as ids. A part holds only `finish_id` (an id or W3.01 code text), never a colour, and it is never emitted into a program. |
| Construction words, load, joints | `furniture_specs.construction` | Not in the part spec, which is geometry only. |
| Kitchen and wardrobe carcass, shutters, drawers, hardware | `cabinet_runs` (`PlanCabinetRun`, `plan.ts`; `0112_plan_cabinets.sql`), `moduleParts` (`packages/design/src/modules/parts.ts`), `wardrobeParts` (`modules/wardrobe.ts`) | Reused fully. **No part spec on cabinet runs**: the compiler (AHS-P02.3) reads runs directly. Doc 26 and the D-AHS-03 text say "furniture and cabinet objects"; this recorded inconsistency is resolved by following doc 19. `free_cabinet` is a free-standing piece only. |
| Part list with stable ids, local frames, operations (box, cylinder, tube, cut, bevel, array) | nothing | **New:** `PartSpec.parts` (`PartSpecPart`, `PartFrame`, `PartOp`, `PartId`) on `PlanFurniture.part_spec`. |
| Family generator name and version | nothing | **New:** `family`, `family_version`. |
| Spec schema version | nothing | **New:** `schema: 'part-spec-1'`, with `upgradePartSpec` (`upgrade-part-spec.ts`) called from `upgradePlan`'s plan-2 path. |
| Range rules | `FURNITURE_RANGE_RULES` `FUR-*` (`packages/design/src/furniture-spec.ts`); `CABINET_FIGURES` (`modules/library.ts`) | Reused where a family maps to an AI3-09 category (PS-12 warnings land with the compiler). |
| Parameter vocabulary | `FURNITURE_PARAMETERS` (`overall_width`, `overall_depth`, `overall_height`, `table_height`, `top_thickness`, `leg_section`, ...), with no `_mm` suffix | Reused **as is**. A generator adds a new key only for what no existing parameter names (for example `leg_centre_offset` or `corner_radius`). `PartSpec.params` is an open record of integers and enum words, so these keys need no contract change. |

## Result

- **New fields:** `schema`, `family`, `family_version`, `params`, `parts`, `envelope`, and `PlanFurniture.part_spec`.
  - `params` holds generator inputs under the existing keys. It is not a copy of `furniture_specs`.
  - `envelope` is derived and must equal the union of the parts (PS-04).
- **No extension of `furniture_specs`:** none is needed.
- **No change to `cabinet_runs`.**

## Compiler sources for cabinets (AHS-P02.3, 11 Dec 2026)

- `compilePart({ kind: 'cabinet', scene, run_id, module_id })` reads the run from `scene.cabinet_runs` and parses it with the strict `PlanCabinetRun` schema.
- It refuses on the run's CAB-03 or CAB-06 errors from `checkCabinets`.
- It places the module's `moduleParts` rows with `moduleSolidParts` (`cabinet.ts`). A wardrobe section reads `wardrobeParts` through `moduleParts`.
- No cut-list size is changed. `cabinet.test.ts` checks one box per piece for every module kind.
- Hardware stays in `cabinetHardware` and `wardrobeHardware`, and is not drawn.
