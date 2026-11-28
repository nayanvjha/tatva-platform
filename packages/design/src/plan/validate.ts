import type { PlanFinding, PlanScene, PlanStatusStep } from '@tatva/contracts';
import { analysePlan, type PlanAnalysis } from './analyse';
import { columnOpeningClashes } from './columns';
import { compareIds } from './robust';
import { wallFaces } from './faces';
import { levelsByElevation, levelStackFindings } from './levels';
import { defaultLevel, isUnscaledEstimate, levelView, planNorth } from './model';
import { siteFindings } from './site-checks';
import { stairFindings, stairLinks } from './stairs';
import { ventilationFindings } from './ventilation';
import { voidFindings } from './voids';
import { kitchenFindings } from './kitchen';
import { furnitureFindings } from './furniture/clearance';
import { extendedFindings } from './rules-extended';
import { wetClusterFindings, wetStackFindings } from './wet';
import {
  DOOR_SOURCE,
  DOOR_WIDTH,
  activeVastuPreferences,
  isHabitable,
  planCityId,
  roomMinimumFor,
  VASTU_SOURCE,
  WINDOW_FLOOR_RATIO,
  WINDOW_SOURCE,
} from './india';
import { evaluateVastu } from './vastu/evaluate';
import { vastuSettingsFromBrief } from './vastu/rules';
import type { VastuEngineVersion } from './vastu/types';
import { elementWords, VASTU_ASSUMED_NORTH_TEXT, ZONE_WORDS } from './vastu/words';

/**
 * Plan checks (spec §7.1). Deterministic, with a rule id, a basis and a source on every finding.
 * Regulation findings are "flag for professional review", never a certificate. Vastu findings
 * are preferences and only appear when the person turned Vastu on and set the facing.
 */

/** DS-053 (BF-141, D-DS row): v2 adds the extended checks (`rules-extended.ts`) and the report. */
export const PLAN_RULES_VERSION = 'plan-rules-2026.11-v2';
const END_CLEARANCE_MM = 50;
const m2 = (mm2: number) => (mm2 / 1_000_000).toLocaleString('en-IN', { maximumFractionDigits: 1 });
const mm = (v: number) => Math.round(v).toLocaleString('en-IN');

/**
 * DS-006: the checks run per level, in level `order`, and the findings are joined. `analysis`, when
 * given, is the lowest level's. One plan-wide check follows: PL-NORTH-01 (info only) when a stored
 * north and the facing disagree by more than 1 degree. Nothing is corrected.
 */
