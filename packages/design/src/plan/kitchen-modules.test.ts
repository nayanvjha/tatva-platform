import { describe, expect, it } from 'vitest';
import { analysePlan } from './analyse';
import { blank, opening, rect } from './fixtures/wet-plans';
import { KITCHEN_FIGURES } from './india';
import { kitchenLayoutCandidates } from './kitchen';
import { pointInPolygon } from '../geometry';
import {
  KITCHEN_MODULE_FIGURES,
  kitchenModuleFootprints,
  kitchenModuleGrid,
  kitchenWallModules,
} from './kitchen-modules';

const candidates = (w: number, h: number) => {
  const p = rect(blank(), 0, 0, w, h, 'Kitchen', 'kitchen');
  return kitchenLayoutCandidates(p, analysePlan(p), p.rooms[0]!.id).candidates;
};

describe('IE-M1g kitchen module grid', () => {
  const sizes: [number, number][] = [
    [4_800, 4_800],
    [3_000, 2_600],
    [1_900, 2_200],
    [3_600, 2_400],
  ];

  it('every fitting candidate: modules add up to each run exactly, none overlap, nothing stretched', () => {
    let checked = 0;
    for (const [w, h] of sizes)
      for (const c of candidates(w, h).filter((x) => x.fits)) {
        const g = kitchenModuleGrid(c);
        if (g.reason) continue;
        checked += 1;
        g.runs.forEach((r, i) => {
          expect(r.modules_mm, `${w}x${h} ${c.kind} run ${i}`).toBe(r.length_mm);
          const mine = g.modules.filter((m) => m.run === i).sort((a, b) => a.start_mm - b.start_mm);
          for (let k = 1; k < mine.length; k++)
            expect(mine[k]!.start_mm).toBe(mine[k - 1]!.start_mm + mine[k - 1]!.width_mm);
        });
        const allowed = new Set<number>([
          ...KITCHEN_MODULE_FIGURES.base_widths_mm.value,
          KITCHEN_FIGURES.sink_width_mm.value,
          KITCHEN_FIGURES.hob_width_mm.value,
          KITCHEN_FIGURES.fridge_width_mm.value,
          KITCHEN_FIGURES.counter_depth_mm.value,
        ]);
        for (const m of g.modules)
          if (m.kind !== 'filler')
            expect(allowed.has(m.width_mm), `${m.kind} ${m.width_mm}`).toBe(true);
          else expect(m.width_mm).toBeLessThan(KITCHEN_MODULE_FIGURES.base_widths_mm.value.at(-1)!);
      }
    expect(checked).toBeGreaterThan(5);
  });

  it('places the sink, the hob and the fridge once each, at the work points', () => {
    for (const c of candidates(4_800, 4_800).filter((x) => x.fits)) {
      const g = kitchenModuleGrid(c);
      if (g.reason) continue;
      const kinds = g.modules.map((m) => m.kind);
      for (const k of ['sink_base', 'hob_base', 'fridge_tall'] as const)
        expect(
          kinds.filter((x) => x === k),
          `${c.kind} ${k}`,
        ).toHaveLength(1);
    }
  });

  it('puts one blind corner where two runs meet (L-shaped: one, U-shaped: two)', () => {
    const all = candidates(4_800, 4_800);
    const corners = (kind: string) =>
      kitchenModuleGrid(all.find((c) => c.kind === kind)!).modules.filter(
        (m) => m.kind === 'corner_blind',
      ).length;
    expect(corners('l_shape')).toBe(1);
    expect(corners('u_shape')).toBe(2);
    expect(corners('single_wall')).toBe(0);
  });

  it('slides a work module off a corner instead of refusing, and records how far', () => {
    const l = candidates(3_000, 2_600).find((c) => c.kind === 'l_shape')!;
    const g = kitchenModuleGrid(l);
    expect(g.reason).toBeNull();
    expect(g.moved.length).toBeGreaterThan(0);
    for (const m of g.moved) expect(m.moved_mm).toBeGreaterThan(0);
    expect(g.runs.every((r) => r.modules_mm === r.length_mm)).toBe(true);
  });

  it('a counter too short for its work modules gives the fridge to another counter, or refuses with a reason', () => {
    const l = candidates(1_900, 2_200).find((c) => c.kind === 'l_shape')!;
    const g = kitchenModuleGrid(l);
    if (g.reason) {
      expect(g.reason).toMatch(/does not fit on its counter|do not both fit on one counter/);
      expect(g.modules).toEqual([]);
      return;
    }
    expect(g.relocated.length).toBeGreaterThan(0);
    expect(g.relocated[0]!.from_run).not.toBe(g.relocated[0]!.to_run);
    expect(g.runs.every((r) => r.modules_mm === r.length_mm)).toBe(true);
    expect(g.modules.filter((m) => m.kind === 'fridge_tall')).toHaveLength(1);
  });

  it('is deterministic and refuses a candidate that does not fit', () => {
    const c = candidates(3_000, 2_600).find((x) => x.fits)!;
    expect(kitchenModuleGrid(c)).toEqual(kitchenModuleGrid(c));
    const no = candidates(1_900, 2_200).find((x) => !x.fits)!;
    expect(kitchenModuleGrid(no).reason).toMatch(/does not fit/);
  });
});

