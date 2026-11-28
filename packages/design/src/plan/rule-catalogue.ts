import type { PlanFinding, PlanRuleEntry } from '@tatva/contracts';
import { DEFAULT_RULES, ROOM_MINIMUMS } from '../rules';
import { FURNITURE_FINDING_TITLES } from './furniture/clearance';
import {
  DOOR_SOURCE,
  KITCHEN_FIGURES,
  sourceLine,
  sourceRef,
  WET_FIGURES,
  WET_RULE_BASES,
  DOOR_WIDTH,
  ROOM_TABLE_SOURCE,
  VASTU_PREFERENCES,
  VASTU_SOURCE,
  WINDOW_SOURCE,
} from './india';
import { STAIR_ASSUMPTION_LABEL, STAIR_RULES } from './stairs';
import { extendedRule } from './rules-extended';
import { PLUMBER_POINTER, WET_AREA_RULES } from './wet';
import { PLAN_RULES_VERSION } from './validate';
import { vastuRuleCanRaise } from './vastu/elements';
import { availableVastuRules, proposedVastuRules } from './vastu/rules';
import { isVastuAvoidRule, type VastuRule, type VastuSourceRef, ZONES } from './vastu/types';
import { sd13aReview } from './vastu/rules/sd13-a';
import { elementWords, zoneListWords } from './vastu/words';

/**
 * DS-046 rule catalogue (sub-task 1, D-DS-270; proposal). One entry for every rule id the plan
 * checker can raise, plus two generator entries (`PL-GEN-ROOMS`, `PL-GEN-SCORE`) that name the
 * tables a generated layout is built from. It is the single source of citations: a "Why?" answer
 * cites only ids found here, and the source line shown beside it is the `source` here (or, for
 * site screening, the server's own recomputed finding), never a model's words.
 *
 * Sources are imported from the engine tables (`rules.ts`, `india`, `stairs.ts`), never retyped,
 * so a test can hold them equal. The plain-words fields describe what a check looks at and why it
 * is there; they give no structural, legal or approval advice and add no rule.
 */

export type PlanRuleCatalogueEntry = PlanRuleEntry;

const m2 = (mm2: number) => (mm2 / 1_000_000).toLocaleString('en-IN', { maximumFractionDigits: 1 });
const mm = (v: number) => Math.round(v).toLocaleString('en-IN');

/** Tatva's label for the generator score (weights and bands in `generate-v2/score.ts`). */
export const GENERATOR_SCORE_SOURCE =
  'Tatva assumption (D-DS-157): generator v2 score weights and bands, not a code value';

/** True when a source string says it was read and checked in its primary source. */
const saysVerified = (s: string) => /\bverified\b/i.test(s) && !/\bunverified\b/i.test(s);

type Draft = Omit<PlanRuleEntry, 'version' | 'verified' | 'source_from'> & {
  source_from?: PlanRuleEntry['source_from'];
  /** Set where the table says it plainly (stair rules: `regulation` only for a VERIFIED row). */
  verified?: boolean;
};

const geometric = (
  id: string,
  title: string,
  what_it_checks: string,
  why_it_matters: string,
): Draft => ({
  id,
  title,
  kind: 'check',
  basis: 'geometric',
  what_it_checks,
  why_it_matters,
  source: null,
});

const HAB = ROOM_MINIMUMS.bedroom!;
const KIT = ROOM_MINIMUMS.kitchen!;
const BATH = ROOM_MINIMUMS.bathroom!;
const S = STAIR_RULES;
const VASTU_WHY =
  'Some families plan rooms by Vastu. Tatva shows it only because you switched Vastu on and set the facing. It is a preference, not a building rule, and you can switch it off.';

/** A DS-052 entry from `WET_AREA_RULES`; `verifiedSource` names the registered source of a
 * regulation entry, whose `verified` flag the entry carries. */
