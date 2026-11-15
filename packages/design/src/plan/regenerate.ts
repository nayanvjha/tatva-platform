import type {
  HomeRequirements,
  Lock,
  PlanBrief,
  PlanPriority,
  PlanScene,
  PlanSite,
  PlanToolCall,
  RegeneratePreference,
} from '@tatva/contracts';
import type { Point } from '../geometry';
import { analysePlan } from './analyse';
import { simpleUnits, areaText, type SimpleUnits } from './display-units';
import {
  type GenerateHomeOptions,
  type GenerateHomeResult,
  generateHome,
  type HomeOption,
  PLAN_GENERATOR_VERSION,
} from './generate-home';
import {
  buildProgramme,
  floorProgrammes,
  isMultiFloorBrief,
  singleFloorBrief,
} from './generate-v2';
import { isHardFinding } from './hard-checks';
import { checkLocksAcrossRegenerate, roomNoun, theRoom } from './locks';
import { measureOption, OPTION_THRESHOLDS } from './options-view';
import { LOCK_ZONE_WORDS } from './refs';
import { briefFromRequirements } from './requirements';
import { allowedFootprint } from './site-limits';
import { validatePlan } from './validate';
import { engineFindings } from './hard-checks';

/**
 * BF-051 (D-BF-0510 to D-BF-0514, REVIEW): new designs beside the current one, with every active
 * lock and up to three preferences (spec `08` section 3, the `regenerate` row). Rule based: it
 * runs `generateHome` again with the current requirements, a changed brief or engine option for
 * each preference (no new rule), and a `variation` that picks another repeatable set. Every
 * option is checked with `checkLocksAcrossRegenerate` (room locks match by type, floor and zone,
 * since a new option has new room ids) before it is offered; one that breaks a lock is dropped
 * and counted by lock. When nothing is left, the answer names the lock or limit that blocked the
 * most candidates, from the counts, and never drops a lock. Same input, same output.
 */

export type RegenerateRequest = Extract<PlanToolCall, { name: 'regenerate' }>['args'];

/** What a regenerate run starts from (`DesignContext`'s requirements and locks, plus the plan). */
export interface RegenerateContext {
  requirements: HomeRequirements;
  /** The current design; null on the option cards screen before one is chosen. */
  plan: PlanScene | null;
  locks: readonly Lock[];
  /** The brief the screen makes designs from (the web's `designBrief`); default: converted. */
  brief?: PlanBrief;
  site?: PlanSite | null;
  /** The engine's time check and test budget (passed to `generateHome`). */
  overTime?: () => boolean;
  budget?: number;
}

/** D-BF-0510 (REVIEW): the smaller-home cap is the programme's room targets times this (a Tatva
 * tuning value, not a regulation). */
export const LOWER_COST_FACTOR = 1.25;
/** D-BF-0510: each further try in one press raises the factor by this much. */
export const LOWER_COST_STEP = 0.1;
/** D-BF-0515 (REVIEW): seeds one press may try for three new designs that keep every lock. */
export const REGENERATE_TRIES = 3;

/** Preference words for a chip or a sentence ("Bigger living room"). */
export const PREFERENCE_LABELS: Readonly<Record<RegeneratePreference, string>> = Object.freeze({
  bigger_living: 'Bigger living room',
  more_storage: 'More storage',
  bedroom_privacy: 'More privacy for bedrooms',
  lower_cost: 'More affordable',
  more_light: 'More light',
  vastu: 'Follow Vastu',
});

/** What a preference does, after "No new layout keeps ... and". */
const PREFERENCE_VERBS: Readonly<Record<RegeneratePreference, string>> = Object.freeze({
  bigger_living: 'adds a bigger living room',
  more_storage: 'adds more storage',
  bedroom_privacy: 'gives the bedrooms more privacy',
  lower_cost: 'makes a smaller home to build',
  more_light: 'brings in more light',
  vastu: 'follows your Vastu preferences',
});

