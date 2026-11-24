'use client';

import type { InterpretReader, InterpretResult, PlanConversationTurn } from '@tatva/contracts';
import { FURNITURE_COPY, FURNITURE_SUGGESTIONS } from '@tatva/design';
import { Icon } from '@tatva/icons/web';
import { type ReactNode, type Ref, useEffect, useRef } from 'react';
import { fallbackOf, MODEL_PATH_COPY, showsFallbackLine } from '@/lib/plan-interpreter';
import { HONESTY_LABELS } from '../honesty';
import { CONV_COPY as C } from './copy';
import styles from './conversation.module.css';
import { linesFromText } from './understanding';
import { UnderstandingCard } from './UnderstandingCard';

/** The honesty label for who read the words (07 section 6, D-BF-0205). */
export const labelFor = (reader: InterpretReader): string =>
  reader === 'rule' ? HONESTY_LABELS.ruleReader : HONESTY_LABELS.model;

/**
 * BF-072 (item 8): a "why" answer that rests on rule ids is labelled "From Tatva's rule table";
 * every other reply by who read the words.
 */
export const labelForResult = (r: InterpretResult): string =>
  r.kind === 'answer' && r.sources.length > 0
    ? r.reader === 'rule'
      ? HONESTY_LABELS.ruleTable
      : HONESTY_LABELS.modelExplained
    : labelFor(r.reader);

/**
 * BF-020: the conversation's messages, as a `log`. Every message says who spoke as visible text,
 * and every Tatva reply carries its honesty label. All text is rendered as text, never as markup.
 * The log's own live announcements are off: `Conversation` announces each new reply once, without
 * the label, through its polite live region.
 */
