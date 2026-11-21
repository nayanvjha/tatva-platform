import type { HomeRequirements, PlanFinding, PlanScene, VastuMode } from '@tatva/contracts';
import { isVastuRuleId, PLAIN_RULE_WORDS, UNKNOWN_FINDING_TITLE } from '../checks-view';
import { VASTU_RULE_SETS } from '../india/vastu';
import { VASTU_SKIPPED_TEXT } from '../conversation/questions';
import { evaluateVastu, type VastuReport, type VastuRuleResult } from './evaluate';
import type { VastuSettings } from './rules';
import {
  activeVastuRules,
  DEFAULT_VASTU_RULES,
  extraActiveVastuRules,
  proposedVastuRules,
  vastuRuleById,
} from './rules';
import { VASTU_STATUS_LABEL, type VastuPlanLabel, type VastuStatus, type Zone } from './types';
import {
  elementWords,
  VASTU_GUIDANCE_LINE,
  VASTU_MODE_OFF_TEXT,
  VASTU_NO_DIRECTION_TEXT,
  vastuResultWords,
  ZONE_WORDS,
  zoneListWords,
} from './words';
import { type VastuConflict, vastuAlternativeText } from './conflicts';

/**
 * BF-193 (D-BF-1932 to D-BF-1936, REVIEW): Vastu in the checks, as a section of its own. It never
 * changes the main checks pill count. Each active rule becomes one Vastu card: what was checked,
 * what was found (the zone in words and the share), the recommendation with its tradition and
 * source, the status word, and the alternative when one was recorded. Rules that could not be
 * evaluated are grouped with their reason. Directions come from `resolveNorth` (BF-191) and are
 * never guessed. Every string passes the Vastu word guard (tested). Pure.
 */

/** The section's words (copy deck `vastu.*`, BF-193). */
export const VASTU_VIEW_COPY = {
  heading: 'Vastu preferences',
  disclaimer: 'Vastu is a tradition, not a building rule. This is not a certificate.',
  assumed_north:
    'We have taken north from your front direction. Set north on the compass for a more exact check.',
  skipped: VASTU_SKIPPED_TEXT,
  turn_on: 'Turn on Vastu',
  loading: 'Checking Vastu preferences',
  error: 'Vastu check could not run. Your design is unchanged. Try again.',
  not_evaluated: 'Not evaluated',
  label_checked: 'What was checked',
  label_found: 'What was found',
  label_recommendation: 'Recommendation',
  label_alternative: 'Another choice',
  tradition: 'Tradition used: {name}',
  source: 'Source: {title}, {edition}',
  show_on_plan: 'Show on plan',
  show_alternative: 'Show me this alternative',
  set_north: 'Set north on the compass',
  north_failed: 'North could not be set. Try again.',
  guarantee:
    'Tatva cannot promise any result from Vastu. It can show how your design matches the Vastu preferences you chose.',
  /** EC-015: the fixed line that ends every Vastu panel (spec `04` section 2.5). */
  guidance: VASTU_GUIDANCE_LINE,
  /** EC-015 (D-EC-1502): a building check on the same room, named beside the Vastu card. */
  building_note:
    'The building checks also found this in the same room: {title}. Building checks come first; Vastu is guidance.',
  label_building: 'Building checks',
} as const;

/** The tradition's name on screen (one: SD-13 option A, popular practice from dated guides). */
export function vastuTraditionName(traditionId: string): string {
  void traditionId;
  return VASTU_RULE_SETS.default!.label;
}

export interface VastuCardData {
  key: string;
  rule_id: string;
  status: VastuStatus;
  /** "Matches", "Partly matches", "Does not match", "Not applicable", "Not evaluated". */
  status_word: string;
  /** "Kitchen in the south-east". */
  title: string;
  checked: string;
  found: string;
  recommendation: string;
  tradition: string;
  /** "Source: {title}, {edition}" per source. */
  sources: string[];
  /** BF-195: older texts that differ ("Some older texts ..."), context only. */
  notes: string[];
  verified: boolean;
  /** BF-192's alternative as text, or null. */
  alternative: string | null;
  /**
   * EC-015 (D-EC-1502): building-check findings (light, air, size, reach) on a room this rule
   * read, in plain words, so a Vastu placement that costs daylight or ventilation is explained.
   */
  building_notes: string[];
  element_ids: string[];
  level_id: string | null;
  zone: Zone | null;
}