export function validatePlan(
  plan: PlanScene,
  analysis?: PlanAnalysis,
  options: PlanValidateOptions = {},
): PlanFinding[] {
  const vastuEngine = options.vastuEngine ?? 'v1';
  const lowest = defaultLevel(plan).id;
  const out: PlanFinding[] = [];
  const multi = plan.levels.length > 1;
  const analyses = new Map<string, PlanAnalysis>();
  for (const level of plan.levels)
    analyses.set(
      level.id,
      level.id === lowest && analysis ? analysis : analysePlan(plan, level.id),
    );
  // DS-015: on a plan with more than one level, reachability is worked out across levels (stairs
  // join rooms) from the entrance doors on the lowest level (sub-task 9).
  const links = plan.stairs.length ? stairLinks(plan, analyses) : [];
  const reach = multi ? reachAcrossLevels(plan, analyses, links) : null;
  for (const level of [...plan.levels].sort((a, b) => a.order - b.order)) {
    const found = validateLevel(
      levelView(plan, level.id),
      analyses.get(level.id)!,
      reach ? { ...reach, isEntrance: level.id === reach.entranceLevel } : undefined,
      vastuEngine === 'v1',
    );
    // BF-090: furniture on this level (PL-FURN-01 to 04, warnings only; none without furniture).
    if (plan.furniture.length)
      found.push(...furnitureFindings(plan, level.id, analyses.get(level.id)));
    // DS-053 (BF-141): circulation and basic accessibility, only when asked (the server, the
    // editor and the report ask; the golden outputs keep the PS-1 set).
    if (options.extended) found.push(...extendedFindings(plan, level.id, analyses.get(level.id)!));
    out.push(...(multi ? found.map((f) => ({ ...f, level_id: level.id })) : found));
  }
  // DS-015: stairs, floor openings and the level stack (none of them on a PS-1 plan).
  const extra: PlanFinding[] = [];
  if (plan.stairs.length) extra.push(...stairFindings(plan, links));
  if (plan.voids.length)
    for (const level of levelsByElevation(plan))
      extra.push(...voidFindings(plan, level.id, analyses.get(level.id)));
  if (multi) extra.push(...levelStackFindings(plan));
  // DS-052: wet rooms over the floor below (PL-WET-03); only with more than one level.
  if (multi) extra.push(...wetStackFindings(plan, analyses));
  // DS-018: site screening (PL-SITE-01 to 06) replaces PL-GEO-05 when a site is set.
  if (plan.site) extra.push(...siteFindings(plan, analyses));
  out.push(
    ...(multi
      ? extra
      : extra.map((f) => {
          const { level_id: _drop, ...rest } = f;
          return rest;
        })),
  );
  const north = planNorth(plan);
  if (plan.north && plan.facing && north) {
    const fromFacing = planNorth({ north: null, facing: plan.facing })!.bearing_deg;
    const d = Math.abs(north.bearing_deg - fromFacing) % 360;
    if (Math.min(d, 360 - d) > 1) {
      out.push({
        rule_id: 'PL-NORTH-01',
        severity: 'info',
        basis: 'geometric',
        message: 'The north arrow and the facing you chose disagree.',
        element_ids: [],
        source: null,
      });
    }
  }
  // BF-191: the v2 Vastu engine (3 by 3 grid on true north, area centroid) only when asked.
  if (vastuEngine === 'v2') out.push(...vastuV2Findings(plan, analyses, multi));
  return out;
}

/** BF-191: options for `validatePlan`. `vastuEngine` defaults to `v1` (D-BF-1917). */
export interface PlanValidateOptions {
  /** `v1`: today's four-quadrant findings (PL-VASTU-nn). `v2`: the Vastu engine v2 (VR-...). */
  vastuEngine?: VastuEngineVersion;
  /** DS-053 (BF-141): also run the extended checks (`PL-CIRC-*`, `PL-ACC-*`). Default false. */
  extended?: boolean;
}

/**
 * DS-053 item 11: a stable key for a finding, so a reviewer's comment can be pinned to it
 * (DS-054). The rule id, the level (if any) and the sorted element ids; the order of
 * `element_ids` does not change it. Not a field of the strict `PlanFinding` contract.
 */
export function findingKey(f: Pick<PlanFinding, 'rule_id' | 'element_ids' | 'level_id'>): string {
  const ids = [...f.element_ids].sort(compareIds).join(',');
  return `${f.rule_id}|${f.level_id ?? ''}|${ids}`;
}

/**
 * BF-191: Vastu findings from the v2 engine. Only rules that partly match or do not match become
 * `info` findings with basis `preference` (as v1: a matching rule adds nothing). With no north and
 * no facing nothing is added; the editor shows the plain note instead.
 */
function vastuV2Findings(
  plan: PlanScene,
  analyses: ReadonlyMap<string, PlanAnalysis>,
  multi: boolean,
): PlanFinding[] {
  const settings = vastuSettingsFromBrief(plan.brief);
  if (settings.vastu_mode !== 'follow') return [];
  const report = evaluateVastu(plan, settings, { analyses });
  const out: PlanFinding[] = [];
  for (const r of report.results) {
    if (r.status !== 'partly_matches' && r.status !== 'does_not_match') continue;
    const rooms = r.rooms.filter((x) => x.status !== 'matches');
    const where = r.zone ? ` The ${elementWords(r.element)} is in the ${ZONE_WORDS[r.zone]}.` : '';
    const f: PlanFinding = {
      rule_id: r.rule_id,
      severity: 'info',
      basis: 'preference',
      message: `Vastu preference: ${r.text}${where}${report.assumed ? ` ${VASTU_ASSUMED_NORTH_TEXT}` : ''}`,
      element_ids: rooms.map((x) => x.id),
      source: VASTU_SOURCE,
    };
    out.push(multi && rooms[0] ? { ...f, level_id: rooms[0].level_id } : f);
  }
  return out;
}

