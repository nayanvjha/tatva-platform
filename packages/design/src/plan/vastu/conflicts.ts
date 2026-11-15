import type { PlanVastuConflict } from '@tatva/contracts';
import { areaText, type SimpleUnits } from '../display-units';
import { VASTU_PRIORITY_WEIGHT } from './evaluate';
import type { VastuPriority, VastuStatus, Zone } from './types';
import { elementWords, ZONE_WORDS, zoneListWords } from './words';

/**
 * BF-192 Vastu conflicts (spec BF-192 requirement 8). For each active rule an option does not
 * meet (Does not match or Partly matches), a recorded choice: what was wanted, why it was not
 * done, and up to two alternatives with their cost in words. Costs are worked out from the
 * layouts the search already saw (room areas in the person's units), never typed. Conflicts are
 * choices, never failures: the words pass the Vastu guard (`vastuWordingOk`). Pure.
 */

/** At most this many conflicts per option, highest priority first (D-BF-1923). */
export const VASTU_MAX_CONFLICTS = 3;
/** At most this many alternatives per conflict (spec requirement 8). */
export const VASTU_MAX_ALTERNATIVES = 2;
/** A room counts as smaller in an alternative from this much less floor area (Tatva assumption,
 * D-BF-1923: about 5 sq ft, below which the change is not worth naming). */
export const VASTU_COST_MIN_MM2 = 450_000;

export type VastuConflict = PlanVastuConflict;

/** One rule's result in the chosen option (from the engine's report). */
export interface ConflictRuleResult {
  rule_id: string;
  element: string;
  priority: VastuPriority;
  status: VastuStatus;
  /** The zone the room's centre is in. */
  zone: Zone | null;
  direction: readonly Zone[] | null;
  /** The room the status was read from (a programme room id), and its name. */
  room_id: string | null;
  room_name: string | null;
}

/** A layout the search saw, as the conflicts read it. */
export interface ConflictCandidate {
  /** Each active rule's status in this layout (search measure). */
  statuses: Readonly<Record<string, VastuStatus>>;
  /** Room floor areas by programme room id (mm²). */
  areas: ReadonlyMap<string, number>;
  /** The layout's score (the main score with the Vastu component). */
  score: number;
  /** Set when the layout was finished and a hard check removed it: the hard rule ids. */
  removed_by?: readonly string[] | null;
}

export interface VastuLock {
  lock_id: string;
  room_ids: readonly string[];
}

export interface ConflictInput {
  results: readonly ConflictRuleResult[];
  chosen: { areas: ReadonlyMap<string, number>; score: number };
  /** Other layouts the search saw for the same option (not the chosen one). */
  seen: readonly ConflictCandidate[];
  /** Programme rooms (ids and names) for the cost words. */
  rooms: readonly { id: string; name: string }[];
  units: SimpleUnits;
  /** Rooms the person locked: a locked room is never moved, so its rule gives a `lock` reason. */
  locks?: readonly VastuLock[];
}

const cap = (s: string) => (s ? s[0]!.toUpperCase() + s.slice(1) : s);

/** "Pooja room in the north-east". */
export function vastuWantedWords(element: string, direction: readonly Zone[]): string {
  return `${cap(elementWords(element))} in ${zoneListWords(direction)}`;
}

/** Plain words for why a hard check removed the layout with the room in its zone. */
export function hardCheckReasonWords(ruleId: string): string {
  if (/^RM-/.test(ruleId)) return 'would leave a room below the smallest allowed size';
  if (/^PL-SITE-/.test(ruleId)) return 'would go over a limit for your plot';
  if (ruleId === 'PL-GEO-04') return 'would leave a room that cannot be reached';
  if (/STAIR/.test(ruleId)) return 'would leave no space for the stair';
  if (ruleId === 'PL-GEN-ADJ') return 'would separate rooms that belong together';
  return 'would fail an important check';
}

/** The cost of an alternative in words: the room that loses the most floor area, else the score. */
export function alternativeCost(
  chosen: { areas: ReadonlyMap<string, number>; score: number },
  alt: ConflictCandidate,
  rooms: readonly { id: string; name: string }[],
  movedRoom: string | null,
  units: SimpleUnits,
): string {
  let worst: { name: string; loss: number } | null = null;
  for (const r of rooms) {
    if (r.id === movedRoom) continue;
    const a = chosen.areas.get(r.id);
    const b = alt.areas.get(r.id);
    if (a === undefined || b === undefined) continue;
    const loss = a - b;
    if (loss >= VASTU_COST_MIN_MM2 && (!worst || loss > worst.loss)) worst = { name: r.name, loss };
  }
  if (worst) return `the ${worst.name.toLowerCase()} gets ${areaText(worst.loss, units)} smaller`;
  const pts = Math.round(chosen.score - alt.score);
  if (pts > 0) return `the layout scores ${pts} point${pts === 1 ? '' : 's'} lower`;
  return 'other rooms change places';
}

