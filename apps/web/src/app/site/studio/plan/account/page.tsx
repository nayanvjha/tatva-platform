import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import { AccountPage } from '@/components/plan-studio/account/AccountPages';
import { accountPagesEnabled } from '@/components/plan-studio/account/pages-enabled';
import { siteFeatures } from '@/lib/site-features';

/** DS-008 (BF-081): the member's web sessions and sign-out. Never indexed. */
export const metadata: Metadata = {
  title: { absolute: 'Your account | Tatva Plan Studio' },
  robots: { index: false, follow: false },
};

export const dynamic = 'force-dynamic';

export default async function PlanAccountPage() {
  if (!accountPagesEnabled(process.env)) notFound();
  // G-03: with the member shell on, the account lives at /account.
  if ((await siteFeatures()).memberShell) redirect('/account');
  return <AccountPage />;
}
