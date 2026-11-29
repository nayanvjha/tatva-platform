import type { PlanScene } from '@tatva/contracts';
import { analysePlan } from '../analyse';
import { type CatalogueFurnitureEntry, catalogueItem, catalogueLabel } from './catalogue';
import { placeFurniture } from './commands';

/**
 * IE-M1b: when a person asks for one catalogue product and it does not fit, name the verified
 * products of the same category that do fit the same room, closest in size first. Nothing is
 * placed, resized or swapped here: the person chooses. Pure and deterministic (same plan and
 * catalogue, same list).
 */
export interface ProductAlternative {
  entry: CatalogueFurnitureEntry;
  /** Width plus depth difference from the product asked for, in mm. */
  size_difference_mm: number;
}

/** At most this many alternatives are named. */
export const MAX_PRODUCT_ALTERNATIVES = 3;

export const ALTERNATIVES_COPY = {
  intro: 'Real products that fit here:',
  line: '{label} ({variant}), {w} x {d}',
} as const;

export function productAlternatives(
  plan: PlanScene,
  roomId: string,
  asked: CatalogueFurnitureEntry,
  catalogue: readonly CatalogueFurnitureEntry[],
  max = MAX_PRODUCT_ALTERNATIVES,
): ProductAlternative[] {
  const room = plan.rooms.find((r) => r.id === roomId);
  if (!room) return [];
  const an = analysePlan(plan, room.level_id);
  return catalogue
    .filter(
      (e) =>
        e.verified &&
        e.category === asked.category &&
        e.catalogue_id !== asked.catalogue_id &&
        !(e.width_mm === asked.width_mm && e.depth_mm === asked.depth_mm),
    )
    .map((entry) => ({
      entry,
      size_difference_mm:
        Math.abs(entry.width_mm - asked.width_mm) + Math.abs(entry.depth_mm - asked.depth_mm),
    }))
    .sort(
      (a, b) =>
        a.size_difference_mm - b.size_difference_mm ||
        (a.entry.catalogue_id < b.entry.catalogue_id ? -1 : 1),
    )
    .filter((a) => placeFurniture(plan, catalogueItem(a.entry), roomId, an).ok)
    .slice(0, max);
}

/** The preview lines for the alternatives, empty when there are none. */
export function alternativeLines(
  alts: readonly ProductAlternative[],
  length: (mm: number) => string,
): string[] {
  if (alts.length === 0) return [];
  return [
    ALTERNATIVES_COPY.intro,
    ...alts.map((a) =>
      ALTERNATIVES_COPY.line
        .replace('{label}', catalogueLabel(a.entry))
        .replace('{variant}', a.entry.variant_label)
        .replace('{w}', length(a.entry.width_mm))
        .replace('{d}', length(a.entry.depth_mm)),
    ),
  ];
}
