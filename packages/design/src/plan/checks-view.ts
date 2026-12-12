import type {
  HomeRequirements,
  PartFinding,
  PlanFinding,
  PlanRuleEntry,
  PlanScene,
} from '@tatva/contracts';
import { pieceVolume } from './display-units';
import { NO_EXPLANATION_TEXT, planElementNames } from './explain';
import { planNorth } from './model';
import { displaySource, PLAN_RULE_CATALOGUE, planRuleEntry } from './rule-catalogue';
import {
  missingSiteRules,
  type RuleSetInUse,
  ruleSetsInUse,
  type RuleSetsInUseOptions,
} from './rule-set-view';
import { generationVastuMode } from './vastu/mode';

/**
 * BF-120 (D-BF-1200 to D-BF-1202, REVIEW): the checks in homeowner words. Pure: it reads the
 * findings `validatePlan` already raised (no second validation pass), the rule catalogue and the
 * plan, and turns each finding into a card with four plain statuses. Nothing here adds a rule or
 * changes a rule value; Advanced mode keeps showing the engine's own words and rule ids.
 *
 * Card text never shows a rule id or an engine word (`06` section 6); numbers come only from the
 * finding, the catalogue or the plan. The screening line travels with every check screen.
 */

/** The four statuses (copy deck `status.*`). */
export type CheckStatus = 'looks_good' | 'needs_attention' | 'important_issue' | 'not_checked';

/** Worst first: the order the list shows and the order the overall status is picked in. */
export const CHECK_STATUS_ORDER: readonly CheckStatus[] = [
  'important_issue',
  'needs_attention',
  'not_checked',
  'looks_good',
];

/** Required exact (copy deck `checks.screening`): on the list, every card detail and the pill. */
export const CHECKS_SCREENING_LINE = 'This is a screening check, not a building approval.';

/** Status words (copy deck `status.*`, required exact) and what each means. */
export const CHECK_STATUS_WORDS: Readonly<Record<CheckStatus, string>> = {
  important_issue: 'Important issue',
  needs_attention: 'Needs attention',
  not_checked: 'Not checked',
  looks_good: 'Looks good',
};

/** Section heads of the list (sentence case, `08` of the prompt). */
export const CHECK_SECTION_HEADS: Readonly<Record<CheckStatus, string>> = {
  important_issue: 'Important issues',
  needs_attention: 'Needs attention',
  not_checked: 'Not checked',
  looks_good: 'Looks good',
};

export const VERIFIED_WORDS = {
  yes: 'Source checked',
  no: 'Source not yet checked',
} as const;

/** A finding whose rule id the catalogue does not hold (requirement 14). */
export const UNKNOWN_FINDING_TITLE = 'Tatva found something to look at here.';
const UNKNOWN_NEXT = 'Look at this part of the plan, or open Advanced editing for the details.';

/** The one sentence every site rule's next step carries (requirement 5). */
export const SITE_NEXT = 'Ask your architect or the local authority to confirm.';

/**
 * D-BF-1201: the `info` rule ids shown under Needs attention, because the person can act on them.
 * Every other `info` finding is a note inside Looks good. A fixed set, not a catalogue field; the
 * test lists every `info` rule id with its place, so a new `info` rule fails until it is placed.
 */
export const INFO_ACT_ON: ReadonlySet<string> = new Set([
  // Where north is and the facing disagree: the person chooses which is right.
  'PL-NORTH-01',
  // Guessed wall lengths: the person measures them.
  'PL-MEAS-01',
  // A spiral stair Tatva cannot check yet.
  'PL-STAIR-07',
  // Two site rules could apply, so the check is skipped until one is chosen.
  'PL-SITE-01',
  'PL-SITE-02',
  'PL-SITE-03',
  'PL-SITE-04',
  // The road side of the plot is not set.
  'PL-SITE-05',
  // DS-053 (BF-141): step-free advice the person can act on, and a check that could not run.
  'PL-ACC-01',
  'PL-ACC-02',
  'PL-CHECK-ERR',
]);

/** The `info` rule ids that are notes (Looks good). Listed so the test can hold the split. */
export const INFO_NOTES: ReadonlySet<string> = new Set([
  'PL-GEO-06',
  'PL-SITE-06',
  'PL-WET-02',
  'PL-WET-03',
  'PL-VASTU-01',
  'PL-VASTU-02',
  'PL-VASTU-03',
  'VR-ROOM-02',
  'VR-ROOM-05',
  'VR-ROOM-07',
  // BF-195: the SD-13 option A rules that can raise a finding.
  'VR-ENT-01',
  'VR-ENT-04',
  'VR-ROOM-01',
  'VR-ROOM-06',
  'VR-ROOM-11',
  'VR-ROOM-15',
  'VR-STAIR-02',
  'VR-OPEN-02',
]);

/** A rule's homeowner words: a plain title (at most 60 characters) and what to do next. */
export interface PlainRuleWords {
  plain_title: string;
  next_step: string;
}

const VASTU_NEXT =
  'If this matters to you, look at another design or move the room. It is a preference, not a building rule.';
