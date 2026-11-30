import { describe, expect, it } from 'vitest';
import { HomeRequirements } from './plan-requirements';
import { RequirementPatch } from './plan-requirement-patch';
import { wishKey } from './requirement-status';

describe('requirement status (W1.10)', () => {
  it('AC-07: what Tatva AI returns can carry no status and no confirmation', () => {
    for (const extra of [
      { status: 'met' },
      { confirmations: [] },
      { requirement_status: { bedrooms: 'met' } },
    ])
      expect(RequirementPatch.safeParse({ ...extra }).success).toBe(false);
    const fields = Object.keys(
      (HomeRequirements as unknown as { _def: { schema?: { shape: object } } })._def.schema
        ?.shape ?? {},
    );
    expect(fields.some((f) => /status|confirm/.test(f))).toBe(false);
  });

  it('keys a wish by its words, ignoring case and outer spaces', () => {
    expect(wishKey('Sunny reading corner')).toBe(wishKey('  sunny READING corner '));
    expect(wishKey('a')).not.toBe(wishKey('b'));
    expect(wishKey('a')).toMatch(/^wish:[0-9a-z]+$/);
  });
});
