import type { PlanBrief, PlanFinding, PlanOpening, PlanScene, PlanSite } from '@tatva/contracts';
import type { Point } from '../../geometry';
import { analysePlan, projectOnWall } from '../analyse';
import { DOOR_HEIGHT, DOOR_WIDTH, PARKING_ROOM_ID, parkingCarsOf, PASSAGE_MM } from '../india';
import { carveRects, porchRect } from './porch';
import { applyLevelCommand } from '../levels';
import {
  createBlankPlan,
  DEFAULT_LEVEL_ID,
  EXTERIOR_WALL_MM,
  levelView,
  planLength,
  provenance,
} from '../model';
import { buildableEnvelope, resolveSiteRules, SCREENING_NOTE, siteArea } from '../site';
import { applyStairCommand } from '../stairs';
import { type CannotFit, cannotFitWords, ruleCapCannotFit } from '../cannot-fit';
import { adjacencyFinding, engineFindings, isHardSiteFinding } from '../hard-checks';
import { allowedFootprint } from '../site-limits';
import { validatePlan } from '../validate';
import { type AdjacencyEdge, buildAdjacency } from './adjacency';
import { NET_ALLOWANCE_MM, netAwareProgramme, netMinimums } from './net-minimums';
import { wallsFromCells } from './build';
import {
  floorProgrammes,
  type FloorProgramme,
  homeLayoutOf,
  LEVEL_IDS,
  LEVEL_NAMES,
} from './floors';
import { isAxisRect, largestInnerRect, type Rect, rectInside } from './geom';
import {
  type Candidate,
  type Cell,
  KEEP,
  KEEP_HARD,
  type LayoutCtx,
  searchStrategy,
} from './layout';
import {
  type AccessPlan,
  type AccessRoom,
  PASSAGE_ID,
  placeOpenings,
  restrictShared,
  sharedEdges,
} from './openings';
import { canonicalJson, hash32 } from './rng';
import {
  SCORE_LABELS,
  SCORE_WEIGHTS,
  type ScoreComponentKey,
  type ScoreResult,
  scoreLayout,
  statsFromPlan,
} from './score';
import {
  homeStacking,
  type StackResult,
  stackingReason,
  type WetPiece,
  wetPieces,
  wetStacking,
} from './stacking';
import {
  carveHall,
  chooseStair,
  CORE_TITLE,
  type CoreFamily,
  type CoreKind,
  coreCandidates,
  FLOOR_TO_FLOOR_MM,
  rectPoly,
  type Seg,
  type StairCore,
  type StairSpec,
  STAIR_GOING_MM,
  STAIR_WIDTH_MM,
  stripEdges,
} from './stair-core';
import { vastuReading, vastuScore, type VastuScore } from './vastu-score';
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
import type { VastuComponentInput } from './score';
import {
  combinedCap,
  type Frame,
  makeFrame,
  toLocal,
  toWorld,
  V2_STRATEGIES,
  type StrategyKey,
} from './zoning';
import {
  DISTINCT_MIN,
  type GenerateV2Input,
  type HardHook,
  ruleIdsOf,
  TOO_LONG,
  touchingPairs,
  variantDistance,
} from './index';

/**
 * Multi-floor generation (DS-021): homes on two or three floors, built on generator v2 with no
 * language model and no learned model. The steps:
 * 1. Per-floor programmes from the brief (`floors.ts`).
 * 2. One stair shape that passes DS-015's regulation-basis stair checks (`stair-core.ts`).
 * 3. For each layout slot (A beside the entrance, B at the centre, C at the rear), a stair hall on
 *    a side wall, the same on every floor; each floor is laid out round it by v2's search with
 *    the hall fixed; the floor above prefers wet rooms over the floor below (`stacking.ts`).
 * 4. One `plan-2` scene with levels, the stair (DS-015's `add_stair`) and its linked opening,
 *    checked by `validatePlan` on every level; whole-home scores and reasons.
 * The same brief always gives the same plans: no clock, no `Math.random`, no module state.
 */

export type GenerationStageMF =
  | 'reading_brief'
  | 'placing_stair'
  | 'zoning'
  | 'sizing_rooms'
  | 'building_walls'
  | 'placing_doors_windows'
  | 'stacking'
  | 'scoring'
  | 'checking';

export type MultiFloorStage = (
  stage: GenerationStageMF,
  variant: string | null,
  level: string | null,
) => void;

/** Layouts evaluated per floor and strategy (tuning value, lower than v2's 360 because each home
 * runs one search per floor; D-DS-181). */
export const MF_BUDGET = 160;
/** Most stair positions and strategies tried for one layout slot (bounds the run time). */
export const MF_ATTEMPTS = 8;

/** Whole-home score weights (Tatva assumptions, D-DS-180): the mean of the floors' DS-019 scores
 * and three whole-home parts. */
export const MF_WEIGHTS = {
  floors: 70,
  wet_stacking: 15,
  stair_position: 10,
  floor_circulation: 5,
} as const;

export const MF_LABELS = {
  wet_stacking: 'Wet rooms stacked',
  stair_position: 'Stair position',
  floor_circulation: 'Circulation across floors',
} as const;

export const STRUCTURE_NOTE =
  'Walls above are not checked for structure; an engineer must design the structure.';
export const HEIGHT_NOTE = `Floor heights use Tatva's default of ${(FLOOR_TO_FLOOR_MM / 1000).toLocaleString('en-IN')} m floor to floor; change them in the editor.`;
export const VASTU_GROUND_NOTE = 'Checked on the ground floor only.';
export const STAIR_ROOM_ID = 'stair';
export const STAIR_ROOM_NAME = 'Stair';

const SLOTS: { key: StrategyKey; family: CoreFamily }[] = [
  { key: 'A', family: 'entrance' },
  { key: 'B', family: 'centre' },
  { key: 'C', family: 'rear' },
];
const HALL_KEYS = new Set(['foyer', 'living', 'dining', 'passage']);

/** A whole-home reason: DS-019's good and bad, plus plain `info` notes (DS-021). */
export interface HomeReason {
  tone: 'good' | 'bad' | 'info';
  text: string;
}

export interface FloorResult {
  level_id: string;
  name: string;
  strategy: StrategyKey;
  score: number;
  /** Rooms are local to the layout frame; the scene in the variant is in sheet numbers. */
  local: PlanScene;
  cells: Cell[];
  access: AccessPlan;
  result: ScoreResult;
  wet: WetPiece[];
  /** BF-192 (ground floor with Vastu as a goal): the chosen candidate and the others seen. */
  cand?: Candidate;
  seen?: Candidate[];
}

