'use client';

import type { SpatialSnapshotReport } from '@tatva/contracts';
import { SPATIAL_BAND_LABELS, SPATIAL_PILLAR_LABELS } from '@tatva/contracts';
import styles from './spatial-index.module.css';

/**
 * SI-006: the read-only, on-screen Spatial Snapshot. It shows the one-page content the engine
 * assembled (`assembleSnapshotReport`): the overall score and band, the assessed pillars, the top
 * findings, one non-structural correction, and the honest limitations note of what a desk review
 * cannot see. It never presents an estimate as measured, nor the score as a professional assessment
 * (`uncalibrated` true, `assessmentWordingAllowed` false, enforced by the contract). The downloadable
 * PDF reuses the export pipeline and is a later step, so there is no download button here yet.
 */

export function SpatialReportView({ report }: { report: SpatialSnapshotReport }) {
  return (
    <section className={styles.section} aria-label="Spatial Snapshot report">
      <div className={styles.reportHead}>
        <h3 className={styles.reportTitle}>Spatial Snapshot</h3>
        <p className={styles.reportMeta}>{report.planTitle}</p>
      </div>

      <div className={styles.head}>
        <div className={styles.overall}>
          <span className={styles.score} data-testid="si-report-overall">
            {report.overall === null ? '—' : report.overall.toFixed(1)}
          </span>
          <span className={styles.outOf}>/ 10</span>
        </div>
        <div>
          <p className={styles.band}>
            {report.band ? SPATIAL_BAND_LABELS[report.band] : 'Not enough to score yet'}
          </p>
          <p className={styles.caveat}>Estimated from the plan. Not a professional assessment.</p>
        </div>
      </div>

      {report.pillars.length > 0 && (
        <ul className={styles.compactPillars}>
          {report.pillars.map((p) => (
            <li key={p.key} className={styles.compactPillar}>
              <span>{SPATIAL_PILLAR_LABELS[p.key]}</span>
              <span className={styles.pillarValue}>{(p.value ?? 0).toFixed(1)}</span>
            </li>
          ))}
        </ul>
      )}

      {report.findings.length > 0 && (
        <ul className={styles.list}>
          {report.findings.map((f) => (
            <li key={f.id} className={styles.compactPillar} data-testid="si-report-finding">
              <span>{f.statement}</span>
            </li>
          ))}
        </ul>
      )}

      {report.correction && (
        <div className={styles.item}>
          <span className={styles.groupNote}>One thing to try</span>
          <span className={styles.statement}>{report.correction.title}</span>
          <p className={styles.reason}>{report.correction.detail}</p>
        </div>
      )}

      <p className={styles.limitations}>{report.limitationsNote}</p>
      <p className={styles.pdfNote}>A downloadable PDF of this Snapshot is coming soon.</p>
    </section>
  );
}