function wetEntry(
  id: string,
  what_it_checks: string,
  why_it_matters: string,
  verifiedSource?: string,
): Draft {
  const r = WET_AREA_RULES.find((x) => x.id === id)!;
  return {
    id,
    title: r.title,
    kind: 'check',
    basis: r.basis,
    what_it_checks,
    why_it_matters,
    source: r.source,
    verified:
      r.basis === 'regulation' && verifiedSource !== undefined
        ? sourceRef(verifiedSource)?.verified === true
        : false,
  };
}

const DRAFTS: Draft[] = [
  geometric(
    'PL-GEO-01',
    'Room closed by walls',
    'Each named room sits inside its own area fully closed by walls, and no two rooms share one closed area.',
    'An open room has no floor area Tatva can measure, so its size, windows and doors cannot be checked.',
  ),
  geometric(
    'PL-GEO-02',
    'Walls on top of each other',
    'Two walls lying along the same line over each other.',
    'Doubled walls make rooms and quantities wrong and hide which wall is meant.',
  ),
  geometric(
    'PL-GEO-03',
    'Openings fit their wall',
    'Each door or window fits on its wall with a little clear wall at both ends, and no two openings on one wall overlap.',
    'An opening that runs off its wall or into another cannot be drawn or built as shown.',
  ),
  geometric(
    'PL-GEO-04',
    'Rooms reachable from the entrance',
    'Every closed room can be reached through doors or openings (and stairs, on homes with floors) from a room with a door to the outside.',
    'A room with no way in from the entrance is usually a missing door in the drawing.',
  ),
  geometric(
    'PL-GEO-05',
    'Inside the plot',
    'Every wall corner lies inside the plot size you set (plans without a site setup).',
    'Walls past the plot edge cannot be on your land as drawn.',
  ),
  geometric(
    'PL-GEO-06',
    'Corner drawn cleanly',
    'Corners where the drawing could not work out a clean join between the walls meeting there.',
    'The corner is drawn in a simpler way, so its wall faces and areas near it may be slightly off.',
  ),
  geometric(
    'PL-COL-01',
    'Column over an opening',
    'A column drawn over a door or a window.',
    'A column and an opening cannot share the same piece of wall as drawn.',
  ),
  {
    id: HAB.id,
    title: 'Habitable room minimum size',
    kind: 'check',
    basis: HAB.basis === 'regulation' ? 'regulation' : 'assumption',
    what_it_checks: `A living room or bedroom has at least ${m2(HAB.min_area_mm2)} m² inside its walls and is at least ${mm(HAB.min_width_mm)} mm across at its narrowest.`,
    why_it_matters:
      'Tatva holds this minimum from the building code table it uses, so a smaller room is flagged for a professional to look at.',
    source: HAB.source,
  },
  {
    id: KIT.id,
    title: 'Kitchen minimum size',
    kind: 'check',
    basis: KIT.basis === 'regulation' ? 'regulation' : 'assumption',
    what_it_checks: `A kitchen has at least ${m2(KIT.min_area_mm2)} m² inside its walls and is at least ${mm(KIT.min_width_mm)} mm across at its narrowest.`,
    why_it_matters:
      'Tatva holds this minimum from the building code table it uses, so a smaller kitchen is flagged for a professional to look at.',
    source: KIT.source,
  },
  {
    id: BATH.id,
    title: 'Bathroom minimum size',
    kind: 'check',
    basis: BATH.basis === 'regulation' ? 'regulation' : 'assumption',
    what_it_checks: `A bathroom has at least ${m2(BATH.min_area_mm2)} m² inside its walls and is at least ${mm(BATH.min_width_mm)} mm across at its narrowest.`,
    why_it_matters:
      'Tatva holds this minimum from the building code table it uses, so a smaller bathroom is flagged for a professional to look at.',
    source: BATH.source,
  },
  {
    id: 'PL-DOOR-01',
    title: 'Door clear width',
    kind: 'check',
    basis: 'regulation',
    what_it_checks: `A door into a living room or bedroom is at least ${mm(DOOR_WIDTH.habitable)} mm wide; a door between kitchens, bathrooms and toilets only is at least ${mm(DOOR_WIDTH.wet)} mm wide.`,
    why_it_matters:
      'Tatva holds these widths from the building code table it uses, so a narrower door is flagged for a professional to look at.',
    source: DOOR_SOURCE,
  },
  {
    id: 'PL-WIN-01',
    title: 'Window area for daylight',
    kind: 'check',
    basis: 'regulation',
    what_it_checks:
      'In living rooms, bedrooms and kitchens, the windows add up to at least one eighth of the floor area.',
    why_it_matters:
      'Tatva holds this share from the building code table it uses, so a room with less window area is flagged for a professional to look at.',
    source: WINDOW_SOURCE,
  },
  geometric(
    'PL-MEAS-01',
    'Lengths still estimated',
    'Wall lengths that came from a Tatva AI estimate or the wall finder rather than from a person.',
    'An estimated length is not a measurement; confirming or typing it moves the plan up the status ladder.',
  ),
  ...VASTU_PREFERENCES.map((p): Draft => ({
    id: p.id,
    title: `Vastu preference: ${p.text}`,
    kind: 'check',
    basis: 'preference',
    what_it_checks: `Whether the room sits where this preference places it: ${p.text}.`,
    why_it_matters: VASTU_WHY,
    source: VASTU_SOURCE,
  })),
  // BF-191: the Vastu engine v2 ids of the active rules (raised only when `vastuEngine` is `v2`).
  // BF-195: every active rule that can raise a finding (SD-13 option A), not only the three
  // defaults. Same basis and source line as the v1 entries.
  ...availableVastuRules()
    .filter(vastuRuleCanRaise)
    .map((r): Draft => ({
      id: r.id,
      title: `Vastu preference: ${r.description}`,
      kind: 'check',
      basis: 'preference',
      what_it_checks: vastuWhatItChecks(r),
      why_it_matters: VASTU_WHY,
      source: VASTU_SOURCE,
    })),
  geometric(
    'PL-NORTH-01',
    'North arrow and facing disagree',
    'The north arrow on the plan and the facing chosen in the brief point different ways.',
    'Tatva never guesses orientation, so it shows both and leaves the choice to you.',
  ),
  {
    id: S.riser_max.id,
    title: 'Stair riser height',
    kind: 'check',
    basis: S.riser_max.basis,
    what_it_checks: `Each step of a stair rises no more than ${mm(S.riser_max.value)} mm.`,
    why_it_matters:
      'Tatva holds this height from the national model bye-law it uses, so a taller step is flagged for a professional to look at.',
    source: S.riser_max.source,
    verified: S.riser_max.basis === 'regulation',
  },
  {
    id: S.going_min.id,
    title: 'Stair going',
    kind: 'check',
    basis: S.going_min.basis,
    what_it_checks: `Each tread of a stair is at least ${mm(S.going_min.value)} mm deep.`,
    why_it_matters:
      'Tatva holds this depth from the national model bye-law it uses, so a shallower tread is flagged for a professional to look at.',
    source: S.going_min.source,
    verified: S.going_min.basis === 'regulation',
  },
  {
    id: S.width_min.id,
    title: 'Stair width',
    kind: 'check',
    basis: S.width_min.basis,
    what_it_checks: `A stair in a home is at least ${mm(S.width_min.value)} mm wide.`,
    why_it_matters:
      'Tatva holds this width from the national model bye-law it uses, so a narrower stair is flagged for a professional to look at.',
    source: S.width_min.source,
    verified: S.width_min.basis === 'regulation',
  },
  {
    id: S.landing_min.id,
    title: 'Stair landing depth',
    kind: 'check',
    basis: S.landing_min.basis,
    what_it_checks: 'A landing is at least as deep as the stair is wide.',
    why_it_matters: `This is a ${STAIR_ASSUMPTION_LABEL}: no landing depth for homes was found in the bye-law Tatva reads, so the check uses the stair's own width.`,
    source: S.landing_min.source,
    verified: false,
  },
  {
    id: S.risers_per_flight_max.id,
    title: 'Steps in one flight',
    kind: 'check',
    basis: S.risers_per_flight_max.basis,
    what_it_checks: `One flight of a stair has no more than ${S.risers_per_flight_max.value} steps before a landing.`,
    why_it_matters:
      'Tatva holds this count from the national model bye-law it uses, so a longer flight is flagged for a professional to look at.',
    source: S.risers_per_flight_max.source,
    verified: S.risers_per_flight_max.basis === 'regulation',
  },
  geometric(
    'PL-STAIR-06',
    'Stair ends inside rooms',
    "A stair's foot and head each sit inside a closed room on their floors.",
    'A stair that lands outside a room does not join the two floors as drawn.',
  ),
  geometric(
    'PL-STAIR-07',
    'Spiral stair not checked',
    'Spiral stairs, which Tatva does not draw or check yet.',
    'Tatva says so rather than show a spiral stair as checked.',
  ),
  geometric(
    'PL-VOID-01',
    'Opening above a stair',
    'The floor above a stair has an opening at least as large as the stair below it.',
    'Without that opening the stair would run into the floor above.',
  ),
  geometric(
    'PL-VOID-02',
    'Floor opening across room walls',
    'A floor opening that is partly over a room and partly outside it.',
    'An opening across a wall usually means the opening or the wall is drawn in the wrong place.',
  ),
  geometric(
    'PL-VOID-03',
    'Floor opening outside the home',
    'A floor opening that is not inside the outer walls of its floor.',
    'An opening outside the home has no floor around it to cut.',
  ),
  geometric(
    'PL-LVL-01',
    'Floors stack without a gap',
    'Each floor starts where the floor below ends (its height plus the slab), with no gap or overlap.',
    'A gap or overlap between floors makes stair heights and building height wrong.',
  ),
  {
    id: 'PL-SITE-01',
    title: 'Inside the setback line',
    kind: 'check',
    basis: 'guideline',
    what_it_checks:
      'Walls and columns stay inside the buildable area left after the setbacks of the site rule set you chose (or inside the plot when no setback applies).',
    why_it_matters:
      'This is screening only: the setbacks come from the rule set named on the finding, and your local authority has the final word.',
    source: null,
    source_from: 'finding',
  },
  {
    id: 'PL-SITE-02',
    title: 'Ground coverage',
    kind: 'check',
    basis: 'guideline',
    what_it_checks:
      'The largest floor footprint as a share of the plot, against the limit in the site rule set you chose.',
    why_it_matters:
      'This is screening only: the limit comes from the rule set named on the finding, and your local authority has the final word.',
    source: null,
    source_from: 'finding',
  },
  {
    id: 'PL-SITE-03',
    title: 'Floor area ratio (FAR)',
    kind: 'check',
    basis: 'guideline',
    what_it_checks:
      'The built-up area of every floor at or above the ground divided by the plot area, against the limit in the site rule set you chose.',
    why_it_matters:
      'This is screening only: the limit comes from the rule set named on the finding, and your local authority has the final word.',
    source: null,
    source_from: 'finding',
  },
  {
    id: 'PL-SITE-04',
    title: 'Height and number of floors',
    kind: 'check',
    basis: 'guideline',
    what_it_checks:
      'The height to the top of the highest walls (a Tatva estimate) and the number of floors, against the limits in the site rule set you chose.',
    why_it_matters:
      'This is screening only: the limit comes from the rule set named on the finding, and your local authority has the final word.',
    source: null,
    source_from: 'finding',
  },
  geometric(
    'PL-SITE-05',
    'Road side not set',
    'Whether a road side is set for the plot.',
    'Without a road side, front and rear setbacks cannot be told apart.',
  ),
  {
    id: 'PL-SITE-06',
    title: 'Site rule list out of date',
    kind: 'check',
    basis: 'guideline',
    what_it_checks:
      'Whether the plot was set up with an older Tatva site rule list, or one that is not available.',
    why_it_matters:
      'The checks always use the current list, so older numbers on the plot may differ from what is checked.',
    source: null,
  },
  // DS-052 water and air checks: title, basis and source from `WET_AREA_RULES` (the table the
  // checker's findings use); PL-WET-03 changes basis and source with what sits below, so its
  // source line is the recomputed finding's.
  wetEntry(
    'PL-WET-01',
    'Whether each wet area (bathroom, kitchen or utility) shares a wall with, or sits within about one passage of, another wet area.',
    `Wet rooms grouped together keep pipe runs short. ${PLUMBER_POINTER}`,
  ),
  wetEntry(
    'PL-WET-02',
    'Walls shared by two wet rooms, which are likely service walls for pipes.',
    `It points out where pipes are likely to run; it is a note, not a problem. ${PLUMBER_POINTER}`,
  ),
  {
    ...wetEntry(
      'PL-WET-03',
      'A bathroom, kitchen or utility on an upper floor that sits over a room on the floor below, or over wet rooms below.',
      `Water over a room below is a common leak risk; wet rooms stacked over wet rooms keep vertical runs short. ${PLUMBER_POINTER}`,
    ),
    source: null,
    source_from: 'finding',
  },
  wetEntry(
    'PL-KIT-01',
    `Whether any kitchen layout that fits puts the sink, hob and fridge within the work triangle in the guide: each leg ${mm(KITCHEN_FIGURES.triangle_leg_min_mm.value)} to ${mm(KITCHEN_FIGURES.triangle_leg_max_mm.value)} mm, ${mm(KITCHEN_FIGURES.triangle_total_max_mm.value)} mm in all.`,
    `The guide is a kitchen planning guideline Tatva holds, not a building rule. ${PLUMBER_POINTER}`,
  ),
  wetEntry(
    'PL-KIT-02',
    `Whether a kitchen layout fits with a usable counter of at least ${mm(KITCHEN_FIGURES.counter_run_min_mm.value)} mm.`,
    `The counter length is a Tatva guide for a sink, a hob and a preparation area. ${PLUMBER_POINTER}`,
  ),
  // BF-045: PL-VENT-01 names the presence clause when a bathroom has no outside opening, and
  // HBC 7.4(1) when its outside openings are too small, so its source line is the finding's.
  {
    ...wetEntry(
      'PL-VENT-01',
      'Whether a bathroom has a window or ventilator on an outside wall, or a shaft beside it, and whether its outside openings add up to the code figure in size.',
      'Tatva holds this from the building code table it uses, so a bathroom without outside air, or with outside openings smaller than the figure for a combined bath and WC, is flagged for a professional to look at.',
      WET_RULE_BASES.bath_outside_air.source_id,
    ),
    source: `${sourceLine(WET_RULE_BASES.bath_outside_air)}; size: ${sourceLine(WET_FIGURES.bath_opening_min_mm2.basis)}`,
    source_from: 'finding',
  },
  wetEntry(
    'PL-VENT-02',
    'Whether a kitchen has a window on an outside wall.',
    'Tatva holds this from the building code table it uses, so a kitchen without a window to open air is flagged for a professional to look at.',
    WET_RULE_BASES.kitchen_outside_air.source_id,
  ),
  // BF-090 (D-BF-0901): generic furniture. Three geometric checks and one walking-space check
  // whose values come from the room designer's rule table (`DEFAULT_RULES`).
  geometric(
    'PL-FURN-01',
    FURNITURE_FINDING_TITLES['PL-FURN-01'],
    'Two pieces of furniture standing on the floor that overlap each other on the plan.',
    'Two pieces cannot stand in the same place; one of them needs to move.',
  ),
  geometric(
    'PL-FURN-02',
    FURNITURE_FINDING_TITLES['PL-FURN-02'],
    'A piece of furniture that crosses a wall, stands in a column or a box of walls, or is not inside any room.',
    'A piece drawn through a wall will not fit as shown.',
  ),
  geometric(
    'PL-FURN-03',
    FURNITURE_FINDING_TITLES['PL-FURN-03'],
    'A piece of furniture standing where a hinged door swings open.',
    'A door that hits furniture cannot open fully.',
  ),
  {
    id: 'PL-FURN-04',
    title: FURNITURE_FINDING_TITLES['PL-FURN-04'],
    kind: 'check',
    basis: 'assumption',
    what_it_checks: `The space beside each piece: ${mm(DEFAULT_RULES.bed_side.value_mm)} mm beside a bed and ${mm(DEFAULT_RULES.bed_foot.value_mm)} mm at its foot, ${mm(DEFAULT_RULES.wardrobe_hinged.value_mm)} mm in front of hinged doors, ${mm(DEFAULT_RULES.wardrobe_sliding.value_mm)} mm in front of sliding doors, drawers plus ${mm(DEFAULT_RULES.drawer_standing.value_mm)} mm, ${mm(DEFAULT_RULES.path_width.value_mm)} mm of walking space in front of seats, and ${mm(DEFAULT_RULES.sofa_table_min.value_mm)} mm from a sofa to its coffee table.`,
    why_it_matters:
      "These are the room designer's working values, Tatva assumptions not yet checked in a published source, so a short space is something for you to look at, not a rule.",
    source: [
      DEFAULT_RULES.bed_side,
      DEFAULT_RULES.bed_foot,
      DEFAULT_RULES.wardrobe_hinged,
      DEFAULT_RULES.drawer_standing,
      DEFAULT_RULES.wardrobe_sliding,
      DEFAULT_RULES.sofa_table_min,
      DEFAULT_RULES.path_width,
    ]
      .map((r) => r.source)
      .join('; '),
    source_from: 'finding',
    verified: false,
  },
  // DS-053 (BF-141): circulation and basic accessibility. Values are Tatva assumptions marked
  // REVIEW in `rules-extended.ts`; accessibility is advice (info) unless the brief asks for elders.
  {
    id: 'PL-CIRC-01',
    title: extendedRule('PL-CIRC-01').title,
    kind: 'check',
    basis: 'assumption',
    what_it_checks: `The narrowest width of a passage or foyer, between the inside faces of its walls, against ${mm(extendedRule('PL-CIRC-01').value)} mm.`,
    why_it_matters:
      'A narrow passage is hard to walk through with things in your hands. The width is a Tatva assumption, so a short width is something for you and a professional to look at.',
    source: extendedRule('PL-CIRC-01').source,
    verified: false,
  },
  {
    id: 'PL-ACC-01',
    title: extendedRule('PL-ACC-01').title,
    kind: 'check',
    basis: 'assumption',
    what_it_checks: `Whether the living room, a bedroom, a bathroom and the kitchen can each be reached through doors at least ${mm(extendedRule('PL-ACC-01').value)} mm wide.`,
    why_it_matters:
      'Wider doors help anyone using a wheelchair or a walker. This is advice only, and matters more when the brief asks for a home that suits elders.',
    source: extendedRule('PL-ACC-01').source,
    verified: false,
  },
  {
    id: 'PL-ACC-02',
    title: extendedRule('PL-ACC-02').title,
    kind: 'check',
    basis: 'assumption',
    what_it_checks: `Whether a clear circle of ${mm(extendedRule('PL-ACC-02').value)} mm fits in the living room and in at least one bathroom, after the furniture.`,
    why_it_matters:
      'A wheelchair needs this space to turn. This is advice only, and matters more when the brief asks for a home that suits elders.',
    source: extendedRule('PL-ACC-02').source,
    verified: false,
  },
  {
    id: 'PL-CHECK-ERR',
    title: 'A check could not run',
    kind: 'check',
    basis: 'geometric',
    what_it_checks: 'Whether each extended check could run on the shape of the plan.',
    why_it_matters:
      'An unusual shape can stop one check from running. The other checks still run; tidy the walls and rooms and check again.',
    source: null,
  },
  {
    id: 'PL-GEN-ROOMS',
    title: 'Generated room sizes',
    kind: 'generator',
    basis: 'assumption',
    what_it_checks:
      "The generator sizes each room from Tatva's room table of working target and minimum sizes, then lays the rooms out in bands from the entrance side.",
    why_it_matters:
      'The table is a Tatva assumption used only to start a layout; every generated plan still goes through the same checks as a drawn one.',
    source: ROOM_TABLE_SOURCE,
  },
  {
    id: 'PL-GEN-SCORE',
    title: 'Layout score',
    kind: 'generator',
    basis: 'assumption',
    what_it_checks:
      'The newer generator scores each layout on room sizes against the brief, rooms that should touch, outside walls for daylight, passage space, room shapes and plumbing rooms together.',
    why_it_matters:
      'The weights are a Tatva assumption used to rank options; the reasons listed with a layout come from this score.',
    source: GENERATOR_SCORE_SOURCE,
  },
  // BF-043: two engine-only hard checks; a layout with one is removed before it is shown.
  {
    id: 'PL-GEN-STAIR',
    title: 'Floors joined by a stair',
    kind: 'generator',
    basis: 'geometric',
    what_it_checks:
      'The generator never offers a home with walls on more than one floor and no stair joining the floors.',
    why_it_matters:
      'Every floor must be reachable from the main door; a layout without a stair between its floors is removed before it is shown.',
    source: null,
  },
  {
    id: 'PL-GEN-ADJ',
    title: 'Rooms that must touch',
    kind: 'generator',
    basis: 'assumption',
    what_it_checks:
      'The generator removes a layout where rooms the brief needs side by side, such as a bedroom and its attached bathroom, do not touch.',
    why_it_matters:
      'Which rooms must touch is a Tatva assumption used to start a layout; a layout that misses one is removed before it is shown.',
    source: null,
  },
];

