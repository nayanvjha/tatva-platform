import type { DesignSceneAny, SceneObject, ValidationFinding, WallSide } from '@tatva/contracts';
import { footprint, overlaps, polygonInsideRect, type Polygon } from './geometry';
import { beamSsUdlDeflection } from './beam';
import { libraryMaterial } from './library';
import { solidPolygons, wallSpan } from './outline';
import { type RuleSet, rulesForScene } from './rules';
import { clearDepth, doorSweep, validateScene, weakestState, windowZone } from './validate';

/**
 * Bench sizing (TATVA-DOCS/27 brief §4, doc 06): should the bench be 3 ft, 4 ft or a custom
 * length? Every number here is computed from the scene, never picked because a size is common.
 * Geometry and clearances come from the same validator the editor uses; the span check is
 * closed-form beam deflection; ergonomic and structural constants are Tatva assumptions until a
 * reviewer confirms them (X-1, F-11), so they only ever produce warnings. No rates: the option
 * carries quantities and a formula (D-AID-09). The reasons are templates filled with computed
 * facts; no model writes them.
 */

export const BENCH_ASSUMPTIONS = {
  /** Comfortable and tight seat width per person on a bench without arms. */
  seat_width_comfortable_mm: 600,
  seat_width_tight_mm: 450,
  seat_height_mm: 450,
  seat_depth_mm: 400,
  /** A lift-up storage box needs a deeper carcass. */
  storage_depth_mm: 450,
  /** Knee and foot zone in front of a seat before the next object. */
  front_zone_mm: 600,
  /** Load per seated adult for the span check (about 100 kg). */
  load_per_person_n: 1_000,
  /** Legs inset from each end. */
  leg_inset_mm: 50,
  /** Deflection limit, span over this. */
  deflection_ratio: 200,
  /** Shortest bench offered. */
  min_length_mm: 600,
  max_length_mm: 2_400,
  step_mm: 25,
  source:
    'Tatva assumptions for S0 (TATVA-DOCS/27 doc 06 and doc 07); unverified until reviewers confirm (X-1)',
} as const;

/** Seat panel build-ups by material family. Plywood uses the IS 303 MR minimum of 4 GPa and solid
 * wood 9 GPa, below teak (12.28 GPa) and close to rubberwood (9.07 GPa) (TATVA-DOCS/27 doc 07). */
export const SEAT_PANELS = {
  solid_wood: { label: '25 mm solid wood top', thickness_mm: 25, e_mpa: 9_000 },
  board: { label: '18 mm plywood top', thickness_mm: 18, e_mpa: 4_000 },
} as const;
export type SeatPanel = keyof typeof SEAT_PANELS;

export interface BenchRequest {
  /** The wall the bench backs onto. */
  wall: WallSide;
  /** How many people should sit at once. */
  users?: number;
  storage?: boolean;
  material_id?: string;
  rules?: RuleSet;
  /**
   * TB-7 (TC-03, TC-04): only this stretch of the wall, in mm from the wall's start (north and south
   * walls run west to east, east and west walls north to south), e.g. the gap beside a TV unit.
   * The whole wall when left out.
   */
  segment?: { from_mm: number; to_mm: number };
}

export interface SpanCheck {
  panel: string;
  span_mm: number;
  deflection_mm: number;
  limit_mm: number;
  ok: boolean;
  /** Set when end legs alone fail but a centre leg passes. */
  needs_centre_leg: boolean;
  formula: string;
}

