'use client';

import type { HomeRequirements, PlanDisplayUnits } from '@tatva/contracts';
import {
  checksStatus,
  MF_RECTANGLE_NOTE_START,
  optionAlt,
  optionFacts,
  vastuSummary,
} from '@tatva/design';
import {
  BedDouble,
  CircleCheck,
  CircleDashed,
  Maximize2,
  Ruler,
  TriangleAlert,
} from 'lucide-react';
import type { Ref } from 'react';
import { PlanThumb } from '../PlanThumb';
import { OPTIONS_COPY as C, fill } from './copy';
import type { StoredOption } from './options-state';
import styles from './options.module.css';

/** The plan drawing of an option: one thumbnail, or one per floor on a home with floors. */
export function OptionThumb({ option }: { option: StoredOption }) {
  const alt = optionAlt(option);
  const levels = option.scene.levels.filter((l) =>
    option.scene.nodes.some((n) => n.level_id === l.id),
  );
  if (levels.length <= 1) return <PlanThumb scene={option.scene} label={alt} />;
  return (
    <span className={styles.floors}>
      {levels.map((l) => (
        <span key={l.id} className={styles.floor}>
          <PlanThumb scene={option.scene} levelId={l.id} label={`${alt}. ${l.name}`} />
          <span className={styles.caption}>{l.name}</span>
        </span>
      ))}
    </span>
  );
}

/** The checks status as a pill: words, an icon and a colour (never colour alone). */
export function ChecksPill({ option }: { option: StoredOption }) {
  const s = checksStatus(option);
  return (
    <span className={`${styles.pill} ${s.status === 'ok' ? styles.pillOk : styles.pillWarn}`}>
      {s.status === 'ok' ? (
        <CircleCheck size={16} aria-hidden="true" />
      ) : (
        <TriangleAlert size={16} aria-hidden="true" />
      )}
      <span>{s.text}</span>
    </span>
  );
}

/**
 * BF-050: one option card. Thumbnail, the measured strength line, bedrooms, built-up area, the
 * checks status, the Vastu line when Vastu was asked for, "See it larger" and "Choose". No score,
 * no rule id and no engine name. The strength line is part of the card's accessible name.
 */
export function OptionCard({
  option,
  strength,
  units,
  requirements,
  onChoose,
  onLarger,
  cardRef,
  busy = false,
  current = false,
  changes,
}: {
  option: StoredOption;
  strength: string;
  units: PlanDisplayUnits;
  requirements: HomeRequirements | null;
  onChoose: () => void;
  onLarger: () => void;
  cardRef?: Ref<HTMLElement>;
  busy?: boolean;
  /** BF-051: the current design's card (first, marked; its button keeps it). */
  current?: boolean;
  /** BF-051: what changed against the current design, one line each (calculated). */
  changes?: readonly string[];
}) {
  const f = optionFacts(option, units);
  const checks = checksStatus(option);
  const vastu = vastuSummary(option, requirements);
  // EC-014 (D-EC-1402): a home on floors built on the largest rectangle inside the plot says so.
  const plotNote =
    option.reasons?.find((r) => r.text.startsWith(MF_RECTANGLE_NOTE_START))?.text ?? null;
  const name = current ? C['regen.current_name'] : fill(C['options.name'], { letter: option.key });
  const headId = `opt-${option.key}-name`;
  const strengthId = `opt-${option.key}-strength`;
  return (
    <article
      ref={cardRef}
      className={current ? `${styles.card} ${styles.cardCurrent}` : styles.card}
      aria-labelledby={`${headId} ${strengthId}`}
      tabIndex={-1}
      data-option={option.key}
      data-current={current ? '' : undefined}
    >
      <div className={styles.thumbBox}>
        <OptionThumb option={option} />
      </div>
      <h3 id={headId} className={styles.cardTitle}>
        {name}
      </h3>
      <p id={strengthId} className={styles.strength}>
        {strength}
      </p>
      <ul className={styles.facts}>
        <li>
          <BedDouble size={20} aria-hidden="true" />
          <span>{f.bedrooms_text}</span>
        </li>
        {f.built_up ? (
          <li>
            <Ruler size={20} aria-hidden="true" />
            <span>{fill(C['options.area_units'], { area: f.built_up })}</span>
          </li>
        ) : null}
        <li>
          <ChecksPill option={option} />
        </li>
        {checks.plot_limits === 'not_checked' ? (
          <li>
            <span className={`${styles.pill} ${styles.pillInfo}`}>
              <CircleDashed size={16} aria-hidden="true" />
              <span>{C['options.plot_not_checked']}</span>
            </span>
          </li>
        ) : null}
      </ul>
      {changes && changes.length ? (
        <div className={styles.changes}>
          <p className={styles.changesTitle}>{C['regen.what_changed']}</p>
          <ul className={styles.factsPlain}>
            {changes.map((c) => (
              <li key={c}>{c}</li>
            ))}
          </ul>
        </div>
      ) : null}
      {vastu ? <p className={styles.vastu}>{vastu}</p> : null}
      {plotNote ? (
        <p className={styles.vastu} data-testid="plot-rectangle-note">
          {plotNote}
        </p>
      ) : null}
      <div className={styles.cardActions}>
        <button
          type="button"
          className={`${styles.btn} ${styles.btnGhost}`}
          aria-label={
            current
              ? `${C['options.larger']}: ${C['regen.current_name']}`
              : fill(C['options.larger_aria'], { letter: option.key })
          }
          onClick={onLarger}
        >
          <Maximize2 size={16} aria-hidden="true" />
          {C['options.larger']}
        </button>
        <button
          type="button"
          className={`${styles.btn} ${styles.btnBlock}`}
          aria-label={
            current
              ? C['regen.keep_current']
              : fill(C[changes ? 'regen.choose_aria' : 'options.choose_aria'], {
                  letter: option.key,
                })
          }
          onClick={onChoose}
          disabled={busy}
        >
          {current ? C['regen.keep_current'] : C['options.choose']}
        </button>
      </div>
    </article>
  );
}
