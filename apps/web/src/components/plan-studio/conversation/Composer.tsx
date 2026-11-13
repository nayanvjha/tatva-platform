'use client';

import { PLAN_CONVERSATION_TEXT_MAX } from '@tatva/contracts';
import { ArrowUp } from 'lucide-react';
import { type Ref, useId } from 'react';
import { CONV_COPY as C } from './copy';
import styles from './conversation.module.css';

/**
 * BF-020: the message box and the one bronze button (Send). Enter sends; Shift and Enter makes a
 * new line. The words live in `Conversation`, so a failed read can put them back.
 */
export function Composer({
  value,
  onChange,
  onSend,
  busy,
  fieldRef,
}: {
  value: string;
  onChange: (text: string) => void;
  onSend: () => void;
  /** True while Tatva reads or makes designs: Send waits. */
  busy: boolean;
  fieldRef?: Ref<HTMLTextAreaElement>;
}) {
  const id = useId();
  return (
    <form
      className={styles.composer}
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        if (!busy) onSend();
      }}
    >
      <label className={styles.label} htmlFor={id}>
        {C['conv.composer_label']}
      </label>
      <div className={styles.composerRow}>
        <textarea
          ref={fieldRef}
          id={id}
          className={styles.field}
          rows={2}
          maxLength={PLAN_CONVERSATION_TEXT_MAX}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              if (!busy) onSend();
            }
          }}
        />
        <button
          type="submit"
          className={`${styles.btn} ${styles.btnPrimary}`}
          disabled={busy || !value.trim()}
        >
          <ArrowUp size={16} aria-hidden="true" />
          {C['conv.send']}
        </button>
      </div>
    </form>
  );
}
