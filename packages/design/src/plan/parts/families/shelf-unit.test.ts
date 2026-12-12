import { describe, expect, it } from 'vitest';
import { GeometryJobInput, type PartSpecParams } from '@tatva/contracts';
import { canonicalJson } from '../../generate-v2/rng';
import { drivesProblems } from '../__fixtures__/drives-probe';
import { overlappingParts } from '../__fixtures__/part-overlap';
import { buildPartSpec, PART_FAMILIES } from '../commands';
import { compilePart } from '../compile';
import { PartSpecError } from '../errors';
import { containmentFindings } from '../hierarchy';
import { nameMap } from '../name-map';
import { specHash } from '../spec-hash';
import { SHELF_CLEAR_MIN_MM, SHELF_UNIT_RANGES, shelfUnitFamily } from './shelf-unit';

// AHS-P04.4 `shelf_unit@1`: acceptance 1, 2 and 4, the pitch rules, drives and the golden.

const rule = (params: PartSpecParams): string => {
  try {
    buildPartSpec('shelf_unit', params);
  } catch (e) {
    expect(e).toBeInstanceOf(PartSpecError);
    return (e as PartSpecError).rule;
  }
  return 'ok';
};
const compiles = (params: PartSpecParams) => {
  const r = compilePart({ kind: 'family', family: 'shelf_unit', params }, 'manifold');
  expect(r.findings.filter((f) => f.severity === 'error')).toEqual([]);
  // Both back ends compile it, and no two part boxes share volume.
  const ts = compilePart({ kind: 'family', family: 'shelf_unit', params }, 'ts-box');
  expect(GeometryJobInput.safeParse(ts.job).success).toBe(true);
  expect(overlappingParts(buildPartSpec('shelf_unit', params).spec)).toEqual([]);
  return r.job!;
};
const shelves = (params: PartSpecParams) =>
  buildPartSpec('shelf_unit', params).spec.parts.filter((p) => /^shelf_\d+$/.test(p.id));

