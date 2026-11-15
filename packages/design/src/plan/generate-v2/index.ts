import type { PlanBrief, PlanFinding, PlanScene, PlanSite } from '@tatva/contracts';
import type { Point } from '../../geometry';
import { analysePlan } from '../analyse';
import type { GenerationStage } from '../generate';
import { planNameForBrief } from '../generate';
import { createBlankPlan, planLength } from '../model';
import {
  briefNeedOnSite,
  type CannotFit,
  cannotFitWords,
  FIT_SHARE,
  ruleCapCannotFit,
} from '../cannot-fit';
import { adjacencyFinding, engineFindings, isBaseHardFinding } from '../hard-checks';
import { SCREENING_NOTE } from '../site';
import { checkBriefOnSite } from '../site-checks';
import { allowedFootprint } from '../site-limits';
import { validatePlan } from '../validate';
import { type AdjacencyEdge, buildAdjacency } from './adjacency';
import { wallsFromCells } from './build';
import {
  type Candidate,
  KEEP,
  KEEP_HARD,
  type LayoutCtx,
  better,
  SEARCH_BUDGET,
  searchStrategy,
} from './layout';
import { NET_ALLOWANCE_MM, netAwareProgramme, netMinimums } from './net-minimums';
import { type AccessRoom, PASSAGE_ID, placeOpenings } from './openings';
import { buildProgramme, type Programme } from './programme';
import { canonicalJson, hash32 } from './rng';
import {
  SCORE_BANDS,
  type ScoreComponent,
  type ScoreMetrics,
  type ScoreReason,
  scoreLayout,
  statsFromPlan,
} from './score';
import { vastuReading, vastuScore, type VastuReading, type VastuScore } from './vastu-score';
import {
  conflictCandidate,
  makeVastuGoal,
  type VastuGoal,
  vastuComponent,
  vastuOptionFields,
} from './vastu-goal';
import type { VastuConflict } from '../vastu/conflicts';
import type { VastuEngineVersion } from '../vastu/types';
import { simpleUnits } from '../display-units';
import {
  combinedCap,
  type Frame,
  makeFrame,
  V2_STRATEGIES,
  type StrategyKey,
  toWorld,
} from './zoning';
import { isAxisRect } from './geom';
import { parkingCarsOf, PARKING_ROOM_ID } from '../india';
import { carveRects, porchRect, type PorchSide } from './porch';
import { rectPoly } from './stair-core';

export * from './adjacency';
export * from './corridors';
export { SEARCH_BUDGET, KEEP, KEEP_HARD, slice as sliceV2 } from './layout';
export * from './programme';
export * from './rng';
export * from './score';
export * from './vastu-score';
export * from './vastu-goal';
export {
  frameOuterArea,
  makeFrame,
  minFrameDepth,
  minFrameWidth,
  shrinkFrame,
  type FrameCap,
  combinedCap,
  type FrameOverride,
  KEPT_OUTLINE_OVER_CAP,
  KEPT_OUTLINE_UNUSABLE,
  V2_STRATEGIES,
  topFacingFor,
  zoneRooms,
  type Frame,
  type StrategyKey,
} from './zoning';
export { planAccess, doorNeed, type AccessPlan, type AccessRoom } from './openings';
export * from './floors';
export * from './stair-core';
export * from './stacking';
export * from './multifloor';
export * from './net-minimums';
export * from './porch';

/** BF-044: the refusal for a car porch on a buildable area that is not a rectangle. */
export const PORCH_NEEDS_RECTANGLE =
  'Tatva draws a car porch only on a rectangular buildable area for now.';

/**
 * Generator v2 (DS-019): a rule-based layout engine with no language model and no learned model.
 * It reads the brief and, when given, the plot's buildable envelope; builds an adjacency graph;
 * zones the home by the entrance side; searches a bounded set of slicing layouts per strategy
 * (living at the entrance, kitchen beside living, side corridor); builds walls, doors and windows;
 * checks each plan; and scores it with plain reasons. A Vastu preference score is reported
 * separately, only when asked for and the facing is known. The same input always gives the same
 * plans: nothing here reads the clock or `Math.random`, and nothing is kept between calls
 * (problems are returned, not stored).
 */

