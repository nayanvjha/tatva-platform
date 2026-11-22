import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { aiPagesEnabled } from '@/components/ai-helpers/enabled';
import { AiHubPage } from '@/components/ai-helpers/pages';

/** Web AI helpers hub (web AI-01): signed-in members only, never indexed. */
export const metadata: Metadata = {
  title: { absolute: 'Design with AI | Tatva' },
  robots: { index: false, follow: false },
};
export const dynamic = 'force-dynamic';

export default function Page() {
  if (!aiPagesEnabled(process.env)) notFound();
  return <AiHubPage />;
}
