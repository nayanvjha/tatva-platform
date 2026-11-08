import { analysePlan, buildPlanSpatialIndex, gridPlan, provenance } from '@tatva/design';
import type { PlanScene } from '@tatva/contracts';
import { describe, expect, it, vi } from 'vitest';
import { bruteLookups, lookupsFor, snapPoint, wallAt } from './hit';

function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

/** The 50-wall grid plan plus seeded free walls at any angle. */
function randomPlan(seed: number): PlanScene {
  const r = rng(seed);
  const base = gridPlan(seed % 3 === 0 ? 200 : 50);
  const plan: PlanScene = { ...base, nodes: [...base.nodes], walls: [...base.walls] };
  for (let i = 0; i < 15; i++) {
    const a = {
      id: `ra${i}`,
      level_id: base.levels[0]!.id,
      x_mm: Math.round(r() * 40_000),
      y_mm: Math.round(r() * 30_000),
    };
    const ang = r() * Math.PI * 2;
    const L = 300 + r() * 6_000;
    const b = {
      id: `rb${i}`,
      level_id: base.levels[0]!.id,
      x_mm: Math.round(a.x_mm + Math.cos(ang) * L),
      y_mm: Math.round(a.y_mm + Math.sin(ang) * L),
    };
    plan.nodes.push(a, b);
    plan.walls.push({
      id: `rw${i}`,
      a: a.id,
      b: b.id,
      thickness_mm: 60 + Math.round(r() * 300),
      kind: 'interior',
      length: provenance('user', L),
    });
  }
  return plan;
}

describe('canvas snapping and wall look-up with the index (DS-027)', () => {
  it('gives exactly the full-scan answers on 200 random plans', { timeout: 30_000 }, () => {
    for (let seed = 1; seed <= 200; seed++) {
      const plan = randomPlan(seed);
      const an = analysePlan(plan);
      const idx = lookupsFor(buildPlanSpatialIndex(plan.nodes, an), plan.nodes, an);
      const brute = bruteLookups(plan.nodes, an);
      const r = rng(seed * 31);
      for (let k = 0; k < 30; k++) {
        const n = plan.nodes[Math.floor(r() * plan.nodes.length)]!;
        const p =
          k % 2 === 0
            ? { x: n.x_mm + (r() - 0.5) * 800, y: n.y_mm + (r() - 0.5) * 800 }
            : { x: r() * 45_000 - 2_000, y: r() * 35_000 - 2_000 };
        const mmPerPx = 2 + r() * 60;
        const from = k % 3 === 0 ? null : { x: n.x_mm, y: n.y_mm };
        const opts = { snapOn: k % 7 !== 0, tol: 12 * mmPerPx, gridMm: k % 2 ? 100 : 50 };
        expect(snapPoint(idx, p, from, k % 11 === 0, opts)).toEqual(
          snapPoint(brute, p, from, k % 11 === 0, opts),
        );
        expect(wallAt(idx, p, 8 * mmPerPx)).toEqual(wallAt(brute, p, 8 * mmPerPx));
      }
    }
  });

  it('falls back to a full scan when the index is out of date, and says so once', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const plan = gridPlan(50);
    const old = analysePlan(plan);
    const stale = buildPlanSpatialIndex(plan.nodes, old);
    const fresh = analysePlan(plan);
    const look = lookupsFor(stale, plan.nodes, fresh);
    expect(look).not.toBe(stale);
    expect([...look.wallsNear({ x: 0, y: 0 }, 1)]).toHaveLength(fresh.walls.size);
    const p = { x: 3_040, y: 2_980 };
    const opts = { snapOn: true, tol: 200, gridMm: 100 };
    expect(snapPoint(look, p, null, false, opts)).toEqual(
      snapPoint(bruteLookups(plan.nodes, fresh), p, null, false, opts),
    );
    lookupsFor(stale, plan.nodes, fresh);
    expect(warn).toHaveBeenCalledTimes(1);
    warn.mockRestore();
  });
});
