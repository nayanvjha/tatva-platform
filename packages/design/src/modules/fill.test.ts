import { describe, expect, it } from 'vitest';
import type { PlanCabinetRun } from '@tatva/contracts';
import { fillModules, fillRun, fillSpan, smallestModule } from './fill';
import { CABINET_FIGURES, widthAllowed } from './library';

const F = CABINET_FIGURES;

/** A small seeded generator so the property test is the same on every machine. */
function rng(seed: number) {
  let x = seed;
  return () => {
    x = (x * 1_103_515_245 + 12_345) % 2_147_483_648;
    return x / 2_147_483_648;
  };
}

function expectValid(modules: { kind: string; width_mm: number }[], length: number) {
  expect(modules.reduce((s, m) => s + m.width_mm, 0)).toBe(length);
  for (const m of modules)
    expect(widthAllowed(m.kind as never, m.width_mm), `${m.kind} ${m.width_mm}`).toBe(true);
}

describe('W3.03 run filler', () => {
  it('property: an empty run of 450 mm or more always closes with library widths and fillers in limits', () => {
    const r = rng(7);
    for (let i = 0; i < 500; i++) {
      const length = 450 + Math.floor(r() * 11_550);
      for (const tier of ['base', 'wall'] as const) {
        const out = fillModules('r1', tier, length, []);
        expect(out.closed, `${tier} ${length}`).toBe(true);
        expectValid(out.modules, length);
        const fillers = out.modules.filter((m) => m.kind === 'filler');
        expect(fillers.length).toBeLessThanOrEqual(F.fillers_per_span_max.value);
        for (const f of fillers) {
          expect(f.width_mm).toBeGreaterThanOrEqual(F.filler_min_mm.value);
          expect(f.width_mm).toBeLessThanOrEqual(F.filler_max_mm.value);
        }
      }
    }
  });

  it('property: a run with a sink and a hob closes when 450 mm or more is left free', () => {
    const r = rng(11);
    for (let i = 0; i < 300; i++) {
      const length = 1_650 + Math.floor(r() * 6_000);
      const sinkAt = Math.floor(r() * (length - 1_200));
      const hobAt = sinkAt + 600 + Math.floor(r() * (length - sinkAt - 1_200));
      const out = fillModules('r1', 'base', length, [
        { kind: 'sink_base', start_mm: sinkAt, width_mm: 600 },
        { kind: 'hob_base', start_mm: hobAt, width_mm: 600 },
      ]);
      expect(out.closed, `${length} sink ${sinkAt} hob ${hobAt}`).toBe(true);
      expectValid(out.modules, length);
      expect(out.modules.filter((m) => m.kind === 'sink_base')).toHaveLength(1);
      expect(out.modules.filter((m) => m.kind === 'hob_base')).toHaveLength(1);
    }
  });

  it('AC-02: a run shorter than the smallest module is too short and gets no modules', () => {
    const out = fillModules('r1', 'base', smallestModule('base') - 1, []);
    expect(out.reason).toBe('too_short');
    expect(out.modules).toEqual([]);
    expect(out.closed).toBe(false);
  });

  it('closes a run with one filler at its end, or two when a span needs them', () => {
    expect(fillSpan('base', 2_430)).toEqual({ widths: [900, 900, 600], fillers: [30] });
    // 10 mm over a 50 mm step is under the filler minimum: 60 mm of filler instead.
    expect(fillSpan('base', 1_210)).toEqual({ widths: [750, 400], fillers: [60] });
  });

  it('keeps fixed modules and module ids when a stored run is refilled', () => {
    const run: PlanCabinetRun = {
      id: 'k-b1',
      level_id: 'l1',
      wall_id: 'w1',
      side: 'left',
      tier: 'base',
      start_mm: 0,
      length_mm: 3_000,
      modules: [
        { id: 'k-b1-m1', kind: 'base', width_mm: 900 },
        { id: 'sink', kind: 'sink_base', width_mm: 900 },
        { id: 'k-b1-m3', kind: 'base', width_mm: 300 },
      ],
      carcass: 'bwp_ply',
      board_mm: 18,
      shutter_finish: null,
      hardware: 'standard',
    };
    const out = fillRun(run);
    expect(out.closed).toBe(true);
    expectValid(out.run.modules, 3_000);
    const sink = out.run.modules.findIndex((m) => m.id === 'sink');
    expect(out.run.modules.slice(0, sink).reduce((s, m) => s + m.width_mm, 0)).toBe(900);
    expect(new Set(out.run.modules.map((m) => m.id)).size).toBe(out.run.modules.length);
  });
});
