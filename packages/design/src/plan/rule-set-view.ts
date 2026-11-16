import type { HomeRequirements, PlanScene } from '@tatva/contracts';
import { CITY_ROOM_OVERRIDES, planCityId } from './india/rooms';
import { sourceRef } from './india/sources';
import { planRuleEntry } from './rule-catalogue';
import { resolveSiteRules, ruleSetIsDue } from './site';
import {
  CITY_RULE_SET_ALIASES,
  CITY_RULE_SETS,
  type CityRuleSetAliases,
  matchCityRuleSet,
  NATIONAL_RULE_SET,
  readableDate,
  ruleSetEdition,
  type SiteRuleSetData,
} from './site-rules';

/**
 * BF-121 (D-BF-1210 to D-BF-1213, REVIEW): which rule books the checks used, for the "Rules used
 * for these checks" card. Pure: it reads the plan's site rule set, the typed city (matched only
 * through the fixed alias table), the room minimum source and the review dates. It adds no rule
 * and changes no value; every title, edition and date is the rule data's own.
 *
 * Plot limits use the site's chosen set (national guidance, a city set, or the person's own
 * numbers). Room sizes use the Haryana Building Code 2017 minimums for every plan, whatever the
 * city, until a city has its own checked room minimums (`CITY_ROOM_OVERRIDES`).
 */

export type RuleSetScope = 'plot' | 'rooms';
export type RuleSetKind = 'national' | 'city' | 'state_code' | 'your_numbers';

export interface RuleSetInUse {
  key: string;
  scope: RuleSetScope;
  kind: RuleSetKind;
  title: string;
  /** The edition the rows cite, or null (the person's own numbers). */
  edition: string | null;
  /** `SITE_RULES_VERSION` for a shipped site set, else null. */
  version: string | null;
  /** ISO date the source was read, or null when it is not recorded. */
  read_on: string | null;
  /** ISO date the source is due a re-read, or null when none is set. */
  review_due: string | null;
  /** True only when every row used is verified. False for the person's own numbers. */
  verified: boolean;
  /** True when `review_due` is past on the given day (matches PL-SITE-06). */
  due: boolean;
  /** False when no plot is set up yet, so these limits were not used on this plan. */
  checked: boolean;
  /** The exact line the card shows. */
  line: string;
  /** A plain note under the line (city match, fallback, room note), or null. */
  note: string | null;
}

/** Exact copy (`08` of the prompt; copy deck `rules.*`). */
export const RULE_SET_COPY = {
  title: 'Rules used for these checks',
  national:
    "Plot limits: National guidance: Model Building Bye-Laws 2016. This is a national model, not your city's own rules.",
  city: 'Plot limits: {title}, {edition}, read {date}.',
  your_numbers: 'Open space at the plot edges: your numbers, typed in plot setup.',
  your_limits: 'Plot limits: your numbers, typed in plot setup.',
  rooms:
    'Room sizes: Haryana Building Code 2017. Used for every city until Tatva has checked rules for yours.',
  rooms_city: 'Room sizes: {title}.',
  rooms_state: 'Room sizes: Haryana Building Code 2017, the state code that applies in {city}.',
  verified: 'Source checked',
  not_verified: 'Source not yet checked',
  due: 'These rules are due to be checked again.',
  city_no_match:
    'We do not have checked rules for {city} yet, so we use the national guidance. Your local authority has the final word.',
  city_match: 'We use {title} for your plot.',
  no_plan: 'Make or open a design to see its checks.',
  phone_line: 'Rules: national guidance',
  phone_line_city: 'Rules: {title}',
  phone_line_yours: 'Rules: your numbers',
  show_details: 'Show details',
  hide_details: 'Hide details',
  not_set_up: 'The plot is not set up yet, so these plot limits were not used.',
  no_rule_set: 'No rules were chosen in plot setup, so these plot limits were not used.',
  unavailable:
    'The rules chosen in plot setup are not in this version of Tatva, so the plot limits were not checked.',
} as const;

/** D-BF-1210: the note beside the room minimums. */
export const ROOM_MINIMUMS_NOTE = 'Used for every city until Tatva has checked rules for yours.';

const fill = (s: string, v: Record<string, string>) =>
  s.replace(/\{(\w+)\}/g, (m, k: string) => v[k] ?? m);

export interface RuleSetsInUseOptions {
  /** Today as YYYY-MM-DD, for the review date. Without it nothing is marked due. */
  today?: string;
  /** City sets and aliases (tests pass a fixture; the shipped data by default). */
  citySets?: readonly SiteRuleSetData[];
  cityAliases?: readonly CityRuleSetAliases[];
}

