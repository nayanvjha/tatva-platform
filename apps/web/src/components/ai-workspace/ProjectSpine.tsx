'use client';

/*
 * AI3-14: the left panel of the Studio layout (42/04 section 4.1, "left project spine: steps and
 * versions"). The project steps come from `spineSteps` (the project data only); each step is a
 * button that shows that part of the same project (the photo, the designs, the saved version, the
 * Spec or Checks tab). Below the steps the page passes the room, the versions and the design
 * settings it already builds, so nothing is a second copy of the project.
 */

import { useId, type ReactNode } from 'react';
import { STATE_WORDS, UX_COPY, type SpineStep, type SpineStepId } from './studio-ux';
import styles from './workspace.module.css';

export function ProjectSteps({
  steps,
  onStep,
}: {
  steps: readonly SpineStep[];
  onStep: (id: SpineStepId) => void;
}) {
  const headingId = useId();
  return (
    <section className={styles.section} aria-labelledby={headingId} data-studio-steps="">
      <h2 id={headingId} className={styles.label}>
        {UX_COPY.stepsTitle}
      </h2>
      <ol className={styles.spine}>
        {steps.map((s) => (
          <li key={s.id}>
            <button
              type="button"
              className={styles.spineStep}
              data-step={s.id}
              data-state={s.state}
              aria-current={s.state === 'now' ? 'step' : undefined}
              onClick={() => onStep(s.id)}
            >
              <span className={styles.spineText}>
                <span>{s.label}</span>
                <span className={styles.meta}>{s.detail}</span>
              </span>
              <span className={`${styles.badge} ${s.state === 'now' ? styles.badgeCurrent : ''}`}>
                {STATE_WORDS[s.state]}
              </span>
            </button>
          </li>
        ))}
      </ol>
    </section>
  );
}

/** A titled block of the left panel (the room, the versions, the design settings). */
export function SpineSection({ title, children }: { title: string; children: ReactNode }) {
  const headingId = useId();
  return (
    <section className={styles.section} aria-labelledby={headingId}>
      <h2 id={headingId} className={styles.label}>
        {title}
      </h2>
      {children}
    </section>
  );
}
