import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { ProjectsPage } from '@/components/plan-studio/account/ProjectsPage';
import { accountPagesEnabled } from '@/components/plan-studio/account/pages-enabled';

/**
 * DS-009 (BF-081): the member's home projects. The DS prompt proposed `/studio`; Track C owns that
 * path, so it lives under `/studio/plan` (BF house rule 10). Never indexed.
 */
export const metadata: Metadata = {
  title: { absolute: 'Your home projects | Tatva Plan Studio' },
  robots: { index: false, follow: false },
};

export const dynamic = 'force-dynamic';

export default function PlanProjectsPage() {
  if (!accountPagesEnabled(process.env)) notFound();
  return <ProjectsPage />;
}
