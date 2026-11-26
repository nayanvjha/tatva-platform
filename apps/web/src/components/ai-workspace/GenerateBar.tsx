'use client';

/*
 * Screen 3.8 "Generate footer" in 02-SCREEN-SPECS.md: one full-width button, sticky at the bottom
 * of the settings column (or of the screen below 1024 px), with one line under it: the reason when
 * it cannot run, otherwise the uses line from the payload (omitted when the server sends none).
 * Ctrl+Enter (Cmd+Enter on a Mac) presses it. While disabled it stays focusable (`aria-disabled`)
 * so the reason can be read. One press, one idempotency key, held until the answer comes back.
 * ARD 08: when the newest run used inspiration pictures as words only (`references_as_words`), one
 * more line says so.
 */

import { useEffect, useId, useRef } from 'react';
import { t } from './workspace-copy';
import type { GenState } from './workspace-model';
import styles from './workspace.module.css';

export function GenerateBar({
  state,
  onPress,
  wordsOnly = 0,
  credits = null,
}: {
  state: GenState;
  onPress: () => void;
  /** ARD 08: the newest run's `references_as_words`. */
  wordsOnly?: number;
  /** G-24: "Uses 2 credits. You have 5." from the API while credits are on; null hides it. */
  credits?: string | null;
}) {
  const lineId = useId();
  const press = useRef(onPress);
  const live = useRef(state);
  useEffect(() => {
    press.current = onPress;
    live.current = state;
  });

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Enter' || !(e.ctrlKey || e.metaKey)) return;
      if (live.current.disabled) return;
      e.preventDefault();
      press.current();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  return (
    <>
      <button
        type="button"
        className={styles.genButton}
        aria-disabled={state.disabled || undefined}
        aria-describedby={state.line ? lineId : undefined}
        aria-keyshortcuts="Control+Enter Meta+Enter"
        data-action={state.action}
        onClick={() => {
          if (!state.disabled) onPress();
        }}
      >
        {state.label}
      </button>
      {state.line ? (
        <p id={lineId} className={styles.genLine} role="status" aria-live="polite">
          {state.line}
        </p>
      ) : null}
      {credits ? (
        <p className={styles.genLine} data-note="credits">
          {credits}
        </p>
      ) : null}
      {wordsOnly > 0 ? (
        <p className={styles.genLine} data-note="words-only">
          {wordsOnly === 1
            ? t('ws.refs.words_only_one')
            : t('ws.refs.words_only_many', { n: wordsOnly })}
        </p>
      ) : null}
      {!state.disabled && state.action !== 'sign_in' ? (
        <p className={styles.shortcut}>{t('ws.gen.shortcut')}</p>
      ) : null}
    </>
  );
}