export type VastuSectionState = 'not_chosen' | 'off' | 'error' | 'ready';

export interface VastuSectionView {
  state: VastuSectionState;
  mode: VastuMode;
  /** The plan label shown as a pill (`ready` only). */
  label: VastuPlanLabel | null;
  /** EC-015: the label in the five result words (spec `04` section 2.5), for the screen. */
  label_words: string | null;
  /** The line under the heading for `not_chosen` and `off`. */
  line: string | null;
  /** True when north was taken from the facing (the assumed line shows). */
  assumed: boolean;
  /** True when neither north nor the facing is known. */
  no_direction: boolean;
  cards: VastuCardData[];
  not_evaluated: VastuCardData[];
  report: VastuReport | null;
}

/**
 * The Vastu settings for the checks: the person's requirements (kept with the conversation) win
 * when they say something; else the plan's brief (`vastu` on is follow, or `vastu_mode`). With
 * neither, the mode is `unknown`. Preferences come from the same place.
 */
export function vastuSettingsOf(
  scene: Pick<PlanScene, 'brief'>,
  requirements: Pick<HomeRequirements, 'vastu_mode' | 'vastu_preferences'> | null | undefined,
): VastuSettings {
  const brief = scene.brief;
  if (brief) {
    const vastu_preferences = brief.vastu_preferences;
    if (brief.vastu)
      return {
        vastu_mode: brief.vastu_mode === 'practical' ? 'practical' : 'follow',
        vastu_preferences,
      };
    // A brief with Vastu off cannot tell "No" from a skipped question; the requirements can.
    return {
      vastu_mode: requirements?.vastu_mode === 'unknown' ? 'unknown' : 'off',
      vastu_preferences,
    };
  }
  return {
    vastu_mode: requirements?.vastu_mode ?? 'unknown',
    vastu_preferences: requirements?.vastu_preferences,
  };
}

const fill = (s: string, v: Record<string, string>) =>
  s.replace(/\{(\w+)\}/g, (m, k: string) => v[k] ?? m);
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** "About 40% of it is in the south-east." (never "100%": all or none are words). */
export function shareWords(share: number, zones: readonly Zone[]): string {
  const where = zoneListWords(zones);
  if (share >= 0.995) return `All of it is in ${where}.`;
  if (share <= 0.005) return `None of it is in ${where}.`;
  return `About ${Math.round(share * 100)}% of it is in ${where}.`;
}

/**
 * EC-015 (D-EC-1502): plain words for the building findings on the rooms a rule read. Only errors
 * and warnings that are not Vastu findings count; each title is named once.
 */
export function vastuBuildingNotes(
  roomIds: readonly string[],
  findings: readonly Pick<PlanFinding, 'rule_id' | 'severity' | 'element_ids'>[],
): string[] {
  if (!roomIds.length || !findings.length) return [];
  const rooms = new Set(roomIds);
  const titles: string[] = [];
  for (const f of findings) {
    if (f.severity === 'info' || isVastuRuleId(f.rule_id)) continue;
    if (!f.element_ids.some((id) => rooms.has(id))) continue;
    const title = (PLAIN_RULE_WORDS[f.rule_id]?.plain_title ?? UNKNOWN_FINDING_TITLE).replace(
      /\.$/,
      '',
    );
    if (!titles.includes(title)) titles.push(title);
  }
  return titles.map((t) => fill(VASTU_VIEW_COPY.building_note, { title: t }));
}