export interface GeneratedVariantMF {
  key: StrategyKey;
  title: string;
  description: string;
  scene: PlanScene;
  engine: 'v2';
  score: number;
  components: { key: string; label: string; value: number; weight: number }[];
  reasons: HomeReason[];
  vastu: VastuScore | null;
  /** BF-192 (follow or practical, ground floor only): preferences not met, as choices. */
  vastu_conflicts?: VastuConflict[];
  /** BF-192 (follow or practical, ground floor only): one plain sentence. */
  vastu_summary?: string;
  core: { key: string; kind: CoreKind; family: CoreFamily; stair: StairSpec['kind'] };
  floors: { level_id: string; name: string; strategy: StrategyKey; score: number }[];
  metrics: {
    wet_stacking_ratio: number | null;
    stair_position: number;
    floor_circulation: number;
    exterior_walls_stacked: boolean;
  };
}

export type GenerateMFResult =
  | { ok: true; variants: GeneratedVariantMF[]; problems: string[]; seed: number }
  | {
      ok: false;
      reason: string;
      suggestion: string;
      problems: string[];
      /** BF-042: the structured cause and numbers for a rule cap refusal. */
      cannot_fit?: CannotFit;
    };

const fmtM2 = (mm2: number) =>
  `${(mm2 / 1_000_000).toLocaleString('en-IN', { maximumFractionDigits: 1 })} m²`;

/** The seed: as v2's (`seedFor`), from the whole brief, floors included. */
function seedOf(input: GenerateV2Input, variation?: number): number {
  // BF-192 (D-BF-1924): as `seedFor`, the Vastu switch and mode are left out.
  const { vastu_mode: _mode, ...b } = input.brief;
  const brief = {
    ...b,
    vastu: false,
    extras: [...b.extras].sort(),
    priorities: [...b.priorities].sort(),
    ...(b.floors ? { floors: b.floors.map((f) => ({ ...f, extras: [...f.extras].sort() })) } : {}),
  };
  const site = input.site
    ? {
        ...input.site,
        road_edges: [...input.site.road_edges].sort((a, c) => a.edge_index - c.edge_index),
      }
    : null;
  // BF-051 (D-BF-0512): a variation is folded in only when present and above 0.
  return hash32(
    canonicalJson(
      variation && variation > 0
        ? { brief, site, engine: 'v2-mf', variation }
        : { brief, site, engine: 'v2-mf' },
    ),
  );
}

/** The smallest floor area a floor's rooms need (as v1's `briefAreaNeed`: room minimums plus a
 * passage allowance along the long side). */
export function floorNeed(f: FloorProgramme, longSide: number): number {
  return f.programme.rooms.reduce((s, r) => s + r.min_area_mm2, 0) + PASSAGE_MM * longSide * 1.5;
}

/** A brief name such as "G+1, 4 bedrooms, 9 m by 15 m". */
export function multiFloorName(brief: PlanBrief): string {
  const floors = brief.floors ?? [];
  const kind = homeLayoutOf(brief);
  const beds = floors.reduce((s, f) => s + f.bedrooms, 0);
  const m = (v: number) => `${(v / 1000).toLocaleString('en-IN', { maximumFractionDigits: 2 })} m`;
  const label = kind === 'duplex' ? 'Duplex' : `G+${floors.length - 1}`;
  return `${label}, ${beds} bedroom${beds === 1 ? '' : 's'}, ${m(brief.plot_width_mm)} by ${m(brief.plot_depth_mm)}`;
}

type Refusal = {
  ok: false;
  reason: string;
  suggestion: string;
  problems: string[];
  cannot_fit?: CannotFit;
};

/** BF-042: a rule cap refusal for a home on two or three floors (no relax suggestions yet: the
 * fit precheck is the single-floor one, so none would be checked against this home). */
function ruleCap(brief: PlanBrief, site: PlanSite, floors: number, need: number): Refusal {
  const cannot_fit = ruleCapCannotFit(brief, site, null, floors, need, false);
  return {
    ok: false,
    reason: `${cannotFitWords(cannot_fit).join(' ')} ${SCREENING_NOTE}`,
    suggestion: 'Choose fewer rooms on each floor, or a larger plot.',
    problems: [],
    cannot_fit,
  };
}
const refuse = (reason: string, suggestion: string, problems: string[] = []): Refusal => ({
  ok: false,
  reason,
  suggestion,
  problems,
});

/** The floor and height screening for the plot's rules (sub-task 4): refused, not warned. */
function siteLimits(site: PlanSite, floors: number): Refusal | null {
  const r = resolveSiteRules(site);
  const words = (basis: string) =>
    basis === 'assumption'
      ? 'your number'
      : basis === 'guideline'
        ? 'national guidance'
        : 'the local rule';
  const amb = (p: string) => r.ambiguities.some((a) => a.parameter === p);
  if (r.max_floors && !amb('max_floors') && floors > r.max_floors.value)
    return refuse(
      `Your plot's rules allow ${r.max_floors.value} floor${r.max_floors.value === 1 ? '' : 's'} (${words(r.max_floors.basis)}: ${r.max_floors.source}). ${SCREENING_NOTE}`,
      `Choose up to ${r.max_floors.value} floor${r.max_floors.value === 1 ? '' : 's'}.`,
    );
  const h = floors * FLOOR_TO_FLOOR_MM;
  if (r.max_height_mm && !amb('max_height_mm') && h > r.max_height_mm.value)
    return refuse(
      `${floors} floors at Tatva's default ${(FLOOR_TO_FLOOR_MM / 1000).toLocaleString('en-IN')} m floor to floor are about ${(h / 1000).toLocaleString('en-IN')} m tall; your plot's rules allow ${(r.max_height_mm.value / 1000).toLocaleString('en-IN')} m (${words(r.max_height_mm.basis)}: ${r.max_height_mm.source}). ${SCREENING_NOTE}`,
      'Choose fewer floors.',
    );
  return null;
}

interface FloorCtxIn {
  frame: Frame;
  poly: Point[];
  floor: FloorProgramme;
  core: StairCore;
  floors: FloorProgramme[];
  seed: number;
  below: WetPiece[] | null;
  elders: boolean;
  /** Bias the layout towards wet rooms over the floor below (false only in tests). */
  stack: boolean;
  /** BF-043: the hard check hook (null: the filter before BF-043, unchanged output). */
  hook: HardHook | null;
  /** BF-044: the ground floor's car porch cell and the floor less the hall and the porch. */
  porch?: { rect: Rect; poly: Point[] };
  /** BF-192: Vastu as a goal, read on the ground floor only (`VASTU_GROUND_NOTE`). */
  vastuGoal?: VastuGoal | null;
}

function floorDoorSegs(core: StairCore, k: number, n: number, W: number, D: number) {
  const strips: Rect[] = [];
  if (k > 0) strips.push(core.headStrip);
  if (k < n - 1 && (k === 0 || core.footStrip !== core.headStrip)) strips.push(core.footStrip);
  const inner: Seg[] = [];
  const outer: Seg[] = [];
  for (const s of strips) {
    const e = stripEdges(core, s, W, D);
    inner.push(...e.inner);
    outer.push(...e.outer);
  }
  return { inner, outer };
}