function shippedSet(
  data: SiteRuleSetData,
  scope: RuleSetScope,
  today: string | undefined,
  checked: boolean,
): RuleSetInUse {
  const city = data.kind === 'city';
  const edition = ruleSetEdition(data);
  return {
    key: `${scope}:${data.id}`,
    scope,
    kind: city ? 'city' : 'national',
    title: data.title,
    edition: edition || null,
    version: data.version,
    read_on: data.sources_read_on || null,
    review_due: data.review_due || null,
    verified: data.rows.length > 0 && data.rows.every((r) => r.verification === 'VERIFIED'),
    due: today ? ruleSetIsDue(data, today) : false,
    checked,
    line: city
      ? fill(RULE_SET_COPY.city, {
          title: data.title,
          edition,
          date: readableDate(data.sources_read_on),
        })
      : RULE_SET_COPY.national,
    note: checked ? null : RULE_SET_COPY.not_set_up,
  };
}

function yourNumbers(key: string, line: string): RuleSetInUse {
  return {
    key,
    scope: 'plot',
    kind: 'your_numbers',
    title: 'Your numbers, typed in plot setup',
    edition: null,
    version: null,
    read_on: null,
    review_due: null,
    verified: false,
    due: false,
    checked: true,
    line,
    note: null,
  };
}

/** The room minimums line: a city's own when the plan names a city with overrides, else HBC. */
function roomsInUse(
  scene: Pick<PlanScene, 'site'>,
  citySets: readonly SiteRuleSetData[],
  typedSet: SiteRuleSetData | null = null,
): RuleSetInUse {
  const cityId = planCityId(scene);
  const overrides = cityId ? CITY_ROOM_OVERRIDES[cityId] : undefined;
  const citySet = cityId ? citySets.find((s) => s.id === cityId) : undefined;
  if (overrides && Object.keys(overrides).length > 0 && citySet) {
    return {
      ...shippedSet(citySet, 'rooms', undefined, true),
      line: fill(RULE_SET_COPY.rooms_city, { title: citySet.title }),
    };
  }
  const hbc = sourceRef('hbc-2017');
  const entriesVerified = ['RM-01', 'RM-02', 'RM-04'].every(
    (id) => planRuleEntry(id)?.verified === true,
  );
  // BF-197 (D-BF-1975): a Haryana city (Gurugram) follows this state code, so the "every city"
  // note would be wrong there. The city comes from the plot's set, else the typed city's match.
  const plotSet = citySet ?? (cityId ? undefined : (typedSet ?? undefined));
  const stateCity =
    plotSet &&
    plotSet.rows.length > 0 &&
    plotSet.rows.every((r) => r.jurisdiction.state === 'Haryana')
      ? (plotSet.rows[0]!.jurisdiction.city ?? null)
      : null;
  return {
    key: 'rooms:hbc-2017',
    scope: 'rooms',
    kind: 'state_code',
    title: hbc?.title ?? 'Haryana Building Code 2017',
    edition: hbc?.edition_or_date ?? null,
    version: null,
    read_on: hbc?.accessed ?? null,
    review_due: null,
    verified: hbc?.verified === true && entriesVerified,
    due: false,
    checked: true,
    line: stateCity ? fill(RULE_SET_COPY.rooms_state, { city: stateCity }) : RULE_SET_COPY.rooms,
    note: stateCity ? null : ROOM_MINIMUMS_NOTE,
  };
}

/** The city sentence for the typed city: matched, or not matched (null with no city). */
export function cityRuleSetSentence(
  city: string | null | undefined,
  opts: Pick<RuleSetsInUseOptions, 'citySets' | 'cityAliases'> = {},
): string | null {
  if (typeof city !== 'string' || !city.trim()) return null;
  const set = matchCityRuleSet(
    city,
    opts.citySets ?? CITY_RULE_SETS,
    opts.cityAliases ?? CITY_RULE_SET_ALIASES,
  );
  return set
    ? fill(RULE_SET_COPY.city_match, { title: set.title })
    : fill(RULE_SET_COPY.city_no_match, { city: city.trim() });
}

/**
 * The rule books behind this plan's checks: the plot limits first, then the room sizes. With no
 * plot set up, the plot line names the set that would be used (the typed city's, when the alias
 * table matches a verified city set; otherwise the national guidance) and says it was not used. A
 * missing or unknown set falls back to the national guidance and shows "Source not yet checked".
 */
