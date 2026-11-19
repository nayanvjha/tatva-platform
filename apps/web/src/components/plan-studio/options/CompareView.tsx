'use client';

import type { HomeRequirements, PlanDisplayUnits } from '@tatva/contracts';
import { compareOptions, optionFacts, optionStrengths } from '@tatva/design';
import { ArrowLeft, Box, ChevronLeft, ChevronRight } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { HONESTY_LABELS } from '../honesty';
import { PHONE_COPY } from '../phone-copy';
import { Compare3D, useWide } from './Compare3D';
import { OPTIONS_COPY as C, fill } from './copy';
import { ChecksPill, OptionThumb } from './OptionCard';
import type { StoredOption } from './options-state';
import styles from './options.module.css';

/**
 * BF-050: compare two or three designs. A panel in the plan area on a laptop, the full height of
 * the screen on a phone; the drawings side by side (stacked on a phone), then the plain
 * differences from `compareOptions`, or one line when the sizes are similar.
 *
 * BF-102: "See both in 3D" with two designs; with three, the person first picks two. The 3D
 * compare (`Compare3D`) replaces this panel until "Back to compare".
 */
export function CompareView({
  options,
  units,
  onBack,
  onChoose,
  requirements = null,
}: {
  options: StoredOption[];
  units: PlanDisplayUnits;
  onBack: () => void;
  onChoose: (o: StoredOption) => void;
  /** BF-102: for the 3D front (the way the person said the house faces). */
  requirements?: HomeRequirements | null;
}) {
  const headRef = useRef<HTMLHeadingElement>(null);
  // BF-150 (D-BF-1503): under 768 px one option at a time, with "Previous option" and "Next
  // option", instead of the drawings stacked one under another.
  const wide = useWide();
  const [at, setAt] = useState(0);
  const shownAt = Math.min(at, Math.max(0, options.length - 1));
  const open3dRef = useRef<HTMLButtonElement>(null);
  const [in3d, setIn3d] = useState(false);
  const back3d = useRef(false);
  // BF-102: with three designs, the two picked for 3D (in the order picked; a third replaces the first).
  const [picked, setPicked] = useState<readonly string[]>(() =>
    options.length === 2 ? options.map((o) => o.key) : [],
  );
  useEffect(() => {
    if (in3d) return;
    if (back3d.current) {
      back3d.current = false;
      open3dRef.current?.focus();
      return;
    }
    headRef.current?.focus();
  }, [in3d]);
  const diffs = compareOptions(options, units);
  const strengths = optionStrengths(options, units);
  const pair = options.filter((o) => picked.includes(o.key));
  if (in3d && pair.length === 2) {
    const [a, b] = pair as [StoredOption, StoredOption];
    const line = (o: StoredOption) => strengths[options.indexOf(o)]?.text ?? '';
    return (
      <Compare3D
        pair={[a, b]}
        strengths={[line(a), line(b)]}
        units={units}
        requirements={requirements}
        onBack={() => {
          back3d.current = true;
          setIn3d(false);
        }}
        onChoose={onChoose}
      />
    );
  }
  const togglePick = (key: string) =>
    setPicked((p) => (p.includes(key) ? p.filter((k) => k !== key) : [...p, key].slice(-2)));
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
        {options.map((o, i) => {
          const f = optionFacts(o, units);
          return (
            <li key={o.key} className={styles.compareItem} hidden={!wide && i !== shownAt}>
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
      {!wide && options.length > 1 ? (
        <div className={styles.comparePager}>
          <button
            type="button"
            className={styles.btn}
            disabled={shownAt === 0}
            onClick={() => setAt(shownAt - 1)}
          >
            <ChevronLeft size={16} aria-hidden="true" />
            {PHONE_COPY['compare.previous_option']}
          </button>
          <span className={styles.small} aria-live="polite">
            {PHONE_COPY['compare.position']
              .replace('{n}', String(shownAt + 1))
              .replace('{total}', String(options.length))}
          </span>
          <button
            type="button"
            className={styles.btn}
            disabled={shownAt === options.length - 1}
            onClick={() => setAt(shownAt + 1)}
          >
            {PHONE_COPY['compare.next_option']}
            <ChevronRight size={16} aria-hidden="true" />
          </button>
        </div>
      ) : null}
      {options.length >= 2 ? (
        <div className={styles.pick3d}>
          {options.length > 2 ? (
            <div role="group" aria-labelledby="compare3d-pick" className={styles.pick3dGroup}>
              <p id="compare3d-pick" className={styles.label}>
                {C['compare3d.pick']}
              </p>
              <div className={styles.toggle}>
                {options.map((o) => (
                  <button
                    key={o.key}
                    type="button"
                    className={`${styles.btn} ${picked.includes(o.key) ? styles.btnPrimary : ''}`}
                    aria-pressed={picked.includes(o.key)}
                    onClick={() => togglePick(o.key)}
                  >
                    {fill(C['compare3d.pick_one'], { letter: o.key })}
                  </button>
                ))}
              </div>
            </div>
          ) : null}
          <button
            ref={open3dRef}
            type="button"
            className={styles.btn}
            disabled={pair.length !== 2}
            onClick={() => setIn3d(true)}
          >
            <Box size={16} aria-hidden="true" />
            {C['compare3d.open']}
          </button>
        </div>
      ) : null}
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
