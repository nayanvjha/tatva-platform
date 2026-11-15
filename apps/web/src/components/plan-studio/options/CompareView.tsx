'use client';

import type { PlanDisplayUnits } from '@tatva/contracts';
import { compareOptions, optionFacts } from '@tatva/design';
import { ArrowLeft } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { HONESTY_LABELS } from '../honesty';
import { OPTIONS_COPY as C, fill } from './copy';
import { ChecksPill, OptionThumb } from './OptionCard';
import type { StoredOption } from './options-state';
import styles from './options.module.css';

/**
 * BF-050: compare two or three designs. A panel in the plan area on a laptop, the full height of
 * the screen on a phone; the drawings side by side (stacked on a phone), then the plain
 * differences from `compareOptions`, or one line when the sizes are similar.
 */
export function CompareView({
  options,
  units,
  onBack,
  onChoose,
}: {
  options: StoredOption[];
  units: PlanDisplayUnits;
  onBack: () => void;
  onChoose: (o: StoredOption) => void;
}) {
  const headRef = useRef<HTMLHeadingElement>(null);
  useEffect(() => headRef.current?.focus(), []);
  const diffs = compareOptions(options, units);
  return (
    <section
      className={styles.compare}
      aria-labelledby="compare-title"
      onKeyDown={(e) => {
        if (e.key === 'Escape') onBack();
      }}
    >
      <div className={styles.spread}>
        <h2 id="compare-title" ref={headRef} tabIndex={-1} className={styles.title}>
          {C['compare.title']}
        </h2>
        <button type="button" className={`${styles.btn} ${styles.btnGhost}`} onClick={onBack}>
          <ArrowLeft size={16} aria-hidden="true" />
          {C['compare.back']}
        </button>
      </div>
      <ul className={styles.compareGrid} data-count={options.length}>
        {options.map((o) => {
          const f = optionFacts(o, units);
          return (
            <li key={o.key} className={styles.compareItem}>
              <div className={styles.thumbBox}>
                <OptionThumb option={o} />
              </div>
              <h3 className={styles.cardTitle}>{fill(C['options.name'], { letter: o.key })}</h3>
              <p className={styles.small}>
                {f.bedrooms_text}
                {f.built_up ? `, ${fill(C['options.area_units'], { area: f.built_up })}` : ''}
              </p>
              <ChecksPill option={o} />
              <button
                type="button"
                className={`${styles.btn} ${styles.btnBlock}`}
                aria-label={fill(C['options.choose_aria'], { letter: o.key })}
                onClick={() => onChoose(o)}
              >
                {C['options.choose']}
              </button>
            </li>
          );
        })}
      </ul>
      <div className={styles.diffBox}>
        <h3 className={styles.label}>{C['compare.diff_title']}</h3>
        {diffs.length ? (
          <ul className={styles.diffs}>
            {diffs.map((d) => (
              <li key={d.topic}>{d.plain}</li>
            ))}
          </ul>
        ) : (
          <p>{C['compare.same']}</p>
        )}
      </div>
      <p className={styles.honest}>{HONESTY_LABELS.layout}</p>
    </section>
  );
}
