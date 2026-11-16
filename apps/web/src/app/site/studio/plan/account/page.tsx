import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { AccountPage } from '@/components/plan-studio/account/AccountPages';
import { accountPagesEnabled } from '@/components/plan-studio/account/pages-enabled';

/** DS-008 (BF-081): the member's web sessions and sign-out. Never indexed. */
export const metadata: Metadata = {
  title: { absolute: 'Your account | Tatva Plan Studio' },
  robots: { index: false, follow: false },
};

export const dynamic = 'force-dynamic';

export default function PlanAccountPage() {
  if (!accountPagesEnabled(process.env)) notFound();
  return <AccountPage />;
}