export type GenerationStageV2 = GenerationStage | 'scoring';

export interface GenerateV2Input {
  brief: PlanBrief;
  site: PlanSite | null;
}

export interface GenerateV2Options {
  /** Layouts evaluated per strategy (tuning value, D-DS-161). */
  budget?: number;
  /** The caller's clock check (the API's time limit); the engine never reads a clock itself. */
  overTime?: () => boolean;
  /** BF-043: the hard check hook. A candidate with a finding this says is hard (plan checks plus
   * `engineFindings`) is dropped and the next ranked candidate tried, up to `KEEP_HARD` per
   * strategy. Absent, the filter before BF-043 runs (errors, `PL-GEO-04`, hard site limits) with
   * `KEEP` tries, so output is byte-identical. */
  isHard?: (f: PlanFinding) => boolean;
  /** BF-043: told the hard rule ids of each candidate the hook removed (for the counts). */
  onRemoved?: (ruleIds: string[]) => void;
  /** BF-043: the width added to regulated rooms in the search with the hook (default
   * `NET_ALLOWANCE_MM`; 0 keeps only the early minimum check). */
  netAllowanceMm?: number;
  /** BF-192: the Vastu engine that reads Vastu (`PLAN_VASTU_ENGINE`; default `v1`, D-BF-1917). */
  vastuEngine?: VastuEngineVersion;
  /** BF-192 tuning only: other mode weights (D-BF-1921). */
  vastuWeights?: Partial<Record<'follow' | 'practical', number>>;
  /** BF-051: another repeatable set of layouts (1 to 50). Absent or 0: the seed, and so the
   * output, is byte-identical to before (D-BF-0512). */
  variation?: number;
  /** BF-051: the outer walls to keep (an `outer_walls` lock), world mm (`FrameOverride`). */
  keepOutline?: readonly Point[] | null;
  /** BF-051: a footprint cap (outer area, mm²) on top of the plot's own (`lower_cost`). */
  footprintCapMm2?: number | null;
}

/** BF-043: the hook as the finish step reads it. */
export interface HardHook {
  isHard: (f: PlanFinding) => boolean;
  onRemoved: (ruleIds: string[]) => void;
}

/** The distinct rule ids of a list of findings, in order. */
export const ruleIdsOf = (fs: readonly PlanFinding[]): string[] => [
  ...new Set(fs.map((f) => f.rule_id)),
];

export interface GeneratedVariantV2 {
  key: StrategyKey;
  title: string;
  description: string;
  scene: PlanScene;
  engine: 'v2';
  score: number;
  components: ScoreComponent[];
  reasons: ScoreReason[];
  vastu: VastuScore | null;
  metrics: ScoreMetrics;
  /** BF-192 (follow or practical only): Vastu preferences not met, as choices. */
  vastu_conflicts?: VastuConflict[];
  /** BF-192 (follow or practical only): one plain sentence about where the Vastu rooms are. */
  vastu_summary?: string;
}

export type GenerateV2Result =
  | { ok: true; variants: GeneratedVariantV2[]; problems: string[]; seed: number }
  | {
      ok: false;
      reason: string;
      suggestion: string;
      problems: string[];
      /** BF-042: the structured cause and numbers, when the refusal is about area or a rule cap. */
      cannot_fit?: CannotFit;
    };

/**
 * BF-042: the refusal for a frame that cannot be shrunk to the allowed footprint, or that is too
 * small for the rooms once shrunk (cause `rule_cap`), with the limit named in plain words.
 */
export function ruleCapRefusal(cf: CannotFit): { reason: string; suggestion: string } {
  return {
    reason: `${cannotFitWords(cf).join(' ')} ${SCREENING_NOTE}`,
    suggestion: cf.relax_suggestions[0]?.label ?? 'Choose fewer rooms, or a larger plot.',
  };
}

/** BF-051: the refusal when the `lower_cost` footprint cap leaves too little room. */
export const SMALLER_HOME_TOO_SMALL =
  'A smaller home than this does not fit these rooms at their minimum sizes.';

