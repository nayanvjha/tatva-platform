'use client';

import type { PlanScene, SpatialIndex, SpatialNote } from '@tatva/contracts';
import { SPATIAL_BAND_LABELS, SPATIAL_PILLAR_LABELS } from '@tatva/contracts';
import { assembleSpatialIndex } from '@tatva/design';
import styles from './spatial-index.module.css';

/**
 * SI-002: the read-only, uncalibrated Spatial Intelligence index. It shows the overall 0 to 10
 * score and band, each pillar's sub-score with its method and confidence and one plain reason, and
 * the pillars that are not yet assessed (never faked). It carries the honest line that the index is
 * an estimate and not a professional assessment, which stays until architect calibration (SI-008);
 * `index.assessmentWordingAllowed` is false in this phase, enforced by the contract.
 *
 * Presentational only: it takes an already-assembled index. `SpatialIndexView` below computes one
 * for a scene in the browser on the deterministic `@tatva/design` engine (the plan studio sends
 * nothing to a server).
 */

const NOTE_COPY: Record<SpatialNote, string> = {
  solar_unknown_city: 'Set the city to estimate direct sunlight for each room.',
  solar_unknown_north: 'Set true north to estimate sunlight and orientation.',
  no_brief: 'Some scores need the plan brief; they are shown as not yet assessed.',
  vastu_off: 'Vastu is off, so it is not scored. A preference, not a building rule.',
};

export function SpatialIndexPanel({ index }: { index: SpatialIndex }) {
  const assessed = index.pillars.filter((p) => p.status === 'assessed');
  const pending = index.pillars.filter((p) => p.status === 'pending');
  return (
    <section className={styles.panel} aria-label="Spatial Intelligence index">
      <header className={styles.head}>
        <div className={styles.overall}>
          <span className={styles.score} data-testid="si-overall">
            {index.overall === null ? 'Not scored' : index.overall.toFixed(1)}
          </span>
          <span className={styles.outOf}>/ 10</span>
        </div>
        <div>
          <p className={styles.band}>
            {index.band ? SPATIAL_BAND_LABELS[index.band] : 'Not enough to score yet'}
          </p>
          <p className={styles.caveat}>
            Estimated from the plan. Not a professional assessment.
          </p>
        </div>
      </header>

      <ul className={styles.pillars}>
        {assessed.map((p) => (
          <li key={p.key} className={styles.pillar}>
            <div className={styles.pillarTop}>
              <span className={styles.pillarName}>{SPATIAL_PILLAR_LABELS[p.key]}</span>
              <span className={styles.pillarValue}>{(p.value ?? 0).toFixed(1)}</span>
            </div>
            <div className={styles.bar} role="presentation">
              <div className={styles.barFill} style={{ width: `${(p.value ?? 0) * 10}%` }} />
            </div>
            <div className={styles.meta}>
              <span className={styles.chip} data-method={p.method}>
                {p.method}
              </span>
              <span className={styles.chip}>confidence: {p.confidence}</span>
              {p.needsProfessionalReview && (
                <span className={styles.review}>needs professional review</span>
              )}
            </div>
            <p className={styles.reason}>{p.reason}</p>
          </li>
        ))}
      </ul>

      {pending.length > 0 && (
        <div className={styles.pending}>
          <p className={styles.pendingHead}>Not yet assessed</p>
          <ul>
            {pending.map((p) => (
              <li key={p.key} className={styles.pendingItem}>
                <span>{SPATIAL_PILLAR_LABELS[p.key]}</span>
                <span className={styles.pendingReason}>{p.reason}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {index.notes.length > 0 && (
        <ul className={styles.notes}>
          {index.notes.map((n) => (
            <li key={n}>{NOTE_COPY[n]}</li>
          ))}
        </ul>
      )}
    </section>
  );
}

/**
 * Computes the index for a scene in the browser and renders it. `city` comes from the home project;
 * `facing`/`north` are read from the scene by the engine. Deterministic, no network.
 */
export function SpatialIndexView({ scene, city }: { scene: PlanScene; city?: string | null }) {
  const index = assembleSpatialIndex(scene, { city });
  return <SpatialIndexPanel index={index} />;
}
