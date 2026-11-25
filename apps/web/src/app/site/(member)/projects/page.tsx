import type { Metadata } from 'next';
import { ProjectsPage } from '@/components/plan-studio/account/ProjectsPage';

export const metadata: Metadata = { title: { absolute: 'Projects | Tatva' } };

/** G-03: the member's home projects (`GET /home-projects`), the Plan Studio list in the shell. */
export default function MemberProjects() {
  return <ProjectsPage />;
}
