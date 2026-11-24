import { afterEach, describe, expect, it } from 'vitest';
import SharedPlanRoute, { metadata } from '@/app/site/studio/plan/shared/[token]/page';
import ReceivedPlanRoute from '@/app/site/studio/plan/received/[conversationId]/[planId]/page';
import { isNeverIndexed } from '@/proxy';

/**
 * BF-140 section 7 item 1 (D-BF-1400) and DS-059 item 9: the shared view lives at
 * `/studio/plan/shared/[token]`, is not found while PLAN_STUDIO is off, and is never indexed (the
 * robots meta here, and `X-Robots-Tag: noindex, nofollow` from the proxy even with PUBLIC_INDEXING).
 */
const before = process.env.PLAN_STUDIO;
afterEach(() => {
  if (before === undefined) delete process.env.PLAN_STUDIO;
  else process.env.PLAN_STUDIO = before;
});

describe('the shared plan routes', () => {
  it('are not found while PLAN_STUDIO is off', async () => {
    process.env.PLAN_STUDIO = 'off';
    await expect(
      SharedPlanRoute({ params: Promise.resolve({ token: 'A'.repeat(43) }) }),
    ).rejects.toThrow(/NEXT_HTTP_ERROR_FALLBACK;404|NEXT_NOT_FOUND/);
    await expect(
      ReceivedPlanRoute({
        params: Promise.resolve({
          conversationId: '11111111-1111-4111-8111-111111111111',
          planId: '22222222-2222-4222-8222-222222222222',
        }),
      }),
    ).rejects.toThrow(/NEXT_HTTP_ERROR_FALLBACK;404|NEXT_NOT_FOUND/);
  });

  it('render the shared view while PLAN_STUDIO is on', async () => {
    process.env.PLAN_STUDIO = 'on';
    // G-03: the page asks the API first; with no API to ask (unknown) it still renders the view,
    // inside a fragment beside the share-opened beacon.
    const el = (await SharedPlanRoute({
      params: Promise.resolve({ token: 'A'.repeat(43) }),
    })) as unknown as { props: { children: { props: { source?: unknown } }[] } };
    const view = el.props.children.find((c) => c && c.props.source);
    expect(view?.props.source).toEqual({ kind: 'token', token: 'A'.repeat(43) });
  });

  it('are never indexed', () => {
    expect(metadata.robots).toEqual({ index: false, follow: false });
    expect(isNeverIndexed('/studio/plan/shared/abc')).toBe(true);
    expect(isNeverIndexed('/studio/plan')).toBe(true);
    expect(isNeverIndexed('/studio/plan/received/a/b')).toBe(true);
    expect(isNeverIndexed('/professionals')).toBe(false);
  });
});
