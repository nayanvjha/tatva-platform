'use client';

import { PLACEMENT_OFF, type PlacementConfig, type VastuEngineVersion } from '@tatva/design';
import dynamic from 'next/dynamic';
import { useState } from 'react';
import type { PlanFixtureId } from './fixture';
import { AccountFlag } from './account/account-flag';
import {
  Editor3DFlag,
  Editor3DStart,
  FurnitureFlag,
  PartModelFlag,
  PlacementFlag,
} from './furniture-flag';
import { PlanInterpretersProvider } from './model-path';
import { Plan3dTestHook } from './plan3d-test-hook';
import type { SpatialFlags } from './SpatialSection';
import styles from './studio.module.css';
import { TimingReadout } from './TimingReadout';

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
  placement = PLACEMENT_OFF,
  testHook = false,
  account = false,
  openAccountPlanId = null,
  modelPath = false,
  partModel = false,
  editor3d = false,
  start3d = false,
  spatial,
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
  /** IE-M1c/d/e: `PLAN_STUDIO_PLACEMENT`, read on the server (all off unless named). */
  placement?: PlacementConfig;
  /** BF-100 (D-BF-1004): `APP_ENV=test`, read on the server; turns on the 3D test hook. */
  testHook?: boolean;
  /** BF-081 (DS-008): `WEB_MEMBER_SIGNIN=on`, read on the server (off unless set). */
  account?: boolean;
  /** BF-081 (DS-010): `?plan=<account plan id>` from the home projects page. */
  openAccountPlanId?: string | null;
  /** BF-110 (D-BF-1105): `PLAN_STUDIO_MODEL_PATH=on`, read on the server (off unless set). */
  modelPath?: boolean;
  /** SI-002/004/005/006: which read-only Spatial Intelligence panels show, worked out on the server. */
  spatial?: SpatialFlags;
  /** AHS-P03.3: `features.part_model` (web `PART_MODEL`), the piece's read-only Checks section. */
  partModel?: boolean;
  /** AHS-P05.1: `features.editor_3d` (web `EDITOR_3D`), the web 3D editor workspace. */
  editor3d?: boolean;
  /** AHS-P05.10: `?view=3d` (the dashboard's "Open in 3D"); only with `editor3d` on. */
  start3d?: boolean;
}) {
  // One object for the whole visit, so the first editor uses it once and a later one does not.
  const [start] = useState(() => ({ pending: start3d && editor3d }));
  if (fixture)
    return (
      <Plan3dTestHook.Provider value={testHook}>
        <FurnitureFlag.Provider value={furniture}>
          <PartModelFlag.Provider value={partModel}>
            <Editor3DFlag.Provider value={editor3d}>
              <PlacementFlag.Provider value={placement}>
                <FixtureStudio fixture={fixture} />
              </PlacementFlag.Provider>
            </Editor3DFlag.Provider>
          </PartModelFlag.Provider>
        </FurnitureFlag.Provider>
      </Plan3dTestHook.Provider>
    );
  return (
    <Plan3dTestHook.Provider value={testHook}>
      <FurnitureFlag.Provider value={furniture}>
        <PartModelFlag.Provider value={partModel}>
          <Editor3DFlag.Provider value={editor3d}>
            <Editor3DStart.Provider value={start}>
              <PlacementFlag.Provider value={placement}>
                <AccountFlag.Provider
                  value={{
                    enabled: account,
                    openAccountPlanId: account ? openAccountPlanId : null,
                  }}
                >
                  <PlanInterpretersProvider modelPath={modelPath}>
                    <PlanStudioApp
                      generatorV2={generatorV2}
                      simpleAvailable={simple}
                      openPlanId={openPlanId}
                      vastuEngine={vastuEngine}
                      {...(spatial ? { spatial } : {})}
                    />
                    {/* BF-150: the hidden timing readout (`?timing=1` only), for the Simple journey. */}
                    {simple ? <TimingReadout /> : null}
                  </PlanInterpretersProvider>
                </AccountFlag.Provider>
              </PlacementFlag.Provider>
            </Editor3DStart.Provider>
          </Editor3DFlag.Provider>
        </PartModelFlag.Provider>
      </FurnitureFlag.Provider>
    </Plan3dTestHook.Provider>
  );
}
