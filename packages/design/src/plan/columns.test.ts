import type { PlanScene } from '@tatva/contracts';
import { describe, expect, it } from 'vitest';
import { analysePlan } from './analyse';
import { COLUMN_NOTE, columnPolygon } from './columns';
import {
  applyPlanCommand,
  PlanCommandError,
  runPlan,
  startPlanHistory,
  undoPlan,
} from './commands';
import { loop, planFrom } from './fixtures/angled-plans';
import { normalisePlanProvenance } from './model';
import { validatePlan } from './validate';

/** Columns (DS-014 sub-tasks 9 to 11). Drawn only: every size comes from the person. */

const room = (): PlanScene =>
  planFrom(
    loop([
      [0, 0],
      [4_000, 0],
      [4_000, 3_000],
      [0, 3_000],
    ]),
    [{ name: 'Room', at: [2_000, 1_500] }],
  );

const add = (p: PlanScene, x = 2_000, y = 1_500, size = 300) =>
  applyPlanCommand(p, {
    type: 'add_column',
    x_mm: x,
    y_mm: y,
    width_mm: size,
    depth_mm: size,
    id: 'col1',
  });

describe('columns (DS-014)', () => {
  it('add, move, resize, turn and remove, each one undo step', () => {
    let h = startPlanHistory(room());
    h = runPlan(h, {
      type: 'add_column',
      x_mm: 2_000,
      y_mm: 1_500,
      width_mm: 300,
      depth_mm: 450,
    });
    const id = h.present.columns[0]!.id;
    expect(id).toBe('col1');
    expect(h.present.columns[0]).toMatchObject({ width_mm: 300, depth_mm: 450, level_id: 'l1' });
    expect(h.present.columns[0]!.rotation_deg).toBeUndefined();
    expect(h.present.origin.edited).toBe(true);
    h = runPlan(h, { type: 'move_column', id, x_mm: 1_000, y_mm: 1_000 });
    expect(h.present.columns[0]).toMatchObject({ x_mm: 1_000, y_mm: 1_000 });
    h = runPlan(h, { type: 'set_column', id, width_mm: 400, rotation_deg: 30 });
    expect(h.present.columns[0]).toMatchObject({ width_mm: 400, depth_mm: 450, rotation_deg: 30 });
    h = runPlan(h, { type: 'set_column', id, rotation_deg: 360 });
    expect(h.present.columns[0]!.rotation_deg).toBeUndefined();
    h = runPlan(h, { type: 'remove_column', id });
    expect(h.present.columns).toEqual([]);
    h = undoPlan(h);
    expect(h.present.columns).toHaveLength(1);
    h = undoPlan(undoPlan(h));
    expect(h.present.columns[0]).toMatchObject({ x_mm: 1_000, y_mm: 1_000, width_mm: 300 });
    h = undoPlan(undoPlan(h));
    expect(h.present.columns).toEqual([]);
  });

  it('refuses sizes outside the limits, and a column without a size, in plain words', () => {
    expect(() => add(room(), 2_000, 1_500, 99)).toThrow(
      new PlanCommandError('Column width must be 100 to 3,000 mm.'),
    );
    expect(() => add(room(), 2_000, 1_500, 3_001)).toThrow(PlanCommandError);
    expect(() =>
      applyPlanCommand(room(), {
        type: 'add_column',
        x_mm: 0,
        y_mm: 0,
        width_mm: undefined as unknown as number,
        depth_mm: 300,
      }),
    ).toThrow('Type the column width and depth first.');
    expect(() =>
      applyPlanCommand(add(room()), { type: 'set_column', id: 'col1', depth_mm: 50 }),
    ).toThrow('Column depth must be 100 to 3,000 mm.');
    expect(() => applyPlanCommand(room(), { type: 'remove_column', id: 'nope' })).toThrow(
      'No column nope.',
    );
  });

  it('a column reduces the room it stands in', () => {
    const before = analysePlan(room()).rooms[0]!.net_area_mm2;
    const after = analysePlan(add(room())).rooms[0]!.net_area_mm2;
    expect(before - after).toBe(90_000);
  });

  it('PL-COL-01 fires when a column overlaps a door, not when it stands clear', () => {
    const withDoor = applyPlanCommand(room(), {
      type: 'add_opening',
      opening: {
        wall_id: 'w1',
        kind: 'door',
        offset_mm: 2_000,
        width_mm: 900,
        height_mm: 2_100,
        sill_mm: 0,
        swing: 'left',
        side: 1,
      },
    });
    const clear = add(withDoor);
    expect(validatePlan(clear).some((f) => f.rule_id === 'PL-COL-01')).toBe(false);
    const clash = add(withDoor, 2_000, 0);
    const f = validatePlan(clash).find((x) => x.rule_id === 'PL-COL-01')!;
    expect(f.severity).toBe('warning');
    expect(f.basis).toBe('geometric');
    expect(f.element_ids).toEqual(['col1', withDoor.openings[0]!.id]);
  });

  it('a client cannot claim a site-verified column without a review', () => {
    const p = add(room());
    const claimed: PlanScene = {
      ...p,
      columns: p.columns.map((c) => ({
        ...c,
        provenance: { ...c.provenance, source: 'site_verified' },
      })),
    };
    expect(normalisePlanProvenance(claimed, 1).columns[0]!.provenance.source).toBe('sensor');
  });

  it('the walls layer lock covers columns', () => {
    const locked = applyPlanCommand(room(), { type: 'set_layer', layer: 'walls', locked: true });
    expect(() => add(locked)).toThrow('The walls layer is locked.');
  });

  it('a turned column is the same rectangle turned anticlockwise on screen', () => {
    const p = applyPlanCommand(room(), {
      type: 'add_column',
      x_mm: 0,
      y_mm: 0,
      width_mm: 400,
      depth_mm: 200,
      rotation_deg: 90,
    });
    const poly = columnPolygon(p.columns[0]!);
    const xs = poly.map((q) => Math.round(q.x));
    const ys = poly.map((q) => Math.round(q.y));
    expect(Math.max(...xs) - Math.min(...xs)).toBe(200);
    expect(Math.max(...ys) - Math.min(...ys)).toBe(400);
    expect(COLUMN_NOTE).toBe(
      'Drawn only. Tatva does not size columns or beams. A structural engineer does.',
    );
  });
});
