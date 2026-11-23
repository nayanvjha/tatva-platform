'use client';

import type { PlanScene } from '@tatva/contracts';
import {
  assembleSnapshotReport,
  assembleSpatialIndex,
  recommendationsForIndex,
  selectFindings,
} from '@tatva/design';
import { useMemo, useState } from 'react';
import { SpatialFindingsPanel } from './SpatialFindingsPanel';
import { SpatialIndexPanel } from './SpatialIndexPanel';
import { SpatialReportView } from './SpatialReportView';
import { SpatialRecommendationsPanel } from './SpatialRecommendationsPanel';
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
}

export function SpatialSection({
  scene,
  city,
  flags,
  planTitle,
  onShowOnPlan,
  showOnPlan,
  onToggleShowOnPlan,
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

  if (!flags.index && !flags.findings && !flags.recommendations && !flags.report) return null;

  return (
    <div className={styles.section} data-testid="spatial-section">
      {flags.index && <SpatialIndexPanel index={index} />}
      {flags.findings && (
        <SpatialFindingsPanel
          findings={findings}
          onShowOnPlan={onShowOnPlan}
          showOnPlan={showOnPlan}
          onToggleShowOnPlan={onToggleShowOnPlan}
        />
      )}
      {flags.recommendations && (
        <SpatialRecommendationsPanel recommendations={recommendations} />
      )}
      {flags.report && report && <SpatialReportView report={report} />}
    </div>
  );
}
