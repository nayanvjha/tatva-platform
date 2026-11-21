import type {
  HomeRequirements,
  PlanBrief,
  PlanFinding,
  PlanScene,
  PlanSite,
  RequirementField,
} from '@tatva/contracts';
import {
  briefNeedOnSite,
  type CannotFit,
  type CannotFitCause,
  fitsOnSite,
  type RelaxSuggestion,
  parkingRelax,
  relaxSuggestions,
  roomToSpare,
  scaleSiteToArea,
} from './cannot-fit';
import type { Point } from '../geometry';
import { EXTERIOR_WALL_MM } from './model';
import { feet, PARKING_SIZE_NOTE, parkingCarsOf, parkingClearWidth, ROOM_TABLE } from './india';
import {
  briefAreaNeed,
  checkBrief,
  type GeneratedVariant,
  generatePlans,
  V1_NO_PARKING,
} from './generate';
import {
  chooseStair,
  FLOOR_TO_FLOOR_MM,
  floorNeed,
  floorProgrammes,
  type GeneratedVariantMF,
  type GeneratedVariantV2,
  type GenerateMFResult,
  type GenerateV2Result,
  type GenerationStageMF,
  type GenerationStageV2,
  generatePlansMultiFloor,
  generatePlansV2,
  isMultiFloorBrief,
  makeFrame,
  minFrameDepth,
  minFrameWidth,
  buildProgramme,
  MF_MIN_RECT_MM,
  MF_NO_RECTANGLE,
  PORCH_NEEDS_RECTANGLE,
  KEPT_OUTLINE_OVER_CAP,
  KEPT_OUTLINE_UNUSABLE,
  singleFloorBrief,
  SMALLER_HOME_TOO_SMALL,
  TOO_LONG,
} from './generate-v2';
import {
  GEN_STAIR,
  engineFindings,
  HARD_ROOM_MINIMUM_RULE_IDS,
  HARD_SITE_RULE_IDS,
  isHardFinding,
} from './hard-checks';
import { briefFromRequirements } from './requirements';
import {
  buildableEnvelope,
  COLLAPSED_ENVELOPE,
  resolveSiteRules,
  type SiteEnvelope,
  siteArea,
} from './site';
import { checkBriefOnSite, generatePlansOnSite, NON_RECTANGLE_ENVELOPE } from './site-checks';
import { allowedFootprint } from './site-limits';
import { validatePlan } from './validate';
import type { VastuConflict } from './vastu/conflicts';
import { generationVastuMode } from './vastu/mode';
import type { VastuEngineVersion } from './vastu/types';
import { VASTU_MODE_OFF_TEXT } from './vastu/words';

/**
 * `generateHome` (BF-043, `09` section 4): the one entry point for every layout Tatva offers.
 * Rule based: no language model and no learned model. It routes a one-floor home to generator v2
 * (or v1 when Advanced asks for it), a two or three floor home to the multi-floor path, removes
 * every candidate with a hard finding (`hard-checks.ts`) inside the search, checks every returned
 * option again, stamps each with the generator that made it, and otherwise answers with a
 * structured `CannotFit` (cause, calculated numbers, relax suggestions) or, for a missing
 * requirement, the `needs` list. Same input, same output: nothing here reads a clock.
 */

/** The generator version written on every option (D-BF-0432). Bump it when output changes
 * (BF-044: 2.2.0, the car porch and the elders' bedroom; BF-045: 2.2.1, the 600 by 500 mm
 * ventilator). */
export const PLAN_GENERATOR_VERSION = '2.2.1';

export type GeneratorEngine = 'v1' | 'v2' | 'v2-mf';

export interface GeneratorStamp {
  engine: GeneratorEngine;
  version: string;
}

type Reason = { tone: 'good' | 'bad' | 'info'; text: string };

/** One option a card can show: the variant's fields, the stamp and every soft finding. */
export interface HomeOption {
  key: string;
  title: string;
  description: string;
  /** The plan, with `origin.generator` set to `stamp`. */
  scene: PlanScene;
  /** v2 and multi-floor only; v1 options carry no score. */
  score: number | null;
  components: { key: string; label: string; value: number; weight: number }[];
  reasons: Reason[];
  vastu: GeneratedVariantV2['vastu'];
  /** BF-192: Vastu preferences not met, as choices (follow or practical; at most three). */
  vastu_conflicts?: VastuConflict[];
  /** BF-192: one plain sentence about the Vastu rooms; with Vastu off, BF-191's
   * `VASTU_MODE_OFF_TEXT`. v1 options carry none. */
  vastu_summary?: string;
  metrics: GeneratedVariantV2['metrics'] | GeneratedVariantMF['metrics'] | null;
  /** Multi-floor only: the stair core and the floors. */
  core?: GeneratedVariantMF['core'];
  floors?: GeneratedVariantMF['floors'];
  stamp: GeneratorStamp;
  /** Every finding that is not hard (for the cards and the explain panel; BF-050, BF-120). */
  soft_findings: PlanFinding[];
  /** The engine's own variant (with the stamped scene), for screens that still read it. */
  variant: GeneratedVariant | GeneratedVariantV2 | GeneratedVariantMF;
}

export interface RemovedCounts {
  /** Candidates removed by a hard finding (each counted once). */
  count: number;
  /** Removals by rule id (a candidate with two hard rules adds to both). */
  by_rule: Record<string, number>;
}

export type GenerateHomeResult =
  | {
      ok: true;
      options: HomeOption[];
      removed: RemovedCounts;
      problems: string[];
      /** The generator that ran. */
      engine: GeneratorEngine;
      /** Requirement fields filled from defaults (requirements input only). */
      assumed?: RequirementField[];
    }
  | {
      ok: false;
      /** A requirement is missing or cannot be read: nothing was generated; ask for these. */
      needs: RequirementField[];
      /** Plain words when the brief itself says what is wrong (a floor programme rule). */
      reason?: string;
      suggestion?: string;
    }
  | {
      ok: false;
      cannot_fit: CannotFit;
      reason: string;
      suggestion: string;
      problems: string[];
    };

