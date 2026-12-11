import { describe, expect, it } from 'vitest';
import { canonicalJson } from '../../generate-v2/rng';
import { IR_NEGATIVE_TABLE } from '../__fixtures__/ir-negative';
import { planWithTable } from '../__fixtures__/plan-with-table';
import { applyPartCommand, buildPartSpec } from '../commands';
import { compilePart } from '../compile';
import { PartSpecError } from '../errors';
import { specHash } from '../spec-hash';
import { TABLE_PARAMS, tableFamily } from './table';

// AHS-P04.1 `table@1`: acceptance 1 to 3, 5 and 6 (the generator itself is AHS-P02.5's).

const FIXTURE = { overall_width: 1200, overall_depth: 600, table_height: 750 };

describe('table@1 (AHS-P04.1)', () => {
  it('the 1200 x 600 x 750 fixture gives 5 parts and an exact envelope, and compiles', () => {
    const { spec, warnings } = buildPartSpec('table', FIXTURE);
    expect(spec.parts.map((p) => p.id)).toEqual(['top', 'leg_bl', 'leg_br', 'leg_fl', 'leg_fr']);
    expect(spec.envelope).toEqual([1200, 600, 750]);
    expect(warnings).toEqual([]);
    const r = compilePart({ kind: 'family', family: 'table', params: FIXTURE }, 'manifold');
    expect(r.findings.filter((f) => f.severity === 'error')).toEqual([]);
  });

  it.each([
    ['n2_length_as_string', 'PS-01'],
    ['n3_cm_values_out_of_range', 'PS-03'],
    ['n5_drawer_too_wide', 'G-12'],
    ['n9_radius_exposes_leg', 'G-12'],
  ])('%s is refused %s and writes nothing to the plan', (k, rule) => {
    const plan = planWithTable();
    const before = canonicalJson(plan);
    let got: unknown = null;
    try {
      applyPartCommand(plan, {
        type: 'set_part_spec',
        furniture_id: 'table_1',
        family: 'table',
        params: IR_NEGATIVE_TABLE[k]!.params as never,
      });
    } catch (e) {
      got = e;
    }
    expect(got).toBeInstanceOf(PartSpecError);
    expect((got as PartSpecError).rule).toBe(rule);
    expect(canonicalJson(plan)).toBe(before);
  });

  it('declares a basis and a source for every key; the sourced height cites FUR-DIN-01', () => {
    expect(TABLE_PARAMS.map((d) => d.key).sort()).toEqual([...tableFamily.keys].sort());
    const h = TABLE_PARAMS.find((d) => d.key === 'table_height')!;
    expect(h.basis).toBe('S');
    expect(h.source).toMatch(/FUR-DIN-01/);
    expect(h.advised).toMatchObject({ min: 710, max: 865, rule: 'FUR-DIN-01' });
    for (const d of TABLE_PARAMS.filter((x) => x.basis !== 'S')) expect(d.label).toBe('estimate');
  });

  it('a coffee-table height only warns (PS-12); front swing is 0 with the pull-back finding', () => {
    const { warnings } = buildPartSpec('table', { ...FIXTURE, table_height: 450 });
    expect(warnings.map((w) => [w.rule, w.severity])).toEqual([['PS-12', 'warning']]);
    const swing = tableFamily.frontSwing!(tableFamily.resolve(FIXTURE).params!);
    expect(swing.mm).toBe(0);
    expect(swing.findings.map((f) => [f.rule, f.severity])).toEqual([['PS-12', 'warning']]);
    expect(swing.findings[0]!.message).toMatch(/pull-back is not sourced/);
    expect(JSON.stringify(swing)).not.toMatch(/safe/i);
  });

  it('gives identical canonical JSON and hash on repeated generation', async () => {
    const a = buildPartSpec('table', FIXTURE).spec;
    const b = buildPartSpec('table', FIXTURE).spec;
    expect(canonicalJson(a)).toBe(canonicalJson(b));
    expect(await specHash(a)).toBe(await specHash(b));
  });

  it('generates in under a millisecond median over 1,000 runs (loose CI bound 25 ms)', () => {
    const times: number[] = [];
    for (let i = 0; i < 1000; i++) {
      const t0 = performance.now();
      buildPartSpec('table', FIXTURE);
      times.push(performance.now() - t0);
    }
    times.sort((a, b) => a - b);
    expect(times[500]!).toBeLessThan(25);
  });
});
