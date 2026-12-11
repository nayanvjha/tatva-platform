import { describe, expect, it } from 'vitest';
import { buildPartSpec, PART_FAMILIES } from '../commands';
import type { FamilyGenerator, ParamDef } from './types';

/** What is wrong with a family's `ParamDef` list (empty when it holds). */
function paramDefProblems(gen: FamilyGenerator): string[] {
  const out: string[] = [];
  const defs = gen.params ?? [];
  if (
    defs
      .map((d) => d.key)
      .sort()
      .join() !== [...gen.keys].sort().join()
  )
    out.push('defs and keys differ');
  for (const d of defs) {
    if (!['S', 'A', 'TBS'].includes(d.basis)) out.push(`${d.key}: basis`);
    if (!d.source || d.source.length < 10) out.push(`${d.key}: source`);
    if (d.basis === 'S' && !/FUR-[A-Z]{3}-\d\d/.test(d.source))
      out.push(`${d.key}: S without a FUR source`);
    if (d.label !== (d.basis === 'S' ? 'sourced' : 'estimate')) out.push(`${d.key}: label`);
    if (d.advised && !d.advised.rule) out.push(`${d.key}: advised rule`);
    if (d.unit === 'choice' && !(d.choices ?? []).includes(d.default as string))
      out.push(`${d.key}: default not a choice`);
    // Word and count keys are declared as such, so they stay out of PartParamName.
    if ((d.unit === 'choice') !== (gen.choices ?? []).includes(d.key))
      out.push(`${d.key}: choices`);
    if ((d.unit === 'count') !== (gen.counts ?? []).includes(d.key)) out.push(`${d.key}: counts`);
  }
  return out;
}

// AHS-P04.1 acceptance 5: every `ParamDef` has a basis of S, A or TBS with a source; S entries cite
// the source doc 21 names (FUR-*). The three AHS-P04.1 families must declare them.

describe('family ParamDefs (AHS-P04.1)', () => {
  it('table, desk and chair declare params, front swing and joins', () => {
    for (const f of ['table', 'desk', 'chair'] as const) {
      const gen = PART_FAMILIES.get(f)!;
      expect(gen.params, f).toBeDefined();
      expect('frontSwing' in gen, f).toBe(true);
      expect(gen.joins?.length, f).toBeGreaterThan(0);
    }
  });

  for (const [family, gen] of PART_FAMILIES)
    if (gen.params)
      it(`${family}: one def per key, each with a basis, a source and an honest label`, () => {
        expect(paramDefProblems(gen)).toEqual([]);
      });

  it('a def with no basis, or an S def with no FUR source, is reported (the check is real)', () => {
    const gen = PART_FAMILIES.get('desk')!;
    const broken = (over: Partial<ParamDef>): FamilyGenerator => ({
      ...gen,
      params: gen.params!.map((d, i) => (i === 0 ? { ...d, ...over } : d)),
    });
    expect(paramDefProblems(broken({ basis: undefined }))).toContain('overall_width: basis');
    expect(paramDefProblems(broken({ basis: 'S', label: 'sourced' }))).toContain(
      'overall_width: S without a FUR source',
    );
  });

  it('no family finding or front-swing text says "safe"', () => {
    const texts: string[] = [];
    for (const gen of PART_FAMILIES.values()) {
      const r = gen.resolve({});
      texts.push(...r.findings.map((f) => f.message));
      if (gen.frontSwing && r.params) texts.push(JSON.stringify(gen.frontSwing(r.params)));
    }
    texts.push(
      ...buildPartSpec('desk', { overall_width: 800, pedestal: 'left' }).warnings.map(
        (w) => w.message,
      ),
    );
    texts.push(
      ...buildPartSpec('chair', { seat_height: 500, seat_width: 400 }).warnings.map(
        (w) => w.message,
      ),
    );
    for (const t of texts) expect(t).not.toMatch(/\bsafe/i);
  });
});