export type GenerateHomeStage = GenerationStageV2 | GenerationStageMF;

export interface GenerateHomeOptions {
  /** Single floor only: 'v1' when Advanced asks for it (D-BF-0430); default 'v2'. */
  engine?: 'v1' | 'v2';
  /** The caller's clock check (the API's time limit). */
  overTime?: () => boolean;
  /** Stages as the engines report them (`level` on the multi-floor path). */
  onStage?: (stage: GenerateHomeStage, variant: string | null, level?: string | null) => void;
  /** v2 search budget per strategy (tests). */
  budget?: number;
  /** Tests: a hard finding in a returned option, an unmapped refusal or an engine exception
   * throws instead of being dropped and logged. */
  strict?: boolean;
  /** Production: told about a self-check failure or an engine exception (never the brief). */
  onBug?: (message: string) => void;
  /** BF-192: `PLAN_VASTU_ENGINE` (default `v1` until BF-180, D-BF-1917). */
  vastuEngine?: VastuEngineVersion;
  /** BF-192 tuning only (the benchmark's weight runs, D-BF-1921): other mode weights. */
  vastuWeights?: Partial<Record<'follow' | 'practical', number>>;
  /** BF-051: another repeatable set (v2 and multi-floor; v1 has no search to vary). */
  variation?: number;
  /** BF-051: the outer walls to keep, world mm (v2 and multi-floor). */
  keepOutline?: readonly Point[] | null;
  /** BF-051: a footprint cap, outer area in mm² (v2 and multi-floor; `lower_cost`). */
  footprintCapMm2?: number | null;
}

/** BF-051: the regenerate options as the engines take them (only those set). */
function regenerateOptions(o: GenerateHomeOptions) {
  return {
    ...(o.variation ? { variation: o.variation } : {}),
    ...(o.keepOutline ? { keepOutline: o.keepOutline } : {}),
    ...(o.footprintCapMm2 ? { footprintCapMm2: o.footprintCapMm2 } : {}),
  };
}

const ENGINE_ERROR_REASON = 'Tatva could not make layouts for this brief; nothing was changed.';

// ---------------------------------------------------------------------------------------------
// Numbers (every one worked out here from plan arithmetic; none typed)

const m = (mm: number) => (mm / 1000).toLocaleString('en-IN', { maximumFractionDigits: 2 });
const m2 = (mm2: number) => (mm2 / 1_000_000).toLocaleString('en-IN', { maximumFractionDigits: 1 });

type OkEnvelope = Extract<SiteEnvelope, { ok: true }>;

interface Ctx {
  brief: PlanBrief;
  site: PlanSite | null;
  floors: number;
  engine: GeneratorEngine;
}

function envelopeOf(site: PlanSite): SiteEnvelope {
  return buildableEnvelope(site, resolveSiteRules(site));
}

/** The width and depth of the envelope's bounding box (its least side is `width_mm`). */
export function envelopeSides(env: OkEnvelope): { width_mm: number; depth_mm: number } {
  const xs = env.polygon.map((p) => p.x);
  const ys = env.polygon.map((p) => p.y);
  const a = Math.round(Math.max(...xs) - Math.min(...xs));
  const b = Math.round(Math.max(...ys) - Math.min(...ys));
  return { width_mm: Math.min(a, b), depth_mm: Math.max(a, b) };
}

/** The least width the rooms need across (D-BF-0434): `minFrameWidth` of the programme, the
 * widest over the floors on the multi-floor path. */
export function minWidthFor(brief: PlanBrief): number {
  if (isMultiFloorBrief(brief)) {
    const fp = floorProgrammes(brief);
    if (fp.ok) return Math.max(...fp.floors.map((f) => minFrameWidth(f.programme)));
  }
  return minFrameWidth(buildProgramme(singleFloorBrief(brief)));
}

/** The least side of the buildable area's bounding box, or null with no buildable area. */
export function buildableWidth(site: PlanSite): number | null {
  const env = envelopeOf(site);
  return env.ok ? envelopeSides(env).width_mm : null;
}

/** The widest least width of any one room the brief asks for (no room fits a narrower area). */
export function widestRoomMin(brief: PlanBrief): number {
  if (isMultiFloorBrief(brief)) {
    const fp = floorProgrammes(brief);
    if (fp.ok)
      return Math.max(
        ...fp.floors.flatMap((f) =>
          f.programme.rooms.filter((r) => r.key !== 'parking').map((r) => r.min_width_mm),
        ),
      );
  }
  // BF-044: the car porch's width is the frontage precheck's, not a room width.
  return Math.max(
    ...buildProgramme(singleFloorBrief(brief))
      .rooms.filter((r) => r.key !== 'parking')
      .map((r) => r.min_width_mm),
  );
}

/** The width precheck (D-BF-0434): true when the buildable area is at least as wide as the rooms
 * need (a room beside a passage). Without a site, or with no buildable area, the other prechecks
 * speak. */
export function wideEnough(brief: PlanBrief, site: PlanSite | null): boolean {
  if (!site) return true;
  const w = buildableWidth(site);
  return w === null || w >= minWidthFor(brief);
}

/** The full precheck a relax suggestion must pass: the area fit (`fitsOnSite`, or `checkBrief`
 * without a site) and the width precheck. */
export function passesPrecheck(brief: PlanBrief, site: PlanSite | null, floors = 1): boolean {
  if (!site) return checkBrief(brief).ok;
  return fitsOnSite(brief, site, null, floors) && wideEnough(brief, site);
}

