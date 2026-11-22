import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { aiPagesEnabled } from '@/components/ai-helpers/enabled';
import { routeId } from '@/components/ai-helpers/paths';
import { WallResultPage } from '@/components/wall-studio/pages';

/** Wall Studio: the designs of one redesign run. */
export const metadata: Metadata = {
  title: { absolute: 'Your designs | Tatva' },
  robots: { index: false, follow: false },
};
export const dynamic = 'force-dynamic';

export default async function Page({ params }: { params: Promise<{ runId: string }> }) {
  if (!aiPagesEnabled(process.env)) notFound();
  const id = routeId((await params).runId);
  if (!id) notFound();
  return <WallResultPage runId={id} />;
}