function cardOf(
  r: VastuRuleResult,
  conflicts: readonly VastuConflict[],
  findings: readonly PlanFinding[] = [],
): VastuCardData {
  const rule = vastuRuleById(r.rule_id);
  const room = elementWords(r.element);
  const dir = r.direction ?? [];
  const best = r.rooms.find((x) => x.zone === r.zone && x.status === r.status) ?? r.rooms[0];
  let found = r.text;
  if (
    r.zone &&
    (r.status === 'matches' || r.status === 'partly_matches' || r.status === 'does_not_match')
  ) {
    found = `Your ${room} is mostly in the ${ZONE_WORDS[r.zone]}.`;
    if (r.accepted_share !== null && dir.length) found += ` ${shareWords(r.accepted_share, dir)}`;
  }
  const conflict = conflicts.find((c) => c.rule_id === r.rule_id);
  const alt = conflict?.alternatives[0];
  return {
    key: r.rule_id,
    rule_id: r.rule_id,
    status: r.status,
    status_word: VASTU_STATUS_LABEL[r.status],
    title: dir.length ? `${cap(room)} in ${zoneListWords(dir)}` : cap(room),
    checked: r.description,
    found,
    recommendation: rule?.recommendation ?? r.description,
    tradition: fill(VASTU_VIEW_COPY.tradition, { name: vastuTraditionName(r.tradition_id) }),
    sources: r.sources.map((s) =>
      fill(VASTU_VIEW_COPY.source, { title: s.title, edition: s.edition_or_year }),
    ),
    notes: [...(rule?.notes ?? [])],
    verified: r.verified,
    alternative: alt ? vastuAlternativeText(alt) : null,
    building_notes:
      r.status === 'not_evaluated'
        ? []
        : vastuBuildingNotes(
            r.rooms.map((x) => x.id),
            findings,
          ),
    element_ids: best ? [best.id] : [],
    level_id: best?.level_id ?? null,
    zone: r.zone,
  };
}

export interface VastuSectionOptions {
  requirements?:
    | (Pick<HomeRequirements, 'vastu_mode' | 'vastu_preferences' | 'north' | 'facing'> &
        Partial<Pick<HomeRequirements, 'floors'>>)
    | null;
  /** BF-192 conflicts recorded for this design, when the caller has them. */
  conflicts?: readonly VastuConflict[];
  /** EC-015: the plan's building-check findings, to name beside the Vastu cards. */
  findings?: readonly PlanFinding[];
  /** Tests only: an evaluator that throws, for the error state. */
  evaluate?: typeof evaluateVastu;
}

/** The Vastu section for a plan. Never throws: an evaluation error gives the `error` state. */
export function vastuSectionView(
  scene: PlanScene,
  opts: VastuSectionOptions = {},
): VastuSectionView {
  const req = opts.requirements ?? null;
  const settings = vastuSettingsOf(scene, req);
  const base: VastuSectionView = {
    state: 'ready',
    mode: settings.vastu_mode,
    label: null,
    label_words: null,
    line: null,
    assumed: false,
    no_direction: false,
    cards: [],
    not_evaluated: [],
    report: null,
  };
  if (settings.vastu_mode === 'unknown')
    return { ...base, state: 'not_chosen', line: VASTU_VIEW_COPY.skipped };
  if (settings.vastu_mode === 'off') return { ...base, state: 'off', line: VASTU_MODE_OFF_TEXT };
  let report: VastuReport;
  try {
    report = (opts.evaluate ?? evaluateVastu)(scene, {
      ...settings,
      north: req?.north ?? null,
      facing: req?.facing ?? null,
      floors: req?.floors ?? null,
    });
  } catch {
    return { ...base, state: 'error', line: VASTU_VIEW_COPY.error };
  }
  const conflicts = opts.conflicts ?? [];
  const findings = opts.findings ?? [];
  const cards = report.results.map((r) => cardOf(r, conflicts, findings));
  const evaluated = cards.filter((c) => c.status !== 'not_evaluated');
  return {
    ...base,
    label: report.label,
    label_words: vastuResultWords(report.label),
    assumed: report.assumed,
    no_direction: report.north === null,
    cards: evaluated,
    not_evaluated: cards.filter((c) => c.status === 'not_evaluated'),
    report,
  };
}

/** Re-exported for screens that must show the no-direction words (never retyped). */
export { VASTU_NO_DIRECTION_TEXT };

/** One rule in the Advanced settings list. */
export interface VastuSettingRow {
  rule_id: string;
  title: string;
  on: boolean;
}

/** The rules the person can switch on and off (the active set while SD-13 is open). */
export function vastuSettingRows(settings: VastuSettings): VastuSettingRow[] {
  const on = new Set(
    activeVastuRules({
      ...settings,
      vastu_mode:
        settings.vastu_mode === 'off' || settings.vastu_mode === 'unknown'
          ? 'follow'
          : settings.vastu_mode,
    }).map((r) => r.id),
  );
  return DEFAULT_VASTU_RULES.map((r) => ({
    rule_id: r.id,
    title: `${cap(elementWords(r.element))} in ${zoneListWords(r.direction ?? [])}`,
    on: on.has(r.id),
  }));
}