function plotNumbers(ctx: Ctx): Record<string, number> {
  if (!ctx.site) return { width_mm: ctx.brief.plot_width_mm, depth_mm: ctx.brief.plot_depth_mm };
  const env = envelopeOf(ctx.site);
  return {
    plot_mm2: Math.round(siteArea(ctx.site)),
    ...(env.ok ? { envelope_mm2: Math.round(env.area_mm2), ...envelopeSides(env) } : {}),
  };
}

/** The area the brief needs at its minimum sizes and the area it may use (per floor x floors). */
function areaNumbers(ctx: Ctx): { need_mm2: number; available_mm2: number } {
  const { brief, site } = ctx;
  if (site) {
    const env = envelopeOf(site);
    if (env.ok) {
      const fp = allowedFootprint(site, null, ctx.floors);
      return {
        need_mm2: Math.round(briefNeedOnSite(brief, env)),
        available_mm2: Math.round(fp.allowed_mm2 * fp.floors_above_ground),
      };
    }
  }
  const W = brief.plot_width_mm;
  const D = brief.plot_depth_mm;
  return {
    need_mm2: Math.round(briefAreaNeed(brief, Math.max(W, D))),
    available_mm2: W * D * ctx.floors,
  };
}

/** The multi-floor frame and stair hall as `generatePlansMultiFloor` works them out. */
function multiFloorNumbers(ctx: Ctx): Record<string, number> {
  const { brief, site } = ctx;
  const fp = floorProgrammes(brief);
  if (!fp.ok) return {};
  const env = site ? envelopeOf(site) : null;
  const okEnv = env && env.ok ? env : null;
  const allow = site && okEnv ? allowedFootprint(site, null, fp.floors.length) : null;
  const frame = makeFrame(
    brief,
    site,
    okEnv,
    allow && allow.limiting !== 'envelope' ? allow.allowed_mm2 : null,
  );
  if ('error' in frame) return {};
  const { spec } = chooseStair(FLOOR_TO_FLOOR_MM);
  const longSide = Math.max(frame.W, frame.D);
  const need = Math.max(...fp.floors.map((f) => floorNeed(f, longSide)));
  return {
    floor_area_mm2: frame.W * frame.D,
    need_mm2: Math.round(need),
    ...(spec ? { hall_mm2: spec.hall_along_mm * spec.hall_across_mm } : {}),
    floors: fp.floors.length,
  };
}

// ---------------------------------------------------------------------------------------------
// The refusal table (item 7): every refusal an engine can give, its cause and its numbers

interface RefusalRow {
  /** What the row covers, for the record and the tests. */
  path: string;
  match: (reason: string) => boolean;
  cause: CannotFitCause;
  numbers: (ctx: Ctx) => Record<string, number>;
  limit?: (ctx: Ctx) => CannotFit['limit'];
}

const has = (s: string) => (r: string) => r.includes(s);

