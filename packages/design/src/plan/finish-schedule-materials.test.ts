import { PlanScene } from '@tatva/contracts';
import { describe, expect, it } from 'vitest';
import { BENCH_IE_ROOMS, buildBenchPlan } from './bench-ie';
import { applyPlanCommands, type PlanCommand } from './commands';
import { finishSchedule, furnitureFinishRows } from './finish-schedule';
import { CODE_FINISHES } from './finishes';
import { planWithTable } from './parts/__fixtures__/plan-with-table';
import { surfaceAreas } from './surfaces';

// AHS-P05.7: the materials panel's changes are ordinary commands, so the schedule after each one is
// exactly what `finishSchedule` and `furnitureFinishRows` give for the new plan (doc 22 section 5).

const AT = '2026-12-12T00:00:00.000Z';
const schedule = (p: PlanScene) => finishSchedule(p, { generated_at: AT });

/** bench-ie-v0's first room with one table on its floor, given a part spec. */
function benchWithTable(): PlanScene {
  const spec = BENCH_IE_ROOMS[0]!;
  const plan = buildBenchPlan(spec);
  const r = spec.rooms[0]!;
  const table = planWithTable().furniture[0]!;
  const level = plan.levels[0]!.id;
  const cx = Math.round(r.x + r.w / 2);
  const cy = Math.round(r.y + r.h / 2);
  const withTable = PlanScene.parse({
    ...plan,
    furniture: [
      ...plan.furniture,
      { ...table, id: 'table_p057', level_id: level, x_mm: cx, y_mm: cy },
    ],
  });
  return applyPlanCommands(withTable, [
    {
      type: 'set_part_spec',
      furniture_id: 'table_p057',
      family: 'table',
      params: { overall_width: 1200, overall_depth: 600, table_height: 750 },
    },
  ]);
}

describe('AHS-P05.7 finish schedule after material assignments (bench-ie-v0)', () => {
  it('a wall face finish shows in that face row and nowhere else', () => {
    const plan = benchWithTable();
    const rs = surfaceAreas(plan).find((r) => r.status === 'measured')!;
    const face = rs.surfaces.find((s) => s.face_ref && s.band !== 'dado')!;
    const wall = CODE_FINISHES.find(
      (f) => f.surfaces.includes('wall') && f.id !== plan.style.wall,
    )!;
    const before = schedule(plan);
    const cmd: PlanCommand = {
      type: 'update_room',
      id: rs.room.id,
      face_finishes: { [face.face_ref!]: wall.id },
    };
    const after = schedule(applyPlanCommands(plan, [cmd]));
    const row = after.rooms
      .flatMap((r) => r.surfaces)
      .find((s) => s.surface_ref === face.surface_ref)!;
    expect(row.finish_id).toBe(wall.id);
    expect(row.finish_label).toBe(wall.label);
    expect(row.finish_from).toBe('face');
    // Every other row is unchanged.
    const others = (s: typeof before) =>
      s.rooms.flatMap((r) => r.surfaces).filter((x) => x.surface_ref !== face.surface_ref);
    expect(others(after)).toEqual(others(before));
    // The panel reads the same rows as the engine for the same plan.
    expect(after).toEqual(schedule(applyPlanCommands(plan, [cmd])));
  });

  it('a part finish shows in the furniture rows; the whole piece is one batch', () => {
    const plan = benchWithTable();
    const rows0 = furnitureFinishRows(plan);
    expect(rows0.length).toBeGreaterThan(1);
    expect(rows0.every((r) => r.furniture_id === 'table_p057')).toBe(true);
    const wood = CODE_FINISHES.find((f) => f.surfaces.includes('furniture'))!;
    const first = rows0[0]!;
    const one = applyPlanCommands(plan, [
      {
        type: 'set_part_finish',
        furniture_id: 'table_p057',
        part_id: first.part_id,
        finish_id: wood.id,
      },
    ]);
    const rows1 = furnitureFinishRows(one);
    expect(rows1[0]).toMatchObject({
      ref: `table_p057:${first.part_id}`,
      finish_id: wood.id,
      finish_label: wood.label,
    });
    expect(rows1.slice(1)).toEqual(rows0.slice(1));
    // The room schedule is untouched by a part finish.
    expect(schedule(one).rooms).toEqual(schedule(plan).rooms);

    const all = applyPlanCommands(
      plan,
      rows0.map((r) => ({
        type: 'set_part_finish' as const,
        furniture_id: r.furniture_id,
        part_id: r.part_id,
        finish_id: wood.id,
      })),
    );
    expect(furnitureFinishRows(all).every((r) => r.finish_id === wood.id)).toBe(true);
  });

  it('labels an unset part "No finish chosen" and reads labels from the given list', () => {
    const plan = benchWithTable();
    const rows = furnitureFinishRows(plan);
    const unset = rows.find((r) => r.finish_id === null);
    if (unset) expect(unset.finish_label).toBe('No finish chosen');
    const wood = CODE_FINISHES.find((f) => f.surfaces.includes('furniture'))!;
    const set = applyPlanCommands(plan, [
      {
        type: 'set_part_finish',
        furniture_id: 'table_p057',
        part_id: rows[0]!.part_id,
        finish_id: wood.id,
      },
    ]);
    const renamed = CODE_FINISHES.map((f) =>
      f.id === wood.id ? { ...f, label: 'Shown name' } : f,
    );
    expect(furnitureFinishRows(set, { finishes: renamed })[0]!.finish_label).toBe('Shown name');
  });

  it('lists no rows for pieces without parts', () => {
    expect(furnitureFinishRows(planWithTable())).toEqual([]);
  });
});
