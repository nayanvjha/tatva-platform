import type {
  InspectionReport,
  PartSpec,
  PartSpecPart,
  PlanFurniture,
  PlanScene,
} from '@tatva/contracts';
import { analyticVolume, expectedBoxes } from '../checks';
import { buildPartSpec, PART_FAMILIES } from '../commands';
import { inspectBoxes } from '../executors/ts-box';
import { COFFEE_TABLE } from './ir-negative';
import { planWithTable } from './plan-with-table';

/**
 * AHS-P02.8 (doc 20 section 8, built here for AHS-P04.6): deliberately broken assemblies, each with
 * the finding id it must produce, and a clean inspection helper. A broken spec is made by moving
 * or resizing a generated part on a copy; the envelope is recomputed so the contract rules
 * (PS-04, PS-05) still pass and the fault is left to layer 2.
 */

/** A scripted inspection of a spec as a faithful executor would report it (frame L, analytic). */
export function inspectionFor(spec: PartSpec): InspectionReport {
  const expected = Object.fromEntries(
    [...expectedBoxes(spec)].map(([id, b]) => [id, [b[0], b[1]]]),
  ) as Parameters<typeof inspectBoxes>[0];
  const report = inspectBoxes(expected, { id: 'fake', version: 'fixture' });
  const byId = new Map(spec.parts.map((p) => [p.id, p]));
  return {
    ...report,
    parts: report.parts.map((p) => ({
      ...p,
      volume_mm3: analyticVolume(byId.get(p.part_id)!) ?? p.volume_mm3,
    })),
  };
}

/** A copy of `spec` with one part changed and the envelope recomputed (min corner kept at 0). */
export function withPart(
  spec: PartSpec,
  id: string,
  change: (p: PartSpecPart) => PartSpecPart,
): PartSpec {
  const parts = spec.parts.map((p) => (p.id === id ? change(p) : p));
  const boxes = [...expectedBoxes({ ...spec, parts }).values()];
  const max = [0, 1, 2].map((i) => Math.max(...boxes.map((b) => b[1][i]!)));
  return { ...spec, parts, envelope: max as PartSpec['envelope'] };
}

const at = (p: PartSpecPart, x: number, y: number, z: number): PartSpecPart => ({
  ...p,
  frame: { ...p.frame, at: [x, y, z] },
});

/** A coffee table with a drawer (the nl-trial step 2 table), the "desk" of RT-2. */
export const deskSpec = () =>
  buildPartSpec('table', {
    ...COFFEE_TABLE,
    drawer_width: 500,
    drawer_depth: 400,
    drawer_height: 100,
    drawer_wall: 12,
  }).spec;

export const shelfSpec = () =>
  buildPartSpec('shelf_unit', { overall_width: 800, overall_depth: 300, overall_height: 1200 })
    .spec;

export const storageSpec = () =>
  buildPartSpec('storage', {
    overall_width: 800,
    overall_depth: 450,
    overall_height: 900,
    drawers: 1,
  }).spec;

export interface BrokenAssembly {
  name: string;
  spec: PartSpec;
  inspection: InspectionReport;
  /** The finding rule that must be reported as an error or a warning. */
  rule: string;
  part: string;
}

