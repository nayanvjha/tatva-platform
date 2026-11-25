import type { Metadata } from 'next';
import { SpineProjects } from '@/components/member/SpineProjects';
import { ProjectsPage } from '@/components/plan-studio/account/ProjectsPage';
import { siteFeatures } from '@/lib/site-features';

export const metadata: Metadata = { title: { absolute: 'Projects | Tatva' } };

/**
 * G-03: the member's home projects (`GET /home-projects`), the Plan Studio list in the shell. G-10:
 * with `features.project_spine` on, the spine list (`GET /me/projects`): own projects, the ones the
 * member is on, and open invitations.
 */
export default async function MemberProjects() {
  return (await siteFeatures()).projectSpine ? <SpineProjects /> : <ProjectsPage />;
}
