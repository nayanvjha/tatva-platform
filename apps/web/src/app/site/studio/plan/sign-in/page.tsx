import { notFound, redirect } from 'next/navigation';
import { accountPagesEnabled, safeNext } from '@/components/plan-studio/account/pages-enabled';

export const dynamic = 'force-dynamic';

/**
 * G-03 task 8: one sign-in. The Plan Studio's own sign-in page now sends the person to the general
 * `/sign-in` (same phone-code form) with the same safe return inside the Plan Studio.
 */
export default async function PlanSignInPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  if (!accountPagesEnabled(process.env)) notFound();
  const next = safeNext((await searchParams).next);
  redirect(`/sign-in?next=${encodeURIComponent(next)}`);
}