/** One table, tested path by path (`generate-home.test.ts`). Order matters: first match wins. */
export const REFUSAL_TABLE: readonly RefusalRow[] = [
  { path: 'time limit', match: (r) => r === TOO_LONG, cause: 'too_long', numbers: () => ({}) },
  {
    path: 'BF-051: the smaller-home cap leaves too little room (no site)',
    match: (r) => r === SMALLER_HOME_TOO_SMALL,
    cause: 'too_small',
    numbers: (c) => ({ ...areaNumbers(c) }),
  },
  {
    path: 'BF-051: kept outside walls over the plot cap',
    match: (r) => r === KEPT_OUTLINE_OVER_CAP,
    cause: 'rule_cap',
    numbers: (c) => ({ ...areaNumbers(c) }),
  },
  {
    path: 'BF-051: kept outside walls do not make one usable outline',
    match: (r) => r === KEPT_OUTLINE_UNUSABLE,
    cause: 'shape_unsupported',
    numbers: () => ({}),
  },
  {
    path: 'v2: car porch on a buildable area that is not a rectangle',
    match: (r) => r === PORCH_NEEDS_RECTANGLE,
    cause: 'shape_unsupported',
    numbers: (c): Record<string, number> => {
      const env = c.site ? envelopeOf(c.site) : null;
      return env && env.ok ? { corners: env.polygon.length } : {};
    },
  },
  {
    path: 'v1: no car porch',
    match: (r) => r === V1_NO_PARKING,
    cause: 'shape_unsupported',
    numbers: (c) => ({ parking_cars: parkingCarsOf(c.brief) }),
  },
  {
    path: 'v1 envelope not a rectangle',
    match: (r) => r === NON_RECTANGLE_ENVELOPE,
    cause: 'shape_unsupported',
    numbers: (c): Record<string, number> => {
      const env = c.site ? envelopeOf(c.site) : null;
      return env && env.ok ? { corners: env.polygon.length } : {};
    },
  },
  {
    path: 'EC-014: multi-floor, no 6 m by 6 m rectangle inside the buildable area',
    match: (r) => r === MF_NO_RECTANGLE,
    cause: 'too_narrow',
    numbers: (c): Record<string, number> => {
      const env = c.site ? envelopeOf(c.site) : null;
      return {
        min_width_mm: MF_MIN_RECT_MM,
        ...(env && env.ok ? { corners: env.polygon.length } : {}),
      };
    },
  },
  {
    path: 'multi-floor needs a rectangular buildable area',
    match: has('need a rectangular buildable area'),
    cause: 'shape_unsupported',
    numbers: (c): Record<string, number> => {
      const env = c.site ? envelopeOf(c.site) : null;
      return env && env.ok ? { corners: env.polygon.length } : {};
    },
  },
  {
    path: 'makeFrame: too small or too narrow for outer walls',
    match: has('too small or too narrow for outer walls'),
    cause: 'too_narrow',
    numbers: (c) => ({ ...plotNumbers(c), min_width_mm: minWidthFor(c.brief) }),
  },
  {
    path: 'multi-floor: floors over the limit',
    match: (r) => /plot's rules allow \d+ floor/.test(r),
    cause: 'rule_cap',
    numbers: (c) => {
      const r = c.site ? resolveSiteRules(c.site) : null;
      return { floors: c.floors, ...(r?.max_floors ? { max_floors: r.max_floors.value } : {}) };
    },
    limit: (c) => {
      const l = c.site ? resolveSiteRules(c.site).max_floors : null;
      return l ? { kind: 'floors', value: l.value, basis: l.basis, source: l.source } : undefined;
    },
  },
  {
    path: 'multi-floor: height over the limit',
    match: has('floor to floor are about'),
    cause: 'rule_cap',
    numbers: (c) => {
      const r = c.site ? resolveSiteRules(c.site) : null;
      return {
        height_mm: c.floors * FLOOR_TO_FLOOR_MM,
        ...(r?.max_height_mm ? { max_height_mm: r.max_height_mm.value } : {}),
      };
    },
    limit: (c) => {
      const l = c.site ? resolveSiteRules(c.site).max_height_mm : null;
      return l ? { kind: 'height', value: l.value, basis: l.basis, source: l.source } : undefined;
    },
  },
  {
    path: 'multi-floor: no stair meets the stair checks',
    match: has('No stair Tatva draws'),
    cause: 'stair_no_space',
    numbers: () => ({
      floor_to_floor_mm: FLOOR_TO_FLOOR_MM,
      stair_kinds_tried: chooseStair(FLOOR_TO_FLOOR_MM).tried.length,
    }),
  },
  {
    path: 'multi-floor: no room for the stair hall',
    match: has('The stair needs about'),
    cause: 'stair_no_space',
    numbers: multiFloorNumbers,
  },
  {
    path: 'multi-floor: a floor too small for its rooms',
    match: has('the floor gives about'),
    cause: 'too_small',
    numbers: multiFloorNumbers,
  },
  {
    path: 'multi-floor: FAR over the floors',
    match: has('and the FAR limit of'),
    cause: 'rule_cap',
    numbers: (c) => {
      const r = c.site ? resolveSiteRules(c.site) : null;
      return {
        need_total_mm2: floorProgrammesNeedTotal(c) ?? 0,
        ...(r?.far && c.site
          ? { allowed_total_mm2: Math.round(r.far.value * siteArea(c.site)) }
          : {}),
      };
    },
    limit: (c) => {
      const l = c.site ? resolveSiteRules(c.site).far : null;
      return l ? { kind: 'far', value: l.value, basis: l.basis, source: l.source } : undefined;
    },
  },
  {
    path: 'outer size under 6 m',
    match: has('too small for a home layout'),
    cause: 'too_small',
    numbers: (c) => ({
      width_mm: c.brief.plot_width_mm,
      depth_mm: c.brief.plot_depth_mm,
      min_side_mm: 6_000,
    }),
  },
  {
    path: 'checkBrief: rooms over the area',
    match: has('and the outer size gives'),
    cause: 'too_small',
    numbers: (c) => areaNumbers(c),
  },
  {
    path: 'setbacks leave no buildable area',
    match: (r) => r.startsWith(COLLAPSED_ENVELOPE) || r.includes('too large for this plot shape'),
    cause: 'too_small',
    numbers: (c): Record<string, number> =>
      c.site ? { plot_mm2: Math.round(siteArea(c.site)), envelope_mm2: 0 } : {},
  },
  {
    path: 'v1: outer size larger than the buildable area',
    match: has('is larger than the buildable area allows'),
    cause: 'too_small',
    numbers: plotNumbers,
  },
  {
    path: 'v1: rooms do not fit across the width',
    match: has('do not fit across the width'),
    cause: 'too_narrow',
    numbers: (c) => ({ width_mm: c.brief.plot_width_mm, depth_mm: c.brief.plot_depth_mm }),
  },
  {
    path: 'v1: rooms do not fit across the depth',
    match: has('do not fit across the depth'),
    cause: 'too_small',
    numbers: (c) => ({ width_mm: c.brief.plot_width_mm, depth_mm: c.brief.plot_depth_mm }),
  },
];

/** The total the multi-floor FAR screening adds up (every floor's rooms plus the stair hall). */
function floorProgrammesNeedTotal(c: Ctx): number | null {
  const fp = floorProgrammes(c.brief);
  if (!fp.ok) return null;
  const env = c.site ? envelopeOf(c.site) : null;
  const okEnv = env && env.ok ? env : null;
  const allow = c.site && okEnv ? allowedFootprint(c.site, null, fp.floors.length) : null;
  const frame = makeFrame(
    c.brief,
    c.site,
    okEnv,
    allow && allow.limiting !== 'envelope' ? allow.allowed_mm2 : null,
  );
  const { spec } = chooseStair(FLOOR_TO_FLOOR_MM);
  if ('error' in frame || !spec) return null;
  const longSide = Math.max(frame.W, frame.D);
  const hall = spec.hall_along_mm * spec.hall_across_mm;
  return Math.round(fp.floors.reduce((s, f) => s + floorNeed(f, longSide) + hall, 0));
}

/** The search refusals with no single check behind them: the cause comes from the removals. */
const SEARCH_REFUSALS = [
  'The rooms do not fit this plot with every room reachable and the rules met.',
  'The rooms do not fit round a stair on this plot with every room reachable and the checks met.',
];

/** The cause each hard rule points to when every candidate was removed (D-BF-0433). */
export function causeOfRule(ruleId: string): CannotFitCause {
  if (HARD_SITE_RULE_IDS.includes(ruleId)) return 'rule_cap';
  if (HARD_ROOM_MINIMUM_RULE_IDS.includes(ruleId)) return 'too_small';
  if (ruleId === GEN_STAIR || /^PL-STAIR-/.test(ruleId)) return 'stair_no_space';
  // Reachability (PL-GEO-04), a missed must adjacency and the geometry errors: the rooms could
  // not be arranged on this shape.
  return 'too_narrow';
}