interface Reach {
  /** Rooms reachable from the entrance across all levels. */
  seen: Set<string>;
  /** True when the entrance level has a door to the outside. */
  anyEntry: boolean;
  entranceLevel: string;
}

/** The rooms of one level joined by doors and openings, and those with a door to the outside. */
function levelPassages(analysis: PlanAnalysis) {
  const passable = analysis.openings.filter((o) => o.opening.kind !== 'window' && o.wall);
  const adj = new Map<string, Set<string>>();
  const entries = new Set<string>();
  for (const o of passable) {
    const [l, r] = o.sides;
    const edge = analysis.edges.find(
      (e) =>
        e.wall_id === o.opening.wall_id &&
        e.t0 <= o.opening.offset_mm &&
        o.opening.offset_mm <= e.t1,
    );
    const outside = edge ? edge.faces.includes(-1) : false;
    if (l && r) {
      adj.set(l, (adj.get(l) ?? new Set()).add(r));
      adj.set(r, (adj.get(r) ?? new Set()).add(l));
    } else if (outside && (l || r)) entries.add((l ?? r)!);
  }
  return { adj, entries };
}

/** DS-015 (sub-task 9): rooms reachable from the lowest level's entrance doors through doors,
 * openings and stairs (a stair joins the room at its foot and the room at its head). */
function reachAcrossLevels(
  plan: PlanScene,
  analyses: Map<string, PlanAnalysis>,
  links: ReturnType<typeof stairLinks>,
): Reach {
  const entranceLevel = levelsByElevation(plan)[0]!.id;
  const adj = new Map<string, Set<string>>();
  const join = (a: string, b: string) => {
    adj.set(a, (adj.get(a) ?? new Set()).add(b));
    adj.set(b, (adj.get(b) ?? new Set()).add(a));
  };
  let entries = new Set<string>();
  for (const [id, an] of analyses) {
    const p = levelPassages(an);
    for (const [a, set] of p.adj) for (const b of set) join(a, b);
    if (id === entranceLevel) entries = p.entries;
  }
  for (const l of links) if (l.foot_room && l.head_room) join(l.foot_room, l.head_room);
  const seen = new Set<string>(entries);
  const queue = [...entries];
  while (queue.length) {
    const x = queue.shift()!;
    for (const y of adj.get(x) ?? [])
      if (!seen.has(y)) {
        seen.add(y);
        queue.push(y);
      }
  }
  return { seen, anyEntry: entries.size > 0, entranceLevel };
}

/** The PS-1 checks on one level's view of the plan. With `reach` (plans with more than one
 * level), PL-GEO-04 reads the across-levels reachability instead of this level's alone. */
