import { describe, expect, it } from 'vitest';
import { applyPlanCommands } from './commands';
import { GRID_PLAN_SIZES, gridPlan } from './fixtures/large-plans';
import { PLAN_ISO_FACE_CAP, PLAN_ISO_FILLS, planIsoFaceCount, planIsometricFaces } from './iso';
import { createBlankPlan } from './model';
import { wallBoxes } from './outputs';

/** DS-041 item 8 and 9 (run by BF-151): the phone's isometric massing view of a home plan. */

const oneRoom = () =>
  applyPlanCommands(createBlankPlan('One room'), [
    {
      type: 'add_rect_room',
      x_mm: 0,
      y_mm: 0,
      w_mm: 4_000,
      h_mm: 3_000,
      name: 'Kitchen',
      room_type: 'kitchen',
      source: 'user',
    },
  ]);

describe('planIsometricFaces (DS-041 item 8)', () => {
  it('draws one floor and five faces per wall piece for a one-room plan', () => {
    const plan = oneRoom();
    const r = planIsometricFaces(plan);
    const boxes = wallBoxes(plan);
    expect(boxes.length).toBe(4);
    expect(r.over_cap).toBe(false);
    expect(r.count).toBe(1 + boxes.length * 5);
    expect(r.faces).toHaveLength(r.count);
    expect(planIsoFaceCount(plan)).toBe(r.count);
    // The floor sits under every wall: it is drawn first.
    expect(r.faces[0]!.object_id).toBe(plan.rooms[0]!.id);
    expect(r.faces[0]!.fill).toBe(PLAN_ISO_FILLS.floor);
    for (const f of r.faces)
      for (const p of f.points) expect(Number.isFinite(p.x + p.y)).toBe(true);
  });

  it('draws each wall piece as four sides then its top, in every quarter turn', () => {
    const plan = gridPlan(50);
    for (const turn of [0, 1, 2, 3]) {
      const { faces } = planIsometricFaces(plan, turn);
      const walls = faces.filter((f) => f.fill !== PLAN_ISO_FILLS.floor);
      expect(walls.length % 5).toBe(0);
      walls.forEach((f, i) => {
        // Sides are shaded; the top (last of each five) is not, and has the piece's own id.
        expect(f.shade === 0).toBe(i % 5 === 4);
        expect(f.object_id).toBe(walls[i - (i % 5)]!.object_id);
      });
      // Floors come before every wall piece.
      const lastFloor = faces.map((f) => f.fill).lastIndexOf(PLAN_ISO_FILLS.floor);
      expect(lastFloor).toBeLessThan(faces.length - walls.length);
    }
  });

  it('turning changes the view but not what is drawn', () => {
    const plan = oneRoom();
    const a = planIsometricFaces(plan, 0);
    const b = planIsometricFaces(plan, 1);
    expect(b.count).toBe(a.count);
    expect(b.faces.map((f) => f.points)).not.toEqual(a.faces.map((f) => f.points));
    expect(planIsometricFaces(plan, 4).faces).toEqual(a.faces);
    expect(planIsometricFaces(plan, -3).faces).toEqual(b.faces);
  });

  it('an empty plan gives no faces and is not over the cap', () => {
    expect(planIsometricFaces(createBlankPlan('Empty'))).toEqual({
      faces: [],
      count: 0,
      over_cap: false,
    });
  });

  it('refuses a plan over the cap without building faces (DS-041 item 9)', () => {
    const plan = gridPlan(200);
    const count = planIsoFaceCount(plan);
    const r = planIsometricFaces(plan, 0, null, count - 1);
    expect(r).toEqual({ faces: [], count, over_cap: true });
    expect(planIsometricFaces(plan, 0, null, count).over_cap).toBe(false);
    expect(PLAN_ISO_FACE_CAP).toBe(3_000);
  });

  it('times face building at 50, 200 and 400 walls (laptop proxy, not a phone result)', () => {
    const rows: string[] = [];
    for (const n of GRID_PLAN_SIZES) {
      const plan = gridPlan(n);
      const runs: number[] = [];
      let last = planIsometricFaces(plan, 0, null, Infinity);
      for (let i = 0; i < 5; i++) {
        const t = performance.now();
        last = planIsometricFaces(plan, i % 4, null, Infinity);
        runs.push(performance.now() - t);
      }
      runs.sort((a, b) => a - b);
      const median = runs[2]!;
      rows.push(
        `${n} walls: ${last.count} faces, over the ${PLAN_ISO_FACE_CAP} cap: ${last.count > PLAN_ISO_FACE_CAP}, median ${median.toFixed(1)} ms`,
      );
      expect(last.faces).toHaveLength(last.count);
    }
    // BF-151 timing rows (laptop proxy, not a phone result) are in records/BF-151.md.
    expect(rows.length).toBeGreaterThan(0);
  });
});