const CAUSE_ORDER: readonly CannotFitCause[] = [
  'rule_cap',
  'too_small',
  'stair_no_space',
  'too_narrow',
];

/** The causes one removed candidate counts towards (each once, however many rules point there). */
export const causesOf = (ruleIds: readonly string[]): CannotFitCause[] => [
  ...new Set(ruleIds.map(causeOfRule)),
];

/** The cause of the most common removal, counting each candidate once per cause (ties: rule cap,
 * room size, stair, reachability); `fallback` when nothing was removed. */
export function removalCause(per: ReadonlyMap<CannotFitCause, number>, fallback: CannotFitCause) {
  let best: CannotFitCause | null = null;
  for (const c of CAUSE_ORDER)
    if ((per.get(c) ?? 0) > 0 && (best === null || per.get(c)! > per.get(best)!)) best = c;
  return { cause: best ?? fallback, per };
}

// ---------------------------------------------------------------------------------------------
// Relax suggestions (item 8): BF-042's builder, each kept only if the relaxed input passes

const NO_SITE_EXTRA: Record<string, string> = {
  pooja: 'the pooja room',
  study: 'the study',
  utility: 'the utility',
  store: 'the store',
  balcony: 'the balcony',
  foyer: 'the foyer',
};

function relaxed(
  s: RelaxSuggestion,
  ctx: Ctx,
): { brief: PlanBrief; site: PlanSite | null; floors: number } {
  const brief = { ...ctx.brief, ...s.brief_patch };
  let site = ctx.site;
  if (site && s.kind === 'larger_plot' && s.min_plot_m2)
    site = scaleSiteToArea(site, s.min_plot_m2 * 1_000_000);
  if (
    site &&
    s.kind === 'lower_setbacks' &&
    s.setbacks_mm &&
    site.rule_set &&
    'setbacks_mm' in site.rule_set
  )
    site = { ...site, rule_set: { ...site.rule_set, setbacks_mm: s.setbacks_mm } };
  return { brief, site, floors: s.floors_above_ground ?? ctx.floors };
}

/** Relax suggestions for a cause: BF-042's `relaxSuggestions` with a site (one floor), the
 * bedroom and extra changes without one; each kept only if it passes `passesPrecheck`. When
 * the search removed every candidate the area already passes, so plot and setback changes (area
 * answers) are left out (D-BF-0435). */
export function relaxFor(ctx: Ctx, cause: CannotFitCause, fromSearch: boolean): RelaxSuggestion[] {
  if (cause === 'too_long' || cause === 'engine_error' || cause === 'shape_unsupported') return [];
  if (ctx.engine === 'v2-mf') return [];
  const { brief, site } = ctx;
  let list: RelaxSuggestion[];
  if (site) list = relaxSuggestions(brief, site, null, ctx.floors);
  else {
    list = [];
    if (brief.bedrooms > 1) {
      const b = brief.bedrooms - 1;
      const baths = Math.min(brief.bathrooms, b);
      list.push({
        kind: 'fewer_bedrooms',
        label: `Ask for ${b} bedroom${b === 1 ? '' : 's'} instead of ${brief.bedrooms}.`,
        brief_patch: {
          bedrooms: b,
          bathrooms: baths,
          ...(brief.attached_baths !== undefined
            ? { attached_baths: Math.min(brief.attached_baths, b, baths) }
            : {}),
        },
      });
    }
    list.push(...parkingRelax(brief));
    for (const e of brief.extras)
      list.push({
        kind: 'remove_extra',
        label: `Leave out ${NO_SITE_EXTRA[e] ?? e}.`,
        brief_patch: { extras: brief.extras.filter((x) => x !== e) },
      });
  }
  if (fromSearch)
    list = list.filter((s) => s.kind !== 'larger_plot' && s.kind !== 'lower_setbacks');
  return list.filter((s) => {
    const r = relaxed(s, ctx);
    return passesPrecheck(r.brief, r.site, r.floors);
  });
}

// ---------------------------------------------------------------------------------------------
// The entry point

function stampScene(scene: PlanScene, stamp: GeneratorStamp): PlanScene {
  return { ...scene, origin: { ...scene.origin, generator: { ...stamp } } };
}

function toOption(
  v: GeneratedVariant | GeneratedVariantV2 | GeneratedVariantMF,
  stamp: GeneratorStamp,
  soft: PlanFinding[],
  brief: PlanBrief,
): HomeOption {
  const scene = stampScene(v.scene, stamp);
  const variant = { ...v, scene };
  if (!('score' in v))
    return {
      key: v.key,
      title: v.title,
      description: v.description,
      scene,
      score: null,
      components: [],
      reasons: [],
      vastu: null,
      metrics: null,
      stamp,
      soft_findings: soft,
      variant,
    };
  return {
    key: v.key,
    title: v.title,
    description: v.description,
    scene,
    score: v.score,
    components: v.components,
    reasons: v.reasons,
    vastu: v.vastu,
    // BF-192: off (and a skipped question, SD-26 fallback A) says so; on, the engine's fields.
    ...(generationVastuMode(brief) === 'off'
      ? { vastu_summary: VASTU_MODE_OFF_TEXT }
      : {
          ...(v.vastu_conflicts ? { vastu_conflicts: v.vastu_conflicts } : {}),
          ...(v.vastu_summary ? { vastu_summary: v.vastu_summary } : {}),
        }),
    metrics: v.metrics,
    ...('core' in v ? { core: v.core, floors: v.floors } : {}),
    stamp,
    soft_findings: soft,
    variant,
  };
}

const isRequirements = (x: PlanBrief | HomeRequirements): x is HomeRequirements =>
  'sources' in x && !('plot_width_mm' in x);

