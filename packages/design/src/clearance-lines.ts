import type { DesignSceneAny, FurnitureCategory, SceneObject } from '@tatva/contracts';
import { footprint } from './geometry';
import { libraryItem } from './library';
import { solidPolygons, upgradeScene } from './outline';
import { type ClearanceRule, type RuleSet, rulesForScene } from './rules';
import {
  DOUBLE_BED_MIN_WIDTH_MM,
  FLOOR_BLOCKING_MAX_ELEVATION_MM,
  type FloorCtx,
  circulation,
  clearDepth,
} from './validate';

/**
 * T2-7c: up to three plain clearance lines for a room designer scene ("Beside the bed: about
 * 600 mm, fine"). The Plan Studio and spatial intelligence engines (`spatial/`) read a whole-home
 * `PlanScene`, not a one-room `DesignScene`, so these lines use the room designer's own validator
 * pieces instead: `clearDepth` for the gap beside a piece and `circulation` for the walk from the
 * door, with the same rule table (`rulesForScene`).
 *
 * The validator only reports a gap when it is short; here the gap is measured either way, so a
 * good layout says "fine" too. The measured figure comes from the member's own sizes and the
 * template sizes, so it is an estimate until the sizes are confirmed (`estimate`). The rule's
 * working figure is used only to say "fine" or "tight" and is never returned: every value in the
 * rule table is an unverified Tatva assumption (`basis: 'assumption'`, sources in TATVA-DOCS/24
 * research/06 and 04), so the phone shows no standard figure. The rule id and its cited source
 * travel with the line for anyone who asks where the verdict comes from.
 */

export const CLEARANCE_LINES_MAX = 3;

/** How far a gap is measured before it is reported as "at least" (a measuring range, not a rule). */
export const MEASURE_CAP_MM = 2_000;

/** Shown figures are rounded down to this, so "about 600 mm" never claims more than was measured. */
const ROUND_MM = 50;

export type ClearanceLineKind = 'walkway' | 'bed_side' | 'bed_foot' | 'front' | 'sofa_table';

export interface ClearanceLine {
  kind: ClearanceLineKind;
  /** The piece the line is about (null for the walk from the door when it reaches every piece). */
  category: FurnitureCategory | null;
  /** Measured gap rounded down to 50 mm (shown as "about"); null for the walkway. */
  measured_mm: number | null;
  /** The gap reached the measuring range, so it is at least `measured_mm`. */
  at_least: boolean;
  verdict: 'fine' | 'tight';
  /** True while a room size or the piece's size is not confirmed (always so for a photo room). */
  estimate: boolean;
  rule_id: string;
  source: string;
}

const CONFIRMED = new Set(['site_verified']);

function verifiedPiece(o: SceneObject): boolean {
  const item = libraryItem(o.catalog_id);
  return item !== undefined && item.verification !== 'demo_template';
}

const blocksFloor = (o: SceneObject) =>
  !o.floor_layer && o.elevation_mm < FLOOR_BLOCKING_MAX_ELEVATION_MM;

/**
 * Up to three lines, short gaps first, then the walk from the door, then the good gaps. `base` is
 * the rule set before the scene's own overrides (AI3-03: the API passes the active rulebook set);
 * left out, the compiled defaults.
 */
