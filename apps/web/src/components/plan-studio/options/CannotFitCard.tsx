'use client';

import type { PlanDisplayUnits } from '@tatva/contracts';
import { type CannotFit, cannotFitView, type RelaxSuggestion } from '@tatva/design';
import { useEffect, useRef } from 'react';
import { RELAX_SHOWN } from '../BriefWizard';
import { HONESTY_LABELS } from '../honesty';
import { OPTIONS_COPY as C, fill } from './copy';
import { relaxPatch } from './options-state';
import styles from './options.module.css';

/** The relax suggestions offered as buttons: those that change the requirements, at most three. */
export function relaxButtons(cf: CannotFit): RelaxSuggestion[] {
  return cf.relax_suggestions.filter((s) => relaxPatch(s) !== null).slice(0, RELAX_SHOWN);
}

/**
 * BF-050: when nothing fits. A plain heading per cause, one sentence with `generateHome`'s own
 * numbers in the person's units, the rule's source when there is one, one button per relax
 * suggestion (at most three) and "Change my answers". Focus moves to the heading when it shows.
 */
export function CannotFitCard({
  cannotFit,
  units,
  onRelax,
  onChangeAnswers,
  busy = false,
}: {
  cannotFit: CannotFit;
  units: PlanDisplayUnits;
  onRelax: (s: RelaxSuggestion) => void;
  onChangeAnswers: () => void;
  busy?: boolean;
}) {
  const headRef = useRef<HTMLHeadingElement>(null);
  useEffect(() => headRef.current?.focus(), [cannotFit]);
  const v = cannotFitView(cannotFit, units);
  const relax = relaxButtons(cannotFit);
  return (
    <section
      className={styles.cannot}
      aria-labelledby="cannot-fit-title"
      data-cause={cannotFit.cause}
    >
      <h2 id="cannot-fit-title" ref={headRef} tabIndex={-1} className={styles.title}>
        {v.heading}
      </h2>
      <p>{v.sentence}</p>
      {v.source ? (
        <p className={styles.small}>{fill(C['cannot_fit.source'], { source: v.source })}</p>
      ) : null}
      <p className={styles.small}>{C['cannot_fit.promise']}</p>
      <h3 className={styles.label}>{C['cannot_fit.choose']}</h3>
      <div className={styles.relaxRow}>
        {relax.map((s) => (
          <button
            key={s.kind + s.label}
            type="button"
            className={styles.btn}
            onClick={() => onRelax(s)}
            disabled={busy}
          >
            {s.label.replace(/\.$/, '')}
          </button>
        ))}
        <button
          type="button"
          className={`${styles.btn} ${styles.btnGhost}`}
          onClick={onChangeAnswers}
          disabled={busy}
        >
          {C['cannot_fit.change_answers']}
        </button>
      </div>
      <p className={styles.honest}>{HONESTY_LABELS.layout}</p>
    </section>
  );
}