/** Lays out one floor round the hall for a strategy; null with no layout that finishes. */
function layoutFloor(
  inp: FloorCtxIn,
  strategy: StrategyKey,
  overTime: () => boolean,
): FloorResult | 'timeout' | null {
  const { frame, floor, core } = inp;
  const k = floor.index;
  const n = inp.floors.length;
  const p = floor.programme;
  const adj = buildAdjacency(p, { entrance: k === 0 });
  const external = core.kind === 'external';
  const hallInAccess = k > 0 || !external;
  const accessRooms: AccessRoom[] = [
    ...p.rooms.map((r) => ({
      id: r.id,
      key: r.key,
      attachedTo: r.attachedTo,
      habitable: r.habitable,
    })),
    { id: PASSAGE_ID, key: 'passage' as const, attachedTo: null, habitable: false },
    ...(hallInAccess
      ? [{ id: STAIR_ROOM_ID, key: 'passage' as const, attachedTo: null, habitable: false }]
      : []),
  ];
  const segs = floorDoorSegs(core, k, n, frame.W, frame.D);
  const doorSegs = new Map<string, Seg[]>(hallInAccess ? [[STAIR_ROOM_ID, segs.inner]] : []);
  const local: Frame = { ...frame, poly: inp.porch ? inp.porch.poly : inp.poly };
  const entranceSegs: [Point, Point][] = [];
  if (k === 0)
    for (let i = 0; i < inp.poly.length; i++) {
      const a = inp.poly[i]!;
      const b = inp.poly[(i + 1) % inp.poly.length]!;
      if (a.y === 0 && b.y === 0 && b.x > a.x) entranceSegs.push([a, b]);
    }
  const hallCell: Cell = { room: STAIR_ROOM_ID, rect: core.hall, poly: rectPoly(core.hall) };
  const nFloors = inp.floors.length;
  // Wet stacking bias in this floor's score units, so the ranking prefers what the whole-home
  // score prefers (MF_WEIGHTS).
  const biasW = (100 * MF_WEIGHTS.wet_stacking) / (MF_WEIGHTS.floors / nFloors);
  const below = inp.below;
  const ctx: LayoutCtx = {
    p,
    adj,
    frame: local,
    brief: floor.brief,
    entranceSegs,
    accessRooms,
    elders: inp.elders,
    seed: hash32(canonicalJson([inp.seed, core.key, strategy, k])),
    fixed: inp.porch
      ? [hallCell, { room: PARKING_ROOM_ID, rect: inp.porch.rect, poly: rectPoly(inp.porch.rect) }]
      : [hallCell],
    ...(inp.porch ? { outerPoly: inp.poly } : {}),
    ...(inp.hook ? { netMin: netMinimums(p) } : {}),
    ...(k > 0 ? { entryId: STAIR_ROOM_ID } : {}),
    ...(doorSegs.size ? { doorSegs } : {}),
    ...(below && below.length && inp.stack
      ? { bias: (cells: Cell[]) => biasW * (wetStacking(wetPieces(cells, p), below).ratio ?? 0) }
      : {}),
    ...(inp.vastuGoal && k === 0 ? { vastuGoal: inp.vastuGoal } : {}),
  };
  const res = searchStrategy(ctx, strategy, MF_BUDGET, overTime);
  if (res.timedOut) return 'timeout';
  const keep = inp.hook ? KEEP_HARD : KEEP;
  const tryRanked = (c0: LayoutCtx, ranked: readonly Candidate[]): FloorResult | null => {
    let tries = 0;
    for (const c of ranked) {
      if (tries >= keep) break;
      tries++;
      const f = finishFloor(
        c0,
        c,
        floor,
        core,
        adj,
        accessRooms,
        doorSegs,
        segs.outer,
        strategy,
        inp.hook,
      );
      if (f) return ctx.vastuGoal ? { ...f, cand: c, seen: res.ranked.filter((x) => x !== c) } : f;
    }
    return null;
  };
  const got = tryRanked(ctx, res.ranked);
  if (got || !ctx.vastuGoal) return got;
  // BF-192 (D-BF-1925): Vastu never costs a floor; search again as with Vastu off.
  const plain: LayoutCtx = { ...ctx, vastuGoal: null };
  const again = searchStrategy(plain, strategy, MF_BUDGET, overTime);
  if (again.timedOut) return 'timeout';
  return tryRanked(plain, again.ranked);
}

function finishFloor(
  ctx: LayoutCtx,
  c: Candidate,
  floor: FloorProgramme,
  core: StairCore,
  adj: AdjacencyEdge[],
  accessRooms: AccessRoom[],
  doorSegs: Map<string, Seg[]>,
  outerSegs: Seg[],
  strategy: StrategyKey,
  hook: HardHook | null = null,
): FloorResult | null {
  const k = floor.index;
  const p = floor.programme;
  // An internal stair starts from a hall, a passage, the living room or the dining area, never
  // through a bedroom or a kitchen.
  if (k === 0 && core.kind === 'internal') {
    const parent = c.access.links.find(([child]) => child === STAIR_ROOM_ID)?.[1];
    const key =
      parent === PASSAGE_ID ? 'passage' : (p.rooms.find((r) => r.id === parent)?.key ?? null);
    if (!key || !HALL_KEYS.has(key)) return null;
  }
  const built = wallsFromCells(p, c.cells);
  if (!built.ok) return null;
  const strip = k === 0 ? core.footStrip : core.headStrip;
  const hallRoom: PlanScene['rooms'][number] = {
    id: STAIR_ROOM_ID,
    level_id: DEFAULT_LEVEL_ID,
    name: STAIR_ROOM_NAME,
    type: 'other',
    anchor: { x_mm: (strip.x0 + strip.x1) / 2, y_mm: (strip.y0 + strip.y1) / 2 },
    finishes: null,
  };
  const local: PlanScene = {
    ...createBlankPlan(floor.name, {
      width_mm: ctx.frame.W,
      depth_mm: ctx.frame.D,
      source: 'user',
    }),
    brief: floor.brief,
    nodes: built.nodes,
    walls: built.walls,
    rooms: [...built.rooms, hallRoom],
  };
  const opened = placeOpenings(
    local,
    accessRooms,
    c.access,
    floor.brief,
    { x: 0, y: -1 },
    {
      mainDoor: k === 0,
      doorSegs,
    },
  );
  if (opened.failed.length) return null;
  let scene = opened.scene;
  if (k === 0 && core.kind === 'external') {
    const withDoor = outsideDoor(scene, outerSegs);
    if (!withDoor) return null;
    scene = withDoor;
  }
  const analysis = analysePlan(scene);
  const findings = validatePlan(scene, analysis);
  // BF-043: with the hook, every hard finding on this floor removes it, so the next ranked floor
  // layout is tried; an upper floor's own reachability waits for the whole-home check.
  if (hook) {
    const bad = findings.filter((f) => hook.isHard(f) && !(k > 0 && f.rule_id === 'PL-GEO-04'));
    if (bad.length) {
      hook.onRemoved(ruleIdsOf(bad));
      return null;
    }
  }
  if (findings.some((f) => f.severity === 'error')) return null;
  // The ground floor is reached from its outside doors; an upper floor only through its stair,
  // which the whole-home check confirms.
  if (k === 0 && findings.some((f) => f.rule_id === 'PL-GEO-04')) return null;
  const stats = statsFromPlan(
    scene,
    { x: 0, y: -1 },
    { deadEndsMm: c.stats.deadEndsMm, relaxed: c.access.relaxed },
    analysis,
  );
  const result = scoreLayout(p, adj, stats);
  if (result.mustMissing.length) {
    hook?.onRemoved(ruleIdsOf([adjacencyFinding(result.mustMissing)]));
    return null;
  }
  return {
    level_id: floor.level_id,
    name: floor.name,
    strategy,
    score: result.score,
    local: scene,
    cells: c.cells,
    access: c.access,
    result,
    wet: wetPieces(c.cells, p),
  };
}

