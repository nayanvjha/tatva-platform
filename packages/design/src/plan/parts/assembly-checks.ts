import {
  type GeometryBBoxMm,
  type PartFinding,
  type PartSpec,
  type PlanScene,
  partBoxMm,
} from '@tatva/contracts';
import { hingesFor } from '../../modules/hardware';
import { DEFAULT_RULES } from '../../rules';
import { analysePlan, type PlanAnalysis } from '../analyse';
import {
  FRONT_SWING_RULE,
  FURNITURE_CLEARANCE_STEP_MM,
  clearanceZones,
  furnitureBlocksFloor,
  furnitureClearDepth,
  furnitureFootprint,
  roomAt,
} from '../furniture/clearance';
import { PART_FAMILIES } from './commands';
import { assemblyMeetings, partPairKey } from './contacts';

/**
 * AHS-P04.6: the family-aware assembly checks (doc 20 layers 1 and 3, doc 21 section 8), an
 * extension of the AHS-P02.8 part checks, never a second checker. `partChecks` calls these and gives
 * the findings their ids.
 *
 * Layer 1, on the spec's own part boxes (so a broken spec is caught before any preview, and in the
 * browser, which builds none):
 * - AS-01 unintended overlap over 1 mm³ (the G-06 test); declared joints never count.
 * - AS-02 a declared contact that does not share a face (the G-07 test): an error on a declared load
 *   path, else a warning.
 * - AS-03 a part that does not reach the root part (the G-08 test), a warning; hung roles skipped.
 * - AS-04 a role the family requires is missing (a table without legs), or a drawer front has no
 *   drawer box.
 * - AS-05 a drawer box running past the back or the front of the carcass.
 * - AS-06 a shelf or rail outside the carcass (left to PS-14 when the family already declares it).
 * - AS-07 a door 650 mm wide or more with no hinge over the count `hingesFor` gives by height, a
 *   warning.
 * Layer 3, in the room:
 * - AS-08 the room in front of the piece is shorter than its family's front swing, through
 *   `clearanceZones` (`front_swing_mm`), a warning (D-BF-0901).
 *
 * A more specific finding explains the general one: a part AS-05 or AS-06 reports gets no AS-01,
 * AS-02 or AS-03, and a pair or part reported here gets no G-06, G-07 or G-08 from the preview
 * (`AssemblySkip`), so one fault is one finding. Every tolerance is a proposal (doc 20 section 8b,
 * D-AHS-10), and no message says a piece is strong, stable, safe or ready to make.
 */

/** A finding before `partChecks` gives it its id (the shape of `checks.ts` drafts). */
export type AssemblyDraft = Omit<
  PartFinding,
  'id' | 'other_part_id' | 'measured' | 'allowed' | 'unit'
> &
  Partial<Pick<PartFinding, 'other_part_id' | 'measured' | 'allowed' | 'unit'>>;

/** What layer 1 already reported, so the preview's G-06 to G-08 do not report it again. */
export interface AssemblySkip {
  /** Pairs (`partPairKey`) with an AS-01 or AS-02 finding. */
  pairs: ReadonlySet<string>;
  /** Parts with an AS-03, AS-05 or AS-06 finding. */
  parts: ReadonlySet<string>;
}

/** Doc 20 section 8b and doc 21, all proposals or estimates (D-AHS-10). */
export const ASSEMBLY_FIGURES = {
  /** AS-05, AS-06: how far a part may sit past the carcass before it counts, mm (the G-03 figure). */
  outside_mm: 0.01,
  /**
   * AS-07: a front this wide or wider takes one more hinge (Blum guidance paraphrased in doc 21
   * section 4, hinge row; the exact threshold is to be confirmed, so a proposal).
   */
  wide_door_mm: 650,
} as const;

/** Rule ids raised here. Not `PL-` ids: those are plan rule catalogue entries (P02.8 decision 14). */
export const ASSEMBLY_RULE_RE = /^AS-0[1-8]$/;

const SOURCE_L1 = 'AHS doc 20 sections 2 and 3 (proposed tolerance)';
const SOURCE_FAMILY = 'AHS doc 21 section 8 (family rule, estimate)';
const SOURCE_HINGE = 'AHS doc 21 section 4 hinge row (Blum guidance; 650 mm proposed)';
const SOURCE_SWING = 'AHS doc 21 section 8 (front swing from the family, estimate)';

/** Roles that make the carcass shell AS-05 and AS-06 measure against. */
const SHELL_ROLES: ReadonlySet<string> = new Set(['side', 'top', 'bottom', 'back']);

const round = (v: number) => Math.round(v * 1000) / 1000;

function unionBox(boxes: readonly GeometryBBoxMm[]): GeometryBBoxMm | null {
  if (!boxes.length) return null;
  const lo = [0, 1, 2].map((i) => Math.min(...boxes.map((b) => b[0][i]!)));
  const hi = [0, 1, 2].map((i) => Math.max(...boxes.map((b) => b[1][i]!)));
  return [lo as [number, number, number], hi as [number, number, number]];
}