const SIZE_NEXT = 'Make the room larger, or ask your architect to look at it.';

/**
 * Requirement 5: the plain title and next step for every catalogue id. A next step never gives
 * structural, legal or building-permission advice; site rules send the person to their architect
 * or the local authority.
 */
export const PLAIN_RULE_WORDS: Readonly<Record<string, PlainRuleWords>> = Object.freeze({
  'PL-GEO-01': {
    plain_title: 'A room is not fully closed by walls',
    next_step: 'Close the walls around this room in Advanced editing.',
  },
  'PL-GEO-02': {
    plain_title: 'Two walls are drawn on top of each other',
    next_step: 'Remove one of the two walls in Advanced editing.',
  },
  'PL-GEO-03': {
    plain_title: 'A door or window does not fit its wall',
    next_step: 'Make the door or window narrower, or move it along the wall.',
  },
  'PL-GEO-04': {
    plain_title: 'A room cannot be reached from the main door',
    next_step: 'Add a door so this room can be reached from the rest of the home.',
  },
  'PL-GEO-05': {
    plain_title: 'Part of the house is outside the plot',
    next_step: 'Move or shorten the walls so the house sits inside the plot.',
  },
  'PL-GEO-06': {
    plain_title: 'A corner is drawn in a simpler way',
    next_step: 'Nothing to do. Sizes close to this corner may be slightly off.',
  },
  'PL-COL-01': {
    plain_title: 'A column sits over a door or window',
    next_step: 'Move the column, or the door or window, so they do not overlap.',
  },
  'RM-01': {
    plain_title: 'A living room or bedroom is smaller than the minimum',
    next_step: SIZE_NEXT,
  },
  'RM-02': {
    plain_title: 'The kitchen is smaller than the minimum',
    next_step: 'Make the kitchen larger, or ask your architect to look at it.',
  },
  'RM-04': {
    plain_title: 'A bathroom is smaller than the minimum',
    next_step: 'Make the bathroom larger, or ask your architect to look at it.',
  },
  'PL-DOOR-01': {
    plain_title: 'A door is narrower than the minimum',
    next_step: 'Make the door wider.',
  },
  'PL-WIN-01': {
    plain_title: 'A room has too little window for daylight',
    next_step: 'Add a window, or make the windows in this room larger.',
  },
  'PL-MEAS-01': {
    plain_title: 'Some wall lengths are guesses and need checking',
    next_step: 'Measure these walls and type their lengths in Advanced editing.',
  },
  'PL-VASTU-01': {
    plain_title: 'Kitchen is not in the south-east (Vastu preference)',
    next_step: VASTU_NEXT,
  },
  'PL-VASTU-02': {
    plain_title: 'Master bedroom is not in the south-west (Vastu preference)',
    next_step: VASTU_NEXT,
  },
  'PL-VASTU-03': {
    plain_title: 'Pooja room is not in the north-east (Vastu preference)',
    next_step: VASTU_NEXT,
  },
  'VR-ROOM-05': {
    plain_title: 'Kitchen is not in the south-east (Vastu preference)',
    next_step: VASTU_NEXT,
  },
  'VR-ROOM-02': {
    plain_title: 'Master bedroom is not in the south-west (Vastu preference)',
    next_step: VASTU_NEXT,
  },
  'VR-ROOM-07': {
    plain_title: 'Pooja room is not in the north-east (Vastu preference)',
    next_step: VASTU_NEXT,
  },
  'VR-ENT-01': {
    plain_title: 'Main door is not north, east or north-east (Vastu)',
    next_step: VASTU_NEXT,
  },
  'VR-ENT-04': {
    plain_title: 'Main door is in the south-west (Vastu preference)',
    next_step: VASTU_NEXT,
  },
  'VR-ROOM-01': {
    plain_title: 'Living room is not where guides place it (Vastu preference)',
    next_step: VASTU_NEXT,
  },
  'VR-ROOM-06': {
    plain_title: 'Kitchen is in the north-east or south-west (Vastu)',
    next_step: VASTU_NEXT,
  },
  'VR-ROOM-11': {
    plain_title: 'Bathroom is not where guides place it (Vastu preference)',
    next_step: VASTU_NEXT,
  },
  'VR-ROOM-15': {
    plain_title: 'A bedroom is in the south-east (Vastu preference)',
    next_step: VASTU_NEXT,
  },
  'VR-STAIR-02': {
    plain_title: 'Staircase is in the north-east (Vastu preference)',
    next_step: VASTU_NEXT,
  },
  'VR-OPEN-02': {
    plain_title: 'Balcony is not on the north or east (Vastu preference)',
    next_step: VASTU_NEXT,
  },
  'PL-NORTH-01': {
    plain_title: 'Where north is does not match the way the front faces',
    next_step: 'Check which way the front of the house faces, and where north is.',
  },
  'PL-STAIR-01': {
    plain_title: 'A stair step is taller than the limit',
    next_step: 'Give the stair more steps, so each step is lower.',
  },
  'PL-STAIR-02': {
    plain_title: 'A stair step is not deep enough',
    next_step: 'Make the stair longer, so each step is deeper.',
  },
  'PL-STAIR-03': {
    plain_title: 'A stair is narrower than the minimum',
    next_step: 'Make the stair wider.',
  },
  'PL-STAIR-04': {
    plain_title: 'A stair landing is not deep enough',
    next_step: 'Make the landing at least as deep as the stair is wide.',
  },
  'PL-STAIR-05': {
    plain_title: 'A stair has too many steps without a landing',
    next_step: 'Add a landing partway up the stair.',
  },
  'PL-STAIR-06': {
    plain_title: 'A stair does not start and end inside rooms',
    next_step: 'Move the stair so both of its ends sit inside rooms.',
  },
  'PL-STAIR-07': {
    plain_title: 'A spiral stair is not checked',
    next_step: 'Ask your architect to look at the spiral stair.',
  },
  'PL-VOID-01': {
    plain_title: 'The floor above has no opening for the stair',
    next_step: 'Add an opening in the floor above the stair, at least as large as the stair.',
  },
  'PL-VOID-02': {
    plain_title: "A floor opening crosses a room's walls",
    next_step: 'Move the floor opening or the wall, so the opening sits inside one room.',
  },
  'PL-VOID-03': {
    plain_title: 'A floor opening is outside the home',
    next_step: 'Move the floor opening inside the outer walls, or remove it.',
  },
  'PL-LVL-01': {
    plain_title: 'The floors do not stack neatly',
    next_step: 'Check the floor heights in Advanced editing.',
  },
  'PL-SITE-01': {
    plain_title: 'The house reaches into the open space at the plot edges',
    next_step: `Move the walls in from the plot edges. ${SITE_NEXT}`,
  },
  'PL-SITE-02': {
    plain_title: 'The house may cover too much of the plot',
    next_step: `Make the ground floor smaller. ${SITE_NEXT}`,
  },
  'PL-SITE-03': {
    plain_title: 'The total built area may be more than the limit',
    next_step: `Make the floors smaller, or have fewer floors. ${SITE_NEXT}`,
  },
  'PL-SITE-04': {
    plain_title: 'The house may be too tall or have too many floors',
    next_step: `Have fewer floors, or lower the floor heights. ${SITE_NEXT}`,
  },
  'PL-SITE-05': {
    plain_title: 'The road side of the plot is not set',
    next_step: `Set which side of the plot faces the road. ${SITE_NEXT}`,
  },
  'PL-SITE-06': {
    plain_title: "The plot's rules came from an older list",
    next_step: `Nothing to change now. ${SITE_NEXT}`,
  },
  'PL-WET-01': {
    plain_title: 'A bathroom or kitchen is far from the other wet rooms',
    next_step:
      'If you can, place it next to another bathroom, kitchen or utility. A plumber designs the pipes.',
  },
  'PL-WET-02': {
    plain_title: 'Two wet rooms share a wall, likely for pipes',
    next_step: 'Nothing to change. Show your plumber which walls these are.',
  },
  'PL-WET-03': {
    plain_title: 'A bathroom or kitchen sits above another room',
    next_step: 'Ask your plumber or architect how water will be kept from the room below.',
  },
  'PL-KIT-01': {
    plain_title: 'The kitchen work triangle does not fit well',
    next_step: 'Try another place for the sink, hob or fridge, or another kitchen shape.',
  },
  'PL-KIT-02': {
    plain_title: 'The kitchen counter may be too short',
    next_step: 'Make the kitchen longer along one wall.',
  },
  // Copy deck `finding.bath_air.*`.
  'PL-VENT-01': {
    plain_title: 'The bathroom has no window or exhaust fan',
    next_step: 'Add an exhaust fan, or move the bathroom to an outside wall.',
  },
  'PL-VENT-02': {
    plain_title: 'The kitchen has no window to the outside',
    next_step: 'Move the kitchen to an outside wall and give it a window.',
  },
  // BF-090 finding titles (prompt section 8).
  'PL-FURN-01': {
    plain_title: 'Two pieces overlap',
    next_step: 'Move or turn one of the pieces so they do not overlap.',
  },
  'PL-FURN-02': {
    plain_title: 'A piece goes through a wall',
    next_step: 'Move the piece fully inside its room.',
  },
  'PL-FURN-03': {
    plain_title: 'A piece blocks a door',
    next_step: 'Move the piece out of the way of the door.',
  },
  'PL-FURN-04': {
    plain_title: 'Not enough walking space',
    next_step: 'Move the piece, or choose a smaller one, to leave more space around it.',
  },
  // DS-053 (BF-141): circulation and step-free living (advice).
  'PL-CIRC-01': {
    plain_title: 'A passage is narrow',
    next_step: 'Make the passage wider, or ask your architect if the width is enough.',
  },
  'PL-ACC-01': {
    plain_title: 'A door is narrow for a wheelchair',
    next_step: 'Make the door wider if anyone at home uses a wheelchair or a walker.',
  },
  'PL-ACC-02': {
    plain_title: 'No space to turn a wheelchair',
    next_step: 'Move furniture or make the room larger if anyone at home uses a wheelchair.',
  },
  'PL-CHECK-ERR': {
    plain_title: 'One check could not run',
    next_step: 'Tidy the walls and rooms here, then look at the checks again.',
  },
  'PL-GEN-ROOMS': {
    plain_title: "Room sizes started from Tatva's room table",
    next_step: 'Nothing to do. Change any room size you like.',
  },
  'PL-GEN-SCORE': {
    plain_title: 'How Tatva ranked this design',
    next_step: 'Nothing to do.',
  },
  'PL-GEN-STAIR': {
    plain_title: 'The floors are not joined by a stair',
    next_step: 'Add a stair between the floors.',
  },
  'PL-GEN-ADJ': {
    plain_title: 'Rooms that should touch do not',
    next_step: 'Move the rooms so they touch, for example a bedroom and its bathroom.',
  },
});

