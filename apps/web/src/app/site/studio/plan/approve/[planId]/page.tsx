import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { z } from 'zod';
import { ApprovalScreen } from '@/components/plan-studio/review/ApprovalScreen';
import { webFlagOn } from '@/lib/web-features';
import styles from '@/components/plan-studio/studio.module.css';

/**
 * BF-141 item 8: the homeowner's approval screen, a separate full page (never a one-tap action from
 * Simple mode). Behind `PLAN_STUDIO` and `PLAN_STUDIO_SIMPLE`; off on the server until counsel reads
 * the wording (`features.plan_execution_approval`). Never indexed.
 */
export const metadata: Metadata = {
  title: 'Approve for execution | Tatva',
  robots: { index: false, follow: false },
  referrer: 'no-referrer',
};

export const dynamic = 'force-dynamic';

export default async function OwnerApproveRoute({
  params,
}: {
  params: Promise<{ planId: string }>;
}) {
  if (!webFlagOn('plan_generation', process.env) || process.env.PLAN_STUDIO_SIMPLE !== 'on')
    notFound();
  const { planId } = await params;
  if (!z.uuid().safeParse(planId).success) notFound();
  return (
    <main className={styles.sharedPage}>
      <ApprovalScreen party={{ kind: 'owner', planId }} />
    </main>
  );
}