function validateLevel(
  plan: PlanScene,
  analysis: PlanAnalysis,
  reach?: Reach & { isEntrance: boolean },
  vastuV1 = true,
): PlanFinding[] {
  const out: PlanFinding[] = [];
  const f = (x: PlanFinding) => out.push(x);

  // PL-GEO-01: rooms closed by walls; two labels in one room.
  const faceOwner = new Map<number, string>();
  for (const g of analysis.rooms) {
    if (g.face === null) {
      f({
        rule_id: 'PL-GEO-01',
        severity: 'error',
        basis: 'geometric',
        message: `${g.room.name} is not closed by walls (or shares a closed area with another room).`,
        element_ids: [g.room.id],
        source: null,
      });
    } else faceOwner.set(g.face, g.room.id);
  }
  // PL-GEO-02: walls on top of each other.
  for (const [a, b] of analysis.overlaps) {
    f({
      rule_id: 'PL-GEO-02',
      severity: 'error',
      basis: 'geometric',
      message: 'Two walls lie on top of each other.',
      element_ids: [a, b],
      source: null,
    });
  }
  // PL-GEO-03: openings fit their wall and do not overlap.
  for (const o of analysis.openings) {
    if (!o.wall) continue;
    const half = o.opening.width_mm / 2;
    if (
      o.opening.offset_mm - half < END_CLEARANCE_MM ||
      o.opening.offset_mm + half > o.wall.length_mm - END_CLEARANCE_MM
    ) {
      f({
        rule_id: 'PL-GEO-03',
        severity: 'error',
        basis: 'geometric',
        message: `The ${o.opening.kind} does not fit on its wall (it needs ${END_CLEARANCE_MM} mm clear at each end).`,
        element_ids: [o.opening.id],
        source: null,
      });
    }
  }
  const byWall = new Map<string, typeof analysis.openings>();
  for (const o of analysis.openings)
    byWall.set(o.opening.wall_id, [...(byWall.get(o.opening.wall_id) ?? []), o]);
  for (const list of byWall.values()) {
    // DS-014 (DS-016 BUG-01): every overlapping pair, in (offset, id) order, so the findings do
    // not depend on the order of the openings array (PS-1 compared neighbours only).
    const s = [...list].sort(
      (a, b) => a.opening.offset_mm - b.opening.offset_mm || compareIds(a.opening.id, b.opening.id),
    );
    for (let i = 0; i < s.length; i++)
      for (let j = i + 1; j < s.length; j++) {
        const a = s[i]!.opening;
        const b = s[j]!.opening;
        if (a.offset_mm + a.width_mm / 2 > b.offset_mm - b.width_mm / 2) {
          f({
            rule_id: 'PL-GEO-03',
            severity: 'error',
            basis: 'geometric',
            message: 'Two openings overlap on one wall.',
            element_ids: [a.id, b.id],
            source: null,
          });
        }
      }
  }
  // PL-GEO-04: every room reachable through doors or openings from a room with an outside door.
  const passable = analysis.openings.filter((o) => o.opening.kind !== 'window' && o.wall);
  const adj = new Map<string, Set<string>>();
  const entries = new Set<string>();
  for (const o of passable) {
    const [l, r] = o.sides;
    const edge = analysis.edges.find(
      (e) =>
        e.wall_id === o.opening.wall_id &&
        e.t0 <= o.opening.offset_mm &&
        o.opening.offset_mm <= e.t1,
    );
    const outside = edge ? edge.faces.includes(-1) : false;
    if (l && r) {
      adj.set(l, (adj.get(l) ?? new Set()).add(r));
      adj.set(r, (adj.get(r) ?? new Set()).add(l));
    } else if (outside && (l || r)) entries.add((l ?? r)!);
  }
  const closedRooms = analysis.rooms.filter((g) => g.face !== null);
  if (reach && closedRooms.length > 0) {
    if (!reach.anyEntry) {
      if (reach.isEntrance)
        f({
          rule_id: 'PL-GEO-04',
          severity: 'warning',
          basis: 'geometric',
          message: 'No door to the outside yet.',
          element_ids: [],
          source: null,
        });
    } else {
      for (const g of closedRooms)
        if (!reach.seen.has(g.room.id))
          f({
            rule_id: 'PL-GEO-04',
            severity: 'warning',
            basis: 'geometric',
            message: reach.isEntrance
              ? `${g.room.name} cannot be reached through a door from the entrance.`
              : `${g.room.name} cannot be reached from the entrance through a door or a stair.`,
            element_ids: [g.room.id],
            source: null,
          });
    }
  } else if (closedRooms.length > 0) {
    if (entries.size === 0) {
      f({
        rule_id: 'PL-GEO-04',
        severity: 'warning',
        basis: 'geometric',
        message: 'No door to the outside yet.',
        element_ids: [],
        source: null,
      });
    } else {
      const seen = new Set<string>(entries);
      const queue = [...entries];
      while (queue.length) {
        const x = queue.shift()!;
        for (const y of adj.get(x) ?? [])
          if (!seen.has(y)) {
            seen.add(y);
            queue.push(y);
          }
      }
      for (const g of closedRooms) {
        if (!seen.has(g.room.id)) {
          f({
            rule_id: 'PL-GEO-04',
            severity: 'warning',
            basis: 'geometric',
            message: `${g.room.name} cannot be reached through a door from the entrance.`,
            element_ids: [g.room.id],
            source: null,
          });
        }
      }
    }
  }
  // PL-GEO-05: inside the plot (plans without a site; with one, PL-SITE-01 does this).
  if (plan.plot && !plan.site && plan.nodes.length) {
    const W = plan.plot.width.value_mm;
    const D = plan.plot.depth.value_mm;
    const out5 = plan.nodes.filter(
      (n) => n.x_mm < -2 || n.y_mm < -2 || n.x_mm > W + 2 || n.y_mm > D + 2,
    );
    if (out5.length) {
      f({
        rule_id: 'PL-GEO-05',
        severity: 'warning',
        basis: 'geometric',
        message: `Walls go outside the ${mm(W)} by ${mm(D)} mm plot.`,
        element_ids: out5.map((n) => n.id),
        source: null,
      });
    }
  }
  // PL-GEO-06 (DS-014): a corner the face builder could not resolve; drawn as PS-1 bands.
  for (const u of wallFaces(plan, analysis).unresolved) {
    f({
      rule_id: 'PL-GEO-06',
      severity: 'info',
      basis: 'geometric',
      message: 'This corner could not be drawn cleanly; check the walls meeting here.',
      element_ids: u.wall_ids,
      source: null,
    });
  }
  // PL-COL-01 (DS-014): a column over a door or window.
  for (const clash of columnOpeningClashes(plan, analysis)) {
    f({
      rule_id: 'PL-COL-01',
      severity: 'warning',
      basis: 'geometric',
      message: 'A column overlaps a door or window. Move the column or the opening.',
      element_ids: [clash.column_id, clash.opening_id],
      source: null,
    });
  }
  // RM-01/02/04: room minimums (HBC 2017 7.4, reused from rules.ts). DS-014: the true floor area
  // inside the wall faces and the least width of that outline. DS-051: read through the reviewed
  // room table; a city override applies only when the plan names that city (none exists yet).
  const cityId = planCityId(plan);
  for (const g of closedRooms) {
    const rule = roomMinimumFor(g.room.type, cityId);
    if (!rule) continue;
    const small = g.net_area_mm2 < rule.min_area_mm2;
    const narrow = g.least_width_mm < rule.min_width_mm;
    if (small || narrow) {
      const parts: string[] = [];
      if (small)
        parts.push(
          `about ${m2(g.net_area_mm2)} m² inside the walls, under ${m2(rule.min_area_mm2)} m²`,
        );
      // DS-013 (D-DS-102): a non-convex room's width is its hull's, so say how it was measured
      // instead of giving a false exact figure.
      if (narrow)
        parts.push(
          g.least_width_exact
            ? `least width about ${mm(g.least_width_mm)} mm, under ${mm(rule.min_width_mm)} mm`
            : `least width about ${mm(g.least_width_mm)} mm measured across the narrowest direction, under ${mm(rule.min_width_mm)} mm; check the narrow parts`,
        );
      f({
        rule_id: rule.id,
        severity: 'warning',
        basis: 'regulation',
        message: `${g.room.name}: ${parts.join('; ')}. Flag for professional review.`,
        element_ids: [g.room.id],
        source: rule.source,
      });
    }
  }
  // PL-DOOR-01: door clear widths.
  for (const o of analysis.openings) {
    if (o.opening.kind !== 'door') continue;
    const rooms = o.sides
      .filter(Boolean)
      .map((id) => plan.rooms.find((r) => r.id === id)!)
      .filter(Boolean);
    const needHabitable = rooms.some((r) => isHabitable(r.type));
    const allWet = rooms.length > 0 && rooms.every((r) => !isHabitable(r.type));
    const need = needHabitable && !allWet ? DOOR_WIDTH.habitable : DOOR_WIDTH.wet;
    if (o.opening.width_mm < need) {
      f({
        rule_id: 'PL-DOOR-01',
        severity: 'warning',
        basis: 'regulation',
        message: `Door ${mm(o.opening.width_mm)} mm wide, under ${mm(need)} mm. Flag for professional review.`,
        element_ids: [o.opening.id],
        source: DOOR_SOURCE,
      });
    }
  }
  // PL-WIN-01: window area at least 1/8 of floor in habitable rooms and kitchens.
  for (const g of closedRooms) {
    if (!(isHabitable(g.room.type) || g.room.type === 'kitchen')) continue;
    const area = analysis.openings
      .filter((o) => o.opening.kind === 'window' && o.sides.includes(g.room.id))
      .reduce((s, o) => s + o.opening.width_mm * o.opening.height_mm, 0);
    const need = g.net_area_mm2 * WINDOW_FLOOR_RATIO;
    if (area < need) {
      f({
        rule_id: 'PL-WIN-01',
        severity: 'warning',
        basis: 'regulation',
        message: `${g.room.name}: window area ${m2(area)} m², under one eighth of the floor (${m2(need)} m²). Flag for professional review.`,
        element_ids: [g.room.id],
        source: WINDOW_SOURCE,
      });
    }
  }
  // PL-MEAS-01: estimated or extracted lengths.
  const weak = plan.walls.filter(
    (w) => w.length.source === 'ai_estimate' || w.length.source === 'extracted',
  );
  if (weak.length) {
    f({
      rule_id: 'PL-MEAS-01',
      severity: 'info',
      basis: 'geometric',
      message: `${weak.length} wall length${weak.length === 1 ? '' : 's'} rest on a Tatva AI estimate or the wall finder. Confirm them before anything is built.`,
      element_ids: weak.map((w) => w.id),
      source: null,
    });
  }
  // PL-VASTU: preferences only. DS-051: only the preferences the person kept switched on; with
  // no facing there is no finding (the editor shows `vastuNote` instead).
  const vastuPrefs = vastuV1 ? activeVastuPreferences(plan.brief) : [];
  if (vastuPrefs.length && plan.facing && closedRooms.length) {
    const xs = plan.nodes.map((n) => n.x_mm);
    const ys = plan.nodes.map((n) => n.y_mm);
    const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
    for (const pref of vastuPrefs) {
      for (const g of closedRooms.filter((r) => pref.types.includes(r.room.type))) {
        const zone = compassZone(
          plan.facing,
          (g.room.anchor.x_mm - x0) / Math.max(1, x1 - x0),
          (g.room.anchor.y_mm - y0) / Math.max(1, y1 - y0),
        );
        if (zone !== pref.zone) {
          f({
            rule_id: pref.id,
            severity: 'info',
            basis: 'preference',
            message: `Vastu preference: ${pref.text}. ${g.room.name} is in the ${ZONE_NAME[zone]}.`,
            element_ids: [g.room.id],
            source: VASTU_SOURCE,
          });
        }
      }
    }
  }
  // DS-052: water and air (PL-WET-01, PL-WET-02, PL-KIT-01, PL-KIT-02, PL-VENT-01, PL-VENT-02).
  // Layout guidance only; rooms not closed by walls are skipped.
  out.push(
    ...wetClusterFindings(plan, analysis),
    ...kitchenFindings(plan, analysis),
    ...ventilationFindings(plan, analysis),
  );
  return out;
}

