import { describe, expect, it } from 'vitest';
import { applyPlanCommand } from '../commands';
import { createBlankPlan } from '../model';
import { NORTH_SOURCE_SPEC_NAME, northAxes, resolveNorth } from './north';

describe('BF-191 north: never guessed, kept apart from the facing', () => {
  it('a stored north wins over the facing', () => {
    expect(
      resolveNorth({ north: { bearing_deg: 30, source: 'user', note: null }, facing: 'east' }),
    ).toEqual({ bearing_deg: 30, source: 'user', assumed: false });
    expect(
      resolveNorth(
        { north: { bearing_deg: 12, source: 'drawing', note: null }, facing: null },
        { north: { bearing_deg: 200, source: 'user' }, facing: 'west' },
      ),
    ).toEqual({ bearing_deg: 12, source: 'drawing', assumed: false });
  });

  it('a facing alone gives north with assumed: true', () => {
    expect(resolveNorth({ north: null, facing: 'north' })).toEqual({
      bearing_deg: 0,
      source: 'from_facing',
      assumed: true,
    });
    expect(resolveNorth({ north: null, facing: 'east' })).toMatchObject({
      bearing_deg: 270,
      assumed: true,
    });
    expect(resolveNorth({ north: null, facing: null }, { facing: 'south' })).toMatchObject({
      bearing_deg: 180,
      assumed: true,
    });
    expect(
      resolveNorth(
        { north: null, facing: null },
        { north: { bearing_deg: 90, source: 'same_as_facing_assumed' } },
      ),
    ).toMatchObject({ bearing_deg: 90, source: 'from_facing', assumed: true });
  });

  it('a north from the requirements counts when the plan has none', () => {
    expect(
      resolveNorth(
        { north: null, facing: 'north' },
        { north: { bearing_deg: 45, source: 'user' } },
      ),
    ).toEqual({ bearing_deg: 45, source: 'user', assumed: false });
  });

  it('neither gives null', () => {
    expect(resolveNorth({ north: null, facing: null })).toBeNull();
    expect(resolveNorth({ north: null, facing: null }, { north: null, facing: null })).toBeNull();
  });

  it('maps the spec names onto the contract without renaming it (D-BF-1912)', () => {
    expect(NORTH_SOURCE_SPEC_NAME).toEqual({
      user: 'user',
      drawing: 'site_plan',
      site_verified: 'site_verified',
      from_facing: 'same_as_facing_assumed',
    });
  });

  it('set_north keeps a stated facing, and the stored north then wins (D-BF-1913)', () => {
    const plan = applyPlanCommand(createBlankPlan('n'), { type: 'set_facing', facing: 'west' });
    const after = applyPlanCommand(plan, {
      type: 'set_north',
      north: { bearing_deg: 30, source: 'user', note: null },
    });
    expect(after.facing).toBe('west');
    expect(resolveNorth(after)).toEqual({ bearing_deg: 30, source: 'user', assumed: false });
  });

  it('turns the bearing into north and east on the sheet', () => {
    const a = northAxes(0);
    expect(a.n.x).toBeCloseTo(0);
    expect(a.n.y).toBeCloseTo(-1);
    expect(a.e.x).toBeCloseTo(1);
    const b = northAxes(90);
    expect(b.n.x).toBeCloseTo(1);
    expect(b.e.y).toBeCloseTo(1);
  });
});
