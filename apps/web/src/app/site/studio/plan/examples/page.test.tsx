import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('NEXT_NOT_FOUND');
  },
}));
vi.mock('@/components/plan-studio/ExampleHomesClient', () => ({ ExampleHomesClient: () => null }));

/** BF-012 (D-BF-0123): the examples page is a 404 unless both switches are on. */
describe('/studio/plan/examples switch (BF-012)', () => {
  afterEach(() => vi.unstubAllEnvs());
  it.each([
    [undefined, undefined],
    ['on', undefined],
    [undefined, 'on'],
    ['on', 'off'],
    ['off', 'on'],
  ])('PLAN_STUDIO=%s, PLAN_STUDIO_SIMPLE=%s: not found', async (studio, simple) => {
    vi.stubEnv('PLAN_STUDIO', studio);
    vi.stubEnv('PLAN_STUDIO_SIMPLE', simple);
    const { default: Page } = await import('./page');
    expect(() => Page()).toThrow('NEXT_NOT_FOUND');
  });

  it('both on: renders, never indexed, titled "Example homes | Tatva"', async () => {
    vi.stubEnv('PLAN_STUDIO', 'on');
    vi.stubEnv('PLAN_STUDIO_SIMPLE', 'on');
    const { default: Page, metadata } = await import('./page');
    expect(() => Page()).not.toThrow();
    expect(metadata.title).toEqual({ absolute: 'Example homes | Tatva' });
    expect(metadata.robots).toEqual({ index: false, follow: false });
  });
});