export interface BenchOption {
  key: 'A' | 'B' | 'C';
  label: string;
  length_mm: number;
  depth_mm: number;
  seat_height_mm: number;
  /** Null when no position on the wall clears the door, windows and other furniture. */
  object: SceneObject | null;
  occupied_m2: number;
  /** Clear depth in front of the seat, capped at the front zone asked for. */
  front_clear_mm: number | null;
  /** Nearest gap to the sofa, if the room has one. */
  sofa_gap_mm: number | null;
  seats_comfortable: number;
  seats_tight: number;
  span: SpanCheck;
  /** Bench length over wall length and over sofa length. */
  proportion: { of_wall: number; of_sofa: number | null; reading: string };
  quantities: { item: string; quantity: number; unit: 'm²' | 'm' | 'nos'; formula: string }[];
  /** Findings the bench adds to the room's report. */
  findings: ValidationFinding[];
  warnings: string[];
  reasons: string[];
  depends_on_state: 'estimated' | 'calibrated' | 'site_verified' | null;
  recommended: boolean;
  /**
   * TB-7 (D-TB-47, TC-04): when `object` is null, how much longer the bench is than the clear run on
   * this wall (or the whole wall); null when it fits. An option that misses is never valid.
   */
  shortfall_mm: number | null;
}

export interface BenchProposal {
  wall: WallSide;
  wall_length_mm: number;
  /** Longest bench that fits this wall with no new errors or warnings. */
  free_run_mm: number;
  users: number;
  options: BenchOption[];
  assumptions: typeof BENCH_ASSUMPTIONS;
}

const ROT: Record<WallSide, number> = { north: 0, east: 90, south: 180, west: 270 };
const STEP_ALONG_MM = 50;
const FT_MM = 304.8;

function wallLength(scene: DesignSceneAny, wall: WallSide) {
  return wall === 'north' || wall === 'south'
    ? scene.room.width.value_mm
    : scene.room.depth.value_mm;
}

function pose(scene: DesignSceneAny, wall: WallSide, along: number, depth: number) {
  const W = scene.room.width.value_mm;
  const D = scene.room.depth.value_mm;
  switch (wall) {
    case 'north':
      return { x: along, y: depth / 2 };
    case 'south':
      return { x: along, y: D - depth / 2 };
    case 'west':
      return { x: depth / 2, y: along };
    case 'east':
      return { x: W - depth / 2, y: along };
  }
}

function benchObject(
  length: number,
  depth: number,
  materialId: string,
  storage: boolean,
): SceneObject {
  return {
    id: 'bench-proposal',
    catalog_id: 'bench-parametric',
    category: 'bench',
    label: `${storage ? 'Storage bench' : 'Bench'}, ${formatFeet(length)}`,
    x_mm: 0,
    y_mm: 0,
    rotation_deg: 0,
    width_mm: length,
    depth_mm: depth,
    height_mm: BENCH_ASSUMPTIONS.seat_height_mm,
    elevation_mm: 0,
    material_id: materialId,
    front_access: storage ? 'drawers' : 'none',
    floor_layer: false,
    locked: false,
    group_id: null,
  };
}

/** "3 ft", "3 ft 6 in". */
export function formatFeet(mm: number): string {
  const totalIn = Math.round(mm / 25.4);
  const ft = Math.floor(totalIn / 12);
  const inch = totalIn % 12;
  return inch ? `${ft} ft ${inch} in` : `${ft} ft`;
}

function key(f: ValidationFinding) {
  return `${f.rule_id}|${f.object_ids.join(',')}|${f.message}`;
}

/** Cheap test before the full validator: inside the room, clear of furniture and doorways. */
function roughFit(scene: DesignSceneAny, obj: SceneObject) {
  const W = scene.room.width.value_mm;
  const D = scene.room.depth.value_mm;
  const poly = footprint(obj);
  if (!polygonInsideRect(poly, W, D)) return false;
  if (solidPolygons(scene).some((s) => overlaps(poly, s))) return false;
  if (scene.objects.some((o) => !o.floor_layer && overlaps(poly, footprint(o)))) return false;
  for (const op of scene.room.openings) {
    if (op.kind !== 'door') continue;
    const sweep = doorSweep(op, W, D);
    if (sweep && overlaps(poly, sweep)) return false;
    if (overlaps(poly, windowZone(op, W, D, 600))) return false;
  }
  return true;
}

/**
 * The best position for a bench of this length on the wall: fewest new errors, then fewest new
 * warnings, then closest to the centre of the wall. Findings already in the room do not count.
 * Positions are tried from the centre outwards and the first clean one wins, so the full
 * validator usually runs once or twice per length.
 */
