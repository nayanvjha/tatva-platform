import { describe, expect, it } from 'vitest';
import { analysePlan } from './analyse';
import { blank, opening, rect } from './fixtures/wet-plans';
import { applyVoidCommand } from './voids';
import { ventilationFindings } from './ventilation';

const run = (p: ReturnType<typeof blank>) => ventilationFindings(p, analysePlan(p));

describe('DS-052 ventilation (PL-VENT-01, PL-VENT-02)', () => {
  it('warns on a bathroom with no outside window or ventilator', () => {
    let p = rect(blank(), 0, 0, 4_000, 3_000, 'Bedroom', 'bedroom');
    p = rect(p, 4_000, 0, 2_000, 2_400, 'Bathroom', 'bathroom');
    const f = run(p);
    expect(f.map((x) => x.rule_id)).toEqual(['PL-VENT-01']);
    expect(f[0]).toMatchObject({ severity: 'warning', basis: 'regulation' });
    expect(f[0]!.source).toMatch(/Haryana Building Code 2017.*7\.4\(4\)\(i\)\(a\)/);
  });

  it('accepts a ventilator on an outside wall', () => {
    let p = rect(blank(), 0, 0, 2_000, 2_400, 'Bathroom', 'bathroom');
    p = opening(p, 1_000, 0, 'window', 600, 1_800, 450);
    expect(run(p)).toEqual([]);
  });

  it('does not count a window onto another room', () => {
    let p = rect(blank(), 0, 0, 4_000, 3_000, 'Bedroom', 'bedroom');
    p = rect(p, 4_000, 0, 2_000, 2_400, 'Bathroom', 'bathroom');
    p = opening(p, 4_000, 1_200, 'window', 600, 1_800, 450);
    expect(run(p).map((x) => x.rule_id)).toEqual(['PL-VENT-01']);
  });

  it('accepts a shaft beside an inside bathroom', () => {
    let p = rect(blank(), 0, 0, 4_000, 3_000, 'Bedroom', 'bedroom');
    p = rect(p, 4_000, 0, 2_000, 2_400, 'Bathroom', 'bathroom');
    p = rect(p, 0, 3_000, 6_000, 3_000, 'Living', 'living');
    p = applyVoidCommand(p, {
      type: 'add_void',
      level_id: p.levels[0]!.id,
      kind: 'shaft',
      outline: [
        { x_mm: 4_100, y_mm: 100 },
        { x_mm: 4_900, y_mm: 100 },
        { x_mm: 4_900, y_mm: 900 },
        { x_mm: 4_100, y_mm: 900 },
      ],
    });
    expect(run(p).filter((x) => x.rule_id === 'PL-VENT-01')).toEqual([]);
  });

  it('warns on an inside kitchen and not on one with an outside window', () => {
    // A kitchen in the middle of a three by three grid of rooms: no outside wall.
    let p = blank();
    for (let i = 0; i < 9; i++)
      p = rect(
        p,
        (i % 3) * 3_000,
        Math.floor(i / 3) * 3_000,
        3_000,
        3_000,
        i === 4 ? 'Kitchen' : `Room ${i}`,
        i === 4 ? 'kitchen' : 'other',
      );
    const f = run(p);
    expect(f.map((x) => x.rule_id)).toEqual(['PL-VENT-02']);
    expect(f[0]!.source).toMatch(/7\.4\(3\)\(iv\)/);
    let q = rect(blank(), 0, 0, 3_000, 3_000, 'Kitchen', 'kitchen');
    q = opening(q, 1_500, 0, 'window', 1_200, 1_050);
    expect(run(q)).toEqual([]);
  });

  it('skips rooms not closed by walls', () => {
    let p = rect(blank(), 0, 0, 2_000, 2_400, 'Bathroom', 'bathroom');
    p = { ...p, walls: p.walls.slice(1) };
    expect(run(p)).toEqual([]);
  });
});