/**
 * Where the catalogue's own words use an engine word (`06` section 6), the card shows these
 * instead. The catalogue (and Advanced) keep the originals.
 */
export const PLAIN_RULE_NAME: Readonly<Record<string, string>> = Object.freeze({
  'PL-SITE-01': 'Open space at the edges of the plot',
  'PL-SITE-02': 'How much of the plot the house may cover',
  'PL-SITE-03': 'Total built area for the plot',
  'PL-NORTH-01': 'Where north is and which way the front faces',
});

export const PLAIN_WHY: Readonly<Record<string, string>> = Object.freeze({
  'PL-SITE-01':
    'This is screening only: the open space you must leave at the edge of the plot comes from the local rules named on the finding, and your local authority has the final word.',
  'PL-SITE-05':
    'Without the road side, Tatva cannot tell the open space at the front of the plot from the open space at the back.',
  'PL-NORTH-01':
    'Tatva never guesses which way the house faces, so it shows both and leaves the choice to you.',
  'PL-MEAS-01': 'A guessed length is not a measurement. Confirm it before anything is built.',
});

export interface FindingCardData {
  /** Stable within one view (for React keys). */
  key: string;
  status: CheckStatus;
  /** True for an `info` finding shown as a note inside Looks good. */
  note: boolean;
  title: string;
  /** Where on the plan, from the element names (and the floor on a plan with floors). */
  where: string | null;
  why: string;
  /** The rule name and its source with edition and read date, from the catalogue or finding. */
  rule_line: string;
  /** Null when the check has no source (it is measured from the drawing). */
  verified: boolean | null;
  next_step: string;
  element_ids: string[];
  level_id: string | null;
  /** The engine's finding, kept for "Why?" (never shown as it is in Simple). */
  finding: PlanFinding;
}

