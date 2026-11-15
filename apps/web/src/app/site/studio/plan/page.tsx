import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { PlanId } from '@tatva/contracts';
import { planGeneratorDefault } from '@/components/plan-studio/engine-default';
import { planFixtureFromQuery } from '@/components/plan-studio/fixture';
import { PlanStudio } from '@/components/plan-studio/PlanStudioClient';
import { planVastuEngine } from '@/components/plan-studio/vastu-engine';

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

export default async function PlanStudioPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  if (process.env.PLAN_STUDIO !== 'on') notFound();
  const query = await searchParams;
  // `?fixture=grid-400` opens a test plan in local and test builds only (DS-027, D-DS-033).
  const fixture = planFixtureFromQuery(query.fixture, {
    APP_ENV: process.env.APP_ENV,
    PLAN_STUDIO: process.env.PLAN_STUDIO,
  });
  // DS-019: the web has no member sign-in to read the API setting `features.plan_generator_v2`,
  // so the server switch PLAN_GENERATOR_V2 mirrors it here. BF-046 (D-BF-0460): on, off, or
  // unset (v2 on local, development and test builds; v1 elsewhere, so staging is unchanged).
  // BF-011: PLAN_STUDIO_SIMPLE=on offers the Simple editing mode (off unless set). It is read
  // here on the server, so the browser cannot turn Simple mode on by itself.
  const simple = process.env.PLAN_STUDIO_SIMPLE === 'on';
  // BF-012: `?open=<plan id>` opens a plan saved in this browser (the examples page's "Start from
  // this example"). Only an id is in the address, never the person's words; Simple only.
  const open = PlanId.safeParse(query.open);
  return (
    <PlanStudio
      fixture={fixture}
      generatorV2={
        planGeneratorDefault({
          PLAN_GENERATOR_V2: process.env.PLAN_GENERATOR_V2,
          APP_ENV: process.env.APP_ENV,
        }) === 'v2'
      }
      vastuEngine={planVastuEngine({ PLAN_VASTU_ENGINE: process.env.PLAN_VASTU_ENGINE })}
      simple={simple}
      openPlanId={simple && open.success ? open.data : null}
    />
  );
}
