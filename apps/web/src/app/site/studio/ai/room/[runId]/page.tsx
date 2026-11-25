import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { routeId } from '@/components/ai-helpers/paths';
import { RoomReadingPage } from '@/components/ai-helpers/pages';
import { memberSignInOn } from '@/lib/web-features';

/** Web AI-03 a room reading. */
export const metadata: Metadata = {
  title: { absolute: 'Your room | Tatva' },
  robots: { index: false, follow: false },
};
export const dynamic = 'force-dynamic';

export default async function Page({ params }: { params: Promise<{ runId: string }> }) {
  if (!memberSignInOn(process.env)) notFound();
  const id = routeId((await params).runId);
  if (!id) notFound();
  return <RoomReadingPage id={id} />;
}