function refusal(
  cannot_fit: CannotFit,
  reason: string,
  suggestion: string,
  problems: string[],
): GenerateHomeResult {
  return { ok: false, cannot_fit, reason, suggestion, problems };
}

/** The search's refusal when every candidate was removed: words from the cause and numbers. */
function searchWords(cause: CannotFitCause, n: Record<string, number>): string {
  switch (cause) {
    case 'rule_cap':
      return 'Every layout Tatva tried went over a plot limit.';
    case 'too_small':
      // BF-198 (D-BF-1986): when the plot has more room than the rooms need, the plot is not
      // the reason; say what is (the layouts tried could not give every room its least size).
      if (roomToSpare(n))
        return `Every layout Tatva tried left a room below its minimum size. The plot is big enough: these rooms need at least about ${m2(n.need_mm2!)} m² at their minimum sizes, and this plot allows about ${m2(n.available_mm2!)} m². The rooms did not fit in the shapes of layout Tatva tried.`;
      return `Every layout Tatva tried left a room below its minimum size. These rooms need at least about ${m2(n.need_mm2 ?? 0)} m² at their minimum sizes, and this plot allows about ${m2(n.available_mm2 ?? 0)} m²; walls and passages need the rest.`;
    case 'stair_no_space':
      return 'Tatva could not fit a stair that reaches every floor with every room reachable.';
    default:
      if (
        n.frame_depth_mm !== undefined &&
        n.min_depth_mm !== undefined &&
        n.frame_depth_mm < n.min_depth_mm
      )
        return `From the entrance side the house can be about ${m(n.frame_depth_mm)} m deep, and Tatva's layouts need about ${m(n.min_depth_mm)} m for the front rooms, the kitchen and services, a passage and the bedrooms one behind the other.`;
      return n.width_mm !== undefined && n.depth_mm !== undefined
        ? `Tatva could not arrange these rooms so every room is reached through a door on an area about ${m(n.width_mm)} m by ${m(n.depth_mm)} m.`
        : 'Tatva could not arrange these rooms so every room is reached through a door.';
  }
}

/**
 * The single entry point. `input` is a `PlanBrief`, or `HomeRequirements` (BF-030), converted
 * with `briefFromRequirements`; a missing requirement returns `needs` and generates nothing.
 * BF-032's `startDesigns` and the BriefWizard call this; the API calls it on the server.
 */