function finish(d: Draft): PlanRuleEntry {
  const source_from = d.source_from ?? (d.source === null ? 'none' : 'catalogue');
  return {
    ...d,
    source_from,
    verified:
      d.verified ?? (d.source !== null && saysVerified(d.source) && d.basis === 'regulation'),
    version: PLAN_RULES_VERSION,
  };
}

export const PLAN_RULE_CATALOGUE: Readonly<Record<string, PlanRuleEntry>> = Object.freeze(
  Object.fromEntries(DRAFTS.map((d) => [d.id, finish(d)])),
);

/** Every catalogue id, in catalogue order. */
export const PLAN_RULE_IDS: readonly string[] = DRAFTS.map((d) => d.id);

export function planRuleEntry(id: string): PlanRuleEntry | null {
  return Object.prototype.hasOwnProperty.call(PLAN_RULE_CATALOGUE, id)
    ? PLAN_RULE_CATALOGUE[id]!
    : null;
}

/**
 * The source line to show beside a citation: the catalogue's own source; for site screening, the
 * source on the finding the server recomputed (the rule row for that plot); none for geometry.
 */
export function displaySource(entry: PlanRuleEntry, finding?: PlanFinding | null): string | null {
  if (entry.source_from === 'catalogue') return entry.source;
  if (entry.source_from === 'finding') return finding?.source ?? null;
  return null;
}