function placeBench(
  scene: DesignSceneAny,
  wall: WallSide,
  base: SceneObject,
  rules: RuleSet,
  baseline: Set<string>,
  segment?: { from_mm: number; to_mm: number },
) {
  // TB-8 (D-TB-65): only the solid wall; a notch at either end removes its length.
  const span = wallSpan(scene, wall);
  const lo = Math.max(span.from_mm, segment?.from_mm ?? 0);
  const hi = Math.min(span.to_mm, segment?.to_mm ?? span.to_mm);
  const candidates: { obj: SceneObject; off: number }[] = [];
  const mid = (lo + hi) / 2;
  for (
    let along = lo + base.width_mm / 2;
    along <= hi - base.width_mm / 2;
    along += STEP_ALONG_MM
  ) {
    const p = pose(scene, wall, along, base.depth_mm);
    const obj = { ...base, x_mm: Math.round(p.x), y_mm: Math.round(p.y), rotation_deg: ROT[wall] };
    candidates.push({ obj, off: Math.abs(along - mid) });
  }
  candidates.sort((x, y) => x.off - y.off);
  const rough = candidates.filter((c) => roughFit(scene, c.obj));
  let best: { obj: SceneObject; added: ValidationFinding[]; score: number[] } | null = null;
  for (const { obj, off } of rough.length ? rough : candidates) {
    const report = validateScene({ ...scene, objects: [...scene.objects, obj] }, { rules });
    const added = report.findings.filter((f) => !baseline.has(key(f)));
    const errors = added.filter((f) => f.severity === 'error').length;
    const warnings = added.filter((f) => f.severity === 'warning').length;
    const score = [errors, warnings, off];
    if (!best || compare(score, best.score) < 0) best = { obj, added, score };
    if (errors === 0 && warnings === 0) break;
  }
  return best;
}

function compare(a: number[], b: number[]) {
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i]! - b[i]!;
  return 0;
}

function panelFor(materialId: string): SeatPanel {
  const family = libraryMaterial(materialId)?.family;
  return family === 'wood' ? 'solid_wood' : 'board';
}

/**
 * Midspan deflection of the seat as a simply supported plate strip under a uniform load,
 * delta = 5 w L^4 / (384 E I) with I = b h^3 / 12 (doc 07 §4). Conservative: it ignores any
 * apron or frame, which a maker would add.
 */
export function seatSpan(lengthMm: number, depthMm: number, panel: SeatPanel, people: number) {
  const a = BENCH_ASSUMPTIONS;
  const p = SEAT_PANELS[panel];
  // AI3-10: the formula is the recorded method `beam.ss.udl@1` (engineering-checks.ts).
  const deflect = (span: number) =>
    beamSsUdlDeflection({
      w_n_per_mm: (Math.max(1, people) * a.load_per_person_n) / lengthMm,
      span_mm: span,
      e_mpa: p.e_mpa,
      i_mm4: (depthMm * p.thickness_mm ** 3) / 12,
    });
  const span = lengthMm - 2 * a.leg_inset_mm;
  const d = deflect(span);
  const limit = span / a.deflection_ratio;
  const half = span / 2;
  const centreOk = deflect(half) <= half / a.deflection_ratio;
  const r1 = (x: number) => Math.round(x * 10) / 10;
  return {
    panel: p.label,
    span_mm: span,
    deflection_mm: r1(d),
    limit_mm: r1(limit),
    ok: d <= limit,
    needs_centre_leg: d > limit && centreOk,
    formula: `5 × w × L⁴ / (384 × E × I), w = ${Math.max(1, people)} × ${a.load_per_person_n} N / ${lengthMm} mm, L = ${span} mm, E = ${p.e_mpa} MPa, I = ${depthMm} × ${p.thickness_mm}³ / 12`,
  } satisfies SpanCheck;
}