/** BF-044: the porch placements for a ground floor (none needed: one empty entry; a porch that
 * fits nowhere beside the hall: no entry, so the floor does not fit). */
function porchOptions(
  frame: Frame,
  floor: FloorProgramme,
  core: StairCore,
): ({ rect: Rect; poly: Point[] } | undefined)[] {
  if (!floor.programme.rooms.some((r) => r.key === 'parking')) return [undefined];
  const cars = Math.max(1, parkingCarsOf(floor.brief));
  const h = core.hall;
  const out: { rect: Rect; poly: Point[] }[] = [];
  for (const side of ['left', 'right'] as const) {
    const rect = porchRect(frame.W, cars, side);
    const overlaps = rect.x0 < h.x1 && h.x0 < rect.x1 && rect.y0 < h.y1 && h.y0 < rect.y1;
    if (overlaps || rect.y1 >= frame.D) continue;
    const poly = carveRects(frame.W, frame.D, [h, rect]);
    if (poly) out.push({ rect, poly });
  }
  return out;
}

/** An external stair hall's own outside door, on its landing strip's outer edge. */
function outsideDoor(scene: PlanScene, segs: Seg[]): PlanScene | null {
  const an = analysePlan(scene);
  const width = DOOR_WIDTH.main;
  for (const s of sharedEdges(an, STAIR_ROOM_ID, null).flatMap((x) => restrictShared(x, segs))) {
    const len = s.t1 - s.t0;
    const w = Math.floor(Math.min(width, len - 200) / 10) * 10;
    if (w < 900) continue;
    const off = Math.round((s.t0 + s.t1) / 2);
    const clash = scene.openings.some(
      (o) =>
        o.wall_id === s.wall_id &&
        o.offset_mm + o.width_mm / 2 + 100 > off - w / 2 &&
        o.offset_mm - o.width_mm / 2 - 100 < off + w / 2,
    );
    if (clash) continue;
    const wall = an.walls.get(s.wall_id)!;
    const anchor = scene.rooms.find((r) => r.id === STAIR_ROOM_ID)!.anchor;
    const door: PlanOpening = {
      id: `door${scene.openings.length + 1}s`,
      wall_id: s.wall_id,
      kind: 'door',
      offset_mm: off,
      width_mm: w,
      height_mm: DOOR_HEIGHT.habitable,
      sill_mm: 0,
      swing: 'left',
      side: projectOnWall(wall, { x: anchor.x_mm, y: anchor.y_mm }).off >= 0 ? 1 : -1,
      provenance: provenance('ai_estimate', w, { confidence: 0.5 }),
    };
    return { ...scene, openings: [...scene.openings, door] };
  }
  return null;
}

const DIR: Record<0 | 90 | 180 | 270, Point> = {
  0: { x: 0, y: -1 },
  90: { x: 1, y: 0 },
  180: { x: 0, y: 1 },
  270: { x: -1, y: 0 },
};

/** The home as one `plan-2` scene in sheet numbers (sub-task 11). */
function assemble(
  input: GenerateV2Input,
  frame: Frame,
  floors: FloorResult[],
  core: StairCore,
  name: string,
  slot: StrategyKey,
  seed: number,
): PlanScene {
  const site = input.site;
  const plotW = site ? Math.max(...site.plot.map((q) => q.x_mm)) : frame.W;
  const plotD = site ? Math.max(...site.plot.map((q) => q.y_mm)) : frame.D;
  const blank = createBlankPlan(name, { width_mm: plotW, depth_mm: plotD, source: 'user' });
  let plan: PlanScene = {
    ...blank,
    facing: frame.topFacing,
    brief: input.brief,
    origin: { kind: 'generated', variant: `v2-mf:${slot}`, seed, edited: false },
    ...(site
      ? {
          site,
          plot: {
            ...blank.plot!,
            width: planLength(plotW, 'user'),
            depth: planLength(plotD, 'user'),
          },
        }
      : {}),
  };
  for (let k = 1; k < floors.length; k++)
    plan = applyLevelCommand(plan, {
      type: 'add_level',
      name: LEVEL_NAMES[k]!,
      height_mm: FLOOR_TO_FLOOR_MM,
      id: LEVEL_IDS[k]!,
    });
  const w = (q: Point) => toWorld(frame, q);
  floors.forEach((f, k) => {
    const pre = (id: string) => (k === 0 ? id : `${LEVEL_IDS[k]}-${id}`);
    const lvl = LEVEL_IDS[k]!;
    plan = {
      ...plan,
      nodes: [
        ...plan.nodes,
        ...f.local.nodes.map((nd) => {
          const p = w({ x: nd.x_mm, y: nd.y_mm });
          return { ...nd, id: pre(nd.id), level_id: lvl, x_mm: p.x, y_mm: p.y };
        }),
      ],
      walls: [
        ...plan.walls,
        ...f.local.walls.map((wl) => ({ ...wl, id: pre(wl.id), a: pre(wl.a), b: pre(wl.b) })),
      ],
      openings: [
        ...plan.openings,
        ...f.local.openings.map((o) => ({ ...o, id: pre(o.id), wall_id: pre(o.wall_id) })),
      ],
      rooms: [
        ...plan.rooms,
        ...f.local.rooms.map((r) => {
          const p = w({ x: r.anchor.x_mm, y: r.anchor.y_mm });
          return { ...r, id: pre(r.id), level_id: lvl, anchor: { x_mm: p.x, y_mm: p.y } };
        }),
      ],
    };
  });
  const start = w({ x: core.x_mm, y: core.y_mm });
  const d = DIR[core.rotation_deg];
  const tip = w({ x: core.x_mm + d.x, y: core.y_mm + d.y });
  const wd = { x: Math.round(tip.x - start.x), y: Math.round(tip.y - start.y) };
  const rot = ([0, 90, 180, 270] as const).find((r) => DIR[r].x === wd.x && DIR[r].y === wd.y)!;
  for (let k = 0; k + 1 < floors.length; k++)
    plan = applyStairCommand(plan, {
      type: 'add_stair',
      from_level_id: LEVEL_IDS[k]!,
      to_level_id: LEVEL_IDS[k + 1]!,
      kind: core.spec.kind,
      x_mm: start.x,
      y_mm: start.y,
      rotation_deg: rot,
      width_mm: STAIR_WIDTH_MM,
      going_mm: STAIR_GOING_MM,
      risers: core.spec.risers,
      source: 'ai_estimate',
      id: `stair${k + 1}`,
    });
  return plan;
}

