import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { SignInPage } from '@/components/plan-studio/account/AccountPages';
import { accountPagesEnabled, safeNext } from '@/components/plan-studio/account/pages-enabled';

/** DS-008 (BF-081): sign in to save designs to a Tatva account. Never indexed. */
export const metadata: Metadata = {
  title: { absolute: 'Sign in | Tatva Plan Studio' },
  robots: { index: false, follow: false },
};

export const dynamic = 'force-dynamic';

export default async function PlanSignInPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  if (!accountPagesEnabled(process.env)) notFound();
  return <SignInPage next={safeNext((await searchParams).next)} />;
}