/** The basis badge the "Why?" panel shows (section 7). Vastu always reads "Preference, not a rule". */
export function basisBadge(entry: PlanRuleEntry, finding?: PlanFinding | null): string {
  const basis = entry.source_from === 'finding' && finding ? finding.basis : entry.basis;
  switch (basis) {
    case 'preference':
      return 'Preference, not a rule';
    case 'geometric':
      return 'Geometry';
    case 'assumption':
      return 'Tatva assumption';
    case 'guideline':
      return 'Guideline, not yet verified';
    case 'regulation':
      return entry.verified ? 'Building code, verified' : 'Building code, not yet verified';
  }
}

/** The catalogue as a Markdown table (for `docs/plan-rules.md`). */
export function planRuleCatalogueTable(): string {
  const cell = (s: string | null) => (s ?? 'None').replace(/\|/g, '\\|');
  const rows = PLAN_RULE_IDS.map((id) => {
    const e = PLAN_RULE_CATALOGUE[id]!;
    const src =
      e.source_from === 'finding'
        ? e.source === null
          ? 'The site rule row named on the finding'
          : `${cell(e.source)} (the one that applies is named on the finding)`
        : cell(e.source);
    return `| ${e.id} | ${cell(e.title)} | ${e.kind} | ${e.basis} | ${src} | ${e.verified ? 'Yes' : 'No'} |`;
  });
  return [
    '| Id | Title | Kind | Basis | Source | Verified |',
    '|---|---|---|---|---|---|',
    ...rows,
  ].join('\n');
}