function proportionReading(ofWall: number, ofSofa: number | null) {
  const wall =
    ofWall < 0.4
      ? 'sits lightly on the wall'
      : ofWall <= 0.75
        ? 'is in balance with the wall'
        : 'fills most of the wall';
  if (ofSofa === null) return wall;
  const sofa =
    ofSofa < 0.4
      ? 'reads as a small accent beside the sofa'
      : ofSofa <= 0.7
        ? 'reads as a companion to the sofa'
        : 'competes with the sofa for attention';
  return `${wall} and ${sofa}`;
}

function gapBetween(a: Polygon, b: Polygon): number {
  // Smallest vertex-to-edge distance between two convex footprints that do not overlap.
  if (overlaps(a, b)) return 0;
  let best = Infinity;
  const seg = (p: { x: number; y: number }, q: { x: number; y: number }, r: typeof p) => {
    const dx = q.x - p.x;
    const dy = q.y - p.y;
    const t = Math.max(0, Math.min(1, ((r.x - p.x) * dx + (r.y - p.y) * dy) / (dx * dx + dy * dy)));
    return Math.hypot(p.x + t * dx - r.x, p.y + t * dy - r.y);
  };
  for (const [P, Q] of [
    [a, b],
    [b, a],
  ] as const) {
    for (const r of P) {
      for (let i = 0; i < Q.length; i++)
        best = Math.min(best, seg(Q[i]!, Q[(i + 1) % Q.length]!, r));
    }
  }
  return Math.round(best);
}

/**
 * Proposes three bench lengths for one wall: A 3 ft (914 mm), B 4 ft (1,219 mm) and C a custom
 * length taken from the free wall run and the number of people, then marks the best one.
 */
