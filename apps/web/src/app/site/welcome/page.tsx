import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { WelcomeFlow } from '@/components/welcome/WelcomeFlow';
import { WELCOME_COPY } from '@/content/site/welcome';
import { requireEditorial } from '@/lib/site-editorial';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: { absolute: `${WELCOME_COPY.metaTitle} | Tatva` },
  robots: { index: false, follow: false },
  referrer: 'no-referrer',
};

/**
 * G-04 task 7: web onboarding. Needs the editorial site and web sign-in. Ends on the member Home
 * (G-03 shell) when that is on, otherwise on the editorial home.
 */
export default async function WelcomePage() {
  const f = await requireEditorial();
  if (!f.signIn) notFound();
  return <WelcomeFlow doneHref={f.memberShell ? '/home' : '/'} />;
}