// ---------------------------------------------------------------------------------------------
// BF-191: the Vastu rule list (sub-task 16)

/** What a v2 Vastu check reads, in plain words (BF-191; BF-195 adds doors and avoid rules). */
function vastuWhatItChecks(r: VastuRule): string {
  const zones = r.direction ?? [];
  const grid = 'on a 3 by 3 grid turned to true north';
  if (r.check === 'zone_of_opening')
    return isVastuAvoidRule(r)
      ? `Whether the middle of the entrance side stays out of ${zoneListWords(ZONES.filter((z) => !zones.includes(z)))} part of the home, ${grid}.`
      : `Whether the middle of the entrance side falls in ${zoneListWords(zones)} part of the home, ${grid}.`;
  return isVastuAvoidRule(r)
    ? `Whether the centre of each such room's floor area stays out of ${zoneListWords(ZONES.filter((z) => !zones.includes(z)))} part of the home, ${grid}.`
    : `Whether the centre of the room's floor area falls in ${zoneListWords(zones)} part of the home, ${grid}.`;
}

/** One Vastu rule as the catalogue lists it: active, or proposed (not yet in use, SD-13). */
export interface VastuCatalogueEntry {
  id: string;
  title: string;
  status: 'active' | 'proposed';
  tradition_id: string;
  priority: VastuRule['priority'];
  verified: boolean;
  /** Each source with its edition or year and locator. */
  sources: readonly VastuSourceRef[];
  /** One line per source: "title, edition, locator". */
  source_lines: string[];
  /** EC-015 (EC-A-08): the room or element in words ("pooja room", "main door"). */
  element: string;
  /** EC-015: the zones in words ("the south-east or north-west"), or null when none. */
  direction_words: string | null;
  category: VastuRule['category'];
  /** EC-015: how Tatva checks it, in plain words. */
  how_checked: string;
  /** EC-015: the traditional recommendation, paraphrased. */
  recommendation: string;
  /** EC-015: the words a homeowner reads when the rule matches. */
  explanation: string;
  exceptions: readonly string[];
  /** EC-015: older texts that differ (context only, never checked). */
  notes: readonly string[];
  /** EC-015: why the SD-13 option A review kept it on or left it off, when reviewed. */
  review_reason: string | null;
}

