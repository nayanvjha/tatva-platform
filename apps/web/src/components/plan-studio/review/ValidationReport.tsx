'use client';

import type { PlanFinding, PlanScene, PlanValidationReport } from '@tatva/contracts';
import { CHECKS_SCREENING_LINE, checksView, planElementNames, REVIEW_COPY } from '@tatva/design';
import { Printer } from 'lucide-react';
import { useMemo } from 'react';
import { ChecksList } from '../ChecksList';
import styles from '../studio.module.css';

/**
 * DS-053 item 16 with BF-141 item 5: the check report. It reuses the BF-120 finding cards and the
 * screening line, adds the light and air table and how the lengths were measured, and names the
 * rules version. "Download the check report" prints the same view (browser print, A4, the
 * disclaimer on the first and last page; `@media print` in `studio.module.css`). Tokens only.
 */
const SOURCE_WORDS: Record<string, string> = {
  user: 'typed or drawn by you',
  ai_estimate: 'estimated',
  extracted: 'read from an uploaded plan',
  calibrated: 'traced on a scaled plan',
  sensor: 'measured, not yet confirmed on site',
  site_verified: 'measured on site by a professional',
};

export function findingsOfReport(report: PlanValidationReport): PlanFinding[] {
  return report.sections.flatMap((s) =>
    s.findings.map((f) => ({
      rule_id: f.rule_id,
      severity: f.severity,
      basis: f.basis,
      message: f.message,
      element_ids: f.element_ids,
      source: f.source,
      ...(f.level_id ? { level_id: f.level_id } : {}),
    })),
  );
}

export function ValidationReport({
  report,
  scene,
  reviewNotes,
  onShowOnPlan,
}: {
  report: PlanValidationReport;
  scene: PlanScene;
  reviewNotes?: ReadonlyMap<string, string[]>;
  onShowOnPlan?: (elementIds: string[], levelId: string | null) => void;
}) {
  const view = useMemo(
    () => checksView(scene, findingsOfReport(report), { separateVastu: false }),
    [scene, report],
  );
  const names = useMemo(() => planElementNames(scene), [scene]);
  const generated = new Date(report.generated_at).toLocaleString('en-IN', {
    dateStyle: 'long',
    timeStyle: 'short',
    timeZone: 'Asia/Kolkata',
  });
  return (
    <article className={styles.reportView} data-testid="check-report" aria-label="Check report">
      <header className={styles.reportHeader}>
        <h2 className={styles.h3}>{report.title}</h2>
        <p className={styles.muted}>
          {report.version ? `Version ${report.version}. ` : 'On this device. '}
          Checked on {generated} with the rules {report.rules_version}.
        </p>
        <p className={styles.reportDisclaimer}>{report.disclaimer}</p>
        <button
          type="button"
          className={`${styles.btn} ${styles.reportPrint}`}
          onClick={() => window.print()}
          data-testid="report-download"
        >
          <Printer size={16} aria-hidden="true" /> {REVIEW_COPY.downloadReport}
        </button>
      </header>
      <ul className={styles.reportSummary} aria-label="Summary">
        <li>{report.summary.errors} to fix</li>
        <li>{report.summary.warnings} to look at</li>
        <li>{report.summary.info} notes</li>
      </ul>
      <p className={styles.checksScreening}>{CHECKS_SCREENING_LINE}</p>
      <ChecksList
        view={view}
        names={names}
        {...(onShowOnPlan ? { onShowOnPlan } : { onShowOnPlan: () => {} })}
        {...(reviewNotes ? { reviewNotes } : {})}
      />
      <section aria-label="Light and air by room">
        <h3 className={styles.h3}>Light and air by room</h3>
        <table className={styles.reportTable}>
          <thead>
            <tr>
              <th scope="col">Room</th>
              <th scope="col">Floor (m²)</th>
              <th scope="col">Windows (m²)</th>
              <th scope="col">Windows to floor</th>
            </tr>
          </thead>
          <tbody>
            {report.light_air.map((r) => (
              <tr key={`${r.level_id}-${r.room_id}`}>
                <th scope="row">{r.room}</th>
                <td>{r.floor_m2}</td>
                <td>{r.glazed_m2}</td>
                <td>
                  {Math.round(r.ratio * 100)}%
                  {r.needed_ratio
                    ? ` (one eighth is ${Math.round(r.needed_ratio * 1000) / 10}%)`
                    : ''}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
      <section aria-label="How the lengths were measured">
        <h3 className={styles.h3}>How the lengths were measured</h3>
        <ul>
          {report.measurements.map((m) => (
            <li key={m.source}>
              {m.count} {SOURCE_WORDS[m.source] ?? m.source}
            </li>
          ))}
        </ul>
      </section>
      <p className={styles.reportDisclaimer}>{report.disclaimer}</p>
    </article>
  );
}
