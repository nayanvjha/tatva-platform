'use client';

/*
 * ARD 09 (prompt 09 E.Frontend web 2 and 4, D-ARD-16): tap to select, and its accessible
 * alternative. When the objects of the base version are ready, each label is a toggle button
 * (selected labels are tinted); a selected label is a `segment` part of the selection. Otherwise
 * one line says why: not set up (drawing still works), loading, failed, or "Find objects" when
 * none were asked for yet. Nothing is rendered while the flag is off (the caller passes null).
 */

import type { WorkspaceSegments } from '@tatva/contracts';
import { useId } from 'react';
import { t } from './workspace-copy';
import styles from './workspace.module.css';

export function SegmentChips({
  segments,
  selected,
  onToggle,
  onFind,
  disabled = false,
}: {
  segments: WorkspaceSegments;
  selected: readonly string[];
  onToggle: (label: string) => void;
  /** Ask for the objects of this version (null: cannot be asked here). */
  onFind: (() => void) | null;
  disabled?: boolean;
}) {
  const headingId = useId();
  switch (segments.state) {
    case 'off':
      return null;
    case 'not_set_up':
      return (
        <p className={styles.help} data-segments="not_set_up">
          {t('ws.edit.segments_unavailable')}
        </p>
      );
    case 'loading':
      return (
        <p className={styles.help} role="status" aria-live="polite" data-segments="loading">
          {t('ws.edit.segments_loading')}
        </p>
      );
    case 'failed':
      return (
        <div className={styles.row} data-segments="failed">
          <p className={styles.help}>{t('ws.edit.segments_failed')}</p>
          {onFind ? (
            <button
              type="button"
              className={styles.iconButton}
              disabled={disabled}
              onClick={onFind}
            >
              {t('ws.edit.retry')}
            </button>
          ) : null}
        </div>
      );
    case 'none':
      return onFind ? (
        <div className={styles.row} data-segments="none">
          <button type="button" className={styles.iconButton} disabled={disabled} onClick={onFind}>
            {t('ws.edit.segments_find')}
          </button>
        </div>
      ) : null;
    case 'ready':
      if (segments.items.length === 0)
        return (
          <p className={styles.help} data-segments="empty">
            {t('ws.edit.segments_failed')}
          </p>
        );
      return (
        <section aria-labelledby={headingId} className={styles.section} data-segments="ready">
          <h3 id={headingId} className={styles.label}>
            {t('ws.edit.objects')}
          </h3>
          <p className={styles.help}>{t('ws.edit.tap_help')}</p>
          <ul className={styles.segmentChips}>
            {segments.items.map((s) => {
              const on = selected.includes(s.label);
              return (
                <li key={s.label}>
                  <button
                    type="button"
                    className={styles.chip}
                    aria-pressed={on}
                    data-label={s.label}
                    disabled={disabled}
                    onClick={() => onToggle(s.label)}
                  >
                    {s.label}
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
      );
  }
}
