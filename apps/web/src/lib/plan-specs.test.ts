import { readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { PLAN_SPECS } from '../../e2e/plan-specs';

// BF-198 (D-BF-1988): every Plan Studio spec must be in PLAN_SPECS, or the default desktop and mobile
// projects also run it (BF-141's plan-review did, with the studio switched off).
describe('PLAN_SPECS', () => {
  const dir = fileURLToPath(new URL('../../e2e', import.meta.url));
  const specs = readdirSync(dir).filter((f) => /^plan-.*\.spec\.ts$/.test(f));

  it('finds the plan specs', () => {
    expect(specs.length).toBeGreaterThan(30);
    expect(specs).toContain('plan-review.spec.ts');
  });

  it.each(specs)('lists %s', (file) => {
    expect(PLAN_SPECS.some((re) => re.test(`e2e/${file}`))).toBe(true);
  });

  it('does not list the other specs', () => {
    const others = readdirSync(dir).filter((f) => f.endsWith('.spec.ts') && !f.startsWith('plan-'));
    for (const f of others) expect(PLAN_SPECS.some((re) => re.test(`e2e/${f}`))).toBe(false);
  });
});