/** Doc 20 section 8 assembly list. */
export function brokenAssemblies(): BrokenAssembly[] {
  const desk = deskSpec();
  const legFr = desk.parts.find((p) => p.id === 'leg_fr')!;
  // Overlapping legs: the front-right leg pushed into the front-left one.
  const legs = withPart(desk, 'leg_fl', (p) =>
    at(p, legFr.frame.at[0] - 10, legFr.frame.at[1], legFr.frame.at[2]),
  );
  // Floating shelf: the shelf narrowed and brought forward so it touches neither side nor the back.
  const shelf = shelfSpec();
  const s1 = shelf.parts.find((p) => p.id === 'shelf_1')!;
  const floating = withPart(shelf, 'shelf_1', (p) => ({
    ...p,
    frame: { ...p.frame, at: [s1.frame.at[0] + 50, s1.frame.at[1] + 10, s1.frame.at[2]] },
    ops: p.ops.map((o) =>
      o.op === 'box' ? { ...o, size: [o.size[0] - 100, o.size[1] - 10, o.size[2]] } : o,
    ),
  }));
  // Drawer deeper than the carcass: a storage unit's drawer box run back through the back panel.
  const storage = storageSpec();
  const deep = withPart(storage, 'drawer_1_box', (p) => ({
    ...p,
    frame: { ...p.frame, at: [p.frame.at[0], 0, p.frame.at[2]] },
    ops: p.ops.map((o) =>
      o.op === 'box' || o.op === 'cut_box'
        ? { ...o, size: [o.size[0], o.size[1] + p.frame.at[1], o.size[2]] }
        : o,
    ),
  }));
  // Mirrored desk (RT-2): the executor writes every part mirrored in x about the envelope.
  const W = desk.envelope[0];
  const mirrored = inspectionFor(desk);
  mirrored.parts = mirrored.parts.map((p) => ({
    ...p,
    bbox_mm: [
      [W - p.bbox_mm[1][0], p.bbox_mm[0][1], p.bbox_mm[0][2]],
      [W - p.bbox_mm[0][0], p.bbox_mm[1][1], p.bbox_mm[1][2]],
    ],
  }));
  // The legs swap sides, so the back-left leg is reported where the back-right one should be.
  return [
    {
      name: 'overlapping legs',
      spec: legs,
      inspection: inspectionFor(legs),
      rule: 'G-06',
      part: 'leg_fl',
    },
    {
      name: 'floating shelf',
      spec: floating,
      inspection: inspectionFor(floating),
      rule: 'G-08',
      part: 'shelf_1',
    },
    {
      name: 'drawer deeper than carcass',
      spec: deep,
      inspection: inspectionFor(deep),
      rule: 'G-06',
      part: 'drawer_1_box',
    },
    {
      name: 'mirrored desk (RT-2 mirrored)',
      spec: desk,
      inspection: mirrored,
      rule: 'G-03',
      part: 'leg_bl',
    },
  ];
}

/** One expected finding of an AHS-P04.6 fixture. */
export interface ExpectedFinding {
  rule_id: string;
  severity: 'error' | 'warning';
  part_id: string | null;
}

export interface AssemblyFixture {
  name: string;
  spec: PartSpec;
  /** Every layer 1 finding the spec must give (spec rules and assembly rules), no more. */
  expected: ExpectedFinding[];
}

/** A copy of `spec` without the parts `drop` matches, moved so its parts start at 0 again. */
export function withoutParts(spec: PartSpec, drop: (p: PartSpecPart) => boolean): PartSpec {
  const kept = spec.parts.filter((p) => !drop(p));
  const boxes = [...expectedBoxes({ ...spec, parts: kept }).values()];
  const min = [0, 1, 2].map((i) => Math.min(...boxes.map((b) => b[0][i]!)));
  const parts = kept.map((p) => ({
    ...p,
    frame: {
      ...p.frame,
      at: p.frame.at.map((v, i) => v - min[i]!) as [number, number, number],
    },
  }));
  return withPart({ ...spec, parts }, parts[0]!.id, (p) => p);
}

/**
 * AHS-P04.6 (doc 20 section 8 and the prompt's list): the broken specs, each with every finding it
 * must give at layer 1. The AHS-P02.8 four come first, then the family rules.
 */
