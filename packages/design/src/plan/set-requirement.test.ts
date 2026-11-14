import { PlanToolCall, PlanToolName } from '@tatva/contracts';
import { describe, expect, it } from 'vitest';
import { applySetRequirement, emptyRequirements } from './requirements';
import { createBlankPlan } from './model';
import { PLAN_TOOL_COMMANDS, planToolCommands } from './tools';

/** BF-032 (D-BF-0324): the `set_requirement` command, its contract and its engine function. */

const call = (patch: Record<string, unknown>) => ({ name: 'set_requirement', args: { patch } });

describe('set_requirement (BF-032)', () => {
  it('a valid call updates the field and marks it "You said" with the edited label', () => {
    const r = applySetRequirement(
      emptyRequirements(),
      call({
        plot: { width_mm: 9_144, depth_mm: 15_240 },
        quotes: [{ field: 'plot', quote: '30 ft x 50 ft' }],
      }),
    );
    expect(r.valid).toBe(true);
    expect(r.dropped).toEqual([]);
    expect(r.requirements.plot).toEqual({ width_mm: 9_144, depth_mm: 15_240 });
    expect(r.requirements.sources.plot).toEqual({ kind: 'said', quote: '30 ft x 50 ft' });
  });

  it('changes several fields at once, each with its own quote', () => {
    const base = { ...emptyRequirements(), bedrooms: 3 };
    const r = applySetRequirement(
      base,
      call({
        bathrooms: 3,
        attached_baths: 2,
        quotes: [
          { field: 'bathrooms', quote: '3 bathrooms' },
          { field: 'attached_baths', quote: '2 attached' },
        ],
      }),
    );
    expect(r.dropped).toEqual([]);
    expect(r.requirements.bathrooms).toBe(3);
    expect(r.requirements.attached_baths).toBe(2);
    expect(r.requirements.sources.attached_baths?.kind).toBe('said');
  });

  it('a value that breaks the schema is dropped and the requirements stay unchanged', () => {
    const base = { ...emptyRequirements(), bedrooms: 2, bathrooms: 4 };
    const r = applySetRequirement(
      base,
      call({ attached_baths: 3, quotes: [{ field: 'attached_baths', quote: '3 attached' }] }),
    );
    expect(r.valid).toBe(true);
    expect(r.dropped).toEqual(['attached_baths']);
    expect(r.requirements).toEqual(base);
  });

  it('"Not sure" clears a value and its source', () => {
    const base = {
      ...emptyRequirements(),
      facing: 'east' as const,
      sources: { facing: { kind: 'said' as const, quote: 'east facing' } },
    };
    const r = applySetRequirement(
      base,
      call({ facing: null, quotes: [{ field: 'facing', quote: 'Not sure' }] }),
    );
    expect(r.requirements.facing).toBeNull();
    expect(r.requirements.sources.facing).toBeUndefined();
  });

  it('the contract rejects an unknown field, and an invalid call changes nothing', () => {
    const bad = call({ storeys: 2, quotes: [{ field: 'floors', quote: 'two' }] });
    expect(PlanToolCall.safeParse(bad).success).toBe(false);
    expect(
      PlanToolCall.safeParse(call({ plot: { width_mm: 1_000, depth_mm: 9_000 }, quotes: [] }))
        .success,
    ).toBe(false);
    const base = emptyRequirements();
    const r = applySetRequirement(base, {
      name: 'set_requirement',
      args: { patch: { bedrooms: 9, quotes: [{ field: 'bedrooms', quote: '9' }] } },
    });
    expect(r.valid).toBe(false);
    expect(r.dropped).toEqual(['bedrooms']);
    expect(r.requirements).toBe(base);
    expect(applySetRequirement(base, { name: 'swap_rooms', args: { a: 'r1', b: 'r2' } }).valid).toBe(
      false,
    );
  });

  it('produces no plan command: the enumeration lists none and the plan mapper refuses it', () => {
    expect(PlanToolName.options).toContain('set_requirement');
    expect(PLAN_TOOL_COMMANDS.set_requirement).toEqual([]);
    const parsed = PlanToolCall.parse(
      call({ bedrooms: 3, quotes: [{ field: 'bedrooms', quote: '3 bedrooms' }] }),
    );
    const r = planToolCommands(parsed, createBlankPlan('Test'), '3 bedrooms');
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.reason_kind).toBe('unsupported');
    expect(r.detail).toContain('applySetRequirement');
  });
});