export const TOO_LONG = 'This took too long; try fewer rooms or a simpler plot.';
/** Least share of room pairs whose touching differs for two variants to count as distinct
 * (proposal, measured on the benchmark: D-DS-160). */
export const DISTINCT_MIN = 0.2;

/** Share of room pairs that touch in one layout and not the other (0 the same, 1 all differ). */
export function variantDistance(a: ReadonlySet<string>, b: ReadonlySet<string>): number {
  const union = new Set([...a, ...b]);
  if (!union.size) return 0;
  let diff = 0;
  for (const k of union) if (a.has(k) !== b.has(k)) diff++;
  return diff / union.size;
}

export function touchingPairs(shared: ReadonlyMap<string, number>): Set<string> {
  const out = new Set<string>();
  for (const [k, v] of shared) if (v >= SCORE_BANDS.touch_mm) out.add(k);
  return out;
}

/** The seed: a hash of the input with meaningless orders removed (extras, priorities, roads).
 * BF-192 (D-BF-1924): the Vastu switch and mode are left out, so follow, practical and off sample
 * the same layouts and differ only in how they rank them; a brief with Vastu off hashes exactly as
 * before. */
export function seedFor(input: GenerateV2Input, variation?: number): number {
  const { vastu_mode: _mode, ...rest } = input.brief;
  const brief = {
    ...rest,
    vastu: false,
    extras: [...input.brief.extras].sort(),
    priorities: [...input.brief.priorities].sort(),
  };
  const site = input.site
    ? {
        ...input.site,
        road_edges: [...input.site.road_edges].sort((a, b) => a.edge_index - b.edge_index),
      }
    : null;
  // BF-051 (D-BF-0512): a variation is folded in only when present and above 0.
  return hash32(
    canonicalJson(variation && variation > 0 ? { brief, site, variation } : { brief, site }),
  );
}

function entranceSegments(frame: Frame) {
  const segs: [{ x: number; y: number }, { x: number; y: number }][] = [];
  const n = frame.poly.length;
  for (let i = 0; i < n; i++) {
    const a = frame.poly[i]!;
    const b = frame.poly[(i + 1) % n]!;
    const l = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    // Outward normal of a positive ring in plan numbers: (dy, -dx).
    if (-(b.x - a.x) / l <= -0.7) segs.push([a, b]);
  }
  return segs;
}

function sceneFor(
  input: GenerateV2Input,
  frame: Frame,
  name: string,
  key: StrategyKey,
  seed: number,
  local: PlanScene,
): PlanScene {
  const nodes = local.nodes.map((n) => {
    const w = toWorld(frame, { x: n.x_mm, y: n.y_mm });
    return { ...n, x_mm: w.x, y_mm: w.y };
  });
  const rooms = local.rooms.map((r) => {
    const w = toWorld(frame, { x: r.anchor.x_mm, y: r.anchor.y_mm });
    return { ...r, anchor: { x_mm: w.x, y_mm: w.y } };
  });
  const site = input.site;
  const blank = createBlankPlan(name, {
    width_mm: site ? Math.max(...site.plot.map((p) => p.x_mm)) : frame.W,
    depth_mm: site ? Math.max(...site.plot.map((p) => p.y_mm)) : frame.D,
    source: 'user',
  });
  return {
    ...blank,
    facing: frame.topFacing,
    brief: input.brief,
    origin: { kind: 'generated', variant: `v2:${key}`, seed, edited: false },
    nodes,
    walls: local.walls,
    openings: local.openings,
    rooms,
    ...(site
      ? {
          site,
          plot: {
            ...blank.plot!,
            width: planLength(Math.max(...site.plot.map((p) => p.x_mm)), 'user'),
            depth: planLength(Math.max(...site.plot.map((p) => p.y_mm)), 'user'),
          },
        }
      : {}),
  };
}

interface Finished {
  variant: GeneratedVariantV2;
  pairs: Set<string>;
  /** BF-192: the finished plan's Vastu reading when Vastu is a goal. */
  reading?: VastuReading;
}