export function proposeBenchOptions(scene: DesignSceneAny, request: BenchRequest): BenchProposal {
  const a = BENCH_ASSUMPTIONS;
  const rules = request.rules ?? rulesForScene(scene);
  const users = Math.max(1, Math.min(6, Math.round(request.users ?? 2)));
  const storage = request.storage ?? false;
  const depth = storage ? a.storage_depth_mm : a.seat_depth_mm;
  const materialId = request.material_id ?? 'oak-natural';
  const fullWall = wallLength(scene, request.wall);
  const seg = request.segment
    ? {
        from_mm: Math.max(0, Math.min(fullWall, request.segment.from_mm)),
        to_mm: Math.max(0, Math.min(fullWall, request.segment.to_mm)),
      }
    : undefined;
  // The run the bench may use: the segment when given, else the whole wall; either way only the
  // solid wall a notch leaves (TB-8). For a v1 room the span is the whole wall.
  const span = wallSpan(scene, request.wall);
  const runFrom = Math.max(span.from_mm, seg?.from_mm ?? 0);
  const runTo = Math.min(span.to_mm, seg?.to_mm ?? fullWall);
  const wallLen = Math.max(0, runTo - runFrom);
  const baseline = new Set(validateScene(scene, { rules }).findings.map(key));
  const sofa = scene.objects.find((o) => o.category === 'sofa') ?? null;
  const state = weakestState([
    scene.room.width.state,
    scene.room.depth.state,
    ...scene.room.openings.map((o) => o.width.state),
  ]);

  // Free run: the longest length with a clean position (no new errors or warnings).
  let freeRun = 0;
  for (let len = Math.min(a.max_length_mm, wallLen); len >= a.min_length_mm; len -= a.step_mm) {
    const placed = placeBench(
      scene,
      request.wall,
      benchObject(len, depth, materialId, storage),
      rules,
      baseline,
      seg,
    );
    if (placed && placed.score[0] === 0 && placed.score[1] === 0) {
      freeRun = len;
      break;
    }
  }

  const wanted = users * a.seat_width_comfortable_mm;
  let custom = Math.floor(Math.min(freeRun || wanted, wanted) / a.step_mm) * a.step_mm;
  custom = Math.max(a.min_length_mm, custom);
  // A custom size equal to a stock one adds nothing; offer the half size between them instead.
  if (Math.abs(custom - 914) < 50 || Math.abs(custom - 1_219) < 50) custom = 1_067;

  const specs: { key: BenchOption['key']; label: string; length: number }[] = [
    { key: 'A', label: 'Compact, 3 ft', length: 914 },
    { key: 'B', label: 'Standard, 4 ft', length: 1_219 },
    { key: 'C', label: `Custom, ${formatFeet(custom)}`, length: custom },
  ];

  const options = specs.map(({ key: k, label, length }): BenchOption => {
    const base = benchObject(length, depth, materialId, storage);
    const placed =
      length <= wallLen ? placeBench(scene, request.wall, base, rules, baseline, seg) : null;
    // TB-7 (D-TB-47, TC-04): a position that adds an error is not a fit, so it is never offered.
    const obj = placed && placed.added.every((f) => f.severity !== 'error') ? placed.obj : null;
    const findings = placed?.added ?? [];
    const seatsComfortable = Math.floor(length / a.seat_width_comfortable_mm);
    const seatsTight = Math.floor(length / a.seat_width_tight_mm);
    const span = seatSpan(length, depth, panelFor(materialId), Math.min(users, seatsTight));
    let frontClear: number | null = null;
    let sofaGap: number | null = null;
    if (obj) {
      const W = scene.room.width.value_mm;
      const D = scene.room.depth.value_mm;
      const blockers = scene.objects
        .filter((o) => !o.floor_layer)
        .map((o) => ({ obj: o, poly: footprint(o) }));
      frontClear = clearDepth(
        { W, D, blockers, solids: solidPolygons(scene) },
        obj,
        'front',
        a.front_zone_mm,
      );
      if (sofa) sofaGap = gapBetween(footprint(obj), footprint(sofa));
    }
    const ofWall = Math.round((length / wallLen) * 100) / 100;
    const ofSofa = sofa ? Math.round((length / sofa.width_mm) * 100) / 100 : null;

    const warnings: string[] = [];
    if (!obj) {
      const short = Math.max(0, length - (freeRun || Math.min(wallLen, length - 1)));
      warnings.push(
        `A ${formatFeet(length)} bench does not fit on this wall: it is ${short} mm longer than the clear run.`,
      );
    }
    for (const f of findings) warnings.push(f.message);
    if (frontClear !== null && frontClear < a.front_zone_mm)
      warnings.push(
        `Only ${frontClear} mm clear in front of the seat; ${a.front_zone_mm} mm lets people sit and stand easily.`,
      );
    if (seatsTight < users)
      warnings.push(`Seats ${seatsTight} at most, fewer than the ${users} you asked for.`);
    else if (seatsComfortable < users)
      warnings.push(
        `${users} people fit only shoulder to shoulder (${a.seat_width_tight_mm} mm each).`,
      );
    if (!span.ok)
      warnings.push(
        span.needs_centre_leg
          ? `The ${span.panel} would bend ${span.deflection_mm} mm under ${Math.min(users, seatsTight)} people (limit ${span.limit_mm} mm): add a centre leg or a frame rail.`
          : `The ${span.panel} would bend ${span.deflection_mm} mm (limit ${span.limit_mm} mm) even with a centre leg: use a thicker top or a frame.`,
      );
    if (state === 'estimated')
      warnings.push('The room size is estimated, so this is a concept: measure before ordering.');

    const reasons: string[] = [];
    if (obj) {
      reasons.push(
        `${formatFeet(length)} (${length} mm) uses ${Math.round(ofWall * 100)}% of the ${wallLen} mm wall, so it ${proportionReading(ofWall, ofSofa)}.`,
      );
      reasons.push(
        seatsComfortable >= users
          ? `It seats ${users} comfortably at ${a.seat_width_comfortable_mm} mm each.`
          : `It seats ${seatsComfortable || 1} comfortably, ${seatsTight} at a squeeze.`,
      );
      if (frontClear !== null && frontClear >= a.front_zone_mm)
        reasons.push(`It leaves at least ${a.front_zone_mm} mm in front for legs and walking.`);
      if (k === 'C')
        reasons.push(
          `Sized from your ${users} ${users === 1 ? 'person' : 'people'} and the clear run on this wall (${freeRun >= a.max_length_mm ? `${a.max_length_mm} mm or more` : `${freeRun} mm`}).`,
        );
      if (span.ok)
        reasons.push(`The ${span.panel} stays stiff: about ${span.deflection_mm} mm of bend.`);
    }

    const seatArea = Math.round((length * depth) / 10_000) / 100;
    const edge = Math.round((2 * (length + depth)) / 10) / 100;
    const legs = span.needs_centre_leg ? 6 : 4;
    return {
      key: k,
      label,
      length_mm: length,
      depth_mm: depth,
      seat_height_mm: a.seat_height_mm,
      object: obj,
      occupied_m2: seatArea,
      front_clear_mm: frontClear,
      sofa_gap_mm: sofaGap,
      seats_comfortable: seatsComfortable,
      seats_tight: seatsTight,
      span,
      proportion: { of_wall: ofWall, of_sofa: ofSofa, reading: proportionReading(ofWall, ofSofa) },
      quantities: [
        { item: 'Seat top', quantity: seatArea, unit: 'm²', formula: `${length} × ${depth} mm` },
        {
          item: 'Edge finish',
          quantity: edge,
          unit: 'm',
          formula: `2 × (${length} + ${depth}) mm`,
        },
        {
          item: 'Legs',
          quantity: legs,
          unit: 'nos',
          formula: span.needs_centre_leg ? '4 end legs + 2 centre legs' : '4 end legs',
        },
      ],
      findings,
      warnings,
      reasons,
      depends_on_state: state,
      recommended: false,
      shortfall_mm: obj ? null : Math.max(0, length - (freeRun || Math.min(wallLen, length - 1))),
    };
  });

  // Best: fits, no new errors, enough seats, fewest warnings, stiff without extra legs.
  const rank = (o: BenchOption) => [
    o.object ? 0 : 1,
    o.findings.filter((f) => f.severity === 'error').length,
    o.seats_tight >= users ? 0 : 1,
    o.seats_comfortable >= users ? 0 : 1,
    o.warnings.length,
    o.span.ok ? 0 : 1,
    -o.length_mm / FT_MM,
  ];
  const best = [...options].sort((x, y) => compare(rank(x), rank(y)))[0];
  if (best?.object) best.recommended = true;

  return {
    wall: request.wall,
    wall_length_mm: wallLen,
    free_run_mm: freeRun,
    users,
    options,
    assumptions: a,
  };
}

