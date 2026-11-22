import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { aiPagesEnabled } from '@/components/ai-helpers/enabled';
import { WallStartPage } from '@/components/wall-studio/pages';

/** Wall Studio: choose a wall photo. */
export const metadata: Metadata = {
  title: { absolute: 'Choose a wall | Tatva' },
  robots: { index: false, follow: false },
};
export const dynamic = 'force-dynamic';

export default function Page() {
  if (!aiPagesEnabled(process.env)) notFound();
  return <WallStartPage />;
}
