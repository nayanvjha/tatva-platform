import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { SignInPage } from '@/components/plan-studio/account/AccountPages';
import { safeReturnPath } from '@/components/sharing/return-path';
import { siteFeatures } from '@/lib/site-features';
import { memberSignInOn } from '@/lib/web-features';

/**
 * EC-018 (spec EC-S-09, 003a gap, D-EC-1801): the general web sign-in page (DS-008 phone code).
 * Afterwards it returns to the page that sent the person here, when that is a safe path on this
 * site; otherwise home. Exists only with `WEB_MEMBER_SIGNIN=on`. Never indexed.
 */
export const metadata: Metadata = {
  title: { absolute: 'Sign in | Tatva' },
  robots: { index: false, follow: false },
  referrer: 'no-referrer',
};

export const dynamic = 'force-dynamic';

export default async function GeneralSignInPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  if (!memberSignInOn(process.env)) notFound();
  const next = safeReturnPath((await searchParams).next);
  // G-04: with the editorial site on, a member who has not finished onboarding goes to /welcome.
  const { editorial } = await siteFeatures();
  return (
    <SignInPage
      next={next}
      welcome={editorial ? '/welcome' : undefined}
      title="Sign in to Tatva"
      back={{ href: next, label: 'Go back without signing in' }}
    />
  );
}