export interface NotCheckedItem {
  key: string;
  title: string;
  where: string | null;
  why: string;
  next_step: string;
  element_ids: string[];
  level_id: string | null;
  /**
   * BF-121: which rules this check would use, attached to BF-120's own item (no second item), for
   * example "Rules that will be used: National guidance: Model Building Bye-Laws 2016."
   */
  rule_set?: string;
}

export interface ChecksView {
  /** The plan has no walls and no rooms: nothing was checked. */
  empty: boolean;
  overall: CheckStatus;
  counts: Record<CheckStatus, number>;
  cards: FindingCardData[];
  not_checked: NotCheckedItem[];
  /** BF-121: the rule books behind these checks (plot limits, then room sizes). */
  rule_sets?: RuleSetInUse[];
}

export interface ChecksViewOptions extends RuleSetsInUseOptions {
  /** Called once for each finding whose rule id the catalogue does not hold. */
  onUnknownRule?: (ruleId: string) => void;
  /** BF-121: the person's requirements, for the typed city (only its alias match is used). */
  requirements?: Pick<HomeRequirements, 'city' | 'city_rule_set_id'> | null;
  /**
   * BF-193 (D-BF-1932, REVIEW): Vastu findings and the "Vastu was not checked" item leave the
   * building checks for the separate Vastu section, so they never change the pill's count.
   */
  separateVastu?: boolean;
}

/** BF-121: the reason attached to the site Not checked item. */
export const RULE_SET_REASON = 'Rules that will be used: {title}.';

/** BF-193: a Vastu finding (the old preference ids and the engine v2 ids). */
export const isVastuRuleId = (id: string): boolean => /^(?:PL-VASTU-|VR-)/.test(id);

/** Copy deck `finding.setback.*` (the Not checked example). */
export const NOT_CHECKED_SITE: Omit<NotCheckedItem, 'key' | 'element_ids' | 'level_id'> = {
  title: 'Open space at the edges of the plot',
  where: null,
  why: "The open space you must leave at the edge of the plot depends on your city's building rules. Tatva does not know your city yet.",
  next_step: 'Tell Tatva your city',
};