/** One new design, with what changed against the current one. */
export interface RegenerateOption extends HomeOption {
  /** Plain lines, calculated against the current design ("Living room about 40 sq ft bigger
   * than your current design"); empty without a current design. */
  changes: string[];
  /** The locks with this option's room ids, stored when the person chooses it. */
  rebound: Lock[];
  /** Built-up area less than the current design (positive), or null. */
  smaller_by_mm2: number | null;
  /** Bedrooms that open off a passage or foyer rather than the living room. */
  private_bedrooms: number;
}

export interface RegenerateDropped {
  /** Options dropped per lock id. */
  by_lock: Record<string, number>;
  /** The same layout as the current design. */
  same_as_current: number;
  /** `lower_cost`: not smaller than the current design. */
  not_smaller: number;
}

interface RegenerateBase {
  /** The current design as the first card (null when there is none). */
  current: HomeOption | null;
  /** The preferences in words, or "Another design" when there are none. */
  changed_by: string[];
  /** The variation this run used (0: the first set). */
  variation: number;
}

export type RegenerateResult =
  | (Omit<Extract<GenerateHomeResult, { ok: true }>, 'options'> &
      RegenerateBase & {
        options: RegenerateOption[];
        /** The active locks in words ("pooja room", "outside walls"). */
        kept: string[];
        dropped: RegenerateDropped;
        /** Plain notes for the screen (int-7: Vastu is weighed in the ranking since BF-192). */
        notes: string[];
      })
  | (RegenerateBase & {
      ok: false;
      kind: 'blocked';
      /** The lock that blocked the most candidates (null: no lock, a limit). */
      lock_id: string | null;
      message: string;
      dropped: RegenerateDropped;
    })
  | (RegenerateBase & {
      ok: false;
      kind: 'question';
      lock_id: string;
      question: string;
    })
  | { ok: false; kind: 'refused'; message: string }
  | (RegenerateBase & {
      ok: false;
      kind: 'no_layouts';
      home: Exclude<GenerateHomeResult, { ok: true }>;
      /** The preference that caused the shortfall, when one did (`lower_cost`). */
      cause_preference: RegeneratePreference | null;
    });

/** D-BF-0516: the Vastu note while generation reads Vastu only as a tie-break (BF-192 next). */
export const VASTU_TIE_BREAK_NOTE =
  'Vastu now counts when Tatva ranks the designs. Building rules always come first.';

// ---------------------------------------------------------------------------------------------
// Measures

const BEDROOMS = new Set(['bedroom', 'master_bedroom', 'kids_bedroom']);
const isPassage = (r: { id: string; name: string }) => r.id === 'passage' || r.name === 'Passage';

/**
 * D-BF-0511 (REVIEW): bedrooms that open off a passage or a foyer rather than the living room,
 * measured from the plan's doors: a bedroom counts when one of its doors (or open doorways) leads
 * to a passage or foyer, and none leads to a living room.
 */
export function privateBedrooms(scene: PlanScene): number {
  const levels = scene.levels.filter((l) => scene.nodes.some((n) => n.level_id === l.id));
  let count = 0;
  for (const l of levels) {
    const an = analysePlan(scene, l.id);
    const byId = new Map(scene.rooms.map((r) => [r.id, r]));
    for (const room of scene.rooms) {
      if (room.level_id !== l.id || !BEDROOMS.has(room.type)) continue;
      let offPassage = false;
      let offLiving = false;
      for (const o of an.openings) {
        if (o.opening.kind === 'window') continue;
        const [a, b] = o.sides;
        const other = a === room.id ? b : b === room.id ? a : undefined;
        if (other === undefined || other === null) continue;
        const r = byId.get(other);
        if (!r) continue;
        if (isPassage(r) || r.type === 'foyer') offPassage = true;
        if (r.type === 'living') offLiving = true;
      }
      if (offPassage && !offLiving) count++;
    }
  }
  return count;
}

const component = (o: HomeOption, key: string) =>
  o.components.find((c) => c.key === key)?.value ?? 0;

/** Ranking keys per preference, higher first (ties fall to the next key, then the score). */
const RANK: Partial<Record<RegeneratePreference, (o: RegenerateOption) => number>> = {
  bedroom_privacy: (o) => o.private_bedrooms,
  more_light: (o) => component(o, 'daylight'),
  lower_cost: (o) => component(o, 'compactness'),
};

