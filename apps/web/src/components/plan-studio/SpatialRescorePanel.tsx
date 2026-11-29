'use client';

import type { SpatialRescore } from '@tatva/contracts';
import { SPATIAL_BAND_LABELS, SPATIAL_PILLAR_LABELS } from '@tatva/contracts';
import styles from './spatial-index.module.css';

/**
 * SI-005: the before/after comparison shown after a saved edit (D-SI-10). It reads the engine's
 * `rescore` of two index snapshots and shows how the overall score, the band and each pillar moved.
 * Estimated, never a promise: a gain here is what the deterministic model expects from the change,
 * not a measured result. Shown only when a prior saved version exists.
 */

function arrow(delta: number | null): string {
  if (delta === null || delta === 0) return '–';
  return delta > 0 ? '↑' : '↓';
}

function signed(delta: number | null): string {
  if (delta === null) return '';
  const r = Math.round(delta * 10) / 10;
  return `${r > 0 ? '+' : ''}${r.toFixed(1)}`;
}

export function SpatialRescorePanel({ rescore }: { rescore: SpatialRescore }) {
  const moved = rescore.pillars.filter((p) => p.delta !== null && p.delta !== 0);
  return (
    <section className={styles.section} aria-label="Spatial score change">
      <div>
        <h3 className={styles.sectionTitle}>Since your last save</h3>
        <p className={styles.lead}>
          How the estimate moved after your change. An estimate, never a promise.
        </p>
      </div>

      <div className={styles.head}>
        <div className={styles.overall}>
          <span className={styles.score} data-testid="si-rescore-overall">
            {rescore.overallAfter === null ? 'Not scored' : rescore.overallAfter.toFixed(1)}
          </span>
          <span className={styles.outOf}>/ 10</span>
        </div>
        <div>
          <p className={styles.band}>
            {arrow(rescore.overallDelta)} {signed(rescore.overallDelta)} overall
          </p>
          <p className={styles.caveat}>
            {rescore.overallBefore === null ? 'Not scored' : rescore.overallBefore.toFixed(1)}{' '}
            before
            {rescore.bandBefore !== rescore.bandAfter && rescore.bandAfter
              ? ` · now ${SPATIAL_BAND_LABELS[rescore.bandAfter]}`
              : ''}
          </p>
        </div>
      </div>

      {moved.length > 0 ? (
        <ul className={styles.compactPillars}>
          {moved.map((p) => (
            <li key={p.key} className={styles.compactPillar} data-testid="si-rescore-pillar">
              <span>
                {arrow(p.delta)} {SPATIAL_PILLAR_LABELS[p.key]}
              </span>
              <span className={styles.pillarValue}>{signed(p.delta)}</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className={styles.empty}>No change to the scored pillars.</p>
      )}
    </section>
  );
}
