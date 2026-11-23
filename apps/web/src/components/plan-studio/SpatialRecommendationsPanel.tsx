'use client';

import type { SpatialFeasibility, SpatialRecommendation } from '@tatva/contracts';
import styles from './spatial-index.module.css';

/**
 * SI-005: the read-only recommendations list. Each finding becomes a concrete correction; the easy,
 * no-building-work fixes come first and the structural ones are marked "needs a professional"
 * (D-SI-09). Nothing applies automatically: the person makes the change in the editor and the index
 * is recomputed on save (the rescore, a later surface). Presentational only: it takes the
 * recommendations the deterministic `@tatva/design` engine ranked (`recommendationsForIndex`).
 */

const FEASIBILITY_WORD: Record<SpatialFeasibility, string> = {
  easy: 'Easy',
  moderate: 'Moderate',
  professional: 'Professional needed',
};

function RecItem({ rec }: { rec: SpatialRecommendation }) {
  return (
    <li className={styles.item} data-testid="si-recommendation">
      <div className={styles.pillarTop}>
        <span className={styles.statement}>{rec.title}</span>
        <span className={styles.impact}>+{rec.estimatedImpact.toFixed(1)} est.</span>
      </div>
      <p className={styles.reason}>{rec.detail}</p>
      <div className={styles.meta}>
        <span className={styles.chip}>{FEASIBILITY_WORD[rec.feasibility]}</span>
        <span className={styles.chip}>{rec.kind}</span>
        {rec.needsProfessionalReview && (
          <span className={styles.review}>needs professional review</span>
        )}
      </div>
    </li>
  );
}

export function SpatialRecommendationsPanel({
  recommendations,
}: {
  recommendations: readonly SpatialRecommendation[];
}) {
  const nonStructural = recommendations.filter((r) => r.kind !== 'structural');
  const structural = recommendations.filter((r) => r.kind === 'structural');
  return (
    <section className={styles.section} aria-label="Spatial recommendations">
      <div>
        <h3 className={styles.sectionTitle}>What you could change</h3>
        <p className={styles.lead}>
          Easy fixes first. Nothing changes on its own: make the change in the editor and the score
          updates. Estimated gains, never a promise.
        </p>
      </div>
      {recommendations.length === 0 ? (
        <p className={styles.empty}>No changes to suggest yet.</p>
      ) : (
        <>
          {nonStructural.length > 0 && (
            <ul className={styles.list}>
              {nonStructural.map((r) => (
                <RecItem key={r.id} rec={r} />
              ))}
            </ul>
          )}
          {structural.length > 0 && (
            <div className={styles.structuralGroup}>
              <p className={styles.groupNote}>Needs a professional</p>
              <ul className={styles.list}>
                {structural.map((r) => (
                  <RecItem key={r.id} rec={r} />
                ))}
              </ul>
            </div>
          )}
        </>
      )}
    </section>
  );
}