const ZONE_NAME = {
  ne: 'north-east',
  se: 'south-east',
  sw: 'south-west',
  nw: 'north-west',
} as const;

/**
 * The compass quarter of a point given as fractions across (u, left to right) and down (v, from
 * the entrance side at the top). `facing` is the direction the entrance side (the top) faces.
 */
export function compassZone(
  facing: NonNullable<PlanScene['facing']>,
  u: number,
  v: number,
): 'ne' | 'se' | 'sw' | 'nw' {
  // North on the plan (x right, y down), given which way the top faces; east is north turned a
  // quarter clockwise on screen.
  const north: Record<NonNullable<PlanScene['facing']>, [number, number]> = {
    north: [0, -1],
    east: [-1, 0],
    south: [0, 1],
    west: [1, 0],
  };
  const n = north[facing];
  const e: [number, number] = [-n[1], n[0]];
  const px = u - 0.5;
  const py = v - 0.5;
  const isNorth = px * n[0] + py * n[1] > 0;
  const isEast = px * e[0] + py * e[1] > 0;
  return isNorth ? (isEast ? 'ne' : 'nw') : isEast ? 'se' : 'sw';
}

export interface LadderStep {
  step: PlanStatusStep;
  reached: boolean;
  reason: string;
}

/**
 * The status ladder (spec §7.2, D-PS-06). Computed, never typed in; each step needs all the steps
 * before it. `version` is the stored version the reviews must match (null on the device).
 */