function finish(
  input: GenerateV2Input,
  frame: Frame,
  p: Programme,
  adj: AdjacencyEdge[],
  accessRooms: AccessRoom[],
  name: string,
  seed: number,
  c: Candidate,
  hook: HardHook | null = null,
  goal: VastuGoal | null = null,
): Finished | null {
  const built = wallsFromCells(p, c.cells);
  if (!built.ok) return null;
  const local: PlanScene = {
    ...createBlankPlan(name, { width_mm: frame.W, depth_mm: frame.D, source: 'user' }),
    brief: input.brief,
    nodes: built.nodes,
    walls: built.walls,
    rooms: built.rooms,
  };
  const opened = placeOpenings(local, accessRooms, c.access, input.brief, { x: 0, y: -1 });
  if (opened.failed.length) return null;
  const scene = sceneFor(input, frame, name, c.strategy, seed, opened.scene);
  const analysis = analysePlan(scene);
  const findings = validatePlan(scene, analysis);
  // BF-042: a hard site limit (PL-SITE-01 to 04 as a warning) removes the candidate too.
  // BF-043: with the hook, the whole hard class does (room minimums, no stair).
  if (hook) {
    const bad = [...findings, ...engineFindings(scene)].filter(hook.isHard);
    if (bad.length) {
      hook.onRemoved(ruleIdsOf(bad));
      return null;
    }
  } else if (findings.some(isBaseHardFinding)) return null;
  const stats = statsFromPlan(
    scene,
    frame.entranceWorld,
    { deadEndsMm: c.stats.deadEndsMm, relaxed: c.access.relaxed },
    analysis,
  );
  // BF-192: the finished plan's own Vastu reading gives the reported component.
  let reading: VastuReading | null = null;
  if (goal) {
    try {
      reading = vastuReading(scene, { engine: goal.engine });
    } catch {
      reading = null;
    }
  }
  const comp =
    goal && reading && reading.value !== null
      ? vastuComponent(goal, { value: reading.value, statuses: {} })
      : null;
  const s = scoreLayout(p, adj, stats, true, comp);
  if (s.mustMissing.length) {
    // BF-043: a missed `must` adjacency was always a drop; the hook counts it.
    hook?.onRemoved(ruleIdsOf([adjacencyFinding(s.mustMissing)]));
    return null;
  }
  const spec = V2_STRATEGIES.find((x) => x.key === c.strategy)!;
  return {
    variant: {
      key: c.strategy,
      title: spec.title,
      description: spec.description,
      scene,
      engine: 'v2',
      score: s.score,
      components: s.components,
      reasons: s.reasons,
      vastu: goal ? (reading?.score ?? null) : vastuScore(scene),
      metrics: s.metrics,
    },
    pairs: touchingPairs(stats.shared),
    ...(goal && reading ? { reading } : {}),
  };
}

