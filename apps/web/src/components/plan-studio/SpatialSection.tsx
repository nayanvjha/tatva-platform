'use client';

import type {
  PlanScene,
  SpatialExplainResult,
  SpatialIndex,
  SpatialRescore,
} from '@tatva/contracts';
import {
  assembleSnapshotReport,
  assembleSpatialIndex,
  type CaptureState,
  isConfirmedForScoring,
  recommendationsForIndex,
  rescore,
  selectFindings,
} from '@tatva/design';
import { useEffect, useMemo, useRef, useState } from 'react';
import { SpatialCaptureConfirm } from './SpatialCaptureConfirm';
import { SpatialFindingsPanel } from './SpatialFindingsPanel';
import { SpatialIndexPanel } from './SpatialIndexPanel';
import { SpatialReportView } from './SpatialReportView';
import { SpatialRecommendationsPanel } from './SpatialRecommendationsPanel';
import { SpatialRescorePanel } from './SpatialRescorePanel';
import { type SpatialSimLayer, SpatialSimulationPanel } from './SpatialSimulationPanel';
import styles from './spatial-index.module.css';

/**
 * The live Spatial Intelligence section for the Plan Studio. It computes the index, findings,
 * recommendations and the Snapshot report for the current scene in the browser, on the deterministic
 * `@tatva/design` engine (the plan studio sends nothing to a server, and no model is involved). Each
 * part is shown only when its feature flag is on, so staging can show the full section while
 * production stays off (EC-003). The index itself is never shown as a professional assessment until
 * architect calibration (SI-008).
 */
export interface SpatialFlags {
  index: boolean;
  findings: boolean;
  recommendations: boolean;
  report: boolean;
  simulation: boolean;
  capture: boolean;
  /** PS-02 (`features.mvx_plan_scale_gate`): scale set only from a typed length. */
  scaleGate?: boolean;
  /** G-21 (`features.plan_input`): read DXF and PDF lines, sketch mode, confidence bands. */
  input?: boolean;
  /** PS-06 (`features.mvx_plan_upload_in_project`): save an uploaded plan into a home project. */
  uploadInProject?: boolean;
  /** G-22 (`features.plan_ceilings`): ceilings, door leaves and the sun by time of day in 3D. */
  ceilings?: boolean;
  /** Scenario 2 W3.03 (`features.plan_modules`): the kitchen cabinet configurator. */
  modules?: boolean;
  /** Scenario 2 W3.05 (`features.plan_panels`): the wall panel tool. */
  panels?: boolean;
  /** G-22 (`features.plan_saved_cameras`): "Save this view" and the saved views list in 3D. */
  cameras?: boolean;
  /** G-22 (`features.plan_tape_measure`): running dimensions along every wall in 2D. */
  runningDims?: boolean;
  /** G-23 (`features.plan_export_ifc`): the IFC4 export. */
  exportIfc?: boolean;
  /** G-23 (`features.plan_export_boq_xlsx`): the BOQ spreadsheet export. */
  exportXlsx?: boolean;
}

/** SI-007: the simulation controls, held by the editor (it owns the overlay the canvas draws). */
export interface SpatialSimControls {
  layer: SpatialSimLayer;
  onLayer: (l: SpatialSimLayer) => void;
  hour: number;
  onHour: (h: number) => void;
  hourLabels: readonly string[];
  sunAvailable: boolean;
}