export function MessageList({
  turns,
  pending,
  onChoose,
  firstOptionRef,
  disabled = false,
  scrollKey,
  renderQuestion,
  renderCard,
  onAdvanced,
  advancedLabel,
}: {
  turns: readonly PlanConversationTurn[];
  /** Words being read now (not yet a turn). */
  pending?: string | null;
  /** An option tap or a suggestion chip: sends these words. */
  onChoose: (text: string) => void;
  /** The first option of the latest question, for focus. */
  firstOptionRef?: Ref<HTMLButtonElement>;
  disabled?: boolean;
  /** Changes when the space for the list changes (sheet height), to keep the newest in view. */
  scrollKey?: string;
  /** BF-021: draws a requirement question (a question turn with a `slot`) as a question card. */
  renderQuestion?: (turn: PlanConversationTurn, index: number) => ReactNode;
  /** BF-032: draws an understanding card live (the editable confirm card); undefined: as saved. */
  renderCard?: (turn: PlanConversationTurn, index: number) => ReactNode;
  /** BF-072: "Use Advanced editing" under "I could not understand that yet" (the workspace). */
  onAdvanced?: () => void;
  advancedLabel?: string;
}) {
  const lastQuestion = turns.findLastIndex((t) => t.result?.kind === 'question');
  const logRef = useRef<HTMLDivElement>(null);
  // The newest message stays in view.
  useEffect(() => {
    const el = logRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [turns.length, pending, scrollKey]);
  return (
    <div
      ref={logRef}
      className={styles.messages}
      role="log"
      aria-live="off"
      aria-label={C['conv.log_aria']}
      tabIndex={0}
    >
      <ol className={styles.list}>
        {turns.map((t, i) => (
          <li
            key={t.id}
            className={`${styles.msg} ${t.from === 'person' ? styles.msgPerson : styles.msgTatva}`}
          >
            <p className={styles.who}>{t.from === 'person' ? C['conv.you'] : C['conv.tatva']}</p>
            {t.from === 'person' ? (
              <p className={styles.body}>{t.text}</p>
            ) : (
              <TatvaBody
                turn={t}
                question={
                  renderQuestion && t.result?.kind === 'question' && t.result.slot
                    ? renderQuestion(t, i)
                    : renderCard && t.result?.kind === 'requirements'
                      ? renderCard(t, i)
                      : undefined
                }
                onChoose={onChoose}
                disabled={disabled}
                optionRef={i === lastQuestion ? firstOptionRef : undefined}
                {...(onAdvanced && advancedLabel ? { onAdvanced, advancedLabel } : {})}
              />
            )}
            {t.from === 'tatva' && t.result ? (
              <p className={styles.honest}>
                <Icon name="status-info" size={16} />
                <span>{labelForResult(t.result)}</span>
              </p>
            ) : null}
            {t.from === 'tatva' && showsFallbackLine(fallbackOf(t.result)) ? (
              // BF-110 (D-BF-1102): the remote reader timed out or failed; the rule-based one answered.
              <p className={styles.honest} data-testid="reader-fallback">
                {MODEL_PATH_COPY.fallback}
              </p>
            ) : null}
          </li>
        ))}
        {pending ? (
          <li className={`${styles.msg} ${styles.msgPerson}`}>
            <p className={styles.who}>{C['conv.you']}</p>
            <p className={styles.body}>{pending}</p>
          </li>
        ) : null}
      </ol>
    </div>
  );
}

function TatvaBody({
  turn,
  question,
  onChoose,
  optionRef,
  disabled,
  onAdvanced,
  advancedLabel,
}: {
  turn: PlanConversationTurn;
  question?: ReactNode;
  onChoose: (text: string) => void;
  optionRef?: Ref<HTMLButtonElement>;
  disabled: boolean;
  onAdvanced?: () => void;
  advancedLabel?: string;
}) {
  const r = turn.result;
  if (!r) return <p className={styles.body}>{turn.text}</p>;
  switch (r.kind) {
    case 'requirements': {
      // BF-032: the live, editable card when the conversation draws one.
      if (question !== undefined) return <>{question}</>;
      // BF-021: the understanding card, kept in the turn's text as it was at that moment.
      const card = linesFromText(turn.text);
      if (card) return <UnderstandingCard lines={card} />;
      const lines = turn.text.split('\n').filter((l) => l.trim());
      return (
        <>
          <p className={styles.body}>{C['understanding.title']}</p>
          <ul className={styles.lines}>
            {lines.map((l, i) => (
              <li key={i}>{l}</li>
            ))}
          </ul>
        </>
      );
    }
    case 'question':
      if (question !== undefined) return <>{question}</>;
      return (
        <>
          <p className={styles.body}>{r.question}</p>
          {r.options?.length ? (
            <ul className={styles.chips}>
              {r.options.map((o, i) => (
                <li key={o.id}>
                  <button
                    type="button"
                    className={styles.option}
                    ref={i === 0 ? optionRef : undefined}
                    disabled={disabled}
                    onClick={() => onChoose(o.label)}
                  >
                    {o.label}
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
        </>
      );
    case 'not_understood': {
      // BF-091: furniture words with a piece the reader does not know get their own sentence.
      const furniture =
        r.suggestions.length === FURNITURE_SUGGESTIONS.length &&
        r.suggestions.every((s, i) => s === FURNITURE_SUGGESTIONS[i]);
      return (
        <>
          <p className={styles.body}>
            {furniture ? FURNITURE_COPY.not_understood : C['not_understood.title']}
          </p>
          {r.suggestions.length ? (
            <>
              {furniture ? null : <p className={styles.body}>{C['not_understood.body']}</p>}
              <ul className={styles.chips}>
                {r.suggestions.slice(0, 3).map((s) => (
                  <li key={s}>
                    <button
                      type="button"
                      className={styles.chip}
                      disabled={disabled}
                      onClick={() => onChoose(s)}
                    >
                      {s}
                    </button>
                  </li>
                ))}
              </ul>
            </>
          ) : null}
          {onAdvanced && advancedLabel ? (
            <button
              type="button"
              className={`${styles.btn} ${styles.btnGhost}`}
              disabled={disabled}
              onClick={onAdvanced}
            >
              {advancedLabel}
            </button>
          ) : null}
        </>
      );
    }
    case 'refusal':
      return <p className={styles.body}>{r.message}</p>;
    case 'commands':
      return <p className={styles.body}>{r.summary}</p>;
    case 'answer':
      return <p className={styles.body}>{r.text}</p>;
  }
}
