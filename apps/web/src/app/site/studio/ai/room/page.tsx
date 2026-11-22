import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { aiPagesEnabled } from '@/components/ai-helpers/enabled';
import { RoomReaderPage } from '@/components/ai-helpers/pages';

/** Web AI-02 room photos and reading. */
export const metadata: Metadata = {
  title: { absolute: 'Room photo | Tatva' },
  robots: { index: false, follow: false },
};
export const dynamic = 'force-dynamic';

export default function Page() {
  if (!aiPagesEnabled(process.env)) notFound();
  return <RoomReaderPage />;
}
