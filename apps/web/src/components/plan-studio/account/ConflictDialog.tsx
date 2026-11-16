'use client';

import { useEffect, useRef, useState } from 'react';
import styles from '../studio.module.css';

/** DS-010 conflict dialog with BF-081 item 5's two choices. */
export const CONFLICT_COPY = {
  title: 'This design was changed somewhere else',
  body: 'This design was saved from another browser or tab after you opened it. Choose which version to keep. Nothing is deleted: the other version stays in your account history.',
  keep: 'Keep my changes as a new version',
  take: 'Use the other version',
  take_note: 'Your changes are kept as a copy in this browser.',
  working: 'Saving your choice',
} as const;

/**
 * DS-010 (D-DS row, REVIEW): on 409 `DESIGN_VERSION_CONFLICT`. It needs a choice, so Escape does
 * not close it (autosave stays paused until the member picks one). Rendered as an always-open
 * native dialog region so focus moves into it.
 */
export function ConflictDialog({
  onKeepMine,
  onTakeTheirs,
}: {
  onKeepMine: () => Promise<void>;
  onTakeTheirs: () => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const first = useRef<HTMLButtonElement>(null);
  useEffect(() => first.current?.focus(), []);
  const run = (fn: () => Promise<void>) => {
    setBusy(true);
    void fn().finally(() => setBusy(false));
  };
  return (
    <div className={styles.accountBackdrop}>
      <div
        className={styles.dialog}
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="tatva-conflict-title"
        aria-describedby="tatva-conflict-body"
        data-testid="conflict-dialog"
      >
        <div className={styles.dialogBody}>
          <h2 id="tatva-conflict-title" className={styles.cardTitle}>
            {CONFLICT_COPY.title}
          </h2>
          <p id="tatva-conflict-body" className={styles.muted}>
            {CONFLICT_COPY.body}
          </p>
          {busy ? (
            <p className={styles.muted} role="status">
              {CONFLICT_COPY.working}
            </p>
          ) : null}
          <div className={styles.column}>
            <button
              type="button"
              className={`${styles.btn} ${styles.btnPrimary}`}
              disabled={busy}
              ref={first}
              onClick={() => run(onKeepMine)}
            >
              {CONFLICT_COPY.keep}
            </button>
            <button
              type="button"
              className={styles.btn}
              disabled={busy}
              onClick={() => run(onTakeTheirs)}
            >
              {CONFLICT_COPY.take}
            </button>
            <p className={styles.muted}>{CONFLICT_COPY.take_note}</p>
          </div>
        </div>
      </div>
    </div>
  );
}
