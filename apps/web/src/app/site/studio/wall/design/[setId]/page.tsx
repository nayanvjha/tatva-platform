import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { aiPagesEnabled } from '@/components/ai-helpers/enabled';
import { routeId } from '@/components/ai-helpers/paths';
import { WallDesignPage } from '@/components/wall-studio/pages';

/** Wall Studio: a few words for the designs of one saved wall. */
export const metadata: Metadata = {
  title: { absolute: 'A few words | Tatva' },
  robots: { index: false, follow: false },
};
export const dynamic = 'force-dynamic';

export default async function Page({ params }: { params: Promise<{ setId: string }> }) {
  if (!aiPagesEnabled(process.env)) notFound();
  const id = routeId((await params).setId);
  if (!id) notFound();
  return <WallDesignPage setId={id} />;
}
