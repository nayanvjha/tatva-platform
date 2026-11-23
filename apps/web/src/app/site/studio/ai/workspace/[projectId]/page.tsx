import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { aiPagesEnabled } from '@/components/ai-helpers/enabled';
import { routeId } from '@/components/ai-helpers/paths';
import { WorkspaceProjectPage } from '@/components/ai-workspace/WorkspacePages';

/** AI Redesign workspace, one project (D-ARD-01, screen 2). 404 for an id that is not a uuid. */
export const metadata: Metadata = {
  title: { absolute: 'AI Redesign | Tatva' },
  robots: { index: false, follow: false },
};
export const dynamic = 'force-dynamic';

export default async function Page({ params }: { params: Promise<{ projectId: string }> }) {
  if (!aiPagesEnabled(process.env)) notFound();
  const id = routeId((await params).projectId);
  if (!id) notFound();
  return <WorkspaceProjectPage id={id} />;
}
