import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { aiPagesEnabled } from '@/components/ai-helpers/enabled';
import { WorkspaceHomePage } from '@/components/ai-workspace/WorkspacePages';

/**
 * AI Redesign workspace home (D-ARD-01, screen 1): a member's designs; `?new=1` a new design;
 * `?sample=<file>` a sample room on the canvas. Signed out it is the guest preview (D-ARD-14).
 * Exists only with `WEB_MEMBER_SIGNIN=on`; never indexed.
 */
export const metadata: Metadata = {
  title: { absolute: 'AI Redesign | Tatva' },
  robots: { index: false, follow: false },
};
export const dynamic = 'force-dynamic';

export default async function Page({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  if (!aiPagesEnabled(process.env)) notFound();
  const q = await searchParams;
  const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? null;
  return <WorkspaceHomePage sample={one(q.sample)} fresh={one(q.new) === '1'} />;
}
