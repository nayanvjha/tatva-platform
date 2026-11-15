'use client';

import type { RegeneratePreference } from '@tatva/contracts';
import { RefreshCw } from 'lucide-react';
import { OPTIONS_COPY as C, fill } from './copy';
import styles from './options.module.css';

/** The four chips on screen (spec item 10); the reader can ask for the other two in words. */
export const REGEN_CHIPS: readonly RegeneratePreference[] = [
  'bigger_living',
  'lower_cost',
  'more_light',
  'vastu',
];

const CHIP_KEY = {
  bigger_living: 'regen.chip.bigger_living',
  lower_cost: 'regen.chip.lower_cost',
  more_light: 'regen.chip.more_light',
  vastu: 'regen.chip.vastu',
} as const;

/**
 * BF-051: "Show me other designs" and four preference chips (toggle buttons with a pressed state,
 * at least 44 px, wrapping on a phone with no sideways scroll), with the active locks in words
 * ("Kept: pooja room, outside walls."). At most three preferences, as the contract allows.
 */
export function RegenerateBar({
  prefer,
  onPrefer,
  onRun,
  kept,
  busy = false,
}: {
  prefer: readonly RegeneratePreference[];
  onPrefer: (next: RegeneratePreference[]) => void;
  onRun: () => void;
  kept: readonly string[];
  busy?: boolean;
}) {
  const toggle = (p: RegeneratePreference) =>
    onPrefer(prefer.includes(p) ? prefer.filter((x) => x !== p) : [...prefer, p].slice(0, 3));
  return (
    <div className={styles.regenBar} data-regenerate-bar="">
      <ul className={styles.regenChips} aria-label={C['regen.chips_aria']}>
        {REGEN_CHIPS.map((p) => {
          const on = prefer.includes(p);
          return (
            <li key={p}>
              <button
                type="button"
                className={on ? `${styles.regenChip} ${styles.regenChipOn}` : styles.regenChip}
                aria-pressed={on}
                disabled={busy || (!on && prefer.length >= 3)}
                onClick={() => toggle(p)}
              >
                {C[CHIP_KEY[p as keyof typeof CHIP_KEY]]}
              </button>
            </li>
          );
        })}
      </ul>
      <button
        type="button"
        className={`${styles.btn} ${styles.btnPrimary}`}
        onClick={onRun}
        disabled={busy}
      >
        <RefreshCw size={16} aria-hidden="true" />
        {C['regen.button']}
      </button>
      {kept.length ? (
        <p className={styles.honest}>{fill(C['regen.kept'], { kept: kept.join(', ') })}</p>
      ) : null}
    </div>
  );
}