/** Exterior wall segments of a level, as sorted coordinate keys (for the stacking check). */
export function exteriorOutline(plan: PlanScene, levelId: string): string[] {
  const nodes = new Map(plan.nodes.map((n) => [n.id, n]));
  return plan.walls
    .filter((wl) => wl.kind === 'exterior' && nodes.get(wl.a)?.level_id === levelId)
    .map((wl) => {
      const a = nodes.get(wl.a)!;
      const b = nodes.get(wl.b)!;
      const k1 = `${a.x_mm},${a.y_mm}`;
      const k2 = `${b.x_mm},${b.y_mm}`;
      return k1 < k2 ? `${k1}|${k2}` : `${k2}|${k1}`;
    })
    .sort();
}

/** True when every level's exterior walls lie exactly over the ground floor's (sub-task 8). */
export function exteriorWallsStack(plan: PlanScene): boolean {
  const ground = exteriorOutline(plan, plan.levels[0]!.id).join(';');
  return plan.levels.every((l) => exteriorOutline(plan, l.id).join(';') === ground);
}

/** The rooms linked from a room in an access plan (its children). */
function childrenOf(access: AccessPlan, id: string): string[] {
  return access.links.filter(([, parent]) => parent === id).map(([child]) => child);
}

function keyOfRoom(f: FloorResult, id: string, floors: FloorProgramme[]): string {
  if (id === PASSAGE_ID || id === STAIR_ROOM_ID) return 'passage';
  return (
    floors.find((x) => x.level_id === f.level_id)!.programme.rooms.find((r) => r.id === id)?.key ??
    'other'
  );
}

/** Stair position (0 to 100) and a plain reason (sub-task 10). */
function stairPosition(
  floors: FloorResult[],
  fps: FloorProgramme[],
  core: StairCore,
): { value: number; text: string | null } {
  const g = floors[0]!;
  const nameOf = (f: FloorResult, id: string) =>
    id === PASSAGE_ID
      ? 'passage'
      : (fps
          .find((x) => x.level_id === f.level_id)!
          .programme.rooms.find((r) => r.id === id)
          ?.name.toLowerCase() ?? id);
  let ground = 50;
  let from = '';
  if (core.kind === 'external') {
    ground = core.face === 'up' ? 100 : 70;
    from = core.face === 'up' ? 'its own door on the road side' : 'its own outside door';
  } else {
    const parent = g.access.links.find(([child]) => child === STAIR_ROOM_ID)?.[1] ?? null;
    const key = parent ? keyOfRoom(g, parent, fps) : null;
    ground = key && ['living', 'foyer', 'dining'].includes(key) ? 100 : key === 'passage' ? 80 : 50;
    from = parent ? `the ${nameOf(g, parent)}` : '';
  }
  const ups = floors.slice(1).map((f) => {
    const kids = childrenOf(f.access, STAIR_ROOM_ID);
    const hall = kids.find((c) => ['passage', 'living'].includes(keyOfRoom(f, c, fps)));
    return {
      value: hall ? 100 : 60,
      into: hall ? nameOf(f, hall) : kids[0] ? nameOf(f, kids[0]) : null,
      f,
    };
  });
  const value = (ground + ups.reduce((s, u) => s + u.value, 0)) / (1 + ups.length);
  const first = ups[0];
  const text =
    ground >= 80 && ups.every((u) => u.value === 100) && first?.into
      ? `The stair starts from ${from} and arrives in the ${first.f.name.toLowerCase()} ${first.into}`
      : null;
  return { value, text };
}

/** Share of upper-floor rooms reached from the stair only through halls and passages. */
function floorCirculation(floors: FloorResult[], fps: FloorProgramme[]): number {
  const shares = floors.slice(1).map((f) => {
    const parent = new Map(f.access.links.map(([c, p]) => [c, p]));
    const rooms = fps.find((x) => x.level_id === f.level_id)!.programme.rooms;
    let direct = 0;
    for (const r of rooms) {
      let cur: string | undefined = parent.get(r.id);
      let ok = true;
      let guard = 0;
      while (cur && cur !== STAIR_ROOM_ID && guard++ < 50) {
        const key = keyOfRoom(f, cur, fps);
        const isOwnBedroom = r.attachedTo === cur;
        if (!HALL_KEYS.has(key) && !isOwnBedroom) ok = false;
        cur = parent.get(cur);
      }
      if (ok && cur === STAIR_ROOM_ID) direct++;
    }
    return rooms.length ? direct / rooms.length : 1;
  });
  return shares.length ? (shares.reduce((a, b) => a + b, 0) / shares.length) * 100 : 100;
}

