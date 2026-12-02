import { PLACEMENT_OFF } from '@tatva/design';
import { isValidElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/components/plan-studio/PlanStudioClient', () => ({ PlanStudio: () => null }));

/**
 * IE-M1c/d/e: `/studio/plan` reads `PLAN_STUDIO_PLACEMENT` on the server and passes the rules to
 * the studio as the `placement` prop. Unset, every rule is off.
 */
async function placementProp(): Promise<unknown> {
  vi.stubEnv('PLAN_STUDIO', 'on');
  const { default: Page } = await import('./page');
  const el = await Page({ searchParams: Promise.resolve({}) });
  expect(isValidElement(el)).toBe(true);
  return (el as { props: { placement?: unknown } }).props.placement;
}

describe('/studio/plan placement rules (PLAN_STUDIO_PLACEMENT)', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('unset: all off', async () => {
    vi.stubEnv('PLAN_STUDIO_PLACEMENT', undefined);
    expect(await placementProp()).toEqual(PLACEMENT_OFF);
  });

  it('the three rules named: all on', async () => {
    vi.stubEnv('PLAN_STUDIO_PLACEMENT', 'clearance,free_standing,bathroom_set');
    expect(await placementProp()).toEqual({
      clearance: true,
      free_standing: true,
      bathroom_set: true,
    });
  });

  it('free_standing alone stays off (it needs clearance)', async () => {
    vi.stubEnv('PLAN_STUDIO_PLACEMENT', 'free_standing,bathroom_set');
    expect(await placementProp()).toEqual({
      clearance: false,
      free_standing: false,
      bathroom_set: true,
    });
  });
});
