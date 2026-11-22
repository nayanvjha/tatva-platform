import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { aiPagesEnabled } from '@/components/ai-helpers/enabled';
import { WallIntroPage } from '@/components/wall-studio/pages';

/** Wall Studio intro: signed-in members only, never indexed (as the web AI helpers). */
export const metadata: Metadata = {
  title: { absolute: 'Design your wall | Tatva' },
  robots: { index: false, follow: false },
};
export const dynamic = 'force-dynamic';

export default function Page() {
  if (!aiPagesEnabled(process.env)) notFound();
  return <WallIntroPage />;
}
