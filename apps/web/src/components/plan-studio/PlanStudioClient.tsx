'use client';

import type { VastuEngineVersion } from '@tatva/design';
import dynamic from 'next/dynamic';
import type { PlanFixtureId } from './fixture';
import { FurnitureFlag } from './furniture-flag';
import { Plan3dTestHook } from './plan3d-test-hook';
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
  vastuEngine = 'v1',
  furniture = false,
  testHook = false,
}: {
  fixture?: PlanFixtureId | null;
  /** DS-019: generator v2 as the wizard's default engine. */
  generatorV2?: boolean;
  /** BF-011: `PLAN_STUDIO_SIMPLE=on`, read on the server. */
  simple?: boolean;
  /** BF-012: a saved plan to open at once (`?open=`, from the examples page). */
  openPlanId?: string | null;
  /** BF-191: `PLAN_VASTU_ENGINE` (v1 unless set to v2), read on the server. */
  vastuEngine?: VastuEngineVersion;
  /** BF-090: `PLAN_STUDIO_FURNITURE=on`, read on the server (off unless set). */
  furniture?: boolean;
  /** BF-100 (D-BF-1004): `APP_ENV=test`, read on the server; turns on the 3D test hook. */
  testHook?: boolean;
}) {
  if (fixture)
    return (
      <Plan3dTestHook.Provider value={testHook}>
        <FurnitureFlag.Provider value={furniture}>
          <FixtureStudio fixture={fixture} />
        </FurnitureFlag.Provider>
      </Plan3dTestHook.Provider>
    );
  return (
    <Plan3dTestHook.Provider value={testHook}>
      <FurnitureFlag.Provider value={furniture}>
        <PlanStudioApp
          generatorV2={generatorV2}
          simpleAvailable={simple}
          openPlanId={openPlanId}
          vastuEngine={vastuEngine}
        />
      </FurnitureFlag.Provider>
    </Plan3dTestHook.Provider>
  );
}