export function SpatialSection({
  scene,
  city,
  flags,
  planTitle,
  onShowOnPlan,
  showOnPlan,
  onToggleShowOnPlan,
  committedVersion,
  sim,
  capture,
  onExplain,
}: {
  scene: PlanScene;
  city?: string | null;
  flags: SpatialFlags;
  planTitle: string;
  onShowOnPlan?: (roomId: string, levelId: string | null) => void;
  /** SI-004: whether the findings overlay is currently drawn on the plan. */
  showOnPlan?: boolean;
  /** SI-004: toggle the findings overlay on the plan (all room-scoped findings at once). */
  onToggleShowOnPlan?: () => void;
  /** SI-005: bumps when a new version is saved; rolls the before/after rescore baseline (D-SI-10). */
  committedVersion?: number;
  /** SI-007: the simulation layer controls (the editor owns the overlay drawn on the canvas). */
  sim?: SpatialSimControls;
  /** SI-003: the confirm-geometry gate for an uploaded plan. Absent for a Studio plan (confirmed). */
  capture?: {
    needs: boolean;
    state: CaptureState;
    onChange: (next: CaptureState) => void;
    /** PS-02: open the calibrate tool from the scale row. */
    onSetScale?: () => void;
  };
  /** SI-008: explain a finding in plain words (account plans only). */
  onExplain?: (findingId: string) => Promise<SpatialExplainResult | null>;
}) {
  // Captured once, so the report's generatedAt is stable across re-renders (the engine is pure).
  const [generatedAt] = useState(() => new Date().toISOString());
  const index = useMemo(() => assembleSpatialIndex(scene, { city }), [scene, city]);
  const findings = useMemo(
    () => (flags.findings || flags.report ? selectFindings(index) : []),
    [index, flags.findings, flags.report],
  );
  const recommendations = useMemo(
    () => (flags.recommendations ? recommendationsForIndex(index) : []),
    [index, flags.recommendations],
  );
  const report = useMemo(
    () => (flags.report ? assembleSnapshotReport(index, { planTitle, generatedAt }) : null),
    [index, flags.report, planTitle, generatedAt],
  );

  // SI-005: on each saved version (committedVersion bump) roll the baseline and compare against the
  // previous saved snapshot. The first saved version has no prior, so no before/after is shown.
  const [rescoreResult, setRescoreResult] = useState<SpatialRescore | null>(null);
  const baselineRef = useRef<SpatialIndex | null>(null);
  useEffect(() => {
    if (!flags.recommendations || committedVersion === undefined) return;
    const prev = baselineRef.current;
    baselineRef.current = index;
    setRescoreResult(prev ? rescore(prev, index) : null);
    // Roll the baseline only on a new saved version, never on every index recompute (D-SI-10).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [committedVersion, flags.recommendations]);

  if (
    !flags.index &&
    !flags.findings &&
    !flags.recommendations &&
    !flags.report &&
    !flags.simulation
  )
    return null;

  // SI-003: an uploaded plan is not scored until it is confirmed (D-SI-05). Show the checklist, not
  // a guessed score. Gated behind the capture flag; Studio plans never reach this branch.
  if (
    flags.capture &&
    capture?.needs &&
    !isConfirmedForScoring(scene, capture.state, { scaleGate: flags.scaleGate })
  ) {
    return (
      <div className={styles.section} data-testid="spatial-section">
        <SpatialCaptureConfirm
          scene={scene}
          state={capture.state}
          onChange={capture.onChange}
          scaleGate={flags.scaleGate}
          onSetScale={capture.onSetScale}
        />
      </div>
    );
  }

  return (
    <div className={styles.section} data-testid="spatial-section">
      {flags.index && <SpatialIndexPanel index={index} />}
      {flags.findings && (
        <SpatialFindingsPanel
          findings={findings}
          onShowOnPlan={onShowOnPlan}
          showOnPlan={showOnPlan}
          onToggleShowOnPlan={onToggleShowOnPlan}
          onExplain={onExplain}
        />
      )}
      {flags.recommendations && rescoreResult && <SpatialRescorePanel rescore={rescoreResult} />}
      {flags.recommendations && <SpatialRecommendationsPanel recommendations={recommendations} />}
      {flags.simulation && sim && (
        <SpatialSimulationPanel
          layer={sim.layer}
          onLayer={sim.onLayer}
          hour={sim.hour}
          onHour={sim.onHour}
          hourLabels={sim.hourLabels}
          sunAvailable={sim.sunAvailable}
        />
      )}
      {flags.report && report && <SpatialReportView report={report} />}
    </div>
  );
}