/**
 * TB-7 (D-TB-49, AC-16, TC-11): the span check of a bench before and after a material change, as a
 * screening check (the geometry is unchanged). Null when the object is not a bench or a material is
 * unknown. People: as many as the seat takes shoulder to shoulder, at most six.
 */
export function benchSpanFinding(
  bench: SceneObject,
  fromMaterialId: string | null,
  toMaterialId: string,
): { before: SpanCheck; after: SpanCheck; changed: boolean; message: string } | null {
  if (bench.category !== 'bench') return null;
  if (!libraryMaterial(toMaterialId)) return null;
  const a = BENCH_ASSUMPTIONS;
  const people = Math.max(1, Math.min(6, Math.floor(bench.width_mm / a.seat_width_tight_mm)));
  const before = seatSpan(
    bench.width_mm,
    bench.depth_mm,
    panelFor(fromMaterialId ?? 'oak-natural'),
    people,
  );
  const after = seatSpan(bench.width_mm, bench.depth_mm, panelFor(toMaterialId), people);
  const read = (c: SpanCheck) =>
    c.ok
      ? `${c.panel} bends about ${c.deflection_mm} mm (limit ${c.limit_mm} mm)`
      : c.needs_centre_leg
        ? `${c.panel} bends ${c.deflection_mm} mm (limit ${c.limit_mm} mm): add a centre leg`
        : `${c.panel} bends ${c.deflection_mm} mm (limit ${c.limit_mm} mm) even with a centre leg`;
  const changed =
    before.panel !== after.panel ||
    before.ok !== after.ok ||
    before.deflection_mm !== after.deflection_mm;
  return {
    before,
    after,
    changed,
    message: `Span check: was ${read(before)}; now ${read(after)}. A screening check, not an engineering approval.`,
  };
}
