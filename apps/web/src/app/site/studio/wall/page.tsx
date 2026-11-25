import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { WallIntroPage } from '@/components/wall-studio/pages';
import { memberSignInOn } from '@/lib/web-features';

/** Wall Studio intro: signed-in members only, never indexed (as the web AI helpers). */
export const metadata: Metadata = {
  title: { absolute: 'Design your wall | Tatva' },
  robots: { index: false, follow: false },
};
export const dynamic = 'force-dynamic';

export default function Page() {
  if (!memberSignInOn(process.env)) notFound();
  return <WallIntroPage />;
}