export const NOT_CHECKED_VASTU: Omit<NotCheckedItem, 'key' | 'element_ids' | 'level_id'> = {
  title: 'Where north is is not known, so Vastu was not checked.',
  where: null,
  // Copy deck `vastu.not_evaluated_north`.
  why: 'Tatva does not know where north is, so it cannot check directions. Tatva never guesses a direction.',
  next_step: 'Tell Tatva which way the front of your house faces.',
};

export const NOT_CHECKED_ROOM = {
  title: 'This room could not be checked. Check its walls.',
  why: 'A room that is not closed by walls has no floor area Tatva can measure, so its size, windows and doors were not checked.',
  next_step: 'Close the walls around this room in Advanced editing.',
} as const;

/** The status of one finding (D-BF-1200). */
export function findingStatus(f: Pick<PlanFinding, 'severity' | 'rule_id'>): CheckStatus {
  if (f.severity === 'error') return 'important_issue';
  if (f.severity === 'warning') return 'needs_attention';
  return INFO_ACT_ON.has(f.rule_id) ? 'needs_attention' : 'looks_good';
}

/** The pill and list's overall status: the worst present. */
export function overallStatus(counts: Record<CheckStatus, number>): CheckStatus {
  for (const s of CHECK_STATUS_ORDER.slice(0, 3)) if (counts[s] > 0) return s;
  return 'looks_good';
}

function whereOf(
  scene: PlanScene,
  names: Readonly<Record<string, string>>,
  ids: readonly string[],
  levelId: string | null,
): string | null {
  const named = [...new Set(ids.map((id) => names[id]).filter((n): n is string => Boolean(n)))];
  const parts: string[] = named.slice(0, 4);
  if (!parts.length) {
    const walls = ids.filter((id) => scene.walls.some((w) => w.id === id)).length;
    const openings = ids.filter((id) => scene.openings.some((o) => o.id === id)).length;
    if (walls) parts.push(walls === 1 ? 'A wall' : 'Some walls');
    if (openings) parts.push(openings === 1 ? 'A door or window' : 'Some doors or windows');
  }
  const floor =
    scene.levels.length > 1 && levelId
      ? scene.levels.find((l) => l.id === levelId)?.name
      : undefined;
  if (floor && !parts.includes(floor)) parts.push(floor);
  return parts.length ? parts.join(', ') : null;
}

/**
 * A source line as a homeowner reads it: the document, edition, clause, link and read date stay;
 * Tatva's internal references (research file paths, rule row ids, decision ids) are taken out.
 * Only removes text, so every number left is still the source's own.
 */
export function plainSource(source: string): string {
  return source
    .replace(/\s*\bvia\s+TATVA-DOCS\/\S+/g, '')
    .replace(/TATVA-DOCS\/\S+\s*/g, '')
    .replace(/\s*\((?:DS-|D-DS-|29-KB|spec\s)[^)]*\)/g, '')
    .replace(/[;,]?\s*\bD-DS-\d+\b/g, '')
    .replace(/\b(?:PL|RM|VR)-[A-Z0-9]+(?:-\d+)?:?\s*/g, '')
    .replace(/\s{2,}/g, ' ')
    .replace(/\s+([,;.)])/g, '$1')
    .replace(/,\s*\(/g, ' (')
    .replace(/^[\s,;:]+|[\s,;:]+$/g, '')
    .trim();
}

/** "{rule}. Source: {source}." (copy deck `finding.rule_source`; edition is inside the source). */
export function ruleLine(entry: PlanRuleEntry, finding: PlanFinding | null): string {
  const name = PLAIN_RULE_NAME[entry.id] ?? entry.title;
  const raw = displaySource(entry, finding);
  const source = raw ? plainSource(raw) : null;
  if (source) return `${name}. Source: ${source.replace(/\.$/, '')}.`;
  return entry.basis === 'geometric'
    ? `${name}. Measured from your plan.`
    : `${name}. No source recorded yet.`;
}

function cardOf(
  f: PlanFinding,
  i: number,
  scene: PlanScene,
  names: Readonly<Record<string, string>>,
  opts: ChecksViewOptions,
): FindingCardData {
  const status = findingStatus(f);
  const level_id = f.level_id ?? null;
  const base = {
    key: `${f.rule_id}:${i}`,
    status,
    note: f.severity === 'info' && status === 'looks_good',
    where: whereOf(scene, names, f.element_ids, level_id),
    element_ids: [...f.element_ids],
    level_id,
    finding: f,
  };
  const entry = planRuleEntry(f.rule_id);
  const words = PLAIN_RULE_WORDS[f.rule_id];
  if (!entry || !words) {
    opts.onUnknownRule?.(f.rule_id);
    return {
      ...base,
      title: UNKNOWN_FINDING_TITLE,
      why: NO_EXPLANATION_TEXT,
      rule_line: NO_EXPLANATION_TEXT,
      verified: null,
      next_step: UNKNOWN_NEXT,
    };
  }
  const source = displaySource(entry, f);
  return {
    ...base,
    title: words.plain_title,
    why: PLAIN_WHY[f.rule_id] ?? entry.why_it_matters,
    rule_line: ruleLine(entry, f),
    verified: source ? entry.verified : null,
    next_step: words.next_step,
  };
}