function scoreHome(
  floors: FloorResult[],
  fps: FloorProgramme[],
  core: StairCore,
  stack: StackResult,
  vastu: VastuComponentInput | null = null,
): {
  score: number;
  components: GeneratedVariantMF['components'];
  reasons: HomeReason[];
  stair: number;
  circulation: number;
} {
  const keys = Object.keys(SCORE_WEIGHTS) as ScoreComponentKey[];
  const total = keys.reduce((s, k) => s + SCORE_WEIGHTS[k], 0);
  const mean = (k: ScoreComponentKey) =>
    floors.reduce((s, f) => s + f.result.components.find((c) => c.key === k)!.value, 0) /
    floors.length;
  const floorScore = floors.reduce((s, f) => s + f.result.score, 0) / floors.length;
  const stackValue = stack.ratio === null ? 100 : stack.ratio * 100;
  const stair = stairPosition(floors, fps, core);
  const circ = floorCirculation(floors, fps);
  const components: GeneratedVariantMF['components'] = [
    ...keys.map((k) => ({
      key: k,
      label: SCORE_LABELS[k],
      value: Math.round(mean(k)),
      weight: Math.round(((SCORE_WEIGHTS[k] * MF_WEIGHTS.floors) / total) * 10) / 10,
    })),
    {
      key: 'wet_stacking',
      label: MF_LABELS.wet_stacking,
      value: Math.round(stackValue),
      weight: MF_WEIGHTS.wet_stacking,
    },
    {
      key: 'stair_position',
      label: MF_LABELS.stair_position,
      value: Math.round(stair.value),
      weight: MF_WEIGHTS.stair_position,
    },
    {
      key: 'floor_circulation',
      label: MF_LABELS.floor_circulation,
      value: Math.round(circ),
      weight: MF_WEIGHTS.floor_circulation,
    },
  ];
  // BF-192: Vastu (ground floor only) joins the whole-home score as a weighted goal, after hard
  // checks, locks and the brief's own goals (`10` section 8); absent when off.
  if (vastu)
    components.push({
      key: 'vastu',
      label: vastu.label,
      value: Math.round(vastu.value),
      weight: vastu.weight,
    });
  const W = MF_WEIGHTS;
  const score = Math.round(
    (floorScore * W.floors +
      stackValue * W.wet_stacking +
      stair.value * W.stair_position +
      circ * W.floor_circulation +
      (vastu ? vastu.value * vastu.weight : 0)) /
      (W.floors + W.wet_stacking + W.stair_position + W.floor_circulation + (vastu?.weight ?? 0)),
  );
  const good: string[] = [];
  const bad: string[] = [];
  const sr = stackingReason(stack);
  if (sr) (sr.tone === 'good' ? good : bad).push(sr.text);
  if (stair.text) good.push(stair.text);
  for (const f of floors)
    for (const r of f.result.reasons) (r.tone === 'good' ? good : bad).push(`${f.name}: ${r.text}`);
  const reasons: HomeReason[] = [
    ...good.slice(0, 5).map((text) => ({ tone: 'good' as const, text })),
    ...bad.slice(0, 3).map((text) => ({ tone: 'bad' as const, text })),
    { tone: 'info', text: STRUCTURE_NOTE },
    { tone: 'info', text: HEIGHT_NOTE },
  ];
  return { score, components, reasons, stair: stair.value, circulation: circ };
}

interface HomeTry {
  variant?: GeneratedVariantMF;
  pairs?: Set<string>;
  problem?: string;
  timeout?: boolean;
}

function layoutHome(
  input: GenerateV2Input,
  frame: Frame,
  fps: FloorProgramme[],
  core: StairCore,
  slot: StrategyKey,
  strategy: StrategyKey,
  seed: number,
  name: string,
  onStage: MultiFloorStage,
  overTime: () => boolean,
  biasStack = true,
  hook: HardHook | null = null,
  goal: VastuGoal | null = null,
): HomeTry {
  const poly = carveHall(frame.W, frame.D, core.hall);
  onStage('placing_stair', slot, null);
  const results: FloorResult[] = [];
  const elders = input.brief.priorities.includes('elders');
  for (const floor of fps) {
    const order =
      floor.index === 0
        ? [strategy]
        : [strategy, ...V2_STRATEGIES.map((s) => s.key).filter((s) => s !== strategy)];
    let done: FloorResult | null = null;
    for (const s of order) {
      onStage('zoning', slot, floor.level_id);
      onStage('sizing_rooms', slot, floor.level_id);
      const below = floor.index > 0 ? results[floor.index - 1]!.wet : null;
      // BF-044: a ground floor with a car porch tries it at the front left, then the front right
      // corner, beside the stair hall (never over it).
      const porches = floor.index === 0 ? porchOptions(frame, floor, core) : [undefined];
      let r: FloorResult | 'timeout' | null = null;
      for (const porch of porches) {
        r = layoutFloor(
          {
            frame,
            poly,
            floor,
            core,
            floors: fps,
            seed,
            below,
            elders,
            stack: biasStack,
            hook,
            vastuGoal: goal,
            ...(porch ? { porch } : {}),
          },
          s,
          overTime,
        );
        if (r) break;
      }
      if (r === 'timeout') return { timeout: true };
      onStage('building_walls', slot, floor.level_id);
      onStage('placing_doors_windows', slot, floor.level_id);
      if (r) {
        done = r;
        break;
      }
    }
    if (!done)
      return {
        problem: `the ${floor.name.toLowerCase()} did not fit round the stair with every room reachable`,
      };
    results.push(done);
  }
  onStage('stacking', slot, null);
  const stacks = results.slice(1).map((f, i) => wetStacking(f.wet, results[i]!.wet));
  const stack = homeStacking(stacks);
  onStage('scoring', slot, null);
  const scene = assemble(input, frame, results, core, name, slot, seed);
  onStage('checking', slot, null);
  const findings = validatePlan(scene);
  const stairRule = (f: PlanFinding) =>
    f.basis === 'regulation' && /^PL-STAIR-0[1-5]$/.test(f.rule_id);
  const bad = hook
    ? [...findings, ...engineFindings(scene)].filter((f) => hook.isHard(f) || stairRule(f))
    : findings.filter(
        (f) =>
          f.severity === 'error' ||
          f.rule_id === 'PL-GEO-04' ||
          isHardSiteFinding(f) ||
          stairRule(f),
      );
  if (bad.length) {
    hook?.onRemoved(ruleIdsOf(bad));
    return { problem: `the finished home failed a check (${bad[0]!.rule_id}: ${bad[0]!.message})` };
  }
  const ground = levelView(scene, LEVEL_IDS[0]);
  // BF-192: with Vastu as a goal, the ground floor's reading gives the component, the conflicts
  // and the summary; off, the score below is exactly as before.
  const reading = goal ? vastuReading(ground, { engine: goal.engine }) : null;
  const home = scoreHome(
    results,
    fps,
    core,
    stack,
    goal && reading && reading.value !== null
      ? vastuComponent(goal, { value: reading.value, statuses: {} })
      : null,
  );
  const g0 = results[0]!;
  const fields =
    goal && reading
      ? vastuOptionFields(
          goal,
          reading,
          g0.cand ?? { stats: { rooms: new Map() }, quick: { score: g0.score } },
          (g0.seen ?? []).map((x) => conflictCandidate(x)),
          fps[0]!.programme.rooms,
          simpleUnits(scene.display_units),
        )
      : null;
  const v = fields ? fields.vastu : vastuScore(ground);
  const vastu = v ? { ...v, note: `${v.note} ${VASTU_GROUND_NOTE}`.slice(0, 200) } : null;
  const pairs = new Set<string>([`core:${core.family}:${core.side}`]);
  results.forEach((f) => {
    const st = statsFromPlan(f.local, { x: 0, y: -1 });
    for (const pk of touchingPairs(st.shared)) pairs.add(`${f.level_id}:${pk}`);
  });
  const strat = V2_STRATEGIES.find((s) => s.key === strategy)!;
  return {
    pairs,
    variant: {
      key: slot,
      title: CORE_TITLE[core.kind][core.family],
      description: `${CORE_TITLE[core.kind][core.family]} (${core.spec.kind === 'straight' ? 'a straight stair' : 'a U-shaped stair with a landing'}), on the ${core.side} side. Ground floor: ${strat.title.toLowerCase()}.`,
      scene,
      engine: 'v2',
      score: home.score,
      components: home.components,
      reasons: home.reasons,
      vastu,
      ...(fields
        ? { vastu_conflicts: fields.vastu_conflicts, vastu_summary: fields.vastu_summary }
        : {}),
      core: { key: core.key, kind: core.kind, family: core.family, stair: core.spec.kind },
      floors: results.map((f) => ({
        level_id: f.level_id,
        name: f.name,
        strategy: f.strategy,
        score: f.score,
      })),
      metrics: {
        wet_stacking_ratio: stack.ratio === null ? null : Math.round(stack.ratio * 1000) / 1000,
        stair_position: Math.round(home.stair),
        floor_circulation: Math.round(home.circulation),
        exterior_walls_stacked: exteriorWallsStack(scene),
      },
    },
  };
}