export interface AssemblyTolerances {
  intersection_mm3: number;
  contact_gap_mm: number;
}

/**
 * Layer 1 assembly findings (AS-01 to AS-07) on one stored spec, and what they cover. `contained`
 * are the parts PS-14 already reported outside their parent, which AS-06 leaves alone. A family
 * with no generator gets nothing here (PS-01 already refuses it).
 */
export function assemblyFindings(
  objectId: string,
  spec: PartSpec,
  tol: AssemblyTolerances,
  contained: ReadonlySet<string> = new Set(),
): { drafts: AssemblyDraft[]; skip: AssemblySkip } {
  const gen = PART_FAMILIES.get(spec.family);
  const pairs = new Set<string>();
  const parts = new Set<string>();
  if (!gen) return { drafts: [], skip: { pairs, parts } };
  const d: AssemblyDraft[] = [];
  const add = (x: Omit<AssemblyDraft, 'layer' | 'object_id'>) =>
    d.push({ ...x, layer: 1, object_id: objectId });
  const boxes = spec.parts.flatMap((p) => {
    const b = partBoxMm(p);
    return b ? [[p.id, [b.min, b.max] as GeometryBBoxMm] as const] : [];
  });
  const box = new Map(boxes);
  const role = new Map(spec.parts.map((p) => [p.id, p.role as string]));

  // AS-04: required roles, and a drawer box behind every drawer front.
  for (const r of gen.requires ?? []) {
    const n = spec.parts.filter((p) => p.role === r.role).length;
    if (n < r.min)
      add({
        rule_id: 'AS-04',
        severity: 'error',
        part_id: null,
        measured: n,
        allowed: r.min,
        unit: 'count',
        basis: 'geometric',
        source: SOURCE_FAMILY,
        message: `a ${spec.family} needs at least ${r.min} ${r.role} part${r.min === 1 ? '' : 's'}; the parts list has ${n}`,
      });
  }
  for (const p of spec.parts)
    if (
      p.role === 'front' &&
      /drawer/.test(p.id) &&
      !spec.parts.some((c) => c.role === 'drawer_box' && c.parent === p.id)
    )
      add({
        rule_id: 'AS-04',
        severity: 'error',
        part_id: p.id,
        basis: 'geometric',
        source: SOURCE_FAMILY,
        message: `${p.id} is a drawer front with no drawer box behind it`,
      });

  // AS-05: a drawer box inside the carcass depth (from the back panel's inner face to the front).
  const shell = boxes.filter(([id]) => SHELL_ROLES.has(role.get(id) ?? '')).map(([, b]) => b);
  const shellBox = unionBox(shell);
  if (shellBox) {
    const backs = boxes.filter(([id]) => role.get(id) === 'back').map(([, b]) => b);
    const lo = backs.length ? Math.max(...backs.map((b) => b[1][1])) : shellBox[0][1];
    const hi = shellBox[1][1];
    for (const [id, b] of boxes) {
      if (role.get(id) !== 'drawer_box') continue;
      const over = Math.max(lo - b[0][1], b[1][1] - hi);
      if (over > ASSEMBLY_FIGURES.outside_mm) {
        parts.add(id);
        add({
          rule_id: 'AS-05',
          severity: 'error',
          part_id: id,
          measured: round(over),
          allowed: 0,
          unit: 'mm',
          basis: 'geometric',
          source: SOURCE_FAMILY,
          message: `${id} runs ${round(over)} mm past the ${b[0][1] < lo ? 'back' : 'front'} of the carcass`,
        });
      }
    }
  }

  // AS-06: shelves and rails inside the carcass, for a piece with a carcass (two sides or more).
  const sides = boxes.filter(([id]) => role.get(id) === 'side').length;
  if (shellBox && sides >= 2)
    for (const [id, b] of boxes) {
      const r = role.get(id);
      if ((r !== 'shelf' && r !== 'rail') || contained.has(id)) continue;
      const over = Math.max(
        ...[0, 1, 2].flatMap((i) => [shellBox[0][i]! - b[0][i]!, b[1][i]! - shellBox[1][i]!]),
      );
      if (over > ASSEMBLY_FIGURES.outside_mm) {
        parts.add(id);
        add({
          rule_id: 'AS-06',
          severity: 'error',
          part_id: id,
          measured: round(over),
          allowed: 0,
          unit: 'mm',
          basis: 'geometric',
          source: SOURCE_FAMILY,
          message: `${id} sits ${round(over)} mm outside the carcass`,
        });
      }
    }

  // AS-01 to AS-03: the G-06 to G-08 routine on the spec's boxes.
  const root = spec.parts.find((p) => (p.parent ?? null) === null)?.id;
  const m = assemblyMeetings(boxes, gen.joins, role, root, tol);
  const explained = (a: string, b?: string) => parts.has(a) || (b !== undefined && parts.has(b));
  for (const o of m.overlaps) {
    if (explained(o.a, o.b)) continue;
    pairs.add(partPairKey(o.a, o.b));
    add({
      rule_id: 'AS-01',
      severity: 'error',
      part_id: o.a,
      other_part_id: o.b,
      measured: round(o.mm3),
      allowed: tol.intersection_mm3,
      unit: 'mm3',
      basis: 'geometric',
      source: SOURCE_L1,
      message: `${o.a} and ${o.b} overlap by ${round(o.mm3)} mm³ in the parts list`,
    });
  }
  for (const c of m.contacts) {
    // An overlapping contact is one fault, already AS-01.
    if (explained(c.a, c.b) || pairs.has(partPairKey(c.a, c.b))) continue;
    pairs.add(partPairKey(c.a, c.b));
    add({
      rule_id: 'AS-02',
      severity: c.load_path ? 'error' : 'warning',
      part_id: c.a,
      other_part_id: c.b,
      measured: round(c.gap_mm),
      allowed: tol.contact_gap_mm,
      unit: 'mm',
      basis: 'geometric',
      source: SOURCE_L1,
      message: c.edge_only
        ? `${c.a} meets ${c.b} only along an edge or a corner in the parts list`
        : `${c.a} should rest on ${c.b} but the parts list puts it ${round(c.gap_mm)} mm away`,
    });
  }
  for (const id of m.floating) {
    if (explained(id)) continue;
    parts.add(id);
    add({
      rule_id: 'AS-03',
      severity: 'warning',
      part_id: id,
      basis: 'geometric',
      source: SOURCE_L1,
      message: `${id} does not touch the rest of the piece in the parts list`,
    });
  }

  // AS-07: a wide door with no hinge over the count by height (hinges are not modelled yet, so the
  // count is `hingesFor`, a Tatva assumption, unless the spec carries hinge parts on the door).
  for (const p of spec.parts) {
    if (p.role !== 'door') continue;
    const b = box.get(p.id);
    if (!b) continue;
    const width = Math.max(b[1][0] - b[0][0], b[1][1] - b[0][1]);
    const height = b[1][2] - b[0][2];
    const base = hingesFor(height);
    const drawn = spec.parts.filter((h) => h.role === 'hinge' && h.parent === p.id).length;
    const hinges = drawn || base;
    if (width >= ASSEMBLY_FIGURES.wide_door_mm && hinges <= base)
      add({
        rule_id: 'AS-07',
        severity: 'warning',
        part_id: p.id,
        measured: round(width),
        allowed: ASSEMBLY_FIGURES.wide_door_mm,
        unit: 'mm',
        basis: 'assumption',
        source: SOURCE_HINGE,
        message: `${p.id} is ${round(width)} mm wide on ${hinges} hinges; a front this wide usually takes one more hinge (ask a professional)`,
      });
  }

  return { drafts: d, skip: { pairs, parts } };
}

