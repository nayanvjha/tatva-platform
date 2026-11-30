import DxfParser from 'dxf-parser';
import { describe, expect, it } from 'vitest';
import { analysePlan, outerExtents, runningDimensionLines } from '../plan';
import { PLAN_DXF_LAYERS, planDxf, planDxfByLevel, toDxfPoint } from '../plan/dxf';
import { groundBox } from '../plan/fixtures/two-floor';
import { planBounds } from '../plan/outputs';

/** G-23: running dimensions in the plan DXF, only when asked for; the default file is unchanged. */
interface Entity {
  type: string;
  layer: string;
  vertices?: { x: number; y: number }[];
  text?: string;
}
const parse = (t: string) =>
  new DxfParser().parseSync(t) as unknown as {
    tables: { layer: { layers: Record<string, unknown> } };
    entities: Entity[];
  };

describe('plan DXF running dimensions (G-23)', () => {
  it('leaves the default file byte for byte as it was, and false is the same as not asking', () => {
    const plan = groundBox('Villa');
    const base = planDxf(plan, null, { status: 'Rule checked' });
    expect(planDxf(plan, null, { status: 'Rule checked', runningDims: false })).toBe(base);
    expect(base).not.toContain('DIMENSIONS');
  });

  it('writes one dimension per wall and the overall width and depth on DIMENSIONS', () => {
    const plan = groundBox('Villa');
    const [file] = planDxfByLevel(plan, { runningDims: true });
    const d = parse(file!.dxf);
    expect(Object.keys(d.tables.layer.layers)).toEqual(['0', ...PLAN_DXF_LAYERS, 'DIMENSIONS']);
    const an = analysePlan(plan);
    const want = runningDimensionLines(an);
    const texts = d.entities
      .filter((e) => e.type === 'TEXT' && e.layer === 'DIMENSIONS')
      .map((e) => e.text!);
    expect(texts).toHaveLength(want.length);
    // W1.04: the overall width and depth are measured over the outer wall faces, not the
    // 8000 by 6000 centre lines.
    const ext = outerExtents(plan, null, an)!;
    const t = plan.walls[0]!.thickness_mm;
    expect([ext.width_mm, ext.depth_mm]).toEqual([8_000 + t, 6_000 + t]);
    expect(
      want
        .filter((x) => x.kind === 'overall')
        .map((x) => x.value_mm)
        .sort(),
    ).toEqual([6_000 + t, 8_000 + t]);
    // The fixture's walls are estimated, so every number carries " est." as the DIMS layer does.
    for (const t of texts) expect(t).toMatch(/^\d+ est\.$/);
    // Each dimension line is the plan line flipped into the DXF frame (one line plus two ticks).
    const lines = d.entities.filter((e) => e.type === 'LINE' && e.layer === 'DIMENSIONS');
    expect(lines).toHaveLength(want.length * 3);
    const P = toDxfPoint(planBounds(plan));
    const first = want[0]!;
    const [a, b] = [P(first.la), P(first.lb)];
    expect(
      lines.some(
        (l) =>
          Math.abs(l.vertices![0]!.x - a.x) < 0.01 &&
          Math.abs(l.vertices![0]!.y - a.y) < 0.01 &&
          Math.abs(l.vertices![1]!.x - b.x) < 0.01 &&
          Math.abs(l.vertices![1]!.y - b.y) < 0.01,
      ),
    ).toBe(true);
  });
});