/** A layout's fingerprint: room types and rounded boxes per floor (ids differ between runs). */
function fingerprint(scene: PlanScene): string {
  const m = measureOption(scene);
  return m.rooms
    .map(
      (r) =>
        `${r.level}:${r.type}:${Math.round(r.centre.x / 100)}:${Math.round(r.centre.y / 100)}:${Math.round(r.w_mm / 100)}:${Math.round(r.d_mm / 100)}`,
    )
    .sort()
    .join('|');
}

/** The outer walls' centre line of the plan's first floor with walls (the largest outline). */
export function keptOutline(plan: PlanScene): Point[] | null {
  for (const l of plan.levels) {
    if (!plan.nodes.some((n) => n.level_id === l.id)) continue;
    const outs = analysePlan(plan, l.id).outlines;
    if (!outs.length) continue;
    const area = (p: Point[]) =>
      Math.abs(
        p.reduce((s, a, i) => {
          const b = p[(i + 1) % p.length]!;
          return s + a.x * b.y - b.x * a.y;
        }, 0) / 2,
      );
    return [...outs].sort((a, b) => area(b.polygon) - area(a.polygon))[0]!.polygon;
  }
  return null;
}

/** The current design as a card (no score: it may have been edited by hand). */
export function currentOption(plan: PlanScene): HomeOption {
  const findings = [...validatePlan(plan), ...engineFindings(plan)];
  const gen = plan.origin?.generator;
  return {
    key: 'current',
    title: 'Your current design',
    description: 'The design you have now.',
    scene: plan,
    score: null,
    components: [],
    reasons: [],
    vastu: null,
    metrics: null,
    stamp: gen
      ? { engine: gen.engine, version: gen.version }
      : { engine: 'v2', version: PLAN_GENERATOR_VERSION },
    soft_findings: findings.filter((f) => !isHardFinding(f)),
    // The card never reads `variant`; it carries the plan for screens that still do.
    variant: { key: 'A', title: 'Your current design', description: '', scene: plan },
  };
}

/** The lock in words after "Kept: " ("pooja room", "outside walls"). */
export function keptWords(lock: Lock, plan: PlanScene | null): string {
  switch (lock.kind) {
    case 'outer_walls':
      return 'outside walls';
    case 'plot':
      return 'plot';
    case 'room':
    case 'room_size': {
      const room = plan?.rooms.find((r) => r.id === lock.room_id);
      const noun = room ? roomNoun(room) : (lock.room_type ?? 'room').replace(/_/g, ' ');
      const lower = noun.charAt(0).toLowerCase() + noun.slice(1);
      return lock.kind === 'room_size' ? `size of ${lower}` : lower;
    }
  }
}

/** "keeps the outside walls where they are", "keeps the Pooja room in the north-east". */
function lockVerb(lock: Lock, plan: PlanScene | null): { keeps: string; loosen: string } {
  const room = plan?.rooms.find((r) => r.id === lock.room_id);
  const the = room ? theRoom(room) : `the ${keptWords(lock, plan)}`;
  switch (lock.kind) {
    case 'outer_walls':
      return {
        keeps: 'keeps the outside walls where they are',
        loosen: 'let the outside walls change',
      };
    case 'plot':
      return { keeps: 'keeps the plot as it is', loosen: 'let the plot change' };
    case 'room_size':
      return {
        keeps: `keeps the size of ${the}`,
        loosen: `let the size of ${the} change`,
      };
    case 'room': {
      const where =
        lock.zone && lock.zone !== 'unknown' ? ` in the ${LOCK_ZONE_WORDS[lock.zone]}` : '';
      return { keeps: `keeps ${the}${where}`, loosen: `let ${the} move` };
    }
  }
}

