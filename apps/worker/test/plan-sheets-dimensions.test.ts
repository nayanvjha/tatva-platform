import type { PlanFurniture, PlanNode, PlanScene, PlanWall } from '@tatva/contracts';
import { PlanScene as PlanSceneSchema } from '@tatva/contracts';
import {
  analysePlan,
  applyPlanCommand,
  applyPlanCommands,
  createBlankPlan,
  DEFAULT_BRIEF,
  DEFAULT_LEVEL_ID,
  generatePlans,
  outerExtents,
  planDxf,
  planSvg,
  provenance,
  stateOfSource,
  storedDimensionLines,
} from '@tatva/design';
import { describe, expect, it } from 'vitest';
import { renderPlanSheets, type PlanSheetsSpec } from '../src/exports/plan-sheets-pdf';
import { loadFonts } from '../src/jobs/board-export';

/**
 * W1.04: every number on a drawing sheet measures true from the geometry. The overall width and
 * depth are the outer wall faces (`outerExtents`, the same rule as the SVG, DXF running
 * dimensions and screen), and stored dimension lines are printed with the same numbers as the
 * DXF. Read through the renderer's `drawn` texts; pure, no database.
 */

const spec = (scene: PlanScene): PlanSheetsSpec => ({
  scene,
  planName: scene.name,
  statusLabel: 'User edited',
  date: '29 Nov 2026',
  paper: 'A3',
  schedules: { doors: true, windows: true, furniture: true, materials: true },
});

const planTexts = async (scene: PlanScene) => {
  const r = await renderPlanSheets(spec(scene), loadFonts());
  return r.drawn.filter((d) => d.kind === 'plan').flatMap((d) => d.texts);
};

const grouped = (n: number) => n.toLocaleString('en-IN');

/** A 9000 by 6000 mm centre-line rectangle of 230 mm exterior walls: lengths calibrated
 * (measured) by default, or typed by the person ('user', which D-DS-214 reads as estimated). */
function rectangle(source: 'calibrated' | 'user' = 'calibrated'): PlanScene {
  const pts: [number, number][] = [
    [0, 0],
    [9_000, 0],
    [9_000, 6_000],
    [0, 6_000],
  ];
  const nodes: PlanNode[] = pts.map(([x, y], i) => ({
    id: `n${i + 1}`,
    level_id: DEFAULT_LEVEL_ID,
    x_mm: x,
    y_mm: y,
  }));
  const walls: PlanWall[] = pts.map((p, i) => {
    const q = pts[(i + 1) % 4]!;
    return {
      id: `w${i + 1}`,
      a: `n${i + 1}`,
      b: `n${((i + 1) % 4) + 1}`,
      thickness_mm: 230,
      kind: 'exterior',
      length: provenance(source, Math.hypot(q[0] - p[0], q[1] - p[1])),
    };
  });
  return PlanSceneSchema.parse({ ...createBlankPlan('Rectangle'), nodes, walls });
}

function withTwoDimensions(p: PlanScene): PlanScene {
  return applyPlanCommands(p, [
    {
      type: 'add_dimension',
      a: { type: 'node', node_id: 'n1' },
      b: { type: 'node', node_id: 'n2' },
      offset_mm: -900,
    },
    {
      type: 'add_dimension',
      a: { type: 'point', x_mm: 1_000, y_mm: 1_500 },
      b: { type: 'point', x_mm: 3_450, y_mm: 1_500 },
      offset_mm: 300,
    },
  ]);
}

const furniture = (
  id: string,
  category: string,
  label: string,
  x: number,
  y: number,
  w: number,
  d: number,
  h: number,
): PlanFurniture => ({
  id,
  level_id: DEFAULT_LEVEL_ID,
  item: { kind: 'demo_template', ref: category, variant_ref: null, label },
  category,
  x_mm: x,
  y_mm: y,
  rotation_deg: 0,
  size: { width_mm: w, depth_mm: d, height_mm: h, source: 'demo_template', note: null },
  elevation_mm: 0,
  front_access: 'none',
  floor_layer: true,
  layer_id: null,
  locked: false,
});

/** Common rooms with furniture: a bedroom with a bed and wardrobe, a living room with a sofa and a
 * kitchen run, drawn as rectangles of 230 mm exterior walls. */