export function generateHome(
  input: PlanBrief | HomeRequirements,
  site?: PlanSite | null,
  options: GenerateHomeOptions = {},
): GenerateHomeResult {
  let brief: PlanBrief;
  let assumed: RequirementField[] | undefined;
  if (isRequirements(input)) {
    const b = briefFromRequirements(input);
    if (!b.ok) return { ok: false, needs: b.needs };
    brief = b.brief;
    assumed = b.assumed;
  } else brief = input;
  const one = singleFloorBrief(brief);
  const multi = isMultiFloorBrief(one);
  if (multi) {
    // A floor programme the engine cannot read (for example a duplex with three floors) is a
    // requirement to ask about again, never a CannotFit (D-BF-0436).
    const fp = floorProgrammes(one);
    if (!fp.ok)
      return { ok: false, needs: ['floors'], reason: fp.reason, suggestion: fp.suggestion };
  }
  // BF-044 (D-BF-0446): v1 draws no car porch, so a brief with parking always uses v2.
  const engine: GeneratorEngine = multi
    ? 'v2-mf'
    : options.engine === 'v1' && parkingCarsOf(one) === 0
      ? 'v1'
      : 'v2';
  const ctx: Ctx = {
    brief: one,
    site: site ?? null,
    floors: multi ? (one.floors?.length ?? 1) : 1,
    engine,
  };
  const stamp: GeneratorStamp = { engine, version: PLAN_GENERATOR_VERSION };
  const onStage = options.onStage ?? (() => {});

  // The width prechecks (D-BF-0434), on a plot only. Narrower than the widest room's own least
  // width: too narrow before anything else, whatever the area. Then the area precheck below; then
  // narrower than a room beside a passage: too narrow.
  const narrow = (min: number, words: string): GenerateHomeResult => {
    const env = envelopeOf(ctx.site!) as OkEnvelope;
    const numbers = { ...envelopeSides(env), min_width_mm: min };
    const cf: CannotFit = {
      cause: 'too_narrow',
      numbers,
      relax_suggestions: relaxFor(ctx, 'too_narrow', false),
    };
    return refusal(
      cf,
      `The buildable area is about ${m(numbers.width_mm)} m across at its narrowest, and ${words} at least about ${m(min)} m across.`,
      cf.relax_suggestions[0]?.label ?? 'Choose a wider plot, or lower the side setbacks.',
      [],
    );
  };
  // BF-044: the frontage precheck (item 7), before everything else: the road side must take the
  // car porch, the narrowest front room beside it and one outer wall.
  const porch = frontageCheck(one, ctx.site);
  if (porch && porch.numbers.frontage_mm < porch.numbers.needed_mm) {
    const n = porch.numbers;
    const cf: CannotFit = {
      cause: 'too_narrow',
      numbers: n,
      relax_suggestions: frontageRelax(ctx, n),
    };
    const cars = parkingCarsOf(one);
    return refusal(
      cf,
      `${cars === 2 ? 'Two cars need' : 'A car needs'} about ${feet(n.bay_width_mm)} ft of width at the road side, and a room beside the car porch needs more. Your plot has about ${feet(n.frontage_mm)} ft there after the open space at the sides. ${PARKING_SIZE_NOTE}`,
      cf.relax_suggestions[0]?.label ?? 'Leave out the parking, or choose a wider plot.',
      [],
    );
  }
  const width = ctx.site ? buildableWidth(ctx.site) : null;
  if (width !== null && width < widestRoomMin(one))
    return narrow(widestRoomMin(one), 'the widest of these rooms needs');

  // The single-floor area precheck (BF-042's `checkBriefOnSite`, the same for v1 and v2): its
  // structured CannotFit is the answer for v1 too.
  if (!multi && ctx.site) {
    const c = checkBriefOnSite(one, ctx.site);
    if (!c.ok && c.cannot_fit) return refusal(c.cannot_fit, c.reason, c.suggestion, []);
  }
  if (width !== null && width < minWidthFor(one))
    return narrow(minWidthFor(one), 'these rooms need a room and a passage side by side,');

  const removed: RemovedCounts = { count: 0, by_rule: {} };
  const byCause = new Map<CannotFitCause, number>();
  const onRemoved = (ids: string[]) => {
    removed.count++;
    for (const id of ids) removed.by_rule[id] = (removed.by_rule[id] ?? 0) + 1;
    for (const c of causesOf(ids)) byCause.set(c, (byCause.get(c) ?? 0) + 1);
  };

  let res: GenerateV2Result | GenerateMFResult | ReturnType<typeof generatePlans>;
  try {
    if (engine === 'v2-mf')
      res = generatePlansMultiFloor({ brief: one, site: ctx.site }, onStage, {
        ...(options.overTime ? { overTime: options.overTime } : {}),
        ...(options.vastuEngine ? { vastuEngine: options.vastuEngine } : {}),
        ...(options.vastuWeights ? { vastuWeights: options.vastuWeights } : {}),
        ...regenerateOptions(options),
        isHard: isHardFinding,
        onRemoved,
      });
    else if (engine === 'v1')
      res = ctx.site ? generatePlansOnSite(one, ctx.site, onStage) : generatePlans(one, onStage);
    else
      res = generatePlansV2({ brief: one, site: ctx.site }, onStage, {
        ...(options.overTime ? { overTime: options.overTime } : {}),
        ...(options.budget ? { budget: options.budget } : {}),
        ...(options.vastuEngine ? { vastuEngine: options.vastuEngine } : {}),
        ...(options.vastuWeights ? { vastuWeights: options.vastuWeights } : {}),
        ...regenerateOptions(options),
        isHard: isHardFinding,
        onRemoved,
      });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    const row = REFUSAL_TABLE.find((r) => r.match(msg));
    if (row) return mapped(row, ctx, msg, '', []);
    if (options.strict) throw err;
    options.onBug?.(`generateHome: the ${engine} engine threw: ${msg}`);
    return refusal(
      { cause: 'engine_error', numbers: {}, relax_suggestions: [] },
      ENGINE_ERROR_REASON,
      'Try again, or change the brief.',
      [],
    );
  }

  const problems = 'problems' in res ? [...res.problems] : [];
  if (!res.ok) return fromRefusal(res, ctx, removed, byCause, problems, options);

  // Defence in depth (item 6): check every option again. For v2 and multi-floor a hard finding
  // here is a bug (the search already removed them); v1 has no search, so this is its filter.
  const options_: HomeOption[] = [];
  for (const v of res.variants) {
    const findings = [...validatePlan(v.scene), ...engineFindings(v.scene)];
    const hard = findings.filter(isHardFinding);
    if (hard.length) {
      const ids = [...new Set(hard.map((f) => f.rule_id))];
      if (engine !== 'v1') {
        const msg = `generateHome: a ${engine} option has a hard finding (${ids.join(', ')})`;
        if (options.strict) throw new Error(msg);
        options.onBug?.(msg);
      }
      onRemoved(ids);
      continue;
    }
    options_.push(toOption(v, stamp, findings, one));
  }
  if (!options_.length) {
    const area = areaNumbers(ctx);
    const { cause, per } = removalCause(byCause, 'too_narrow');
    const numbers = numbersForRemoval(ctx, removed, per, area);
    const cf: CannotFit = { cause, numbers, relax_suggestions: relaxFor(ctx, cause, true) };
    return refusal(
      cf,
      searchWords(cause, numbers),
      // v1 has no search, so the new engine is the first thing to try (D-BF-0438).
      engine === 'v1'
        ? 'Use the new layout engine: it sizes each room for its minimum inside the walls.'
        : (cf.relax_suggestions[0]?.label ?? 'Choose fewer rooms, or a larger plot.'),
      problems,
    );
  }
  return {
    ok: true,
    options: options_,
    removed,
    problems,
    engine,
    ...(assumed ? { assumed } : {}),
  };
}

/**
 * BF-044: the frontage precheck's numbers for a brief with parking (null without): the frame's
 * entrance edge (`frontage_mm`, on the outer walls' centre line, as generator v2 lays out), the
 * porch's clear width for its cars (`bay_width_mm`, HBC 2017 garage minimum), and what the road
 * side needs (`needed_mm`: the bay, the narrowest front-band room's least width, one outer wall).
 */
export function frontageCheck(
  brief: PlanBrief,
  site: PlanSite | null,
): { numbers: { frontage_mm: number; bay_width_mm: number; needed_mm: number } } | null {
  const cars = parkingCarsOf(brief);
  if (cars <= 0) return null;
  const front = isMultiFloorBrief(brief)
    ? (() => {
        const fp = floorProgrammes(brief);
        return fp.ok ? fp.floors[0]!.programme.rooms : [];
      })()
    : buildProgramme(brief).rooms;
  const narrowest = front
    .filter((r) => r.zone === 'public' && r.key !== 'parking')
    .reduce((m, r) => Math.min(m, r.min_width_mm), ROOM_TABLE.living.min_width_mm);
  // The buildable width at the road (not the coverage-capped frame: a cap is the area check's).
  const env = site ? envelopeOf(site) : null;
  const frame = makeFrame(brief, site, env && env.ok ? env : null);
  if ('error' in frame) return null;
  const bay = parkingClearWidth(cars);
  return {
    numbers: {
      frontage_mm: frame.W,
      bay_width_mm: bay,
      needed_mm: bay + narrowest + EXTERIOR_WALL_MM,
    },
  };
}

