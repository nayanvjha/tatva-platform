import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { z } from 'zod';
import { SharedPlanPage } from '@/components/plan-studio/share/SharedPlanPage';
import { webFlagOn } from '@/lib/web-features';

/**
 * BF-140 with DS-061 item 6: the professional's read of a plan a homeowner sent into their
 * conversation (the link in the plan card's plain line). Needs Tatva sign-in on the web
 * (`WEB_MEMBER_SIGNIN`); not found while `PLAN_STUDIO` is not on. Never indexed.
 */
export const metadata: Metadata = {
  title: 'Plan sent to you | Tatva',
  robots: { index: false, follow: false },
  referrer: 'no-referrer',
};

export const dynamic = 'force-dynamic';

export default async function ReceivedPlanRoute({
  params,
}: {
  params: Promise<{ conversationId: string; planId: string }>;
}) {
  if (!webFlagOn('plan_generation', process.env)) notFound();
  const { conversationId, planId } = await params;
  if (!z.uuid().safeParse(conversationId).success || !z.uuid().safeParse(planId).success)
    notFound();
  return <SharedPlanPage source={{ kind: 'conversation', conversationId, planId }} />;
}