export function assemblyFixtures(): AssemblyFixture[] {
  const [legs, floating, deep] = brokenAssemblies();
  const e = (rule_id: string, severity: 'error' | 'warning', part_id: string | null) => ({
    rule_id,
    severity,
    part_id,
  });
  // Table with no legs: the legs taken out, the top and drawer moved down to the floor line.
  const noLegs = withoutParts(deskSpec(), (p) => p.role === 'leg');
  // A drawer front with no box: a desk drawer's tray taken out.
  const desk = buildPartSpec('desk', { pedestal: 'left', drawers: 2 }).spec;
  const noBox = withoutParts(desk, (p) => p.id === 'drawer_2_box');
  // A rail above the carcass: free_cabinet's front rail lifted 100 mm over the sides.
  const cab = buildPartSpec('free_cabinet', {}).spec;
  const rail = withPart(cab, 'rail_front', (p) =>
    at(p, p.frame.at[0], p.frame.at[1], p.frame.at[2] + 100),
  );
  // A door 700 mm wide: a free_cabinet whose two doors come out about 700 mm each, 2 hinges by height.
  const wide = buildPartSpec('free_cabinet', { overall_width: 1_400 }).spec;
  return [
    {
      name: 'overlapping legs (AS-01)',
      spec: legs!.spec,
      expected: [e('AS-01', 'error', 'leg_fl')],
    },
    {
      name: 'floating shelf (AS-03, with its load-path contacts AS-02)',
      spec: floating!.spec,
      expected: [
        e('AS-02', 'error', 'shelf_1'),
        e('AS-02', 'error', 'shelf_1'),
        e('AS-03', 'warning', 'shelf_1'),
      ],
    },
    {
      name: 'drawer deeper than carcass (AS-05)',
      spec: deep!.spec,
      expected: [e('AS-05', 'error', 'drawer_1_box')],
    },
    { name: 'table with no legs (AS-04)', spec: noLegs, expected: [e('AS-04', 'error', null)] },
    {
      name: 'drawer front with no drawer box (AS-04)',
      spec: noBox,
      expected: [e('AS-04', 'error', 'drawer_2')],
    },
    {
      name: 'rail above the carcass (AS-06)',
      spec: rail,
      expected: [e('AS-06', 'error', 'rail_front')],
    },
    {
      name: 'door 700 mm wide on 2 hinges (AS-07)',
      spec: wide,
      expected: [e('AS-07', 'warning', 'door_1'), e('AS-07', 'warning', 'door_2')],
    },
  ];
}

/**
 * AS-08: a wardrobe stand-in (a 1,400 mm `free_cabinet`, two hinged doors; no wardrobe family is on
 * main yet) against a wall, with a double bed `gap` mm in front of its doors.
 */
export function wardrobeAgainstBed(gap: number): { scene: PlanScene; id: string; swing: number } {
  const spec = buildPartSpec('free_cabinet', { overall_width: 1_400 }).spec;
  const p = planWithTable();
  const base = p.furniture[0]!;
  const [W, D, H] = spec.envelope;
  // The room runs y 0 to 4,000; the piece's front (local +y) faces into the room.
  const y = 100 + D / 2;
  const wardrobe: PlanFurniture = {
    ...base,
    id: 'wardrobe_1',
    category: 'wardrobe',
    item: { kind: 'generic', ref: 'wardrobe', variant_ref: null, label: 'Wardrobe' },
    front_access: 'hinged_doors',
    x_mm: 2_500,
    y_mm: y,
    size: { ...base.size, width_mm: W, depth_mm: D, height_mm: H },
    part_spec: spec,
  };
  const bedDepth = 2_000;
  const bed: PlanFurniture = {
    ...base,
    id: 'bed_1',
    category: 'bed',
    item: { kind: 'generic', ref: 'double_bed', variant_ref: null, label: 'Bed' },
    front_access: 'none',
    x_mm: 2_500,
    y_mm: y + D / 2 + gap + bedDepth / 2,
    rotation_deg: 180,
    size: { ...base.size, width_mm: 1_500, depth_mm: bedDepth, height_mm: 450 },
  };
  const gen = PART_FAMILIES.get('free_cabinet')!;
  const swing = Math.ceil(gen.frontSwing!(gen.resolve(spec.params).params!).mm / 10) * 10;
  return { scene: { ...p, furniture: [wardrobe, bed] }, id: 'wardrobe_1', swing };
}