/** BF-044: relax suggestions for a frontage too narrow: fewer cars or none (each kept only if it
 * passes the prechecks), and a plot wider at the road by the shortfall (calculated). */
function frontageRelax(
  ctx: Ctx,
  n: { frontage_mm: number; bay_width_mm: number; needed_mm: number },
): RelaxSuggestion[] {
  const out: RelaxSuggestion[] = [];
  for (const s of parkingRelax(ctx.brief)) {
    const b = { ...ctx.brief, ...s.brief_patch };
    const f = frontageCheck(b, ctx.site);
    if ((!f || f.numbers.frontage_mm >= f.numbers.needed_mm) && passesPrecheck(b, ctx.site))
      out.push(s);
  }
  const plotWidth = ctx.site ? plotRoadWidth(ctx.brief, ctx.site) : ctx.brief.plot_width_mm;
  const wider = Math.ceil((plotWidth + n.needed_mm - n.frontage_mm) / 50) * 50;
  out.push({
    kind: 'wider_plot',
    label: `A plot about ${feet(wider)} ft wide at the road would take the car porch.`,
    brief_patch: {},
    min_frontage_mm: wider,
  });
  return out;
}

/** The plot's width along the road side (the entrance side of the frame is the local top, so
 * along the road is local x: the plot's x extent, or its y extent when the frame is turned). */
function plotRoadWidth(brief: PlanBrief, site: PlanSite): number {
  const env = envelopeOf(site);
  const frame = makeFrame(brief, site, env.ok ? env : null);
  const xs = site.plot.map((p) => p.x_mm);
  const ys = site.plot.map((p) => p.y_mm);
  const turned = !('error' in frame) && frame.quarter % 2 === 1;
  return Math.round(turned ? Math.max(...ys) - Math.min(...ys) : Math.max(...xs) - Math.min(...xs));
}

/** The single-floor frame's depth from the entrance side and the least depth the strategies
 * need (`minFrameDepth`), as generator v2 works them out. */
export function frameDepthNumbers(
  brief: PlanBrief,
  site: PlanSite | null,
): { frame_depth_mm: number; min_depth_mm: number } | null {
  const env = site ? envelopeOf(site) : null;
  const okEnv = env && env.ok ? env : null;
  const fp = site && okEnv ? allowedFootprint(site, null, 1) : null;
  const frame = makeFrame(
    brief,
    site,
    okEnv,
    fp && fp.limiting !== 'envelope' ? fp.allowed_mm2 : null,
  );
  if ('error' in frame) return null;
  return { frame_depth_mm: frame.D, min_depth_mm: minFrameDepth(buildProgramme(brief)) };
}

function numbersForRemoval(
  ctx: Ctx,
  removed: RemovedCounts,
  per: ReadonlyMap<CannotFitCause, number>,
  area: { need_mm2: number; available_mm2: number },
): Record<string, number> {
  const depth = ctx.engine === 'v2-mf' ? null : frameDepthNumbers(ctx.brief, ctx.site);
  return {
    candidates_removed: removed.count,
    ...Object.fromEntries([...per].map(([c, n]) => [`removed_${c}`, n])),
    ...area,
    ...plotNumbers(ctx),
    ...(depth ?? {}),
  };
}

function mapped(
  row: RefusalRow,
  ctx: Ctx,
  reason: string,
  suggestion: string,
  problems: string[],
): GenerateHomeResult {
  const limit = row.limit?.(ctx);
  const cf: CannotFit = {
    cause: row.cause,
    numbers: row.numbers(ctx),
    ...(limit ? { limit } : {}),
    relax_suggestions: relaxFor(ctx, row.cause, false),
  };
  return refusal(cf, reason, suggestion || cf.relax_suggestions[0]?.label || '', problems);
}

function fromRefusal(
  res: { reason: string; suggestion: string; cannot_fit?: CannotFit },
  ctx: Ctx,
  removed: RemovedCounts,
  byCause: ReadonlyMap<CannotFitCause, number>,
  problems: string[],
  options: GenerateHomeOptions,
): GenerateHomeResult {
  // BF-042's structured answer (area and rule caps) comes from the engine itself.
  if (res.cannot_fit) return refusal(res.cannot_fit, res.reason, res.suggestion, problems);
  if (SEARCH_REFUSALS.includes(res.reason)) {
    const area = areaNumbers(ctx);
    const fallback: CannotFitCause = ctx.engine === 'v2-mf' ? 'stair_no_space' : 'too_narrow';
    const { cause, per } = removalCause(byCause, fallback);
    const numbers = numbersForRemoval(ctx, removed, per, area);
    const cf: CannotFit = { cause, numbers, relax_suggestions: relaxFor(ctx, cause, true) };
    const explained =
      removed.count > 0 ||
      (numbers.frame_depth_mm !== undefined &&
        numbers.min_depth_mm !== undefined &&
        numbers.frame_depth_mm < numbers.min_depth_mm);
    return refusal(
      cf,
      explained ? searchWords(cause, numbers) : res.reason,
      cf.relax_suggestions[0]?.label ?? res.suggestion,
      problems,
    );
  }
  const row = REFUSAL_TABLE.find((r) => r.match(res.reason));
  if (row) return mapped(row, ctx, res.reason, res.suggestion, problems);
  const msg = `generateHome: no cause for the refusal "${res.reason}"`;
  if (options.strict) throw new Error(msg);
  options.onBug?.(msg);
  return refusal(
    { cause: 'engine_error', numbers: {}, relax_suggestions: [] },
    res.reason,
    res.suggestion,
    problems,
  );
}