function furnishedHome(): PlanScene {
  let p = applyPlanCommand(createBlankPlan('Furnished'), {
    type: 'add_rect_room',
    x_mm: 0,
    y_mm: 0,
    w_mm: 3_600,
    h_mm: 3_300,
    name: 'Bedroom',
    room_type: 'bedroom',
  });
  p = applyPlanCommand(p, {
    type: 'add_rect_room',
    x_mm: 3_600,
    y_mm: 0,
    w_mm: 4_800,
    h_mm: 3_300,
    name: 'Living and kitchen',
    room_type: 'living',
  });
  p = applyPlanCommands(
    p,
    p.walls.map((w) => ({
      type: 'set_wall' as const,
      id: w.id,
      kind: 'exterior' as const,
      thickness_mm: 230,
    })),
  );
  return PlanSceneSchema.parse({
    ...p,
    furniture: [
      furniture('f1', 'bed', 'Queen bed', 1_800, 1_600, 1_600, 2_000, 500),
      furniture('f2', 'wardrobe', 'Wardrobe', 900, 3_000, 1_800, 600, 2_100),
      furniture('f3', 'sofa', 'Three-seat sofa', 6_000, 2_600, 2_100, 900, 800),
      furniture('f4', 'kitchen_counter', 'Kitchen run', 6_000, 400, 3_000, 600, 900),
    ],
  });
}

describe('W1.04 drawing sheet dimensions', () => {
  it('prints the overall size over the outer faces: 9,230 by 6,230, not 9,000 by 6,000 (AC-01)', async () => {
    const texts = await planTexts(rectangle());
    expect(texts).toContain(grouped(9_230));
    expect(texts).toContain(grouped(6_230));
    expect(texts).not.toContain(grouped(9_000));
    expect(texts).not.toContain(grouped(6_000));
  });

  it('prints both stored dimension lines with the numbers the SVG and DXF print (AC-02)', async () => {
    const p = withTwoDimensions(rectangle());
    const lines = storedDimensionLines(p, p, analysePlan(p), DEFAULT_LEVEL_ID);
    expect(lines.map((l) => `${l.shown_mm}${l.estimated ? ' est.' : ''}`)).toEqual([
      '9000',
      '2450 est.',
    ]);
    const texts = await planTexts(p);
    expect(texts).toContain(grouped(9_000));
    expect(texts).toContain(`${grouped(2_450)} est.`);
    const svg = planSvg(p);
    expect(svg).toContain(`>${grouped(9_000)} mm</text>`);
    expect(svg).toContain(`>${grouped(2_450)} mm est.</text>`);
    const dxf = planDxf(p);
    expect(dxf).toContain('\n9000\n');
    expect(dxf).toContain('\n2450 est.\n');
  });

  it('skips a stored dimension whose corner was deleted and still exports (AC-05)', async () => {
    const p = withTwoDimensions(rectangle());
    const broken: PlanScene = {
      ...p,
      dimensions: p.dimensions.map((d, i) =>
        i === 0 ? { ...d, a: { type: 'node', node_id: 'gone' } } : d,
      ),
    };
    const r = await renderPlanSheets(spec(broken), loadFonts());
    expect(r.pageCount).toBeGreaterThan(0);
    const texts = r.drawn.filter((d) => d.kind === 'plan').flatMap((d) => d.texts);
    expect(texts).not.toContain(grouped(9_000));
    expect(texts).toContain(`${grouped(2_450)} est.`);
  });

  it('marks estimated lengths " est." on the sheet and the SVG (AC-06)', async () => {
    const p = withTwoDimensions(rectangle('user'));
    const texts = await planTexts(p);
    expect(texts).toContain(`${grouped(9_230)} est.`);
    expect(texts).toContain(`${grouped(9_000)} est.`);
    const svg = planSvg(p);
    expect(svg).toContain(`>${grouped(9_230)} mm est.</text>`);
    expect(svg).toContain(`>${grouped(9_000)} mm est.</text>`);
  });

  it('prints the outer-face extent for a generated two-bedroom home (AC-07 stand-in until W1.02)', async () => {
    const res = generatePlans({
      ...DEFAULT_BRIEF,
      bedrooms: 2,
      bathrooms: 2,
      plot_width_mm: 9_000,
      plot_depth_mm: 12_000,
      extras: ['pooja'],
    });
    if (!res.ok) throw new Error('no 2BHK plan');
    const scene = res.variants[0]!.scene;
    const ext = outerExtents(scene)!;
    const texts = await planTexts(scene);
    const est = scene.walls.some((w) => stateOfSource(w.length.source) === 'estimated')
      ? ' est.'
      : '';
    expect(texts).toContain(`${grouped(ext.width_mm)}${est}`);
    expect(texts).toContain(`${grouped(ext.depth_mm)}${est}`);
  });

  it('keeps a golden of the dimension texts for common rooms with furniture', async () => {
    const scene = furnishedHome();
    const r = await renderPlanSheets(spec(scene), loadFonts());
    const plan = r.drawn.find((d) => d.kind === 'plan')!;
    const ext = outerExtents(scene)!;
    expect(ext.width_mm).toBe(8_400 + 230);
    expect(ext.depth_mm).toBe(3_300 + 230);
    await expect(`${JSON.stringify(plan.texts, null, 1)}\n`).toMatchFileSnapshot(
      './__golden__/plan-sheet-furnished.json',
    );
  });
});
