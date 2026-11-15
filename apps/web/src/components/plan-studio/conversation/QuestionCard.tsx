'use client';

import { PLAN_CONVERSATION_TEXT_MAX } from '@tatva/contracts';
import { type Ref, useEffect, useId, useRef, useState } from 'react';
import { CONV_COPY as C } from './copy';
import styles from './conversation.module.css';
import { Picture } from './pictures';

export interface QuestionCardOption {
  id: string;
  label: string;
}

/**
 * BF-021: one essential question as a card. While it is open: the question, the picture options
 * as buttons (a decorative drawing and the label, which is the button's name) in a group named by
 * the question, then "I'm not sure" and "Type my answer", which opens a one-line box in the card.
 * Once answered it is read-only and shows the answer. Only one card is open at a time.
 */
export function QuestionCard({
  question,
  options,
  open,
  answer,
  error,
  disabled = false,
  questionRef,
  onChoose,
  onNotSure,
  onType,
  typeLabel,
  skipLabel,
  onSkip,
}: {
  question: string;
  options: readonly QuestionCardOption[];
  open: boolean;
  /** The read-only answer line ("Your answer: Two floors"), once answered. */
  answer: string | null;
  /** "I could not read that as an answer..." or "That answer could not be used...". */
  error: string | null;
  disabled?: boolean;
  /** The question text, which takes focus when the question arrives. */
  questionRef?: Ref<HTMLParagraphElement>;
  onChoose: (optionId: string) => void;
  onNotSure: () => void;
  onType: (text: string) => void;
  /** BF-121: the type button's label where it is not "Type my answer" ("Type the city"). */
  typeLabel?: string;
  /** BF-121: an optional question also offers "Skip". */
  skipLabel?: string;
  onSkip?: () => void;
}) {
  const qid = useId();
  const inputId = useId();
  const [typing, setTyping] = useState(false);
  const [text, setText] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (typing) inputRef.current?.focus();
  }, [typing]);

  return (
    <div className={styles.qcard} data-open={open ? 'true' : 'false'}>
      <p id={qid} ref={questionRef} tabIndex={-1} className={styles.qtext}>
        {question}
      </p>
      {open ? (
        <>
          {options.length ? (
            <div role="group" aria-labelledby={qid} className={styles.qoptions}>
              {options.map((o) => (
                <button
                  key={o.id}
                  type="button"
                  className={styles.qoption}
                  disabled={disabled}
                  onClick={() => onChoose(o.id)}
                >
                  <Picture id={o.id} />
                  <span>{o.label}</span>
                </button>
              ))}
            </div>
          ) : null}
          <div className={styles.row}>
            <button
              type="button"
              className={`${styles.btn} ${styles.btnGhost}`}
              disabled={disabled}
              onClick={onNotSure}
            >
              {C['question.not_sure']}
            </button>
            {onSkip && skipLabel ? (
              <button
                type="button"
                className={`${styles.btn} ${styles.btnGhost}`}
                disabled={disabled}
                onClick={onSkip}
              >
                {skipLabel}
              </button>
            ) : null}
            {!typing ? (
              <button
                type="button"
                className={`${styles.btn} ${styles.btnGhost}`}
                disabled={disabled}
                onClick={() => setTyping(true)}
              >
                {typeLabel ?? C['question.type']}
              </button>
            ) : null}
          </div>
          {typing ? (
            <form
              className={styles.qtype}
              noValidate
              onSubmit={(e) => {
                e.preventDefault();
                const words = text.trim();
                if (!words || disabled) return;
                onType(words);
              }}
            >
              <label className={styles.label} htmlFor={inputId}>
                {C['question.type_label']}
              </label>
              <div className={styles.composerRow}>
                <input
                  ref={inputRef}
                  id={inputId}
                  className={styles.field}
                  type="text"
                  maxLength={PLAN_CONVERSATION_TEXT_MAX}
                  value={text}
                  onChange={(e) => setText(e.target.value)}
                />
                <button type="submit" className={styles.btn} disabled={disabled || !text.trim()}>
                  {C['question.use_answer']}
                </button>
              </div>
            </form>
          ) : null}
          {error ? (
            <p className={styles.qerror} role="alert">
              {error}
            </p>
          ) : null}
        </>
      ) : answer ? (
        <p className={styles.qanswer}>{answer}</p>
      ) : null}
    </div>
  );
}
