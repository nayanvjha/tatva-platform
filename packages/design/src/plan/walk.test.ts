import type { PlanScene } from '@tatva/contracts';
import { describe, expect, it } from 'vitest';
import { distanceToPolygon, type Point, type Polygon } from '../geometry';
import { analysePlan } from './analyse';
import { applyPlanCommand } from './commands';
import { twoFloorsWithStair } from './fixtures/two-floor';
import { createBlankPlan } from './model';
import { stairGeometry } from './stairs';
import {
  blocksWalker,
  freeWalkStart,
  resolveWalkStep,
  stairAt,
  WALK_RADIUS_MM,
  walkerOverlaps,
  walkObstacles,
} from './walk';

/** One 4 m by 4 m room from (0, 0); the top wall (y = 0) carries the opening, if any. */
function room(opening?: { kind: 'door' | 'window'; width: number; sill?: number }): PlanScene {
  let p = applyPlanCommand(createBlankPlan('Walk room'), {
    type: 'add_rect_room',
    x_mm: 0,
    y_mm: 0,
    w_mm: 4_000,
    h_mm: 4_000,
    name: 'Living',
    room_type: 'living',
  });
  if (opening) {
    const top = topWall(p);
    p = applyPlanCommand(p, {
      type: 'add_opening',
      opening: {
        wall_id: top.id,
        kind: opening.kind,
        offset_mm: 2_000,
        width_mm: opening.width,
        height_mm: opening.kind === 'door' ? 2_100 : 1_200,
        sill_mm: opening.sill ?? (opening.kind === 'door' ? 0 : 900),
        swing: 'left',
        side: 1,
      },
    });
  }
  return p;
}

function topWall(p: PlanScene) {
  return p.walls.find((w) => {
    const a = p.nodes.find((n) => n.id === w.a)!;
    const b = p.nodes.find((n) => n.id === w.b)!;
    return a.y_mm === 0 && b.y_mm === 0;
  })!;
}

const obstaclesOf = (p: PlanScene) => walkObstacles(p, analysePlan(p));
const free = (obs: readonly Polygon[], q: Point) =>
  obs.every((o) => distanceToPolygon(q, o) >= WALK_RADIUS_MM - 1e-6);
const R = WALK_RADIUS_MM;

