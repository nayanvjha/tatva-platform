import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { aiPagesEnabled } from '@/components/ai-helpers/enabled';
import { routeId } from '@/components/ai-helpers/paths';
import { BriefFormPage } from '@/components/ai-helpers/pages';

/** Web AI-05 design brief questions; `?from=` is a room reading run. */
export const metadata: Metadata = {
  title: { absolute: 'Design brief | Tatva' },
  robots: { index: false, follow: false },
};
export const dynamic = 'force-dynamic';

export default async function Page({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  if (!aiPagesEnabled(process.env)) notFound();
  return <BriefFormPage from={routeId((await searchParams).from)} />;
}