export function generatePlansV2(
  input: GenerateV2Input,
  onStage: (stage: GenerationStageV2, variant: string | null) => void = () => {},
  options: GenerateV2Options = {},
): GenerateV2Result {
  const { brief } = input;
  const site = input.site ?? null;
  onStage('reading_brief', null);
  const check = checkBriefOnSite(brief, site);
  if (!check.ok) return { ...check, problems: [] };
  const env = site && check.envelope?.ok ? check.envelope : null;
  // BF-042: the allowed footprint caps the frame when coverage or FAR is below the envelope.
  const fp = site && env ? allowedFootprint(site, null, 1) : null;
  const frame = makeFrame(
    brief,
    site,
    env,
    combinedCap(fp && fp.limiting !== 'envelope' ? fp.allowed_mm2 : null, options.footprintCapMm2),
    undefined,
    {
      ...(options.keepOutline ? { outline: options.keepOutline } : {}),
      ...(options.footprintCapMm2 ? { capWithoutSite: true } : {}),
    },
  );
  if ('error' in frame)
    return {
      ok: false,
      reason: frame.error,
      suggestion: 'Lower the setbacks, or choose a larger plot.',
      problems: [],
    };
  // BF-051: a caller's cap with no site, still over once shrunk: the rooms do not fit it.
  if (!site && frame.cap?.over)
    return {
      ok: false,
      reason: SMALLER_HOME_TOO_SMALL,
      suggestion: 'Ask for designs without "a more affordable option", or choose fewer rooms.',
      problems: [],
    };
  if (site && env && frame.cap) {
    const need = briefNeedOnSite(brief, env);
    if (frame.cap.over || need > frame.cap.outer_mm2 * FIT_SHARE) {
      const cannot_fit = ruleCapCannotFit(brief, site, null, 1, need);
      return { ok: false, ...ruleCapRefusal(cannot_fit), problems: [], cannot_fit };
    }
  }
  const hook: HardHook | null = options.isHard
    ? { isHard: options.isHard, onRemoved: options.onRemoved ?? (() => {}) }
    : null;
  // BF-043: with the hook, regulated rooms are sized for their minimum inside the walls.
  const p = hook
    ? netAwareProgramme(buildProgramme(brief), options.netAllowanceMm ?? NET_ALLOWANCE_MM)
    : buildProgramme(brief);
  const adj = buildAdjacency(p);
  const seed = seedFor({ brief, site }, options.variation);
  const accessRooms: AccessRoom[] = [
    ...p.rooms.map((r) => ({
      id: r.id,
      key: r.key,
      attachedTo: r.attachedTo,
      habitable: r.habitable,
    })),
    { id: PASSAGE_ID, key: 'passage' as const, attachedTo: null, habitable: false },
  ];
  // BF-192: Vastu as a goal in follow or practical mode (null when off: the search is unchanged).
  const name0 = planNameForBrief(brief);
  const goal = makeVastuGoal(
    brief,
    frame,
    sceneFor(
      { brief, site },
      frame,
      name0,
      'A',
      seed,
      createBlankPlan(name0, { width_mm: frame.W, depth_mm: frame.D, source: 'user' }),
    ),
    p,
    options.vastuEngine ?? 'v1',
    options.vastuWeights,
  );
  const ctx: LayoutCtx = {
    p,
    adj,
    frame,
    brief,
    entranceSegs: entranceSegments(frame),
    accessRooms,
    elders: brief.priorities.includes('elders'),
    seed,
    ...(hook ? { netMin: netMinimums(p) } : {}),
    ...(goal ? { vastuGoal: goal } : {}),
  };
  // BF-044: with a car porch, the search runs twice, the porch carved at the front left and at
  // the front right corner, and the two ranked lists are merged.
  const cars = p.rooms.some((r) => r.key === 'parking') ? Math.max(1, parkingCarsOf(brief)) : 0;
  let ctxs: LayoutCtx[] = [ctx];
  if (cars) {
    if (!isAxisRect(frame.poly))
      return {
        ok: false,
        reason: PORCH_NEEDS_RECTANGLE,
        suggestion: 'Leave out the parking, or draw the plot as a rectangle.',
        problems: [],
      };
    ctxs = (['left', 'right'] as PorchSide[]).flatMap((side, i) => {
      const rect = porchRect(frame.W, cars, side);
      const poly = carveRects(frame.W, frame.D, [rect]);
      if (!poly || rect.y1 >= frame.D || rect.x1 - rect.x0 >= frame.W) return [];
      return [
        {
          ...ctx,
          frame: { ...frame, poly },
          outerPoly: frame.poly,
          seed: (seed + i * 0x9e3779b1) >>> 0,
          fixed: [{ room: PARKING_ROOM_ID, rect, poly: rectPoly(rect) }],
        },
      ];
    });
  }
  const name = planNameForBrief(brief);
  const overTime = options.overTime ?? (() => false);
  const budget = options.budget ?? SEARCH_BUDGET;
  const keep = hook ? KEEP_HARD : KEEP;
  const chosen: Finished[] = [];
  const problems: string[] = [];
  for (const spec of V2_STRATEGIES) {
    onStage('zoning', spec.key);
    onStage('sizing_rooms', spec.key);
    const runs = ctxs.map((c) => searchStrategy(c, spec.key, budget, overTime));
    const res = {
      timedOut: runs.some((r) => r.timedOut),
      ranked: runs.length === 1 ? runs[0]!.ranked : runs.flatMap((r) => r.ranked).sort(better),
    };
    if (res.timedOut || overTime())
      return {
        ok: false,
        reason: TOO_LONG,
        suggestion: 'Use the simpler layout engine.',
        problems,
      };
    onStage('building_walls', spec.key);
    onStage('placing_doors_windows', spec.key);
    let done: Finished | null = null;
    let doneCand: Candidate | null = null;
    let tooClose = null as string | null;
    // BF-192: which tried candidates a hard check removed, and why (for the Vastu conflicts).
    const removedBy = new Map<Candidate, string[]>();
    let lastRemoved: string[] | null = null;
    const tryHook: HardHook | null =
      hook && goal
        ? {
            isHard: hook.isHard,
            onRemoved: (ids) => {
              lastRemoved = ids;
              hook.onRemoved(ids);
            },
          }
        : hook;
    const tryRanked = (ranked: readonly Candidate[]) => {
      let tries = 0;
      for (const c of ranked) {
        if (tries >= keep) break;
        const pairs = touchingPairs(c.stats.shared);
        const near = chosen.find((x) => variantDistance(pairs, x.pairs) < DISTINCT_MIN);
        if (near) {
          tooClose = near.variant.key;
          continue;
        }
        tries++;
        lastRemoved = null;
        const f = finish(
          { brief, site },
          frame,
          p,
          adj,
          accessRooms,
          `${name} (${spec.key})`,
          seed,
          c,
          tryHook,
          goal,
        );
        if (!f) {
          if (lastRemoved) removedBy.set(c, lastRemoved);
          continue;
        }
        if (chosen.some((x) => variantDistance(f.pairs, x.pairs) < DISTINCT_MIN)) continue;
        done = f;
        doneCand = c;
        return;
      }
    };
    tryRanked(res.ranked);
    // BF-192 (D-BF-1925): Vastu never costs an option. When every Vastu-ranked layout of a
    // strategy is removed, the strategy is searched again as with Vastu off (the same seed, so
    // the same layouts as off) and the option is still read for Vastu.
    if (!done && goal) {
      const again = ctxs.map((c) =>
        searchStrategy({ ...c, vastuGoal: null }, spec.key, budget, overTime),
      );
      if (again.some((r) => r.timedOut) || overTime())
        return {
          ok: false,
          reason: TOO_LONG,
          suggestion: 'Use the simpler layout engine.',
          problems,
        };
      tryRanked(
        again.length === 1 ? again[0]!.ranked : again.flatMap((r) => r.ranked).sort(better),
      );
    }
    const fin = done as Finished | null;
    if (fin && doneCand && goal && fin.reading) {
      const cand: Candidate = doneCand;
      const fields = vastuOptionFields(
        goal,
        fin.reading,
        cand,
        res.ranked.filter((x) => x !== cand).map((x) => conflictCandidate(x, removedBy.get(x))),
        p.rooms,
        simpleUnits(fin.variant.scene.display_units),
      );
      fin.variant.vastu = fields.vastu;
      fin.variant.vastu_conflicts = fields.vastu_conflicts;
      fin.variant.vastu_summary = fields.vastu_summary;
    }
    onStage('scoring', spec.key);
    onStage('checking', spec.key);
    if (fin) chosen.push(fin);
    else
      problems.push(
        tooClose && res.ranked.length
          ? `Layout ${spec.key} (${spec.title.toLowerCase()}) came out too close to layout ${tooClose}, so it is not shown.`
          : `Layout ${spec.key} (${spec.title.toLowerCase()}) did not fit this plot with every room reachable.`,
      );
  }
  if (!chosen.length)
    return {
      ok: false,
      reason: 'The rooms do not fit this plot with every room reachable and the rules met.',
      suggestion:
        brief.bedrooms > 1 ? 'Remove a bedroom, or choose a larger plot.' : 'Choose a larger plot.',
      problems,
    };
  return { ok: true, variants: chosen.map((c) => c.variant), problems, seed };
}