describe('walk collision (BF-101)', () => {
  it('blocks between a step and the eye height only', () => {
    expect(blocksWalker(0, 3_000)).toBe(true);
    expect(blocksWalker(0, 900)).toBe(true);
    expect(blocksWalker(0, 150)).toBe(false);
    expect(blocksWalker(2_100, 3_000)).toBe(false);
    expect(blocksWalker(900, 2_100)).toBe(true);
  });

  it('straight into a wall stops at the radius', () => {
    const p = room();
    const half = topWall(p).thickness_mm / 2;
    const obs = obstaclesOf(p);
    const end = resolveWalkStep(obs, { x: 2_000, y: 2_000 }, { x: 2_000, y: -1_000 });
    expect(end.x).toBeCloseTo(2_000, 3);
    expect(end.y).toBeGreaterThanOrEqual(half + R - 1e-6);
    expect(end.y).toBeLessThan(half + R + 2);
    expect(free(obs, end)).toBe(true);
  });

  it('diagonal into a wall slides along it', () => {
    const p = room();
    const half = topWall(p).thickness_mm / 2;
    const obs = obstaclesOf(p);
    const end = resolveWalkStep(obs, { x: 2_000, y: 2_000 }, { x: 1_000, y: -1_000 });
    expect(end.y).toBeLessThan(half + R + 2);
    expect(end.x).toBeLessThan(1_010);
    expect(end.x).toBeGreaterThan(990);
    expect(free(obs, end)).toBe(true);
  });

  it('in a corner between two walls it stops against both', () => {
    const p = room();
    const half = topWall(p).thickness_mm / 2;
    const obs = obstaclesOf(p);
    const end = resolveWalkStep(obs, { x: 2_000, y: 2_000 }, { x: -1_000, y: -1_000 });
    expect(end.x).toBeLessThan(half + R + 2);
    expect(end.y).toBeLessThan(half + R + 2);
    expect(free(obs, end)).toBe(true);
  });

  it('passes through an 800 mm door', () => {
    const obs = obstaclesOf(room({ kind: 'door', width: 800 }));
    const end = resolveWalkStep(obs, { x: 2_000, y: 1_000 }, { x: 2_000, y: -1_500 });
    expect(end.y).toBeCloseTo(-1_500, 3);
  });

  it('does not pass through a 450 mm opening', () => {
    const p = room({ kind: 'door', width: 450 });
    const obs = obstaclesOf(p);
    const end = resolveWalkStep(obs, { x: 2_000, y: 1_000 }, { x: 2_000, y: -1_500 });
    expect(end.y).toBeGreaterThan(0);
    expect(free(obs, end)).toBe(true);
  });

  it('a window wall blocks (the wall under the sill and the glass)', () => {
    const p = room({ kind: 'window', width: 1_200 });
    const obs = obstaclesOf(p);
    const half = topWall(p).thickness_mm / 2;
    const end = resolveWalkStep(obs, { x: 2_000, y: 1_000 }, { x: 2_000, y: -1_500 });
    expect(end.y).toBeGreaterThanOrEqual(half + R - 1e-6);
    expect(end.y).toBeLessThan(half + R + 2);
  });

  it('glass alone blocks (a window down to the floor)', () => {
    const p = room({ kind: 'window', width: 1_200, sill: 0 });
    const obs = obstaclesOf(p);
    const end = resolveWalkStep(obs, { x: 2_000, y: 1_000 }, { x: 2_000, y: -1_500 });
    expect(end.y).toBeGreaterThan(0);
    expect(free(obs, end)).toBe(true);
  });

  it('a column blocks', () => {
    const p = applyPlanCommand(room(), {
      type: 'add_column',
      x_mm: 2_000,
      y_mm: 1_000,
      width_mm: 300,
      depth_mm: 300,
    });
    const obs = obstaclesOf(p);
    const end = resolveWalkStep(obs, { x: 2_000, y: 3_000 }, { x: 2_000, y: 0 });
    expect(end.y).toBeGreaterThanOrEqual(1_150 + R - 1e-6);
    expect(end.y).toBeLessThan(1_150 + R + 2);
  });

  it('a plan with no walls lets the walker go anywhere', () => {
    const p = createBlankPlan('Empty');
    expect(obstaclesOf(p)).toEqual([]);
    expect(resolveWalkStep([], { x: 0, y: 0 }, { x: 5_000, y: 1 })).toEqual({ x: 5_000, y: 1 });
  });

  it('a long step never jumps a wall', () => {
    const obs = obstaclesOf(room());
    const end = resolveWalkStep(obs, { x: 2_000, y: 2_000 }, { x: 2_000, y: -20_000 });
    expect(end.y).toBeGreaterThan(0);
  });

  it('an error in the helper keeps the walker where it was', () => {
    const bad = [null] as unknown as Polygon[];
    expect(resolveWalkStep(bad, { x: 1, y: 2 }, { x: 500, y: 2 })).toEqual({ x: 1, y: 2 });
  });

  it('a start inside a wall moves to a free point from the door inwards', () => {
    const p = room({ kind: 'door', width: 1_000 });
    const obs = obstaclesOf(p);
    const inWall = { x: 1_000, y: 200 };
    expect(walkerOverlaps(obs, inWall, R)).toBe(true);
    const start = freeWalkStart(obs, inWall, { x: 2_000, y: 0 });
    expect(free(obs, start)).toBe(true);
    expect(start.y).toBeGreaterThan(0);
    // Without a door, the nearest free point on the rings.
    const ring = freeWalkStart(obs, inWall);
    expect(free(obs, ring)).toBe(true);
  });

  describe('stairs', () => {
    const doc = twoFloorsWithStair();
    const lower = doc.stairs[0]!.from_level_id;
    const upper = doc.stairs[0]!.to_level_id;
    const g = stairGeometry(doc.stairs[0]!, doc.levels);

    it('the foot of a stair going up returns the floor above, standing at its head', () => {
      // The stair goes up the sheet from (1000, 5500), 1 m wide to the walker's right.
      const s = stairAt(doc, lower, { x: 1_500, y: 5_200 });
      expect(s?.to_level_id).toBe(upper);
      expect(s?.at).toEqual(g.head);
      expect(s?.facing.y).toBeCloseTo(-1, 6);
      // The zone is reachable: walking up the room into the stair ends on it.
      const obs = walkObstacles(doc, analysePlan(doc, lower), { doc, levelId: lower });
      const end = resolveWalkStep(obs, { x: 1_500, y: 5_600 }, { x: 1_500, y: 3_000 });
      expect(stairAt(doc, lower, end)?.to_level_id).toBe(upper);
      expect(free(obs, end)).toBe(true);
    });

    it('the head of the stair on the floor above returns the floor below, at the foot', () => {
      const s = stairAt(doc, upper, { x: 1_500, y: 2_000 });
      expect(s?.to_level_id).toBe(lower);
      expect(s?.at).toEqual(g.foot);
      expect(s?.facing.y).toBeCloseTo(1, 6);
      // Arriving at the head is outside the zone, so the walker does not bounce straight back.
      expect(stairAt(doc, upper, g.head)).toBeNull();
      expect(stairAt(doc, lower, g.foot)).toBeNull();
    });

    it('the rest of the stair blocks; elsewhere is not a stair', () => {
      const obs = walkObstacles(doc, analysePlan(doc, lower), { doc, levelId: lower });
      expect(walkerOverlaps(obs, { x: 1_500, y: 3_000 }, R)).toBe(true);
      expect(stairAt(doc, lower, { x: 5_000, y: 3_000 })).toBeNull();
    });

    it('a stair whose other level is missing does not switch and blocks whole', () => {
      const broken: PlanScene = {
        ...doc,
        stairs: doc.stairs.map((s) => ({ ...s, to_level_id: 'gone' })),
      };
      expect(stairAt(broken, lower, { x: 1_500, y: 5_200 })).toBeNull();
      const obs = walkObstacles(broken, analysePlan(broken, lower), {
        doc: broken,
        levelId: lower,
      });
      expect(walkerOverlaps(obs, { x: 1_500, y: 5_200 }, R)).toBe(true);
    });
  });
});
