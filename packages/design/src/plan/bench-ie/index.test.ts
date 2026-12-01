import { describe, expect, it } from 'vitest';
import {
  BENCH_IE_HOME,
  BENCH_IE_ROOMS,
  buildBenchPlan,
  runBenchIe,
  runBenchRoom,
  sweepInsideRoom,
} from './index';

describe('IE-M1 bench-ie-v0', () => {
  it('has the ten room classes of the brief', () => {
    expect(BENCH_IE_ROOMS).toHaveLength(10);
    expect(new Set(BENCH_IE_ROOMS.map((r) => r.id)).size).toBe(10);
  });

  it('builds every plan with its rooms and doors', () => {
    for (const spec of BENCH_IE_ROOMS) {
      const plan = buildBenchPlan(spec);
      expect(plan.rooms.length, spec.id).toBe(spec.rooms.length);
      const doors = plan.openings.filter((o) => o.kind === 'door').length;
      expect(doors, spec.id).toBe(
        (spec.doors_between?.length ?? 0) + (spec.outside_doors?.length ?? 0),
      );
    }
  });

  it('is deterministic: the same fixtures give the same report', () => {
    expect(JSON.stringify(runBenchIe())).toBe(JSON.stringify(runBenchIe()));
  });

  it('opens every outside door into its own room', () => {
    for (const spec of BENCH_IE_ROOMS) {
      const plan = buildBenchPlan(spec);
      (spec.outside_doors ?? []).forEach((d, i) => {
        const roomId = plan.rooms.find((r) => r.name === d.room)!.id;
        expect(sweepInsideRoom(plan, `door_out_${i + 1}`, roomId), `${spec.id} ${d.room}`).toBe(
          true,
        );
      });
    }
  });

  it('meets every expectation that arithmetic settles', () => {
    for (const spec of BENCH_IE_ROOMS.filter((s) => s.expect_product_fits !== undefined)) {
      const r = runBenchRoom(spec);
      expect(r.product.fits, spec.id).toBe(spec.expect_product_fits);
      expect(r.product.message?.length ?? 0, spec.id).toBeGreaterThan(10);
    }
  });

  it('gives a reason for every piece it could not place', () => {
    for (const spec of BENCH_IE_ROOMS) {
      const r = runBenchRoom(spec);
      for (const f of r.furnish)
        for (const u of f.unplaced)
          expect(u.reason.length, `${spec.id} ${u.key}`).toBeGreaterThan(10);
    }
  });

  it('IE-M1c: preferring clearance never places fewer pieces and never adds overlaps', () => {
    const base = runBenchIe();
    const arm = runBenchIe(BENCH_IE_ROOMS, { preferClearance: true });
    expect(arm.summary.pieces_placed).toBeGreaterThanOrEqual(base.summary.pieces_placed);
    for (const k of Object.keys(arm.summary.findings_after_furnish_total))
      expect(k.startsWith('PL-FURN-04'), k).toBe(true);
    const warn = (r: typeof base) =>
      r.summary.findings_after_furnish_total['PL-FURN-04 warning'] ?? 0;
    expect(warn(arm)).toBeLessThanOrEqual(warn(base));
  });

  it('IE-M1d/e: free-standing tables and the bathroom set never lose a piece or add hard findings', () => {
    const c = runBenchIe(BENCH_IE_ROOMS, { preferClearance: true });
    const full = runBenchIe(BENCH_IE_ROOMS, {
      preferClearance: true,
      freeStanding: true,
      sanitary: true,
    });
    expect(full.summary.pieces_placed).toBeGreaterThanOrEqual(c.summary.pieces_placed);
    for (const k of Object.keys(full.summary.findings_after_furnish_total))
      expect(k.startsWith('PL-FURN-04'), k).toBe(true);
    const warn = (r: typeof c) => r.summary.findings_after_furnish_total['PL-FURN-04 warning'] ?? 0;
    expect(warn(full)).toBeLessThanOrEqual(warn(c));
    expect(full.summary.rooms_without_a_set).toEqual([]);
  });

  it('Q-IE-05: the D-RM-05 home is a generated 30 x 40 ft 2BHK, run in all three arms', () => {
    const plan = buildBenchPlan(BENCH_IE_HOME);
    expect(buildBenchPlan(BENCH_IE_HOME)).toEqual(plan);
    const types = plan.rooms.map((r) => r.type);
    expect(types.filter((t) => t === 'bedroom' || t === 'master_bedroom')).toHaveLength(2);
    expect(types).toContain('living');
    expect(types).toContain('kitchen');
    const arms = [
      runBenchIe([BENCH_IE_HOME]),
      runBenchIe([BENCH_IE_HOME], { preferClearance: true }),
      runBenchIe([BENCH_IE_HOME], { preferClearance: true, freeStanding: true, sanitary: true }),
    ];
    for (const r of arms) {
      expect(r.summary.pieces_placed).toBeGreaterThan(0);
      for (const f of r.rooms[0]!.furnish)
        for (const u of f.unplaced) expect(u.reason.length).toBeGreaterThan(10);
    }
    expect(arms[2]!.summary.pieces_placed).toBeGreaterThanOrEqual(arms[1]!.summary.pieces_placed);
    for (const k of Object.keys(arms[2]!.summary.findings_after_furnish_total))
      expect(k.startsWith('PL-FURN-04'), k).toBe(true);
    expect(arms[2]!.summary.rooms_without_a_set.filter((x) => /bathroom/i.test(x))).toEqual([]);
  });

  it('IE-M1g: every fitting kitchen layout gets an exact module grid or a stated reason', () => {
    const r = runBenchIe();
    expect(r.summary.kitchen_layouts_fitting).toBeGreaterThan(0);
    for (const room of r.rooms)
      for (const k of room.kitchens)
        for (const l of k.layouts)
          expect(l.exact || (l.reason ?? '').length > 10, `${room.id} ${l.kind}`).toBe(true);
    expect(r.summary.kitchen_grids_exact + r.summary.kitchen_grids_refused.length).toBe(
      r.summary.kitchen_layouts_fitting,
    );
  });

  it('writes the reports when asked (IE_BENCH_OUT)', async () => {
    const out = process.env.IE_BENCH_OUT;
    if (!out) return;
    const { writeFileSync } = await import('node:fs');
    writeFileSync(out, JSON.stringify(runBenchIe(), null, 2));
    writeFileSync(
      out.replace(/\.json$/, '-prefer-clearance.json'),
      JSON.stringify(runBenchIe(BENCH_IE_ROOMS, { preferClearance: true }), null, 2),
    );
    const arms = [
      ['default', {}],
      ['prefer-clearance', { preferClearance: true }],
      ['full-engine', { preferClearance: true, freeStanding: true, sanitary: true }],
    ] as const;
    writeFileSync(
      out.replace(/\.json$/, '-drm05-home.json'),
      JSON.stringify(
        Object.fromEntries(arms.map(([k, a]) => [k, runBenchIe([BENCH_IE_HOME], a)])),
        null,
        2,
      ),
    );
    writeFileSync(
      out.replace(/\.json$/, '-full-engine.json'),
      JSON.stringify(
        runBenchIe(BENCH_IE_ROOMS, { preferClearance: true, freeStanding: true, sanitary: true }),
        null,
        2,
      ),
    );
  });
});
