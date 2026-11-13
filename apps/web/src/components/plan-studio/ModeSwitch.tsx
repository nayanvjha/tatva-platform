'use client';

import type { Ref } from 'react';
import type { PlanMode } from './prefs';
import styles from './studio.module.css';

/** BF-011: words from the BF-010 copy deck (`mode.advanced`, `mode.simple`). */
export const MODE_LABEL = {
  advanced: 'Advanced editing',
  simple: 'Back to simple view',
} as const;

/** What the polite live region says after a switch (BF-011 requirement 4). */
export const MODE_ANNOUNCEMENT: Record<PlanMode, string> = {
  advanced: 'Advanced editing is on',
  simple: 'Simple view is on',
};

/**
 * BF-011: the switch between Simple and Advanced editing. In Simple mode it is a secondary button
 * "Advanced editing"; in Advanced mode it is "Back to simple view", placed first in the top bar's
 * right group so it is always visible. It holds no state: `PlanStudioApp` owns the mode
 * (D-BF-0115), and the editor keeps focus on the switch after it changes.
 */
export function ModeSwitch({
  mode,
  onSwitch,
  ref,
}: {
  mode: PlanMode;
  onSwitch: (next: PlanMode) => void;
  ref?: Ref<HTMLButtonElement>;
}) {
  const next: PlanMode = mode === 'simple' ? 'advanced' : 'simple';
  return (
    <button
      ref={ref}
      type="button"
      className={`${styles.btn} ${styles.modeSwitch}`}
      data-testid="plan-mode-switch"
      onClick={() => onSwitch(next)}
    >
      {mode === 'simple' ? MODE_LABEL.advanced : MODE_LABEL.simple}
    </button>
  );
}