/**
 * Not checked items come from the view, not from findings (requirement 3): site checks with no
 * site set; Vastu, when the person asked for it, with neither facing nor north known; a check
 * family whose catalogue entry should carry a source and has none; and each room not closed by
 * walls, which the other checks skip.
 */
function notCheckedItems(
  scene: PlanScene,
  findings: readonly PlanFinding[],
  ruleSets: readonly RuleSetInUse[],
): NotCheckedItem[] {
  const out: NotCheckedItem[] = [];
  if (!scene.site) {
    const plot = ruleSets.find((r) => r.scope === 'plot');
    out.push({
      key: 'site',
      ...NOT_CHECKED_SITE,
      element_ids: [],
      level_id: null,
      ...(plot ? { rule_set: RULE_SET_REASON.replace('{title}', plot.title) } : {}),
    });
  }
  // BF-121 requirement 4: a plot limit with no rule in the set in use (only with a site).
  for (const m of missingSiteRules(scene))
    out.push({
      key: m.key,
      title: m.title,
      where: null,
      why: m.why,
      next_step: SITE_NEXT,
      element_ids: [],
      level_id: null,
    });
  if (generationVastuMode(scene.brief) !== 'off' && !planNorth(scene))
    out.push({ key: 'vastu', ...NOT_CHECKED_VASTU, element_ids: [], level_id: null });
  for (const entry of Object.values(PLAN_RULE_CATALOGUE)) {
    if (entry.kind !== 'check' || entry.basis === 'geometric' || entry.basis === 'preference')
      continue;
    if (entry.source_from !== 'catalogue' || entry.source !== null) continue;
    const words = PLAIN_RULE_WORDS[entry.id];
    out.push({
      key: `source:${entry.id}`,
      title: words?.plain_title ?? entry.title,
      where: null,
      why: 'The rule for this check has no source yet, so Tatva did not check it.',
      next_step: words?.next_step ?? UNKNOWN_NEXT,
      element_ids: [],
      level_id: null,
    });
  }
  const names = planElementNames(scene);
  const seen = new Set<string>();
  for (const f of findings) {
    if (f.rule_id !== 'PL-GEO-01') continue;
    for (const id of f.element_ids) {
      if (seen.has(id) || !scene.rooms.some((r) => r.id === id)) continue;
      seen.add(id);
      const level_id = f.level_id ?? null;
      out.push({
        key: `room:${id}`,
        title: NOT_CHECKED_ROOM.title,
        where: whereOf(scene, names, [id], level_id),
        why: NOT_CHECKED_ROOM.why,
        next_step: NOT_CHECKED_ROOM.next_step,
        element_ids: [id],
        level_id,
      });
    }
  }
  return out;
}

/** Worst first, then in the order the engine raised them. */
const RANK: Record<CheckStatus, number> = {
  important_issue: 0,
  needs_attention: 1,
  not_checked: 2,
  looks_good: 3,
};

/**
 * The checks in homeowner words for `scene`, from the findings `validatePlan` raised for it.
 * Counts: important issues and attention items are cards; not checked are the view's own items;
 * looks good counts the notes.
 */
export function checksView(
  scene: PlanScene,
  findings: readonly PlanFinding[],
  opts: ChecksViewOptions = {},
): ChecksView {
  const empty = scene.walls.length === 0 && scene.rooms.length === 0;
  const names = planElementNames(scene);
  const kept = opts.separateVastu ? findings.filter((f) => !isVastuRuleId(f.rule_id)) : findings;
  const cards = kept
    .map((f, i) => cardOf(f, i, scene, names, opts))
    .map((c, i) => ({ c, i }))
    .sort((a, b) => RANK[a.c.status] - RANK[b.c.status] || a.i - b.i)
    .map(({ c }) => c);
  const rule_sets = ruleSetsInUse(scene, opts.requirements ?? null, opts);
  const not_checked = empty
    ? []
    : notCheckedItems(scene, findings, rule_sets).filter(
        (n) => !(opts.separateVastu && n.key === 'vastu'),
      );
  const counts: Record<CheckStatus, number> = {
    important_issue: cards.filter((c) => c.status === 'important_issue').length,
    needs_attention: cards.filter((c) => c.status === 'needs_attention').length,
    not_checked: not_checked.length,
    looks_good: cards.filter((c) => c.status === 'looks_good').length,
  };
  return { empty, overall: overallStatus(counts), counts, cards, not_checked, rule_sets };
}

/** Every text a card shows, joined (for the word and number guards). */
export function cardText(c: FindingCardData | NotCheckedItem): string {
  const extra =
    'rule_line' in c
      ? [c.rule_line, c.verified === null ? '' : VERIFIED_WORDS[c.verified ? 'yes' : 'no']]
      : [];
  return [c.title, c.where ?? '', c.why, ...extra, c.next_step].filter(Boolean).join('\n');
}

