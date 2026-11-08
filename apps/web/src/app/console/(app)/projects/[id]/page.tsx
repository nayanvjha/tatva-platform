import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { requireStaff } from '@/lib/admin-session';
import { ProjectRecordScreen } from './ProjectRecordScreen';

export const metadata: Metadata = { title: 'Project' };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * ADM-PR-01, staff read-only project view (PR1.4, D-PR1-24, D-PR1-52; layout PROPOSED). Every staff role
 * may open it; the read happens in the browser after the access reason and is audited with it. The page
 * title never carries the project's name.
 */
export default async function ProjectRecordPage({ params }: { params: Promise<{ id: string }> }) {
  await requireStaff();
  const { id } = await params;
  if (!UUID.test(id)) notFound();
  return <ProjectRecordScreen key={id} projectId={id} />;
}
