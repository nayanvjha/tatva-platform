import type { HomeRequirements, PlanScene } from '@tatva/contracts';
import { applyPlanCommand, createBlankPlan, emptyRequirements } from '@tatva/design';

/** BF-160 test plans: one floor with two rooms, and three floors with an empty terrace. */

export function onePlan(name = 'Our house'): PlanScene {
  let p = applyPlanCommand(createBlankPlan(name), {
    type: 'add_rect_room',
    x_mm: 0,
    y_mm: 0,
    w_mm: 4_000,
    h_mm: 5_000,
    name: 'Living',
    room_type: 'living',
  });
  p = applyPlanCommand(p, {
    type: 'add_rect_room',
    x_mm: 4_000,
    y_mm: 0,
    w_mm: 3_000,
    h_mm: 3_000,
    name: 'Kitchen',
    room_type: 'kitchen',
  });
  return p;
}

export function threePlan(name = 'Our house'): PlanScene {
  let p = applyPlanCommand(onePlan(name), {
    type: 'add_level',
    name: 'First floor',
    height_mm: 3_000,
    copy_from: 'l1',
    copy: 'all',
  });
  p = applyPlanCommand(p, { type: 'add_level', name: 'Terrace', height_mm: 3_000, copy: 'none' });
  return p;
}

/** Requirements with a said, an assumed and an unknown line, Vastu on and a budget band. */
export function someRequirements(over: Partial<HomeRequirements> = {}): HomeRequirements {
  return {
    ...emptyRequirements(),
    home: 'independent_house',
    bedrooms: 3,
    bathrooms: 2,
    vastu_mode: 'follow',
    budget: 'comfort',
    units: 'imperial',
    sources: {
      home: { kind: 'assumed', quote: null },
      bedrooms: { kind: 'said', quote: '3 bedrooms please' },
      bathrooms: { kind: 'said', quote: 'two baths' },
      vastu_mode: { kind: 'said', quote: 'follow vastu' },
      budget: { kind: 'said', quote: 'comfortable' },
    },
    ...over,
  };
}

/** Rupee words and signs that must never appear in the pack (SD-12). */
export const MONEY = /₹|\bRs\.?\b|\bINR\b|rupee|lakh|crore/i;