describe('shelf_unit@1', () => {
  it('is registered, with its counts kept out of the length keys', () => {
    expect(PART_FAMILIES.get('shelf_unit')?.version).toBe(shelfUnitFamily.version); // AHS-P05.6: wrapped by withPartOps
    expect(shelfUnitFamily.counts).toEqual(['shelves']);
  });

  it('labels every range and default an estimate', () => {
    for (const [k, r] of Object.entries(SHELF_UNIT_RANGES)) expect(r.basis, k).toBe('estimate');
  });

  it('the default spec is valid, compiles through both back ends and derives 5 shelves', () => {
    const { spec } = buildPartSpec('shelf_unit', {});
    expect(spec.envelope).toEqual([900, 300, 1800]);
    expect(shelves({}).map((p) => p.id)).toEqual([
      'shelf_1',
      'shelf_2',
      'shelf_3',
      'shelf_4',
      'shelf_5',
    ]);
    compiles({});
    const ts = compilePart({ kind: 'family', family: 'shelf_unit', params: {} }, 'ts-box');
    expect(GeometryJobInput.safeParse(ts.job).success).toBe(true);
  });

  it('every boundary value passes PS-01 to PS-08; one past each is refused PS-03', () => {
    for (const [k, r] of Object.entries(SHELF_UNIT_RANGES)) {
      if (k === 'drawers') continue;
      for (const v of [r.min, r.max]) {
        expect(rule({ [k]: v }), `${k} ${v}`).toBe('ok');
        compiles({ [k]: v });
      }
      expect(rule({ [k]: r.min - 1 }), `${k} below`).toBe('PS-03');
      expect(rule({ [k]: r.max + 1 }), `${k} above`).toBe('PS-03');
    }
    expect(rule({ drawers: 1 })).toBe('PS-01');
    expect(rule({ overall_width: 900.5 })).toBe('PS-01');
    expect(rule({ overall_width: '900' })).toBe('PS-01');
  });

  it('12 shelves at a 200 mm pitch fit 2,400 mm; 13 is refused PS-03', () => {
    const at = { overall_height: 2400, shelf_pitch: 200 };
    expect(shelves({ ...at, shelves: 12 })).toHaveLength(12);
    compiles({ ...at, shelves: 12 });
    expect(rule({ ...at, shelves: 13 })).toBe('PS-03');
  });

  it('shelves that leave too little room, or a typed pitch the count cannot meet, are refused G-12', () => {
    expect(rule({ overall_height: 800, shelves: 12 })).toBe('G-12');
    expect(rule({ overall_height: 2400, shelves: 2, shelf_pitch: 200 })).toBe('G-12');
    // Without a typed pitch the count stands on its own.
    expect(rule({ overall_height: 2400, shelves: 2 })).toBe('ok');
  });

  it('spaces shelves evenly within 1 mm and keeps every gap at or over the minimum', () => {
    for (const n of [1, 3, 7, 12]) {
      const s = shelves({ overall_height: 2400, shelves: n });
      const zs = [18, ...s.map((p) => p.frame.at[2]), 2400 - 18];
      const gaps = zs.slice(1).map((z, i) => z - zs[i]! - (i === 0 ? 0 : 18));
      expect(Math.max(...gaps) - Math.min(...gaps)).toBeLessThanOrEqual(1);
      expect(Math.min(...gaps)).toBeGreaterThanOrEqual(SHELF_CLEAR_MIN_MM);
    }
  });

  it('a 900 mm piece gets the span review warning, never an error and never "safe"', () => {
    const { warnings } = buildPartSpec('shelf_unit', { overall_width: 900 });
    const span = warnings.filter((w) => w.message.includes('shelf_span_review_mm'));
    expect(span).toHaveLength(1);
    expect(span[0]!.severity).toBe('warning');
    expect(span[0]!.rule).toBe('PS-03');
    expect(span[0]!.message).toMatch(/Tatva assumption/);
    expect(span[0]!.message).toMatch(/professional review/);
    expect(span[0]!.message).not.toMatch(/safe/i);
    // 750 mm clear exactly (786 less two 18 mm sides) is not over the figure.
    expect(buildPartSpec('shelf_unit', { overall_width: 786 }).warnings).toEqual([]);
  });

  it('a shelf outside the carcass is a PS-14 error', () => {
    const { spec } = buildPartSpec('shelf_unit', {});
    const moved = {
      ...spec,
      parts: spec.parts.map((p) =>
        p.id === 'shelf_1' ? { ...p, frame: { ...p.frame, at: [p.frame.at[0], 0, 2000] } } : p,
      ),
    } as typeof spec;
    const f = containmentFindings(moved, shelfUnitFamily);
    expect(f.map((x) => [x.rule, x.severity, x.part_id])).toEqual([['PS-14', 'error', 'shelf_1']]);
    expect(containmentFindings(spec, shelfUnitFamily)).toEqual([]);
  });

  it('gives identical canonical JSON and hash on repeated generation', async () => {
    const p = { overall_width: 1200, overall_height: 2100, shelves: 6 };
    const a = buildPartSpec('shelf_unit', p).spec;
    const b = buildPartSpec('shelf_unit', p).spec;
    expect(canonicalJson(a)).toBe(canonicalJson(b));
    expect(await specHash(a)).toBe(await specHash(b));
  });

  it('declares drives that match the generator both ways', () => {
    expect(
      drivesProblems(
        shelfUnitFamily,
        { shelves: 5 },
        {
          overall_width: [10, 37],
          overall_depth: [10, 37],
          overall_height: [10, 37],
          board_thickness: [1, 4, 7, -3, -6],
          shelf_pitch: [10, 40],
          shelves: [1, -2],
        },
      ),
    ).toEqual([]);
  });

  it('golden: 900 x 300 x 1800 compiles to the frozen solid-ops program, 100 times the same', async () => {
    const j = compiles({});
    const prog = JSON.parse(j.program) as { parts: { name: string }[] };
    expect(prog.parts.map((p) => p.name).sort()).toEqual(
      Object.values(nameMap(Object.keys(j.expected))).sort(),
    );
    for (let i = 0; i < 99; i++) expect(compiles({}).program).toBe(j.program);
    await expect(j.program).toMatchFileSnapshot(
      '../__golden__/shelf_unit_900x300x1800.solid-ops.json',
    );
  });

  it('generates in well under a millisecond median (loose CI bound 25 ms)', () => {
    const times: number[] = [];
    for (let i = 0; i < 51; i++) {
      const t0 = performance.now();
      buildPartSpec('shelf_unit', { overall_height: 2400, shelves: 12, shelf_pitch: 200 });
      times.push(performance.now() - t0);
    }
    times.sort((a, b) => a - b);
    expect(times[25]!).toBeLessThan(25);
  });
});
