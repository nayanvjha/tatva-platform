import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { SharedPlanPage } from '@/components/plan-studio/share/SharedPlanPage';
import { ShareOpened } from '@/components/sharing/ShareOpened';
import { shareState } from '@/components/sharing/share-check';
import { webFlagOn } from '@/lib/web-features';

/**
 * BF-140 (D-BF-1400): a plan shared by a view-only link, at `/studio/plan/shared/[token]` inside
 * the Plan Studio names (not DS-059's `/studio/shared/`). Not found while `PLAN_STUDIO` is not on.
 * Never indexed: the robots meta here and `X-Robots-Tag: noindex, nofollow` from the proxy in every
 * environment, and no sitemap lists it. The plan is read in the browser from
 * `GET /api/v1/plans/shared/:token` (current version only); the token never reaches a log here.
 */
export const metadata: Metadata = {
  title: 'Shared home plan | Tatva',
  robots: { index: false, follow: false },
  referrer: 'no-referrer',
};

export const dynamic = 'force-dynamic';

export default async function SharedPlanRoute({ params }: { params: Promise<{ token: string }> }) {
  if (!webFlagOn('plan_generation', process.env)) notFound();
  const { token } = await params;
  // G-03: a link that no longer opens answers 404 with the one "private or expired" page.
  const state = await shareState('/plans/shared', token);
  if (state === 'gone') notFound();
  return (
    <>
      {state === 'open' ? <ShareOpened result="shown" /> : null}
      <SharedPlanPage source={{ kind: 'token', token }} />
    </>
  );
}