/** The preferences after one switch (the default ids, in their order). */
export function toggleVastuPreference(
  settings: VastuSettings,
  ruleId: string,
  on: boolean,
): string[] {
  const now = vastuSettingRows(settings)
    .filter((r) => r.on)
    .map((r) => r.rule_id);
  return DEFAULT_VASTU_RULES.map((r) => r.id).filter((id) =>
    id === ruleId ? on : now.includes(id),
  );
}

/** The "Proposed, not yet in use" list (read-only): the candidates option A left off. */
export function proposedVastuRows(): { rule_id: string; text: string }[] {
  return proposedVastuRules().map((r) => ({ rule_id: r.id, text: r.description }));
}

/**
 * BF-195 (D-BF-1953): the "Also checked" list (read-only): the option A rules beyond the three
 * switchable preferences. They follow the Vastu switch as one set.
 */
export function alsoCheckedVastuRows(): { rule_id: string; text: string }[] {
  return extraActiveVastuRules().map((r) => ({ rule_id: r.id, text: r.description }));
}

/**
 * "North is about 30 degrees to the right of the top of your drawing." Bearings are clockwise
 * from the top of the sheet; past 180 the words say "to the left".
 */
export function northBearingWords(bearing_deg: number): string {
  const d = ((Math.round(bearing_deg) % 360) + 360) % 360;
  if (d === 0) return 'North is at the top of your drawing.';
  if (d === 180) return 'North is at the bottom of your drawing.';
  if (d < 180) return `North is about ${d} degrees to the right of the top of your drawing.`;
  return `North is about ${360 - d} degrees to the left of the top of your drawing.`;
}

/** What a screen reader hears while the needle turns: "North at 30 degrees". */
export const northAnnouncement = (bearing_deg: number): string =>
  `North at ${((Math.round(bearing_deg) % 360) + 360) % 360} degrees`;

/** A typed bearing: a number from 0 to under 360, else null (section 13). */
export function parseBearing(text: string): number | null {
  const t = text.trim();
  if (!/^\d{1,3}(?:\.\d+)?$/.test(t)) return null;
  const n = Number(t);
  return n >= 0 && n < 360 ? n : null;
}

/** "Kitchen, south-east" for each room a rule read (the overlay's text equivalent). */
export function vastuRoomZoneLines(report: VastuReport | null): { id: string; text: string }[] {
  if (!report?.grid) return [];
  const out: { id: string; text: string }[] = [];
  const seen = new Set<string>();
  for (const r of report.results)
    for (const room of r.rooms) {
      if (!room.zone || seen.has(room.id)) continue;
      seen.add(room.id);
      out.push({ id: room.id, text: `${room.name}, ${ZONE_WORDS[room.zone]}` });
    }
  return out;
}

/**
 * BF-193 requirement 12: a question about what Vastu will bring (wealth, health, luck, a
 * promise). The reader answers with the `guarantee` refusal.
 */
const OUTCOME_RE =
  /\b(?:guarantee[sd]?|promise[sd]?|wealth|rich(?:er)?|money|prosper(?:ity|ous)?|health(?:y)?|luck(?:y)?|fortune|success(?:ful)?|happiness|happy)\b/i;
const VASTU_RE = /(?:vastu|vaastu|वास्तु)/i;
export function isVastuOutcomeQuestion(text: string): boolean {
  return VASTU_RE.test(text) && OUTCOME_RE.test(text);
}

/** Every string the section can show (for the word guard). */
export function vastuViewStrings(view: VastuSectionView): string[] {
  return [
    view.line ?? '',
    ...[...view.cards, ...view.not_evaluated].flatMap((c) => [
      c.title,
      c.status_word,
      c.checked,
      c.found,
      c.recommendation,
      c.tradition,
      ...c.sources,
      ...c.notes,
      c.alternative ?? '',
      ...c.building_notes,
    ]),
    view.label_words ?? '',
    VASTU_VIEW_COPY.guidance,
  ].filter(Boolean);
}