const joinAnd = (xs: string[]) =>
  xs.length <= 1 ? (xs[0] ?? '') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`;

/** The blocked sentence (item 7), from the lock that blocked the most and the preferences. */
export function blockedMessage(
  lock: Lock,
  plan: PlanScene | null,
  prefer: readonly RegeneratePreference[],
): string {
  const v = lockVerb(lock, plan);
  const what = joinAnd([v.keeps, ...prefer.map((p) => PREFERENCE_VERBS[p])]);
  return `No new layout ${what}. You could ${v.loosen}.`;
}

// ---------------------------------------------------------------------------------------------
// Changes against the current design

function changeLines(
  option: HomeOption,
  current: PlanScene,
  units: SimpleUnits,
  prefer: readonly RegeneratePreference[],
  privateNow: number,
  privateThen: number,
): string[] {
  const a = measureOption(option.scene);
  const b = measureOption(current);
  const T = OPTION_THRESHOLDS.area_mm2;
  const lines: { pref: RegeneratePreference | null; text: string }[] = [];
  if (a.living && b.living) {
    const d = a.living.area_mm2 - b.living.area_mm2;
    if (Math.abs(d) >= T)
      lines.push({
        pref: 'bigger_living',
        text: `Living room about ${areaText(Math.abs(d), units)} ${d > 0 ? 'bigger' : 'smaller'} than your current design`,
      });
  }
  if (a.built_up_mm2 !== null && b.built_up_mm2 !== null) {
    const d = b.built_up_mm2 - a.built_up_mm2;
    if (Math.abs(d) >= T)
      lines.push({
        pref: 'lower_cost',
        text:
          d > 0
            ? `A smaller home to build: about ${areaText(d, units)} less built-up area than your current design`
            : `About ${areaText(-d, units)} more built-up area than your current design`,
      });
  }
  if (privateNow !== privateThen)
    lines.push({
      pref: 'bedroom_privacy',
      text: `${privateNow} of ${a.bedrooms} bedrooms open off a passage or foyer (your current design: ${privateThen})`,
    });
  const outside = a.outside_wall_rooms - b.outside_wall_rooms;
  if (outside !== 0)
    lines.push({
      pref: 'more_light',
      text: `${Math.abs(outside)} ${Math.abs(outside) === 1 ? 'room' : 'rooms'} ${outside > 0 ? 'more' : 'fewer'} with an outside wall than your current design`,
    });
  if (!lines.length) return ['The same rooms, arranged differently'];
  // The lines for the chosen preferences first, then the rest; two at most.
  const rank = (l: { pref: RegeneratePreference | null }) =>
    l.pref && prefer.includes(l.pref) ? prefer.indexOf(l.pref) : prefer.length + 1;
  return [...lines]
    .map((l, i) => ({ l, i }))
    .sort((x, y) => rank(x.l) - rank(y.l) || x.i - y.i)
    .slice(0, 2)
    .map((x) => x.l.text);
}

// ---------------------------------------------------------------------------------------------
// The entry point

/** The brief with the preferences that change it (`bigger_living`, `more_storage`, `vastu`). */
export function preferredBrief(
  brief: PlanBrief,
  prefer: readonly RegeneratePreference[],
): PlanBrief {
  const add: PlanPriority[] = [];
  if (prefer.includes('bigger_living')) add.push('large_living');
  if (prefer.includes('more_storage')) add.push('storage');
  const priorities = [...brief.priorities];
  for (const p of add) if (!priorities.includes(p) && priorities.length < 6) priorities.push(p);
  return {
    ...brief,
    priorities,
    ...(prefer.includes('vastu') ? { vastu: true } : {}),
  };
}

/** `lower_cost`: the footprint cap (outer area, mm²): the programme's targets times the factor,
 * the largest floor's for two or three floors, and never above the plot's allowed footprint. */
export function smallerHomeCap(
  brief: PlanBrief,
  site: PlanSite | null,
  factor = LOWER_COST_FACTOR,
): number {
  const one = singleFloorBrief(brief);
  let target: number;
  if (isMultiFloorBrief(one)) {
    const fp = floorProgrammes(one);
    target = fp.ok ? Math.max(...fp.floors.map((f) => f.programme.target_mm2)) : 0;
  } else target = buildProgramme(one).target_mm2;
  let cap = Math.round(target * factor);
  if (site) {
    const floors = isMultiFloorBrief(one) ? (one.floors?.length ?? 1) : 1;
    const allowed = allowedFootprint(site, null, floors).allowed_mm2;
    if (allowed > 0) cap = Math.min(cap, Math.round(allowed));
  }
  return cap;
}

/**
 * New designs for the context and request. Returns `generateHome`'s result shape with the current
 * design (`current`) and what shaped the run (`changed_by`), or a blocked, question, refused or
 * no-layouts answer.
 */
export function regenerateHome(
  context: RegenerateContext,
  request: RegenerateRequest,
): RegenerateResult {
  const plan = context.plan;
  const locks = plan ? [...context.locks] : [];
  // Security (section 13): every named lock must be one of the project's.
  const unknown = request.keep.filter((id) => !context.locks.some((l) => l.id === id));
  if (unknown.length)
    return {
      ok: false,
      kind: 'refused',
      message: 'Tatva is not keeping that. Nothing was changed.',
    };
  const prefer = [...new Set(request.prefer)].slice(0, 3);
  const variation = request.variation ?? 0;
  const current = plan ? currentOption(plan) : null;
  const changed_by = prefer.length ? prefer.map((p) => PREFERENCE_LABELS[p]) : ['Another design'];
  const base: RegenerateBase = { current, changed_by, variation };

  // A room lock whose room is not in the current design cannot be checked: ask, never guess.
  for (const lock of locks) {
    if (
      (lock.kind === 'room' || lock.kind === 'room_size') &&
      !plan!.rooms.some((r) => r.id === lock.room_id)
    ) {
      const words = lock.quote ?? keptWords(lock, plan);
      return {
        ...base,
        ok: false,
        kind: 'question',
        lock_id: lock.id,
        question: `Which room do you mean by '${words.replace(/^keep (the )?/i, '').slice(0, 80)}'?`,
      };
    }
  }

  let brief: PlanBrief;
  if (context.brief) brief = context.brief;
  else {
    const b = briefFromRequirements(context.requirements);
    if (!b.ok)
      return {
        ...base,
        ok: false,
        kind: 'no_layouts',
        home: { ok: false, needs: b.needs },
        cause_preference: null,
      };
    brief = b.brief;
  }
  brief = preferredBrief(brief, prefer);
  const site = context.site ?? null;
  const outerLock = locks.find((l) => l.kind === 'outer_walls');
  const outline = outerLock && plan ? keptOutline(plan) : null;
  const units = simpleUnits(context.requirements.units);
  const sameAs = plan ? fingerprint(plan) : null;
  const builtNow = plan ? measureOption(plan).built_up_mm2 : null;
  const privateThen = plan ? privateBedrooms(plan) : 0;
  const dropped: RegenerateDropped = { by_lock: {}, same_as_current: 0, not_smaller: 0 };
  const kept: RegenerateOption[] = [];
  const seen = new Set<string>();
  let firstOk: Extract<GenerateHomeResult, { ok: true }> | null = null;
  let firstFail: Exclude<GenerateHomeResult, { ok: true }> | null = null;
  // D-BF-0515 (REVIEW): one press tries up to `REGENERATE_TRIES` seeds (and, for `lower_cost`, a
  // slightly larger cap each time) until three new designs pass every lock; still repeatable.
  for (let k = 0; k < REGENERATE_TRIES && kept.length < 3; k++) {
    const engineVariation = variation * REGENERATE_TRIES + k;
    const opts: GenerateHomeOptions = {
      engine: 'v2',
      ...(engineVariation ? { variation: engineVariation } : {}),
      ...(outline ? { keepOutline: outline } : {}),
      ...(prefer.includes('lower_cost') && !outline
        ? { footprintCapMm2: smallerHomeCap(brief, site, LOWER_COST_FACTOR + k * LOWER_COST_STEP) }
        : {}),
      ...(context.overTime ? { overTime: context.overTime } : {}),
      ...(context.budget ? { budget: context.budget } : {}),
    };
    const home = generateHome(brief, site, opts);
    if (!home.ok) {
      firstFail ??= home;
      // A time limit or an engine error ends the press; the current design is unchanged.
      if (
        'cannot_fit' in home &&
        (home.cannot_fit.cause === 'too_long' || home.cannot_fit.cause === 'engine_error')
      )
        break;
      if ('needs' in home) break;
      continue;
    }
    firstOk ??= home;
    for (const o of home.options) {
      const fp = fingerprint(o.scene);
      if (seen.has(fp)) continue;
      seen.add(fp);
      if (kept.length >= 3) break;
      if (plan) {
        const { rebound, breaches } = checkLocksAcrossRegenerate(locks, plan, o.scene);
        if (breaches.length) {
          for (const id of new Set(breaches.map((b) => b.lock_id)))
            dropped.by_lock[id] = (dropped.by_lock[id] ?? 0) + 1;
          continue;
        }
        if (fp === sameAs) {
          dropped.same_as_current++;
          continue;
        }
        const built = measureOption(o.scene).built_up_mm2;
        const smaller = builtNow !== null && built !== null ? builtNow - built : null;
        if (prefer.includes('lower_cost') && !(smaller !== null && smaller > 0)) {
          dropped.not_smaller++;
          continue;
        }
        const priv = privateBedrooms(o.scene);
        kept.push({
          ...o,
          changes: changeLines(o, plan, units, prefer, priv, privateThen),
          rebound,
          smaller_by_mm2: smaller !== null && smaller > 0 ? smaller : null,
          private_bedrooms: priv,
        });
      } else {
        kept.push({
          ...o,
          changes: [],
          rebound: [],
          smaller_by_mm2: null,
          private_bedrooms: privateBedrooms(o.scene),
        });
      }
    }
  }
  if (!firstOk) {
    const home = firstFail!;
    // The kept outline itself could not be used: the outside walls lock is what blocks.
    if (
      outerLock &&
      outline &&
      'cannot_fit' in home &&
      home.cannot_fit.cause !== 'too_long' &&
      home.cannot_fit.cause !== 'engine_error'
    ) {
      dropped.by_lock[outerLock.id] = (dropped.by_lock[outerLock.id] ?? 0) + 1;
      return {
        ...base,
        ok: false,
        kind: 'blocked',
        lock_id: outerLock.id,
        message: blockedMessage(outerLock, plan, prefer),
        dropped,
      };
    }
    const cause_preference: RegeneratePreference | null =
      prefer.includes('lower_cost') &&
      'cannot_fit' in home &&
      home.cannot_fit.cause !== 'too_long' &&
      home.cannot_fit.cause !== 'engine_error'
        ? 'lower_cost'
        : null;
    return { ...base, ok: false, kind: 'no_layouts', home, cause_preference };
  }
  if (!kept.length) {
    const counts = Object.entries(dropped.by_lock).sort(
      (a, b) => b[1] - a[1] || a[0].localeCompare(b[0]),
    );
    const top = counts[0] ? locks.find((l) => l.id === counts[0]![0]) : undefined;
    if (top)
      return {
        ...base,
        ok: false,
        kind: 'blocked',
        lock_id: top.id,
        message: blockedMessage(top, plan, prefer),
        dropped,
      };
    const message =
      dropped.not_smaller > 0
        ? 'No new layout makes a smaller home to build than your current design.'
        : 'Tatva found no layout different from your current design. Try a preference, or ask again.';
    return { ...base, ok: false, kind: 'blocked', lock_id: null, message, dropped };
  }
  // Ranking preferences, in the order given, then the score (highest first).
  const keys = prefer.flatMap((p) => {
    const k = RANK[p];
    return k ? [k] : [];
  });
  const ranked = keys.length
    ? [...kept].sort((a, b) => {
        for (const k of keys) {
          const d = k(b) - k(a);
          if (d !== 0) return d;
        }
        return (b.score ?? 0) - (a.score ?? 0);
      })
    : kept;
  const keys2 = ['A', 'B', 'C'];
  return {
    ...firstOk,
    ...base,
    // Re-keyed in order: sets from different seeds share the engine's keys.
    options: ranked.map((o, i) => ({ ...o, key: keys2[i] ?? o.key })),
    kept: locks.map((l) => keptWords(l, plan)),
    dropped,
    notes: prefer.includes('vastu') ? [VASTU_TIE_BREAK_NOTE] : [],
  };
}
