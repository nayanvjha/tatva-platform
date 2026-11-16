import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { z } from 'zod';
import { ApprovalScreen } from '@/components/plan-studio/review/ApprovalScreen';
import { webFlagOn } from '@/lib/web-features';
import styles from '@/components/plan-studio/studio.module.css';

/** BF-141 item 8: the reviewing professional's approval screen (their own session only). */
export const metadata: Metadata = {
  title: 'Approve for execution | Tatva',
  robots: { index: false, follow: false },
  referrer: 'no-referrer',
};

export const dynamic = 'force-dynamic';

export default async function ReviewerApproveRoute({
  params,
}: {
  params: Promise<{ reviewId: string }>;
}) {
  if (!webFlagOn('plan_generation', process.env) || process.env.PLAN_STUDIO_SIMPLE !== 'on')
    notFound();
  const { reviewId } = await params;
  if (!z.uuid().safeParse(reviewId).success) notFound();
  return (
    <main className={styles.sharedPage}>
      <ApprovalScreen party={{ kind: 'reviewer', reviewId }} />
    </main>
  );
}