export function statusLadder(
  plan: PlanScene,
  findings: PlanFinding[],
  version: number | null,
): LadderStep[] {
  const errors = findings.filter((x) => x.severity === 'error').length;
  const weakSource = (src: string) => src === 'ai_estimate' || src === 'extracted';
  // DS-015: stair widths and goings count as lengths too (none on a PS-1 plan).
  const weak =
    plan.walls.some((w) => weakSource(w.length.source)) ||
    plan.stairs.some(
      (st) => weakSource(st.width.provenance.source) || weakSource(st.run.provenance.source),
    );
  // DS-002-A: walls traced or checked on an image with no scale wait for the scale.
  const unscaled = plan.walls.some((w) => isUnscaledEstimate(w.length));
  const hasGeometry = plan.walls.length > 0;
  const review = (step: string) =>
    version !== null && plan.reviews.some((r) => r.step === step && r.version === version);
  const allSite = hasGeometry && plan.walls.every((w) => w.length.source === 'site_verified');
  const steps: LadderStep[] = [
    {
      step: 'ai_generated',
      reached: plan.origin.kind === 'generated',
      reason:
        plan.origin.kind === 'generated'
          ? 'Made by the Tatva generator from your brief.'
          : 'Not generated: drawn, traced or uploaded by a person.',
    },
    {
      step: 'user_edited',
      reached: plan.origin.edited || plan.origin.kind !== 'generated',
      reason:
        plan.origin.edited || plan.origin.kind !== 'generated'
          ? 'A person has shaped this plan.'
          : 'Change anything to make this your plan.',
    },
    {
      step: 'rule_checked',
      reached: hasGeometry && errors === 0,
      reason: !hasGeometry
        ? 'Draw some walls first.'
        : errors
          ? `${errors} error${errors === 1 ? '' : 's'} to fix in Checks.`
          : 'Checks ran on this version with no errors.',
    },
    {
      step: 'geometry_validated',
      reached: hasGeometry && errors === 0 && !weak,
      reason: unscaled
        ? 'Set the scale to measure traced walls.'
        : weak
          ? 'Some lengths are Tatva AI estimates or from the wall finder: confirm or type them.'
          : 'Every length was entered, traced on a scaled plan or measured.',
    },
    {
      step: 'professionally_reviewed',
      reached: review('professionally_reviewed'),
      reason:
        version === null
          ? 'Needs the plan saved to your Tatva account and a named professional review.'
          : 'A named professional review of this version.',
    },
    {
      step: 'site_verified',
      reached: review('site_verified') && allSite,
      reason: 'Every wall measured on site by a named person.',
    },
    {
      step: 'execution_approved',
      reached: review('execution_approved'),
      reason: 'Approved for execution by a named person. Tatva AI never sets this.',
    },
  ];
  // Each step needs the ones before it (the first two are independent facts).
  for (let i = 3; i < steps.length; i++) if (!steps[i - 1]!.reached) steps[i]!.reached = false;
  if (!steps[2]!.reached) for (let i = 3; i < steps.length; i++) steps[i]!.reached = false;
  return steps;
}

export function currentStatus(ladder: LadderStep[]): PlanStatusStep {
  let last: PlanStatusStep = ladder[0]!.reached ? 'ai_generated' : 'user_edited';
  if (ladder[1]!.reached) last = 'user_edited';
  for (let i = 2; i < ladder.length; i++) if (ladder[i]!.reached) last = ladder[i]!.step;
  return last;
}
