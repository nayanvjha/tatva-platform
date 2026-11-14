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

  it('accepts a 600 by 500 ventilator on an outside wall (BF-045)', () => {
    let p = rect(blank(), 0, 0, 2_000, 2_400, 'Bathroom', 'bathroom');
    p = opening(p, 1_000, 0, 'window', 600, 1_800, 500);
    expect(run(p)).toEqual([]);
  });

  it('warns on a 600 by 450 ventilator with both areas and the HBC 7.4(1) source (BF-045)', () => {
    let p = rect(blank(), 0, 0, 2_000, 2_400, 'Bathroom', 'bathroom');
    p = opening(p, 1_000, 0, 'window', 600, 1_800, 450);
    const f = run(p);
    expect(f.map((x) => x.rule_id)).toEqual(['PL-VENT-01']);
    expect(f[0]).toMatchObject({ severity: 'warning', basis: 'regulation' });
    expect(f[0]!.message).toContain('about 0.27 m²');
    expect(f[0]!.message).toContain('0.3 m², at least 0.3 m wide');
    expect(f[0]!.message).toContain('combined bath and WC');
    expect(f[0]!.message).not.toMatch(/approved|compliant/i);
    expect(f[0]!.source).toMatch(/Haryana Building Code 2017.*7\.4\(1\)/);
  });

  it('accepts two small openings adding up to 0.3 m2 with one at least 300 mm wide', () => {
    let p = rect(blank(), 0, 0, 2_000, 2_400, 'Bathroom', 'bathroom');
    p = opening(p, 500, 0, 'window', 400, 1_800, 500); // 0.20 m2
    p = opening(p, 1_500, 0, 'window', 300, 1_800, 350); // 0.105 m2
    expect(run(p)).toEqual([]);
  });

  it('warns on a 250 mm wide slot of 0.3 m2 (width)', () => {
    // The plan schema keeps drawn openings at 300 mm or wider, so the slot is set directly.
    let p = rect(blank(), 0, 0, 2_000, 2_400, 'Bathroom', 'bathroom');
    p = opening(p, 1_000, 0, 'window', 600, 1_000, 500);
    const slot = {
      ...p,
      openings: p.openings.map((o) => ({ ...o, width_mm: 250, height_mm: 1_200 })),
    };
    const f = run(slot);
    expect(f.map((x) => x.rule_id)).toEqual(['PL-VENT-01']);
    expect(f[0]!.message).toContain('about 0.3 m²');
    expect(f[0]!.message).toContain('The widest is about 0.25 m wide.');
  });

  it('ignores a window with zero height in the sum and does not throw', () => {
    let p = rect(blank(), 0, 0, 2_000, 2_400, 'Bathroom', 'bathroom');
    p = opening(p, 1_000, 0, 'window', 600, 1_800, 500);
    const zero = {
      ...p,
      openings: p.openings.map((o) => ({ ...o, height_mm: 0 })),
    };
    const f = run(zero);
    expect(f.map((x) => x.rule_id)).toEqual(['PL-VENT-01']);
    expect(f[0]!.source).toMatch(/7\.4\(4\)\(i\)\(a\)/);
  });

  it('does not count a window onto another room', () => {
    let p = rect(blank(), 0, 0, 4_000, 3_000, 'Bedroom', 'bedroom');
    p = rect(p, 4_000, 0, 2_000, 2_400, 'Bathroom', 'bathroom');
    p = opening(p, 4_000, 1_200, 'window', 600, 1_800, 500);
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
