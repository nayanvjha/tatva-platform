import { describe, expect, it } from 'vitest';
import { colourSourceProblem, SpecColourIn, SpecificationLineIn } from './specification';

/** Scenario 2 W3.01: exactly one product reference; a code always needs its source. */
const V = '11111111-1111-4111-8111-111111111111';
const F = '22222222-2222-4222-8222-222222222222';
const base = {
  subject_kind: 'wall_face',
  subject_id: 'room1:w1:0',
  requires_exact: true,
  state: 'draft',
};

describe('SpecificationLineIn', () => {
  it('takes exactly one product reference', () => {
    expect(SpecificationLineIn.safeParse({ ...base, variant_id: V }).success).toBe(true);
    expect(SpecificationLineIn.safeParse({ ...base }).success).toBe(false);
    expect(SpecificationLineIn.safeParse({ ...base, variant_id: V, finish_id: F }).success).toBe(
      false,
    );
  });

  it('refuses a locked state from a member (only W3.02 locks)', () => {
    expect(SpecificationLineIn.safeParse({ ...base, finish_id: F, state: 'locked' }).success).toBe(
      false,
    );
  });
});

describe('colour sources', () => {
  const c = { maker_id: V, code: 'S 0502-Y', name: 'Fixture white' };
  it('needs a source kind and a reference for RAL and NCS, and for a maker code', () => {
    for (const system of ['ral', 'ncs', 'maker'] as const) {
      const bare = SpecColourIn.parse({ ...c, system });
      expect(colourSourceProblem(bare)).toBe('SPEC_CODE_UNSOURCED');
      expect(colourSourceProblem({ ...bare, source_kind: 'licensed_table', source_ref: ' ' })).toBe(
        'SPEC_CODE_UNSOURCED',
      );
      expect(
        colourSourceProblem({
          ...bare,
          source_kind: 'licensed_table',
          source_ref: 'NCS table 2026',
        }),
      ).toBeNull();
    }
  });
});
