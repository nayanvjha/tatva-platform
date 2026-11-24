import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { WallStartPage } from '@/components/wall-studio/pages';
import { memberSignInOn } from '@/lib/web-features';

/** Wall Studio: choose a wall photo. */
export const metadata: Metadata = {
  title: { absolute: 'Choose a wall | Tatva' },
  robots: { index: false, follow: false },
};
export const dynamic = 'force-dynamic';

export default function Page() {
  if (!memberSignInOn(process.env)) notFound();
  return <WallStartPage />;
}
