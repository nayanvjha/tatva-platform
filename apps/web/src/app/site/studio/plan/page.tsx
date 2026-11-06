import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { PlanStudio } from '@/components/plan-studio/PlanStudioClient';

/**
 * Plan Studio (PS-1, TATVA-DOCS/32-AI-DESIGN-STUDIO/03). Behind the server switch
 * PLAN_STUDIO=on (off unless set, so production is untouched) and never indexed. Everything runs
 * in the browser on the deterministic `@tatva/design` engine; nothing is sent to a server.
 */
export const metadata: Metadata = {
  title: 'Plan Studio (preview) | Tatva',
  robots: { index: false, follow: false },
};

export const dynamic = 'force-dynamic';

export default function PlanStudioPage() {
  if (process.env.PLAN_STUDIO !== 'on') notFound();
  return <PlanStudio />;
}