export interface GenerateMFOptions {
  /** The caller's clock check (the API's time limit); the engine never reads a clock itself. */
  overTime?: () => boolean;
  /** Prefer wet rooms over the floor below (default true; false gives the unbiased run that
   * the stacking test compares against). */
  stacking?: boolean;
  /** BF-043: the hard check hook, as `GenerateV2Options.isHard` (per floor and whole home). */
  isHard?: (f: PlanFinding) => boolean;
  /** BF-043: told the hard rule ids of each candidate the hook removed. */
  onRemoved?: (ruleIds: string[]) => void;
  /** BF-043: the width added to regulated rooms in the search with the hook (default
   * `NET_ALLOWANCE_MM`; 0 keeps only the early minimum check). */
  netAllowanceMm?: number;
  /** BF-192: the Vastu engine (`PLAN_VASTU_ENGINE`; default `v1`). */
  vastuEngine?: VastuEngineVersion;
  /** BF-192 tuning only: other mode weights (D-BF-1921). */
  vastuWeights?: Partial<Record<'follow' | 'practical', number>>;
  /** BF-051: as `GenerateV2Options.variation`. */
  variation?: number;
  /** BF-051: as `GenerateV2Options.keepOutline` (every floor uses the one frame). */
  keepOutline?: readonly Point[] | null;
  /** BF-051: as `GenerateV2Options.footprintCapMm2`. */
  footprintCapMm2?: number | null;
}

/**
 * Generates up to three homes on two or three floors, or refuses with the reason and the
 * smallest change. Each layout slot has its own stair position (A beside the entrance, B at the
 * centre, C at the rear); a slot that cannot be laid out is dropped with its reason, never padded.
 */
