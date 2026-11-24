import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { RoomReaderPage } from '@/components/ai-helpers/pages';
import { memberSignInOn } from '@/lib/web-features';

/** Web AI-02 room photos and reading. */
export const metadata: Metadata = {
  title: { absolute: 'Room photo | Tatva' },
  robots: { index: false, follow: false },
};
export const dynamic = 'force-dynamic';

export default function Page() {
  if (!memberSignInOn(process.env)) notFound();
  return <RoomReaderPage />;
}
