import type { InspectionReport, PartSpec, PartSpecPart } from '@tatva/contracts';
import { analyticVolume, expectedBoxes } from '../checks';
import { buildPartSpec } from '../commands';
import { inspectBoxes } from '../executors/ts-box';
import { COFFEE_TABLE } from './ir-negative';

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
