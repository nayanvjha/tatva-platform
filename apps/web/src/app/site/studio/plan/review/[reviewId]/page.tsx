import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { z } from 'zod';
import { ReviewerWorkspace } from '@/components/plan-studio/review/ReviewerWorkspace';
import { webFlagOn } from '@/lib/web-features';
import styles from '@/components/plan-studio/studio.module.css';

/**
 * BF-141 running DS-054 item 7: the reviewer's workspace for one review request, under the Plan
 * Studio names (`/studio/plan/review/[reviewId]`). Behind `PLAN_STUDIO` and `PLAN_STUDIO_SIMPLE`;
 * needs Tatva sign-in on the web; the API answers only the professional the request names, and is
 * off while `features.plan_review` is off. Never indexed.
 */
export const metadata: Metadata = {
  title: 'Plan review | Tatva',
  robots: { index: false, follow: false },
  referrer: 'no-referrer',
};

export const dynamic = 'force-dynamic';

export default async function ReviewRoute({ params }: { params: Promise<{ reviewId: string }> }) {
  if (!webFlagOn('plan_generation', process.env) || process.env.PLAN_STUDIO_SIMPLE !== 'on')
    notFound();
  const { reviewId } = await params;
  if (!z.uuid().safeParse(reviewId).success) notFound();
  return (
    <main className={styles.sharedPage}>
      <ReviewerWorkspace reviewId={reviewId} />
    </main>
  );
}
