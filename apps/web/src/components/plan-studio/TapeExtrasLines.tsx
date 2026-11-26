'use client';

import type { PlanAnalysis } from '@tatva/design';
import styles from './studio.module.css';
import { TAPE_EXTRAS_HINT, tapeExtras } from './tape-words';

/** G-22 (`features.plan_tape_measure`): the clear distance and area lines in the measure panel. */
export function TapeExtrasLines({
  analysis,
  points,
}: {
  analysis: Pick<PlanAnalysis, 'walls'>;
  points: readonly { x: number; y: number }[];
}) {
  const t = tapeExtras(analysis, points);
  return (
    <>
      {t.clear ? <span data-testid="tape-clear">{t.clear}</span> : null}
      {t.area ? <strong data-testid="tape-area">{t.area}</strong> : null}
      {t.clear || t.area ? <span className={styles.caption}>{t.precision}</span> : null}
      {!t.clear && !t.area ? <span className={styles.caption}>{TAPE_EXTRAS_HINT}</span> : null}
    </>
  );
}
