import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { routeId } from '@/components/ai-helpers/paths';
import { IdeaRunPage } from '@/components/ai-workspace/IdeaStudio';
import { memberSignInOn } from '@/lib/web-features';

/** AI3-07: the pictures of one "Start from an idea" run. 404 for an id that is not a uuid. */
export const metadata: Metadata = {
  title: { absolute: 'Start from an idea | Tatva' },
  robots: { index: false, follow: false },
};
export const dynamic = 'force-dynamic';

export default async function Page({ params }: { params: Promise<{ runId: string }> }) {
  if (!memberSignInOn(process.env)) notFound();
  const id = routeId((await params).runId);
  if (!id) notFound();
  return <IdeaRunPage runId={id} />;
}
