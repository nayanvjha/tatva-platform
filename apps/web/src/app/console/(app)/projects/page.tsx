import { LocalityList } from '@tatva/contracts';
import type { Metadata } from 'next';
import { publicGet } from '@/lib/admin-api';
import { requireStaff } from '@/lib/admin-session';
import { ProjectListScreen } from './ProjectListScreen';

export const metadata: Metadata = { title: 'Projects' };
export const dynamic = 'force-dynamic';

/**
 * MVP-T17: every job, filtered and paged, each linked to its read-only record (ADM-PR-01). Every
 * staff role may open it; the read happens in the browser after the access reason and is audited
 * with it. The area filter lists the public localities (no staff read needed).
 */
export default async function ProjectListPage() {
  await requireStaff();
  const areas = (await publicGet('/locations', LocalityList))?.data ?? [];
  return <ProjectListScreen areas={areas.map(({ id, name }) => ({ id, name }))} />;
}