export function generatePlansMultiFloor(
  input: GenerateV2Input,
  onStage: MultiFloorStage = () => {},
  options: GenerateMFOptions = {},
): GenerateMFResult {
  const { brief } = input;
  const site = input.site ?? null;
  const overTime = options.overTime ?? (() => false);
  const hook: HardHook | null = options.isHard
    ? { isHard: options.isHard, onRemoved: options.onRemoved ?? (() => {}) }
    : null;
  onStage('reading_brief', null, null);
  const fp = floorProgrammes(brief);
  if (!fp.ok) return refuse(fp.reason, fp.suggestion);
  const fps = fp.floors;
  const notes = fp.notes;
  let env = null;
  if (site) {
    const lim = siteLimits(site, fps.length);
    if (lim) return lim;
    const e = buildableEnvelope(site, resolveSiteRules(site));
    if (!e.ok) return refuse(e.reason, 'Lower the setbacks, or choose a larger plot.');
    env = e;
  } else if (brief.plot_width_mm < 6_000 || brief.plot_depth_mm < 6_000) {
    return refuse(
      'The outer size is too small for a home layout here.',
      'Use at least 6 m by 6 m (about 20 ft by 20 ft).',
    );
  }
  // BF-042: every floor uses the same frame, capped at min(coverage x plot, FAR x plot / floors,
  // envelope), so the outer walls still stack (DS-021).
  const allow = site && env ? allowedFootprint(site, null, fps.length) : null;
  const made = makeFrame(
    brief,
    site,
    env,
    combinedCap(
      allow && allow.limiting !== 'envelope' ? allow.allowed_mm2 : null,
      options.footprintCapMm2,
    ),
    undefined,
    {
      ...(options.keepOutline ? { outline: options.keepOutline } : {}),
      ...(options.footprintCapMm2 ? { capWithoutSite: true } : {}),
    },
  );
  if ('error' in made) return refuse(made.error, 'Lower the setbacks, or choose a larger plot.');
  // EC-014 (D-EC-1402): floors must stack, so a buildable area that is not a rectangle (an L, a
  // splayed or a cut plot) is built on the largest rectangle inside it, said on every option.
  const fitted = isAxisRect(made.poly)
    ? null
    : rectFrame(made, env ? env.polygon.map((p) => toLocal(made, p)) : null);
  if (fitted === 'none') return refuse(MF_NO_RECTANGLE, 'Lower the setbacks, or choose one floor.');
  const frame = fitted ? fitted.frame : made;
  const { spec, tried } = chooseStair(FLOOR_TO_FLOOR_MM);
  if (!spec)
    return refuse(
      `No stair Tatva draws meets the stair checks for a ${(FLOOR_TO_FLOOR_MM / 1000).toLocaleString('en-IN')} m floor height (${tried.map((t) => t.issues[0]?.rule_id ?? t.kind).join(', ')}).`,
      'Change the floor height in the editor and draw the stair by hand.',
    );
  // Area: each floor holds its rooms and the stair hall (sub-task 13).
  const area = frame.W * frame.D;
  const hallArea = spec.hall_along_mm * spec.hall_across_mm;
  const longSide = Math.max(frame.W, frame.D);
  if (site && frame.cap?.over)
    return ruleCap(brief, site, fps.length, Math.max(...fps.map((f) => floorNeed(f, longSide))));
  for (const f of fps) {
    const need = floorNeed(f, longSide);
    // BF-042: rooms that do not fit a capped frame are a rule cap; the stair check below stays.
    if (site && frame.cap && need > area * 0.95) return ruleCap(brief, site, fps.length, need);
    if (need > area * 0.95)
      return refuse(
        `The rooms on the ${f.name.toLowerCase()} need at least about ${fmtM2(need)} at their minimum sizes, and the floor gives about ${fmtM2(area)}.`,
        f.floor.bedrooms > 0
          ? `Remove a bedroom from the ${f.name.toLowerCase()}, or choose a larger plot.`
          : 'Choose a larger plot.',
      );
    if (need + hallArea > area * 0.95)
      return refuse(
        `The stair needs about ${fmtM2(hallArea)} on each floor; the ${f.name.toLowerCase()} has room for its rooms only without it.`,
        f.floor.bedrooms > 0
          ? `Remove a bedroom from the ${f.name.toLowerCase()}, or choose a larger plot.`
          : 'Choose a larger plot.',
      );
  }
  if (site) {
    const r = resolveSiteRules(site);
    const plotArea = siteArea(site);
    const total = fps.reduce((s, f) => s + floorNeed(f, longSide) + hallArea, 0);
    if (r.far && total > r.far.value * plotArea)
      return refuse(
        `These floors need at least about ${fmtM2(total)} at their minimum sizes, and the FAR limit of ${r.far.value} allows about ${fmtM2(r.far.value * plotArea)} (${r.far.source}). ${SCREENING_NOTE}`,
        'Choose fewer floors or fewer rooms.',
      );
  }
  const seed = seedOf({ brief, site }, options.variation);
  const name = multiFloorName(brief);
  const kinds: CoreKind[] =
    brief.stair === 'external'
      ? ['external']
      : brief.stair === 'either'
        ? ['internal', 'external']
        : ['internal'];
  const chosen: { variant: GeneratedVariantMF; pairs: Set<string> }[] = [];
  const problems: string[] = [...notes];
  // BF-043: with the hook, regulated rooms are sized for their minimum inside the walls (after the
  // area screening above, which reads the unchanged minimums).
  const allowance = options.netAllowanceMm ?? NET_ALLOWANCE_MM;
  const run = hook
    ? fps.map((f) => ({ ...f, programme: netAwareProgramme(f.programme, allowance) }))
    : fps;
  // BF-192: Vastu as a goal on the ground floor (null when off: the search is unchanged).
  const goal = (() => {
    const plotW = site ? Math.max(...site.plot.map((q) => q.x_mm)) : frame.W;
    const plotD = site ? Math.max(...site.plot.map((q) => q.y_mm)) : frame.D;
    const blank = createBlankPlan(name, { width_mm: plotW, depth_mm: plotD, source: 'user' });
    return makeVastuGoal(
      brief,
      frame,
      { ...blank, facing: frame.topFacing, ...(site ? { site } : {}) },
      run[0]!.programme,
      options.vastuEngine ?? 'v1',
      options.vastuWeights,
    );
  })();
  for (const slot of SLOTS) {
    const cores = kinds.flatMap((kind) =>
      coreCandidates(frame.W, frame.D, spec, kind, slot.family),
    );
    const strategies = [slot.key, ...V2_STRATEGIES.map((s) => s.key).filter((s) => s !== slot.key)];
    let attempts = 0;
    let done = false;
    let why: string | null = cores.length ? null : 'the stair does not fit there on this plot';
    outer: for (const core of cores)
      for (const strategy of strategies) {
        if (attempts >= MF_ATTEMPTS) break outer;
        attempts++;
        const t = layoutHome(
          input,
          frame,
          run,
          core,
          slot.key,
          strategy,
          seed,
          name,
          onStage,
          overTime,
          options.stacking !== false,
          hook,
          goal,
        );
        if (t.timeout || overTime())
          return refuse(TOO_LONG, 'Try fewer floors, or fewer rooms on each floor.', problems);
        if (!t.variant) {
          why ??= t.problem ?? null;
          continue;
        }
        const near = chosen.find((x) => variantDistance(t.pairs!, x.pairs) < DISTINCT_MIN);
        if (near) {
          why = `it came out too close to layout ${near.variant.key}`;
          continue;
        }
        chosen.push({ variant: t.variant, pairs: t.pairs! });
        done = true;
        break outer;
      }
    if (!done)
      problems.push(
        `Layout ${slot.key} (${CORE_TITLE[kinds[0]!][slot.family].toLowerCase()}) is not shown: ${why ?? 'no arrangement fitted'}.`,
      );
  }
  if (!chosen.length)
    return refuse(
      'The rooms do not fit round a stair on this plot with every room reachable and the checks met.',
      'Remove a bedroom from an upper floor, or choose a larger plot.',
      problems,
    );
  const variants = chosen.map((c) =>
    fitted
      ? {
          ...c.variant,
          reasons: [...c.variant.reasons, { tone: 'info' as const, text: fitted.note }],
        }
      : c.variant,
  );
  return { ok: true, variants, problems, seed };
}

/** EC-014: the smallest rectangle a multi-floor frame may use (as the no-site outer size floor). */
export const MF_MIN_RECT_MM = 6_000;
/** EC-014: how the note on every option laid out on an inner rectangle begins. */
export const MF_RECTANGLE_NOTE_START =
  "Your plot's buildable area is not a rectangle, so every floor uses the largest rectangle inside it";
/** EC-014: the refusal when no such rectangle fits inside a non-rectangular buildable area. */
export const MF_NO_RECTANGLE =
  'Homes on two or three floors need a rectangle of at least 6 m by 6 m inside the buildable area, and this plot has none.';

/**
 * EC-014 (D-EC-1402): the frame moved onto the largest rectangle inside a non-rectangular frame
 * outline, with the note every option carries; `'none'` when no 6 m by 6 m rectangle fits. The
 * local origin stays at the rectangle's top left (as `makeFrame`'s BF-042 shrink keeps it).
 */
export function rectFrame(
  f: Frame,
  envelopeLocal: readonly Point[] | null = null,
): { frame: Frame; note: string } | 'none' {
  // The outer faces (half an outer wall outside the centre line) must stay inside the envelope: at
  // a splayed side the centre-line test alone lets a corner's outer face cross the setback line.
  const h = EXTERIOR_WALL_MM / 2;
  const r = largestInnerRect(
    f.poly,
    MF_MIN_RECT_MM,
    MF_MIN_RECT_MM,
    250,
    envelopeLocal
      ? (q) => rectInside(envelopeLocal, { x0: q.x0 - h, y0: q.y0 - h, x1: q.x1 + h, y1: q.y1 + h })
      : undefined,
  );
  if (!r) return 'none';
  const W = r.x1 - r.x0;
  const D = r.y1 - r.y0;
  const m = (v: number) => (v / 1000).toLocaleString('en-IN', { maximumFractionDigits: 2 });
  return {
    frame: {
      ...f,
      poly: [
        { x: 0, y: 0 },
        { x: W, y: 0 },
        { x: W, y: D },
        { x: 0, y: D },
      ],
      W,
      D,
      dx: f.dx - r.x0,
      dy: f.dy - r.y0,
    },
    note: `${MF_RECTANGLE_NOTE_START} (about ${m(W + 2 * h)} m by ${m(D + 2 * h)} m outside); the rest of the plot stays open.`,
  };
}