/** The plain words as a Markdown table (for `docs/plan-rules.md`), in catalogue order. */
export function plainRuleWordsTable(): string {
  const cell = (s: string) => s.replace(/\|/g, '\\|');
  const rows = Object.keys(PLAN_RULE_CATALOGUE).map((id) => {
    const w = PLAIN_RULE_WORDS[id];
    const status = INFO_ACT_ON.has(id) ? 'Needs attention' : INFO_NOTES.has(id) ? 'Note' : '';
    return `| ${id} | ${cell(w?.plain_title ?? '')} | ${cell(w?.next_step ?? '')} | ${status} |`;
  });
  return [
    '| Id | Plain title | Next step | When raised as info |',
    '|---|---|---|---|',
    ...rows,
  ].join('\n');
}

/*
 * AHS-P03.3: the parts section. The part checks (AHS-P02.8 `partChecks`, doc 20 layers 1 to 3) in
 * plain words, with the same severity mapping as the plan checks (`findingStatus`). Each sentence is
 * written here from the rule id, the part names and the code-computed numbers; a finding's engine
 * message is never shown (a plan message can carry a person's labels, and the layer 2 messages use
 * engine words). No sentence says a piece is strong, stable, buildable or safe (P5).
 */

/** A part's name for a sentence (`partPlainName` in `parts/inspection-view.ts`). */
export type PartNamer = (partId: string) => string;

/** "0.01 mm", "0.5 mm", "12 mm": two decimals under 1 mm, one under 10 mm, whole from 10 up. */
export function partLength(mm: number): string {
  const v = Math.abs(mm);
  if (v >= 10) return `${Math.round(v).toLocaleString('en-IN')} mm`;
  return v >= 1 ? `${Math.round(v * 10) / 10} mm` : `${Math.round(v * 100) / 100} mm`;
}

/** Layer 1 rules (the parts list): what went wrong, in plain words. `{a}` is the part. */
export const PART_SPEC_RULE_WORDS: Readonly<Record<string, string>> = Object.freeze({
  'PS-01': 'A setting of this piece is missing or is not one Tatva knows.',
  'PS-02': 'Two parts in the parts list have the same name.',
  'PS-03': 'A size of this piece is outside the range this kind of piece allows.',
  'PS-04': 'The parts list does not fit the size of the piece.',
  'PS-05': 'The parts list does not fit the size of the piece.',
  'PS-06': '{a} has a cut that ends exactly on a face, so the cut may not go through.',
  'PS-07': '{a} has a rounded edge that is too large for its size.',
  'PS-08': '{a} repeats past the edge of the piece.',
  'PS-09': '{a} has a finish with no colour sample, so it is drawn in the default colour.',
  'PS-10': '{a} uses a board thickness that is not a common stock size.',
  'PS-12': 'A size of this piece is outside the usual range for this kind of piece.',
  'PS-13': 'The parts list names a part that holds another in the wrong order.',
  'PS-14': '{a} sticks out of the part that holds it.',
  'PS-15': 'Two parts of this piece are in the same place.',
  'PS-16': '{a} has a moulding or turned shape the 3D engine cannot draw yet.',
  'PS-17': '{a} has a moulding or turned shape that does not fit how it is laid out.',
  'PS-18': 'A modelling operation on this piece (cut-out, mirror or array) does not fit it.',
  'G-12': 'Some parts of this piece would run into each other at these sizes.',
  'CAB-03': 'A cabinet in this run does not fit its place.',
  'CAB-06': 'A cabinet in this run does not fit its place.',
});

/** Layer 1 warnings whose words differ from the refusal (a review figure, not a limit). */
export const PART_SPEC_WARNING_WORDS: Readonly<Record<string, string>> = Object.freeze({
  'PS-03': 'A size of this piece is past a figure Tatva asks a professional to review.',
  'PS-14': '{a} sticks out of the part that holds it.',
  'PS-16': '{a} is drawn as a plain block: its moulding or turned shape is not shown.',
});

const PART_SPEC_FALLBACK = 'Something in the parts list of this piece needs a look.';

/** Layer 2 and the plan size rule, from the computed numbers. */
function inspectionSentence(f: PartFinding, a: string, b: string): string {
  const m = f.measured;
  switch (f.rule_id) {
    case 'G-02':
      return `${a} is not a closed solid in the 3D preview.`;
    case 'G-03':
      if (m === null)
        return f.message.includes('not in the spec')
          ? `${a} is in the 3D preview but not in the parts list.`
          : `${a} is missing from the 3D preview.`;
      return `${a} is ${partLength(m)} away from where the parts list puts it.`;
    case 'G-04':
      if (f.unit === 'ratio') return 'The 3D preview would have to be stretched to fit the plan.';
      if (m === null) return 'The 3D preview has no outer size.';
      return `The outer size of the 3D preview is ${partLength(m)} off the size of the piece.`;
    case 'G-05':
      return `${a} has a different volume in the 3D preview than its shape gives.`;
    case 'G-06':
      return `${a} and ${b} overlap by ${m === null ? 'some amount' : pieceVolume(m)}.`;
    case 'G-07':
      return m !== null && f.allowed !== null && m <= f.allowed
        ? `${a} meets ${b} only at an edge or a corner, not along a face.`
        : `${a} should rest on ${b} but is ${m === null ? 'apart from it' : `${partLength(m)} away`}.`;
    case 'G-08':
      return `${a} does not touch the rest of the piece.`;
    case 'G-09':
      return `${a} has ${m === null ? 'too many' : m.toLocaleString('en-IN')} faces in the 3D preview, more than the limit.`;
    case 'PART-PLAN-01':
      return `The size of this piece on the plan differs from the outer size of its parts${m === null ? '' : ` by ${partLength(m)}`}.`;
    default:
      return 'The 3D preview of this piece needs a look.';
  }
}

