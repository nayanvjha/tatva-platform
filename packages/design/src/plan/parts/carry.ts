import type { PlanFurniture, PlanScene } from '@tatva/contracts';

/**
 * AHS-P02.5 part B: a part spec changes only through the part commands (`/plans/{id}/parts/apply`).
 * A plain scene save (or a new plan) therefore never writes one: each piece keeps the spec the
 * stored version holds for the same id (and the same item and category, since an id can be reused
 * for a different piece), with the size that spec made; any other piece is saved without one. Position, rotation and everything else stay as
 * sent. With no stored version (a new plan) every spec is dropped.
 */
export function carryPartSpecs(stored: PlanScene | null, next: PlanScene): PlanScene {
  const kept = new Map<string, PlanFurniture>();
  for (const f of stored?.furniture ?? []) if (f.part_spec) kept.set(f.id, f);
  if (kept.size === 0 && !next.furniture.some((f) => f.part_spec)) return next;
  return {
    ...next,
    furniture: next.furniture.map((f) => {
      const was = kept.get(f.id);
      if (was?.part_spec && was.item.ref === f.item.ref && was.category === f.category)
        return { ...f, part_spec: was.part_spec, size: was.size };
      if (!f.part_spec) return f;
      const { part_spec: _drop, ...rest } = f;
      return rest;
    }),
  };
}
