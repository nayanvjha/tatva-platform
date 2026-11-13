'use client';

import dynamic from 'next/dynamic';
import type { PlanFixtureId } from './fixture';
import styles from './studio.module.css';

/** The studio reads browser storage and WebGL, so it renders in the browser only. */
const PlanStudioApp = dynamic(() => import('./PlanStudioApp'), {
  ssr: false,
  loading: () => (
    <p className={styles.muted} role="status">
      Opening Plan Studio
    </p>
  ),
});

/** Large test plans for performance checks; the page passes one only outside production. */
const FixtureStudio = dynamic(() => import('./FixtureStudio'), { ssr: false });

export function PlanStudio({
  fixture = null,
  generatorV2 = false,
  simple = false,
  openPlanId = null,
}: {
  fixture?: PlanFixtureId | null;
  /** DS-019: generator v2 as the wizard's default engine. */
  generatorV2?: boolean;
  /** BF-011: `PLAN_STUDIO_SIMPLE=on`, read on the server. */
  simple?: boolean;
  /** BF-012: a saved plan to open at once (`?open=`, from the examples page). */
  openPlanId?: string | null;
}) {
  if (fixture) return <FixtureStudio fixture={fixture} />;
  return (
    <PlanStudioApp generatorV2={generatorV2} simpleAvailable={simple} openPlanId={openPlanId} />
  );
}