const catalogueEntry = (
  r: VastuRule,
  status: VastuCatalogueEntry['status'],
): VastuCatalogueEntry => ({
  id: r.id,
  title: r.description,
  status,
  tradition_id: r.tradition_id,
  priority: r.priority,
  verified: r.verified,
  sources: r.sources,
  source_lines: r.sources.map((x) => `${x.title}, ${x.edition_or_year}, ${x.locator}`),
  element: elementWords(r.element),
  direction_words: r.direction?.length ? zoneListWords(r.direction) : null,
  category: r.category,
  how_checked:
    r.check === 'custom'
      ? 'Shown as information only; not checked.'
      : r.check === 'centre_open' || r.check === 'zone_of_fixture' || !r.direction
        ? 'Not checked yet: Tatva shows it as Not evaluated.'
        : vastuWhatItChecks(r),
  recommendation: r.recommendation,
  explanation: r.homeowner_text.satisfied,
  exceptions: r.exceptions,
  notes: r.notes ?? [],
  review_reason: sd13aReview(r.id)?.reason ?? null,
});

/**
 * The Vastu rules Tatva knows: the active ones (BF-195: the three defaults and the SD-13 option A
 * rules) and the BF-190 candidates left off with status `proposed`, shown in Advanced as
 * "Proposed, not yet in use".
 */
export function vastuRuleCatalogue(): VastuCatalogueEntry[] {
  return [
    ...availableVastuRules().map((r) => catalogueEntry(r, 'active')),
    ...proposedVastuRules().map((r) => catalogueEntry(r, 'proposed')),
  ];
}
