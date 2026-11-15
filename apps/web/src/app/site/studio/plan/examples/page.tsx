import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { ExampleHomesClient } from '@/components/plan-studio/ExampleHomesClient';
import { examplesEnabled } from '@/components/plan-studio/examples-page';

/**
 * BF-012 (D-BF-0123): three example homes made in the browser by the layout engine from fixed
 * briefs. Behind both server switches, PLAN_STUDIO=on and PLAN_STUDIO_SIMPLE=on, and never indexed.
 */
export const metadata: Metadata = {
  // Absolute: the site layout would otherwise add its own " · Tatva".
  title: { absolute: 'Example homes | Tatva' },
  robots: { index: false, follow: false },
};

export const dynamic = 'force-dynamic';

export default function PlanExamplesPage() {
  if (!examplesEnabled(process.env)) notFound();
  return <ExampleHomesClient />;
}
