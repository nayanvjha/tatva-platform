import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { routeId } from '@/components/ai-helpers/paths';
import { WallResultPage } from '@/components/wall-studio/pages';
import { memberSignInOn } from '@/lib/web-features';

/** Wall Studio: the designs of one redesign run. */
export const metadata: Metadata = {
  title: { absolute: 'Your designs | Tatva' },
  robots: { index: false, follow: false },
};
export const dynamic = 'force-dynamic';

export default async function Page({ params }: { params: Promise<{ runId: string }> }) {
  if (!memberSignInOn(process.env)) notFound();
  const id = routeId((await params).runId);
  if (!id) notFound();
  return <WallResultPage runId={id} />;
}