export function ruleSetsInUse(
  scene: Pick<PlanScene, 'site'>,
  requirements: Pick<HomeRequirements, 'city' | 'city_rule_set_id'> | null | undefined,
  opts: RuleSetsInUseOptions = {},
): RuleSetInUse[] {
  const citySets = opts.citySets ?? CITY_RULE_SETS;
  const cityAliases = opts.cityAliases ?? CITY_RULE_SET_ALIASES;
  const today = opts.today;
  const out: RuleSetInUse[] = [];
  const city = requirements?.city ?? null;
  const cityNote = cityRuleSetSentence(city, { citySets, cityAliases });
  const typedSet = matchCityRuleSet(city, citySets, cityAliases);

  const site = scene.site ?? null;
  const rs = site?.rule_set ?? null;
  if (!site || !rs) {
    const set = typedSet ?? NATIONAL_RULE_SET;
    const item = shippedSet(set, 'plot', today, false);
    const why = site ? RULE_SET_COPY.no_rule_set : RULE_SET_COPY.not_set_up;
    out.push({ ...item, note: [cityNote, why].filter(Boolean).join(' ') });
  } else if (rs.kind === 'custom') {
    out.push(yourNumbers('plot:your-setbacks', RULE_SET_COPY.your_numbers));
    if ([rs.ground_coverage_pct, rs.far, rs.max_height_mm, rs.max_floors].some((v) => v !== null))
      out.push(yourNumbers('plot:your-limits', RULE_SET_COPY.your_limits));
  } else {
    const lookup =
      rs.kind === 'city'
        ? citySets.find((s) => s.id === rs.id && s.kind === 'city')
        : rs.id === NATIONAL_RULE_SET.id
          ? NATIONAL_RULE_SET
          : undefined;
    if (lookup) {
      const item = shippedSet(lookup, 'plot', today, true);
      out.push({ ...item, note: cityNote });
    } else {
      // Section 14: a missing or malformed set falls back to the national guidance, unchecked.
      const item = shippedSet(NATIONAL_RULE_SET, 'plot', today, false);
      out.push({ ...item, verified: false, note: RULE_SET_COPY.unavailable });
    }
    // National guidance has no verified setback rows: the open space at the edges is typed.
    if (rs.kind === 'national')
      out.push(yourNumbers('plot:your-setbacks', RULE_SET_COPY.your_numbers));
  }
  out.push(roomsInUse(scene, citySets, typedSet));
  return out;
}

/** The one line the card shows on a phone before "Show details". */
export function ruleSetsPhoneLine(sets: readonly RuleSetInUse[]): string {
  const plot = sets.find((s) => s.scope === 'plot');
  if (plot?.kind === 'city') return fill(RULE_SET_COPY.phone_line_city, { title: plot.title });
  if (plot?.kind === 'your_numbers' && !sets.some((s) => s.kind === 'national'))
    return RULE_SET_COPY.phone_line_yours;
  return RULE_SET_COPY.phone_line;
}

/**
 * The plot limits with no rule in the set in use, for the Not checked list (requirement 4). Only
 * for a plan with a site: with no site, BF-120's one "Open space at the edges of the plot" item
 * stands for every site check. Two rows matching one limit are not listed here (PL-SITE-01 to 04
 * already say so).
 */
export interface MissingSiteRule {
  key: string;
  title: string;
  why: string;
}

const LIMIT_TITLES = {
  setbacks: 'Open space at the edges of the plot',
  side_setback: 'Open space at the sides of the plot',
  ground_coverage_pct: 'How much of the plot the house may cover',
  far: 'Total built area for the plot',
  height: 'How tall the house may be',
} as const;

export const MISSING_RULE_WHY =
  'The rules used for this plot have no number for this, so Tatva did not check it.';

export function missingSiteRules(scene: Pick<PlanScene, 'site'>): MissingSiteRule[] {
  const site = scene.site;
  if (!site) return [];
  const r = resolveSiteRules(site);
  const ambiguous = new Set(r.ambiguities.map((a) => a.parameter));
  const out: MissingSiteRule[] = [];
  const add = (key: keyof typeof LIMIT_TITLES) =>
    out.push({ key: `rule:${key}`, title: LIMIT_TITLES[key], why: MISSING_RULE_WHY });
  const anySetback = Object.values(r.setbacks).some((x) => x !== null);
  const setbackAmbiguous = [...ambiguous].some((p) => p.startsWith('setback_'));
  if (!anySetback && !setbackAmbiguous) add('setbacks');
  // BF-197 (D-BF-1973): a city set with front and rear rows but no side row (Gurugram's table).
  else if (anySetback && r.setbacks.side === null && !ambiguous.has('setback_side_mm'))
    add('side_setback');
  if (!r.ground_coverage_pct && !ambiguous.has('ground_coverage_pct')) add('ground_coverage_pct');
  if (!r.far && !ambiguous.has('far')) add('far');
  if (
    !r.max_height_mm &&
    !r.max_floors &&
    !ambiguous.has('max_height_mm') &&
    !ambiguous.has('max_floors')
  )
    add('height');
  return out;
}