/**
 * AS-08 (layer 3): the piece's own front swing (`FamilyGenerator.frontSwing`) through
 * `clearanceZones` with `front_swing_mm`, measured like PL-FURN-04 (room walls and other
 * floor-standing pieces, in 10 mm steps; a chair may stand in it, since it moves). A warning, never
 * an error (D-BF-0901). Nothing for a piece with no spec, no swing, no room, or not on the floor.
 */
export function frontSwingFindings(
  scene: PlanScene,
  objectId: string,
  analysis?: PlanAnalysis,
): AssemblyDraft[] {
  const piece = scene.furniture.find((f) => f.id === objectId);
  const spec = piece?.part_spec;
  if (!piece || !spec || !furnitureBlocksFloor(piece)) return [];
  const gen = PART_FAMILIES.get(spec.family);
  const params = gen?.frontSwing ? gen.resolve(spec.params).params : null;
  if (!gen?.frontSwing || !params) return [];
  // Clear depth is measured in the room designer's 10 mm steps, so the need is rounded up to one.
  const step = FURNITURE_CLEARANCE_STEP_MM;
  const swing = Math.ceil(gen.frontSwing(params).mm / step) * step;
  if (!(swing > 0)) return [];
  const zone = clearanceZones(piece, DEFAULT_RULES, { front_swing_mm: swing }).find(
    (z) => z.rule.id === FRONT_SWING_RULE.id,
  );
  if (!zone) return [];
  const an = analysis ?? analysePlan(scene, piece.level_id);
  const room = roomAt(an, { x: piece.x_mm, y: piece.y_mm });
  if (!room) return [];
  const others = scene.furniture
    .filter((f) => f.level_id === piece.level_id && f.id !== piece.id && furnitureBlocksFloor(f))
    .map((f) => ({ f, poly: furnitureFootprint(f) }));
  const clear = furnitureClearDepth(piece, zone, room, others);
  if (clear >= swing) return [];
  return [
    {
      rule_id: 'AS-08',
      layer: 3,
      severity: 'warning',
      object_id: objectId,
      part_id: null,
      measured: clear,
      allowed: swing,
      unit: 'mm',
      basis: 'assumption',
      source: SOURCE_SWING,
      message: `the drawers or doors need ${swing} mm in front to open; ${clear} mm is clear`,
    },
  ];
}
