import type { RoomType } from '@tatva/contracts';
import type { VastuRule } from './types';

/** Engine element names to room types (`guest_bedroom` and `store` are not room types yet; exported
 * for BF-192). Moved here from `evaluate.ts` by BF-195 so the rule catalogue can read it. */
export const ELEMENT_ROOM_TYPES: Partial<Record<string, RoomType[]>> = {
  living: ['living'],
  master_bedroom: ['master_bedroom'],
  kids_bedroom: ['kids_bedroom'],
  bedroom: ['bedroom'],
  kitchen: ['kitchen'],
  pooja: ['pooja'],
  dining: ['dining'],
  bathroom: ['bathroom'],
  utility: ['utility'],
  balcony: ['balcony'],
};

/**
 * BF-195: true when the engine can give the rule a status from the plan today, so it can raise a
 * finding: a room (or the staircase) placed by its area centroid, or the main door on the site's
 * entrance side. Every other rule is always Not evaluated (advice only).
 */
export function vastuRuleCanRaise(
  rule: Pick<VastuRule, 'check' | 'element' | 'direction' | 'conditions'>,
): boolean {
  if (!rule.direction?.length || rule.conditions.length) return false;
  if (rule.check === 'zone_of_area_centroid')
    return rule.element === 'staircase' || !!ELEMENT_ROOM_TYPES[rule.element];
  return rule.check === 'zone_of_opening' && rule.element === 'main_door';
}