describe('IE-M1g wall cabinets', () => {
  const withWindow = (w: number, h: number, wx: number) => {
    let p = rect(blank(), 0, 0, w, h, 'Kitchen', 'kitchen');
    // A window high enough to keep the counter under it, on the top wall (y = 0).
    p = opening(p, wx, 0, 'window', 1_200, 1_050);
    const an = analysePlan(p);
    return { an, all: kitchenLayoutCandidates(p, an, p.rooms[0]!.id).candidates };
  };

  it('fills every wall run exactly, leaves the window clear, puts the chimney over the hob', () => {
    const { an, all } = withWindow(4_800, 4_800, 1_200);
    let windows = 0;
    for (const c of all.filter((x) => x.fits)) {
      const base = kitchenModuleGrid(c);
      if (base.reason) continue;
      const wall = kitchenWallModules(c, base, an);
      expect(wall.reason).toBeNull();
      for (const r of wall.runs) expect(r.modules_mm, `${c.kind} run ${r.run}`).toBe(r.length_mm);
      for (const m of wall.modules.filter((x) => x.kind === 'wall_unit'))
        for (const g of wall.modules.filter((x) => x.kind === 'window_gap' && x.run === m.run))
          expect(
            m.start_mm + m.width_mm <= g.start_mm || m.start_mm >= g.start_mm + g.width_mm,
            `${c.kind}: a wall unit over the window`,
          ).toBe(true);
      windows += wall.modules.filter((x) => x.kind === 'window_gap').length;
      const hob = base.modules.find((m) => m.kind === 'hob_base')!;
      const chimney = wall.modules.find((m) => m.kind === 'chimney');
      if (chimney)
        expect([chimney.run, chimney.start_mm, chimney.width_mm]).toEqual([
          hob.run,
          hob.start_mm,
          hob.width_mm,
        ]);
      // An island run gets no wall cabinets.
      for (const r of wall.runs) expect(c.runs[r.run]!.wall_id).not.toBeNull();
    }
    expect(windows).toBeGreaterThan(0);
  });

  it('refuses when the base grid was refused', () => {
    const { an, all } = withWindow(1_900, 2_200, 900);
    const l = all.find((c) => c.kind === 'l_shape')!;
    const base = kitchenModuleGrid(l);
    if (!base.reason) return;
    expect(kitchenWallModules(l, base, an).reason).toBe(base.reason);
  });
});

describe('IE-M1g module footprints', () => {
  it('one footprint per base module, each inside its counter run', () => {
    for (const c of candidates(4_800, 4_800).filter((x) => x.fits)) {
      const g = kitchenModuleGrid(c);
      const f = kitchenModuleFootprints(c, g);
      expect(f).toHaveLength(g.modules.length);
      for (const m of f) {
        const cx = m.poly.reduce((s, p) => s + p.x, 0) / 4;
        const cy = m.poly.reduce((s, p) => s + p.y, 0) / 4;
        expect(pointInPolygon({ x: cx, y: cy }, c.runs[m.run]!.poly), `${c.kind} ${m.kind}`).toBe(
          true,
        );
      }
    }
  });
});
