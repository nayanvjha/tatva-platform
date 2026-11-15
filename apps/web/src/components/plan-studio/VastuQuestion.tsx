'use client';

import type { Facing, HomeRequirements, RequirementPatch } from '@tatva/contracts';
import { VASTU_QUESTION_OPTIONS, VASTU_VIEW_COPY } from '@tatva/design';
import { useState } from 'react';
import styles from './studio.module.css';

/** BF-193: the chip line words (copy deck `vastu.chip_*`, BF-193). */
export const VASTU_CHIP_COPY = {
  not_chosen: 'Vastu: not chosen yet',
  set_direction: 'Set the front direction',
  direction_label: 'Which way the front of the house faces',
  site_plan: 'I have a site plan',
  assumed_north: VASTU_VIEW_COPY.assumed_north,
} as const;

const FACINGS: [Facing, string][] = [
  ['north', 'North'],
  ['east', 'East'],
  ['south', 'South'],
  ['west', 'West'],
];

const MODES = ['follow', 'practical', 'off'] as const;

/** The patch for one chip: the value with its label as the quote. */
export function chipPatch(
  field: 'vastu_mode' | 'facing',
  value: (typeof MODES)[number] | Facing,
  label: string,
): RequirementPatch {
  return field === 'vastu_mode'
    ? { vastu_mode: value as (typeof MODES)[number], quotes: [{ field, quote: label }] }
    : { facing: value as Facing, quotes: [{ field, quote: label }] };
}

/** True when the Vastu chip line shows: the mode is unknown and its question was not asked. */
export const showVastuChips = (req: HomeRequirements, asked: readonly string[]): boolean =>
  req.vastu_mode === 'unknown' && !asked.includes('vastu_mode');

/** True when the direction chip shows: Vastu is wanted, the facing is unknown and not asked. */
export const showDirectionChip = (req: HomeRequirements, asked: readonly string[]): boolean =>
  (req.vastu_mode === 'follow' || req.vastu_mode === 'practical') &&
  req.facing === null &&
  !asked.includes('facing');

/**
 * BF-193 (D-BF-1930, REVIEW): when the four-question budget is used up, the Vastu and direction
 * questions are not asked as cards. They show here, as lines on the understanding card: "Vastu:
 * not chosen yet" with the three answers as one-tap chips, and "Set the front direction", which
 * opens the four sides. A chip is the person's answer ("You said"); it asks nothing new.
 */
export function VastuChipLine({
  requirements,
  asked,
  disabled = false,
  onPatch,
}: {
  requirements: HomeRequirements;
  asked: readonly string[];
  disabled?: boolean;
  onPatch: (patch: RequirementPatch) => void;
}) {
  const [sides, setSides] = useState(false);
  const vastu = showVastuChips(requirements, asked);
  const direction = showDirectionChip(requirements, asked);
  if (!vastu && !direction) return null;
  return (
    <div className={styles.vastuLine} data-testid="vastu-chip-line">
      {vastu ? (
        <>
          <p>{VASTU_CHIP_COPY.not_chosen}</p>
          <div className={styles.vastuChips} role="group" aria-label={VASTU_CHIP_COPY.not_chosen}>
            {MODES.map((m) => (
              <button
                key={m}
                type="button"
                className={`${styles.chip} ${styles.vastuChip}`}
                disabled={disabled}
                onClick={() => onPatch(chipPatch('vastu_mode', m, VASTU_QUESTION_OPTIONS[m]))}
              >
                {VASTU_QUESTION_OPTIONS[m]}
              </button>
            ))}
          </div>
        </>
      ) : null}
      {direction ? (
        sides ? (
          <div
            className={styles.vastuChips}
            role="group"
            aria-label={VASTU_CHIP_COPY.direction_label}
          >
            {FACINGS.map(([f, label]) => (
              <button
                key={f}
                type="button"
                className={`${styles.chip} ${styles.vastuChip}`}
                disabled={disabled}
                onClick={() => onPatch(chipPatch('facing', f, label))}
              >
                {label}
              </button>
            ))}
          </div>
        ) : (
          <div className={styles.vastuChips}>
            <button
              type="button"
              className={`${styles.chip} ${styles.vastuChip}`}
              disabled={disabled}
              onClick={() => setSides(true)}
            >
              {VASTU_CHIP_COPY.set_direction}
            </button>
          </div>
        )
      ) : null}
    </div>
  );
}