/**
 * AHS-P04.6: the assembly rules (AS-01 to AS-07 on the parts list, AS-08 in the room), from the
 * computed numbers. AS-07 and AS-08 are proposals and estimates, so they say so.
 */
function assemblySentence(f: PartFinding, a: string, b: string): string {
  const m = f.measured;
  const len = (v: number | null) => (v === null ? 'some distance' : partLength(v));
  switch (f.rule_id) {
    case 'AS-01':
      return `${a} and ${b} overlap by ${m === null ? 'some amount' : pieceVolume(m)} in the parts list.`;
    case 'AS-02':
      return m !== null && f.allowed !== null && m <= f.allowed
        ? `${a} meets ${b} only at an edge or a corner, not along a face.`
        : `${a} should rest on ${b} but the parts list puts it ${len(m)} away.`;
    case 'AS-03':
      return `${a} does not touch the rest of the piece.`;
    case 'AS-04':
      return f.part_id
        ? `${a} is a drawer front with no drawer box behind it.`
        : `This piece is missing parts it needs${m !== null && f.allowed !== null ? ` (it has ${m} of the ${f.allowed} it needs)` : ''}.`;
    case 'AS-05':
      return `${a} runs ${len(m)} past the cabinet it slides into.`;
    case 'AS-06':
      return `${a} sits ${len(m)} outside the cabinet that holds it.`;
    case 'AS-07':
      return `${a} is ${len(m)} wide. A door this wide usually takes one more hinge, so ask a professional (650 mm is a proposed figure).`;
    case 'AS-08':
      return `The drawers or doors need about ${len(f.allowed)} in front to open; ${len(m)} is clear (an estimate).`;
    default:
      return PART_SPEC_FALLBACK;
  }
}

const ASSEMBLY_RULE = /^AS-0[1-8]$/;

/** One part finding as a plain sentence. Part names come from `name`; no engine text is copied. */
export function partFindingSentence(f: PartFinding, name: PartNamer): string {
  const a = f.part_id ? name(f.part_id) : 'This piece';
  const b = f.other_part_id ? name(f.other_part_id) : 'another part';
  if (ASSEMBLY_RULE.test(f.rule_id)) return assemblySentence(f, a, b);
  if (f.layer === 1) {
    const w =
      (f.severity === 'error' ? undefined : PART_SPEC_WARNING_WORDS[f.rule_id]) ??
      PART_SPEC_RULE_WORDS[f.rule_id] ??
      PART_SPEC_FALLBACK;
    return w.replace('{a}', a);
  }
  if (f.layer === 2 || f.rule_id === 'PART-PLAN-01') return inspectionSentence(f, a, b);
  const title = PLAIN_RULE_WORDS[f.rule_id]?.plain_title;
  return title ? `${title}.` : UNKNOWN_FINDING_TITLE;
}

/** The allowed value in its unit, or null when it has no plain form. */
function allowedText(f: PartFinding): string | null {
  const v = f.allowed;
  if (v === null) return null;
  if (f.unit === 'mm') return partLength(v);
  if (f.unit === 'mm3') return `${v.toLocaleString('en-IN')} mm³`;
  if (f.unit === 'count') return v.toLocaleString('en-IN');
  return null;
}

const PART_BASIS_WORDS: Readonly<Record<PartFinding['basis'], string>> = {
  geometric: 'worked out from the sizes',
  regulation: 'a building rule',
  guideline: 'a guideline',
  assumption: 'a common size, not a rule',
  preference: 'a preference',
};

/**
 * The rule and basis line under a part finding: "Rule G-06. Measured from the 3D preview, against
 * a proposed limit of 1 mm³." Every limit is a proposal (doc 20 section 8b, D-AHS-10).
 */
export function partRuleLine(f: PartFinding): string {
  const limit = allowedText(f);
  if (f.layer === 2)
    return `Rule ${f.rule_id}. Measured from the 3D preview${limit ? `, against a proposed limit of ${limit}` : ''}.`;
  if (f.layer === 1)
    return `Rule ${f.rule_id}. Checked on the parts list (${PART_BASIS_WORDS[f.basis]}).`;
  return `Rule ${f.rule_id}. Checked on your plan (${PART_BASIS_WORDS[f.basis]}).`;
}
