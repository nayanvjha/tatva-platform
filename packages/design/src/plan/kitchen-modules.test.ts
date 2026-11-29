import { describe, expect, it } from 'vitest';
import { analysePlan } from './analyse';
import { blank, rect } from './fixtures/wet-plans';
import { KITCHEN_FIGURES } from './india';
import { kitchenLayoutCandidates } from './kitchen';
import { KITCHEN_MODULE_FIGURES, kitchenModuleGrid } from './kitchen-modules';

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

  it('a counter too short for its modules is refused with a plain reason', () => {
    const l = candidates(1_900, 2_200).find((c) => c.kind === 'l_shape')!;
    const g = kitchenModuleGrid(l);
    expect(g.reason).toMatch(/does not fit on its counter|do not both fit on one counter/);
    expect(g.modules).toEqual([]);
  });

  it('is deterministic and refuses a candidate that does not fit', () => {
    const c = candidates(3_000, 2_600).find((x) => x.fits)!;
    expect(kitchenModuleGrid(c)).toEqual(kitchenModuleGrid(c));
    const no = candidates(1_900, 2_200).find((x) => !x.fits)!;
    expect(kitchenModuleGrid(no).reason).toMatch(/does not fit/);
  });
});
