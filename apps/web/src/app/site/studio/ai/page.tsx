import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { AiHubPage } from '@/components/ai-helpers/pages';
import { memberSignInOn } from '@/lib/web-features';

/** Web AI helpers hub (web AI-01): signed-in members only, never indexed. */
export const metadata: Metadata = {
  title: { absolute: 'Design with Tatva AI | Tatva' },
  robots: { index: false, follow: false },
};
export const dynamic = 'force-dynamic';

export default function Page() {
  if (!memberSignInOn(process.env)) notFound();
  return <AiHubPage />;
}
