'use client';

import {
  REVISION_REASON_CONSENT_WORDS,
  REVISION_REASON_LABELS,
  REVISION_REASON_PROMPT,
  REVISION_REASON_SKIP,
  REVISION_REASON_THANKS,
  RevisionReasonCode,
} from '@tatva/contracts';
import { useState } from 'react';
import styles from './canvas.module.css';

/**
 * AI3-12: the one-tap "Why did you change it?" picker a professional sees after saving canvas
 * version 2 or later. One click sends the reason; Skip keeps nothing. The click is the consent for
 * that one answer, so the words say what Tatva keeps. A failed send closes quietly: the version is
 * already saved.
 */
export function RevisionReasonPicker({
  send,
  onDone,
}: {
  send: (code: RevisionReasonCode) => Promise<boolean>;
  onDone: () => void;
}) {
  const [state, setState] = useState<'asking' | 'sending' | 'thanks'>('asking');
  if (state === 'thanks')
    return (
      <p className={styles.muted} role="status" data-testid="revision-reason-thanks">
        {REVISION_REASON_THANKS}
      </p>
    );
  const pick = (code: RevisionReasonCode) => {
    if (state !== 'asking') return;
    setState('sending');
    void send(code).then(
      (ok) => (ok ? setState('thanks') : onDone()),
      () => onDone(),
    );
  };
  return (
    <fieldset className={styles.commentForm} data-testid="revision-reason-picker">
      <legend className={styles.panelTitle}>{REVISION_REASON_PROMPT}</legend>
      <p className={styles.muted}>{REVISION_REASON_CONSENT_WORDS}</p>
      <div role="group" aria-label={REVISION_REASON_PROMPT}>
        {RevisionReasonCode.options.map((code) => (
          <button
            key={code}
            type="button"
            className={styles.textButton}
            disabled={state === 'sending'}
            onClick={() => pick(code)}
          >
            {REVISION_REASON_LABELS[code]}
          </button>
        ))}
      </div>
      <button
        type="button"
        className={styles.textButton}
        disabled={state === 'sending'}
        onClick={onDone}
      >
        {REVISION_REASON_SKIP}
      </button>
    </fieldset>
  );
}
