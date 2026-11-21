import type { VastuPlanLabel, Zone } from './types';

/**
 * BF-191 Vastu engine wording (spec BF-191 section 8). Every string here passes the extended
 * banned-words guard (`vastuWordingOk`, tested). `VASTU_NO_DIRECTION_TEXT` is the one
 * no-direction string for BF-191 to BF-194: later prompts import it and never write their own.
 */

/** No north and no facing: every directional rule is Not evaluated. */
export const VASTU_NO_DIRECTION_TEXT =
  'Not evaluated: Tatva does not know which way your plot faces or where north is. Tatva never guesses.';

/** North taken from the facing (the engine's `from_facing`, never stored). */
export const VASTU_ASSUMED_NORTH_TEXT =
  'Tatva has taken north from the direction your front faces. If you know where north is, set it for a more exact check.';

/** The person chose not to use Vastu. */
export const VASTU_MODE_OFF_TEXT = 'Not evaluated: you chose not to use Vastu.';

/** Shown in Advanced beside a BF-190 candidate rule while SD-13 is open. */
export const VASTU_PROPOSED_TEXT = 'Proposed, not yet in use.';

/** Not evaluated: the plan has no room of this kind. */
export function vastuMissingElementText(room: string): string {
  return `Not evaluated: there is no ${room} in this plan.`;
}

/** Not evaluated: Tatva holds no data for this element yet (furniture, fixtures). */
export function vastuNotModelledText(element: string): string {
  return `Not evaluated yet: Tatva cannot check ${element} placement yet.`;
}

/** Not evaluated: the room is not closed by walls, so it has no floor outline. */
export function vastuRoomNotClosedText(room: string): string {
  return `Not evaluated: the ${room} is not closed by walls yet, so Tatva cannot tell where it sits.`;
}

/** Not evaluated: the plan has no area to split into zones. */
export const VASTU_NO_AREA_TEXT =
  'Not evaluated: the plan has no plot or rooms yet, so there is no area to split into directions.';

/** Not evaluated: a condition of the rule needs a value the plan does not hold. */
export const VASTU_CONDITION_UNKNOWN_TEXT =
  'Not evaluated: this recommendation depends on something Tatva does not know about your plot yet.';

/** Not applicable: the rule's conditions are false for this plot. */
export const VASTU_NOT_APPLICABLE_TEXT = 'Not applicable to your plot.';

/** Not evaluated: a rule Tatva reads only as information (check `custom`). */
export const VASTU_CUSTOM_TEXT =
  'Not evaluated: Tatva shows this recommendation as information only.';

/** Zone names in words (spec BF-191 section 8). */
export const ZONE_WORDS: Record<Zone, string> = {
  n: 'north',
  ne: 'north-east',
  e: 'east',
  se: 'south-east',
  s: 'south',
  sw: 'south-west',
  w: 'west',
  nw: 'north-west',
  centre: 'centre',
};

/** "the south-east", "the south-east or north-west", "the north, east or north-east". */
export function zoneListWords(zones: readonly Zone[]): string {
  const w = zones.map((z) => ZONE_WORDS[z]);
  if (w.length <= 1) return `the ${w[0] ?? 'centre'}`;
  return `the ${w.slice(0, -1).join(', ')} or ${w[w.length - 1]}`;
}

/** Element names in words, for messages ("master bedroom", "pooja room"). */
export const ELEMENT_WORDS: Record<string, string> = {
  living: 'living room',
  master_bedroom: 'master bedroom',
  kids_bedroom: "children's bedroom",
  guest_bedroom: 'guest bedroom',
  bedroom: 'bedroom',
  kitchen: 'kitchen',
  pooja: 'pooja room',
  dining: 'dining area',
  bathroom: 'bathroom',
  utility: 'utility area',
  store: 'store room',
  staircase: 'staircase',
  balcony: 'balcony',
  main_door: 'main door',
  window: 'window',
  hob: 'cooking hob',
  bed: 'bed',
  pooja_unit: 'pooja unit',
  heavy_furniture: 'heavy furniture',
  basin_shower: 'basin and shower',
  drain: 'drain',
  water_feature: 'water feature',
  underground_water: 'underground water tank',
  overhead_tank: 'overhead water tank',
  open_space: 'open space',
  centre: 'centre of the home',
};

export function elementWords(element: string): string {
  return ELEMENT_WORDS[element] ?? element.replace(/_/g, ' ');
}

/** Partly matches: the centre of the room is outside, but a good share of it is inside. */
export function vastuPartlyText(element: string, zones: readonly Zone[]): string {
  return `Part of your ${elementWords(element)} is in ${zoneListWords(zones)}, which guides recommend; its centre is outside it.`;
}

/**
 * EC-015 (D-EC-1501): the one line that ends every Vastu panel (spec `04` section 2.5). The same
 * words as the help page footer (`ECOSYSTEM_HELP`, tested). Screens import it; none retypes it.
 */
export const VASTU_GUIDANCE_LINE =
  'Vastu is traditional guidance. It is not a building rule or an engineering check.';

/**
 * EC-015 (D-EC-1501): the five result words a screen shows (spec `04` section 2.5). The stored
 * plan label (`PlanVastuLabel`, kept in saved plans since BF-191) is unchanged; only the words on
 * screen follow the spec. The thresholds that pick a label are unchanged (D-BF-1916).
 */
export const VASTU_RESULT_WORDS: Record<VastuPlanLabel, string> = {
  'Matches selected preferences': 'Strongly aligned with your preferences',
  'Mostly aligned': 'Mostly aligned',
  'Needs attention': 'Some considerations',
  'Alternative suggested': 'Alternative suggested',
  'Not evaluated': 'Not evaluated',
};

/** The result words for a stored plan label. */
export function vastuResultWords(label: VastuPlanLabel): string {
  return VASTU_RESULT_WORDS[label];
}
