import type { PlanScene } from '@tatva/contracts';
import {
  clearanceZones,
  FURNITURE_FINDING_TITLES,
  furnitureBlocksFloor,
  furnitureProblems,
  type PlanAnalysis,
  PLAN_RULES_VERSION,
  planLevel,
  zonePolygon,
} from '@tatva/design';
import { len, type Units } from '../format';

/**
 * AHS-P05.5 (doc 23 section 4.3, Measure and Clearance rows): what the 3D view draws for clearances.
 * Every number is the clearance engine's own (`clearanceZones` and `zonePolygon` for the patches,
 * `furnitureProblems` for the shortfalls, the same PL-FURN-04 the checks list reads); nothing here
 * measures or decides anything. Built once per plan change (one applied command), never per frame.
 */

export interface OverlayPoint {
  x: number;
  y: number;
}

/** One space a floor-standing piece needs, from one rule (`clearanceZones`), drawn on the floor. */
export interface OverlayZone {
  piece_id: string;
  rule_id: string;
  side: 'front' | 'back' | 'left' | 'right';
  need_mm: number;
  /** `zonePolygon(piece, zone)` in plan mm. */
  polygon: readonly OverlayPoint[];
  /** True when PL-FURN-04 reports this zone short. */
  short: boolean;
}

/** One warning tag in the viewport: a PL-FURN-04 shortfall (with its numbers) or PL-FURN-03. */
export interface OverlayTag {
  key: string;
  piece_id: string;
  kind: 'clearance' | 'door';
  /** PL-FURN-04 or PL-FURN-03. */
  finding_rule_id: string;
  /** The clearance rule (for example H5-PATH) and where its value comes from (clearance only). */
  rule_id: string | null;
  rule_title: string | null;
  source: string | null;
  /** The engine's clear depth and the depth its rule asks for (clearance only; whole mm). */
  measured_mm: number | null;
  required_mm: number | null;
  /** The engine's own sentence (the same words as the checks list). */
  message: string;
  /** Where the tag stands on the plan (mm): the short zone's middle, or the piece's for a door. */
  at: OverlayPoint;
}

export interface ClearanceOverlay {
  zones: readonly OverlayZone[];
  tags: readonly OverlayTag[];
  /** The rule table version the numbers come from. */
  rules_version: string;
  /** How long the build took here (ms), for the record (estimate on this machine). */
  build_ms: number;
}

const middle = (poly: readonly OverlayPoint[]): OverlayPoint => {
  let x = 0;
  let y = 0;
  for (const p of poly) {
    x += p.x;
    y += p.y;
  }
  return { x: x / Math.max(1, poly.length), y: y / Math.max(1, poly.length) };
};

/**
 * The clearance overlay of one level (the editor's floor): each floor-standing piece's zones, and
 * a tag for each walking-space shortfall and each piece standing in a door's swing.
 */
export function clearanceOverlay(
  plan: PlanScene,
  levelId?: string | null,
  analysis?: PlanAnalysis,
): ClearanceOverlay {
  const t0 = performance.now();
  const level = planLevel(plan, levelId).id;
  const problems = furnitureProblems(plan, level, analysis);
  const shortOf = (id: string) =>
    problems.filter((p) => p.kind === 'clearance' && p.element_ids[0] === id);
  const zones: OverlayZone[] = [];
  const pieces = plan.furniture
    .filter((f) => f.level_id === level && furnitureBlocksFloor(f))
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  for (const f of pieces) {
    const short = shortOf(f.id);
    for (const z of clearanceZones(f))
      zones.push({
        piece_id: f.id,
        rule_id: z.rule.id,
        side: z.side,
        need_mm: z.need_mm,
        polygon: zonePolygon(f, z),
        short: short.some((p) => p.rule?.id === z.rule.id && p.required_mm === z.need_mm),
      });
  }
  const tags: OverlayTag[] = [];
  problems.forEach((p, i) => {
    if (p.kind !== 'clearance' && p.kind !== 'door') return;
    const id = p.element_ids[0]!;
    const f = plan.furniture.find((x) => x.id === id);
    if (!f) return;
    const zone =
      p.kind === 'clearance'
        ? zones.find(
            (z) => z.piece_id === id && z.rule_id === p.rule?.id && z.need_mm === p.required_mm,
          )
        : undefined;
    tags.push({
      key: `${p.rule_id}:${id}:${i}`,
      piece_id: id,
      kind: p.kind,
      finding_rule_id: p.rule_id,
      rule_id: p.rule?.id ?? null,
      rule_title: p.rule?.title ?? null,
      source: p.rule?.source ?? null,
      measured_mm: p.measured_mm ?? null,
      required_mm: p.required_mm ?? null,
      message: p.message,
      at: zone ? middle(zone.polygon) : { x: f.x_mm, y: f.y_mm },
    });
  });
  return { zones, tags, rules_version: PLAN_RULES_VERSION, build_ms: performance.now() - t0 };
}

/** The words of the 3D view's clearance controls and tags. */
export const CLEARANCE3D_COPY = {
  toggle: 'Clearances',
  toggleHint: 'Show the space each piece needs around it',
  tagsAria: 'Clearance warnings',
  shown: 'Clearance zones shown.',
  hidden: 'Clearance zones hidden.',
} as const;

/**
 * A tag's words in the person's units: "540 mm clear, needs 600 mm" (the engine's numbers), or
 * the engine's title for a piece in a door's swing. Never a number the engine did not give.
 */
export function tagWords(t: OverlayTag, units: Units): string {
  if (t.kind === 'clearance' && t.measured_mm !== null && t.required_mm !== null)
    return `${len(t.measured_mm, units)} clear, needs ${len(t.required_mm, units)}`;
  return FURNITURE_FINDING_TITLES['PL-FURN-03'];
}
