import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { aiPagesEnabled } from '@/components/ai-helpers/enabled';
import { routeId } from '@/components/ai-helpers/paths';
import { MoodboardViewPage } from '@/components/ai-helpers/pages';

/** Web AI-06 one AI moodboard. */
export const metadata: Metadata = {
  title: { absolute: 'Moodboard | Tatva' },
  robots: { index: false, follow: false },
};
export const dynamic = 'force-dynamic';

export default async function Page({ params }: { params: Promise<{ runId: string }> }) {
  if (!aiPagesEnabled(process.env)) notFound();
  const id = routeId((await params).runId);
  if (!id) notFound();
  return <MoodboardViewPage id={id} />;
}