function lockOf(locks: readonly VastuLock[] | undefined, room: string | null): VastuLock | null {
  if (!locks || !room) return null;
  return locks.find((l) => l.room_ids.includes(room)) ?? null;
}

/** The conflicts of one option, highest priority first, at most three. */
export function vastuConflicts(input: ConflictInput): VastuConflict[] {
  const order = input.results
    .map((r, i) => ({ r, i }))
    .filter(
      ({ r }) =>
        (r.status === 'does_not_match' || r.status === 'partly_matches') &&
        r.direction &&
        r.direction.length,
    )
    .sort(
      (a, b) =>
        VASTU_PRIORITY_WEIGHT[b.r.priority] - VASTU_PRIORITY_WEIGHT[a.r.priority] || a.i - b.i,
    )
    .slice(0, VASTU_MAX_CONFLICTS);
  const out: VastuConflict[] = [];
  for (const { r } of order) {
    const direction = r.direction!;
    const wanted = vastuWantedWords(r.element, direction);
    const zoneWords = r.zone ? `the ${ZONE_WORDS[r.zone]}` : 'another part of the home';
    const kept = `it in ${zoneWords}`;
    const there = zoneListWords(direction);
    const matching = input.seen.filter((c) => c.statuses[r.rule_id] === 'matches');
    const removed = matching
      .filter((c) => c.removed_by && c.removed_by.length)
      .sort((a, b) => b.score - a.score);
    const usable = matching
      .filter((c) => !c.removed_by || !c.removed_by.length)
      .sort((a, b) => b.score - a.score);
    const lock = lockOf(input.locks, r.room_id);
    let reason_code: VastuConflict['reason_code'];
    let reason_text: string;
    if (lock) {
      reason_code = `lock:${lock.lock_id}`;
      reason_text = `you locked the ${elementWords(r.element)} where it is`;
    } else if (removed.length) {
      const id = removed[0]!.removed_by![0]!;
      reason_code = `hard_check:${id}`;
      reason_text = `a layout with it in ${there} ${hardCheckReasonWords(id)}`;
    } else if (usable.length) {
      reason_code = 'size_loss';
      reason_text = `the layouts with it in ${there} gave up more elsewhere`;
    } else {
      reason_code = 'no_space';
      reason_text = `none of the layouts Tatva tried had space for it in ${there}`;
    }
    const alternatives: VastuConflict['alternatives'] = [];
    if (!lock) {
      const seenCosts = new Set<string>();
      for (const c of usable) {
        if (alternatives.length >= VASTU_MAX_ALTERNATIVES) break;
        const cost = alternativeCost(input.chosen, c, input.rooms, r.room_id, input.units);
        // Two alternatives that cost the same kind of thing (the same room smaller, or the score)
        // are one choice: the better-scoring one is kept.
        const kind = cost.replace(/\d[\d,.]*/g, '#');
        if (seenCosts.has(kind)) continue;
        seenCosts.add(kind);
        alternatives.push({
          label: `Move the ${elementWords(r.element)} to ${there}`,
          cost,
        });
      }
    }
    out.push({
      rule_id: r.rule_id,
      wanted,
      kept,
      reason_code,
      reason_text,
      text: `${wanted}. We kept ${kept} because ${reason_text}.`,
      alternatives,
    });
  }
  return out;
}

/** "Move the pooja room to the north-east: the living room gets 8 sq ft smaller." */
export function vastuAlternativeText(a: VastuConflict['alternatives'][number]): string {
  return `${a.label}: ${a.cost}.`;
}

/**
 * The option's one plain sentence (spec requirement 10), from the report: rooms that match first
 * ("Pooja room in the north-east, kitchen in the south-east."), then each room that does not
 * ("Master bedroom is in the west, not the south-west."). Null when no rule was evaluated.
 */
export function vastuSummarySentence(results: readonly ConflictRuleResult[]): string | null {
  const ok: string[] = [];
  const not: string[] = [];
  for (const r of results) {
    if (!r.zone || !r.direction || !r.direction.length) continue;
    const room = elementWords(r.element);
    const at = ZONE_WORDS[r.zone];
    const wanted = zoneListWords(r.direction);
    if (r.status === 'matches') ok.push(`${room} in the ${at}`);
    else if (r.status === 'partly_matches')
      not.push(`${cap(room)} is partly in ${wanted}, with its centre in the ${at}.`);
    else if (r.status === 'does_not_match')
      not.push(`${cap(room)} is in the ${at}, not ${wanted}.`);
  }
  if (!ok.length && !not.length) return null;
  const first = ok.length ? `${cap(ok.join(', '))}.` : '';
  return [first, ...not].filter(Boolean).join(' ');
}