export function clearanceLines(input: DesignSceneAny, base?: RuleSet): ClearanceLine[] {
  const scene = upgradeScene(input);
  const rules = rulesForScene(scene, base);
  const W = scene.room.width.value_mm;
  const D = scene.room.depth.value_mm;
  const ctx: FloorCtx = {
    W,
    D,
    blockers: scene.objects.filter(blocksFloor).map((obj) => ({ obj, poly: footprint(obj) })),
    solids: solidPolygons(scene),
  };
  const roomEstimate =
    !CONFIRMED.has(scene.room.width.state) || !CONFIRMED.has(scene.room.depth.state);
  const estimateFor = (o: SceneObject | null) => roomEstimate || (o !== null && !verifiedPiece(o));

  const gap = (
    kind: ClearanceLineKind,
    o: SceneObject,
    measured: number,
    need: number,
    rule: ClearanceRule,
    cap = MEASURE_CAP_MM,
  ): ClearanceLine => ({
    kind,
    category: o.category,
    measured_mm: Math.floor(measured / ROUND_MM) * ROUND_MM,
    at_least: measured >= cap,
    verdict: measured >= need ? 'fine' : 'tight',
    estimate: estimateFor(o),
    rule_id: rule.id,
    source: rule.source,
  });

  const lines: ClearanceLine[] = [];
  for (const o of scene.objects) {
    if (!blocksFloor(o)) continue;
    if (o.category === 'bed') {
      // As the validator: along the foot half of the bed, where people get in.
      const span: [number, number] = [0, o.depth_mm / 2];
      const left = clearDepth(ctx, o, 'left', MEASURE_CAP_MM, span);
      const right = clearDepth(ctx, o, 'right', MEASURE_CAP_MM, span);
      const side =
        o.width_mm >= DOUBLE_BED_MIN_WIDTH_MM ? Math.min(left, right) : Math.max(left, right);
      lines.push(gap('bed_side', o, side, rules.bed_side.value_mm, rules.bed_side));
      const foot = clearDepth(ctx, o, 'front', MEASURE_CAP_MM);
      lines.push(gap('bed_foot', o, foot, rules.bed_foot.value_mm, rules.bed_foot));
    }
    const front =
      o.front_access === 'hinged_doors'
        ? { rule: rules.wardrobe_hinged, need: rules.wardrobe_hinged.value_mm }
        : o.front_access === 'sliding_doors'
          ? { rule: rules.wardrobe_sliding, need: rules.wardrobe_sliding.value_mm }
          : o.front_access === 'drawers' && (o.category === 'dresser' || o.category === 'wardrobe')
            ? { rule: rules.drawer_standing, need: o.depth_mm + rules.drawer_standing.value_mm }
            : null;
    if (front) {
      const clear = clearDepth(ctx, o, 'front', MEASURE_CAP_MM);
      lines.push(gap('front', o, clear, front.need, front.rule));
    }
    if (o.category === 'sofa' && scene.objects.some((t) => t.category === 'coffee_table')) {
      const cap = 1_500;
      const between = clearDepth(
        ctx,
        o,
        'front',
        cap,
        undefined,
        (b) => b.category === 'coffee_table',
      );
      // No table in front of this sofa within the range: nothing to say about it.
      if (between < cap) {
        lines.push(
          gap('sofa_table', o, between, rules.sofa_table_min.value_mm, rules.sofa_table_min, cap),
        );
      }
    }
  }

  const walk: ClearanceLine[] = [];
  if (scene.room.openings.some((op) => op.kind === 'door')) {
    const { blockedDoors, unreachable } = circulation({ ...ctx, scene, rules });
    const base = {
      kind: 'walkway' as const,
      measured_mm: null,
      at_least: false,
      rule_id: rules.path_width.id,
      source: rules.path_width.source,
    };
    if (blockedDoors.length) {
      walk.push({ ...base, category: null, verdict: 'tight', estimate: roomEstimate });
    }
    for (const o of unreachable) {
      walk.push({ ...base, category: o.category, verdict: 'tight', estimate: estimateFor(o) });
    }
    if (!blockedDoors.length && !unreachable.length) {
      walk.push({ ...base, category: null, verdict: 'fine', estimate: roomEstimate });
    }
  }

  const tight = [...walk, ...lines].filter((l) => l.verdict === 'tight');
  const fine = [...walk, ...lines].filter((l) => l.verdict === 'fine');
  return [...tight, ...fine].slice(0, CLEARANCE_LINES_MAX);
}
