'use client';

import type { HomeRequirements, PlanDisplayUnits } from '@tatva/contracts';
import { optionFacts, optionStrengths } from '@tatva/design';
import { ChevronLeft, ChevronRight, Columns3 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { HONESTY_LABELS } from '../honesty';
import { Modal } from '../Modal';
import { OPTIONS_COPY as C, fill } from './copy';
import { CompareView } from './CompareView';
import { ChecksPill, OptionCard, OptionThumb } from './OptionCard';
import type { StoredOption } from './options-state';
import styles from './options.module.css';

/**
 * BF-050: up to three option cards, in the order `generateHome` returns them. Three in a row on a
 * laptop, two columns on a tablet, one card per screen on a phone with "1 of 3" dots and Previous
 * and Next (D-BF-0502). "Compare designs" with two or more. Focus moves to the first card when
 * the options arrive.
 */
export function OptionCards({
  options,
  units,
  requirements,
  onChoose,
  busy = false,
}: {
  options: StoredOption[];
  units: PlanDisplayUnits;
  requirements: HomeRequirements | null;
  onChoose: (o: StoredOption) => void;
  busy?: boolean;
}) {
  const shown = options.slice(0, 3);
  const strengths = optionStrengths(shown, units);
  const [comparing, setComparing] = useState(false);
  const [larger, setLarger] = useState<StoredOption | null>(null);
  const [at, setAt] = useState(0);
  const firstRef = useRef<HTMLElement>(null);
  const trackRef = useRef<HTMLUListElement>(null);
  const compareRef = useRef<HTMLButtonElement>(null);
  const backToCompare = useRef(false);

  // The parent remounts this list for new options (its `key`), so focus moves on arrival.
  useEffect(() => {
    firstRef.current?.focus();
  }, []);
  useEffect(() => {
    if (!comparing && backToCompare.current) {
      backToCompare.current = false;
      compareRef.current?.focus();
    }
  }, [comparing]);

  const go = (i: number) => {
    const n = Math.max(0, Math.min(shown.length - 1, i));
    setAt(n);
    const track = trackRef.current;
    const card = track?.children[n] as HTMLElement | undefined;
    const still =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (track && card && typeof track.scrollTo === 'function')
      track.scrollTo({
        left: card.offsetLeft - track.offsetLeft,
        behavior: still ? 'auto' : 'smooth',
      });
  };

  if (comparing)
    return (
      <CompareView
        options={shown}
        units={units}
        onBack={() => {
          backToCompare.current = true;
          setComparing(false);
        }}
        onChoose={onChoose}
      />
    );

  const fewer = shown.length < 3;
  const lf = larger ? optionFacts(larger, units) : null;
  return (
    <section className={styles.options} aria-labelledby="options-title">
      <div className={styles.spread}>
        <div>
          <h2 id="options-title" className={styles.title}>
            {shown.length === 1
              ? C['options.title_one']
              : fill(fewer ? C['options.title_fewer'] : C['options.title'], {
                  n: String(shown.length),
                })}
          </h2>
          <p className={styles.sub}>{fewer ? C['options.fewer_why'] : C['options.sub']}</p>
        </div>
        {shown.length >= 2 ? (
          <button
            ref={compareRef}
            type="button"
            className={styles.btn}
            onClick={() => setComparing(true)}
          >
            <Columns3 size={16} aria-hidden="true" />
            {C['options.compare']}
          </button>
        ) : null}
      </div>
      <ul
        ref={trackRef}
        className={styles.track}
        aria-label={C['options.list_aria']}
        data-count={shown.length}
        onScroll={(e) => {
          const t = e.currentTarget;
          if (t.clientWidth > 0) setAt(Math.round(t.scrollLeft / t.clientWidth));
        }}
      >
        {shown.map((o, i) => (
          <li key={o.key} className={styles.slide}>
            <OptionCard
              option={o}
              strength={strengths[i]!.text}
              units={units}
              requirements={requirements}
              onChoose={() => onChoose(o)}
              onLarger={() => setLarger(o)}
              cardRef={i === 0 ? firstRef : undefined}
              busy={busy}
            />
          </li>
        ))}
      </ul>
      {shown.length > 1 ? (
        <div className={styles.pager}>
          <button
            type="button"
            className={styles.btn}
            onClick={() => go(at - 1)}
            disabled={at <= 0}
          >
            <ChevronLeft size={16} aria-hidden="true" />
            {C['options.prev']}
          </button>
          <span className={styles.dots} aria-live="polite">
            {shown.map((o, i) => (
              <span
                key={o.key}
                className={i === at ? styles.dotOn : styles.dot}
                aria-hidden="true"
              />
            ))}
            <span>
              {fill(C['options.position'], { i: String(at + 1), n: String(shown.length) })}
            </span>
          </span>
          <button
            type="button"
            className={styles.btn}
            onClick={() => go(at + 1)}
            disabled={at >= shown.length - 1}
          >
            {C['options.next']}
            <ChevronRight size={16} aria-hidden="true" />
          </button>
        </div>
      ) : null}
      <p className={styles.honest}>
        {HONESTY_LABELS.layout}. {C['options.honest']}
      </p>
      <Modal
        open={larger !== null}
        onClose={() => setLarger(null)}
        title={larger ? fill(C['options.name'], { letter: larger.key }) : ''}
        wide
      >
        {larger && lf ? (
          <div className={styles.larger}>
            <div className={styles.largerThumb}>
              <OptionThumb option={larger} />
            </div>
            <p>{larger.description}</p>
            <ul className={styles.factsPlain}>
              <li>{f2(lf.bedrooms_text, lf.bathrooms_text)}</li>
              {lf.built_up ? <li>{fill(C['options.area_units'], { area: lf.built_up })}</li> : null}
              {lf.living ? <li>{`${C['options.living']}: ${lf.living}`}</li> : null}
              {lf.master ? <li>{`${C['options.master']}: ${lf.master}`}</li> : null}
              {lf.kitchen ? <li>{lf.kitchen}</li> : null}
              {lf.open_space ? <li>{`${C['options.open_space']}: ${lf.open_space}`}</li> : null}
            </ul>
            <ChecksPill option={larger} />
            <p className={styles.honest}>{HONESTY_LABELS.layout}</p>
          </div>
        ) : null}
      </Modal>
    </section>
  );
}

const f2 = (a: string, b: string) => `${a}, ${b}`;
