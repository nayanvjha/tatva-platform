import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { WorkspaceHomePage } from '@/components/ai-workspace/WorkspacePages';
import { readAppFeatures } from '@/lib/site-features';
import { editor3dOn, memberSignInOn, webFlagOn } from '@/lib/web-features';

/**
 * AI Redesign workspace home (D-ARD-01, screen 1): a member's designs; `?new=1` a new design;
 * `?sample=<file>` a sample room on the canvas. Signed out it is the guest preview (D-ARD-14).
 * Exists only with `WEB_MEMBER_SIGNIN=on`; never indexed.
 */
export const metadata: Metadata = {
  title: { absolute: 'Tatva AI Redesign | Tatva' },
  robots: { index: false, follow: false },
};
export const dynamic = 'force-dynamic';

export default async function Page({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  if (!memberSignInOn(process.env)) notFound();
  const q = await searchParams;
  const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? null;
  return (
    <WorkspaceHomePage
      sample={one(q.sample)}
      fresh={one(q.new) === '1'}
      plan={webFlagOn('plan_generation', process.env)}
      // AHS-P05.10: the dashboard rows only where the web 3D editor is on (same precedence as the
      // plan page: Plan Studio on, then EDITOR_3D on this server, then the stored switch).
      editor3d={editor3dOn((await readAppFeatures())?.flags.editor_3d?.state ?? null, process.env)}
    />
  );
}
