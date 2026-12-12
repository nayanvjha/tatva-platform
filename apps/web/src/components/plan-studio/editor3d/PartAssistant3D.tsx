'use client';

import { Icon } from '@tatva/icons/web';
import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import studio from '../studio.module.css';
import styles from './assistant3d.module.css';
import {
  ASSIST_COPY as C,
  assistBlock,
  checkLine,
  ERROR_COPY,
  fill,
  findingRows,
} from './part-assistant';
import type { PartAssistant } from './usePartAssistant';

/**
 * AHS-P05.9: the Tatva AI panel of the 3D editor (the column at 1440, the dock tab at 1024, the
 * "Ask Tatva AI" sheet at 768). Presentation only: the state is the editor's `usePartAssistant`.
 * One proposal at a time: the change in words, the checks with an icon and words, the preview in
 * the 3D view, then "Accept change" or "Not this one". Professional adds "Show the commands".
 */
export function PartAssistant3D({
  assistant,
  available,
  viewOnly,
  accountPlanId,
  piece,
  pro,
  onStartSave,
  onBack,
}: {
  assistant: PartAssistant;
  /** `part_model` is on for this site. Off: one honest sentence and the 2D plan's assistant. */
  available: boolean;
  viewOnly: boolean;
  accountPlanId: string | null;
  /** The one selected piece, or null. */
  piece: { id: string; label: string } | null;
  pro: boolean;
  /** "Save to my account" (null when account saving is not available here). */
  onStartSave: (() => void) | null;
  onBack: () => void;
}) {
  const ids = useId();
  const [text, setText] = useState('');
  const [reply, setReply] = useState('');
  const { state } = assistant;
  // A new proposal takes focus at its heading, so the change and its buttons are in view and read.
  const headingRef = useRef<HTMLHeadingElement>(null);
  const proposalId = state.kind === 'proposal' ? state.shown.result.proposal.proposal_id : null;
  useEffect(() => {
    if (proposalId) headingRef.current?.focus();
  }, [proposalId]);
  const block = assistBlock({ available, viewOnly, accountPlanId, pieceId: piece?.id ?? null });

  if (block === 'off')
    return (
      <div className={styles.panel} data-testid="assist3d" data-state="off">
        <p className={styles.note}>{C.off}</p>
        <button type="button" className={studio.btn} onClick={onBack}>
          {C.offAction}
        </button>
      </div>
    );
  if (block === 'view_only' || block === 'account')
    return (
      <div className={styles.panel} data-testid="assist3d" data-state={block}>
        <p className={styles.note}>{block === 'view_only' ? C.viewOnly : C.needAccount}</p>
        {block === 'account' && onStartSave ? (
          <button type="button" className={studio.btn} onClick={onStartSave}>
            {C.saveToAccount}
          </button>
        ) : null}
      </div>
    );

  const submit = (e: FormEvent) => {
    e.preventDefault();
    void assistant.send(text);
  };
  const busy = state.kind === 'sending';
  const asking = state.kind === 'idle' || state.kind === 'sending';

  return (
    <div className={styles.panel} data-testid="assist3d" data-state={state.kind}>
      {piece ? (
        <p className={styles.piece} data-testid="assist3d-piece">
          {fill(C.pieceLine, { piece: piece.label })}
        </p>
      ) : (
        <p className={styles.note}>{C.needPiece}</p>
      )}

      {asking && piece ? (
        <form className={styles.form} onSubmit={submit}>
          <p className={styles.note}>{C.intro}</p>
          <label className={studio.field} htmlFor={`${ids}-text`}>
            <span>{C.label}</span>
          </label>
          <textarea
            id={`${ids}-text`}
            className={studio.textarea}
            value={text}
            maxLength={600}
            rows={2}
            placeholder={C.placeholder}
            onChange={(e) => setText(e.target.value)}
            disabled={busy}
          />
          <button
            type="submit"
            className={studio.btnPrimary}
            disabled={busy || !text.trim()}
            aria-describedby={assistant.needSave ? `${ids}-save` : undefined}
          >
            {C.send}
          </button>
          {assistant.needSave ? (
            <p id={`${ids}-save`} className={styles.status} role="status">
              <Icon name="status-pending" size={16} />
              <span>{C.needSave}</span>
            </p>
          ) : null}
        </form>
      ) : null}

      {state.kind === 'sending' ? (
        <p className={styles.status} role="status" data-testid="assist3d-sending">
          <Icon name="loading" size={16} />
          <span>{C.sending}</span>
        </p>
      ) : null}

      {state.kind === 'question' ? (
        <form
          className={styles.form}
          onSubmit={(e) => {
            e.preventDefault();
            assistant.answer(reply);
            setReply('');
          }}
        >
          <p className={styles.heading}>{C.question}</p>
          <p data-testid="assist3d-question">{state.text}</p>
          <Findings rows={state.findings} />
          <label className={studio.field} htmlFor={`${ids}-reply`}>
            <span>{C.answer}</span>
          </label>
          <input
            id={`${ids}-reply`}
            className={studio.input}
            value={reply}
            maxLength={300}
            onChange={(e) => setReply(e.target.value)}
          />
          <div className={styles.actions}>
            <button type="submit" className={studio.btnPrimary} disabled={!reply.trim()}>
              {C.answerSend}
            </button>
            <button type="button" className={studio.btn} onClick={assistant.reset}>
              {C.askDifferent}
            </button>
          </div>
        </form>
      ) : null}

      {state.kind === 'route' ? (
        <>
          <p className={styles.note}>{C.route}</p>
          <button type="button" className={studio.btn} onClick={assistant.reset}>
            {C.askDifferent}
          </button>
        </>
      ) : null}

      {state.kind === 'proposal' ? (
        <section
          className={styles.proposal}
          aria-labelledby={`${ids}-ptitle`}
          data-testid="assist3d-proposal"
        >
          <h3 id={`${ids}-ptitle`} ref={headingRef} tabIndex={-1} className={styles.heading}>
            {C.proposalTitle}
          </h3>
          {state.shown.lines.length ? (
            <ul className={styles.lines} data-testid="assist3d-lines">
              {state.shown.lines.map((l) => (
                <li key={l}>{l}</li>
              ))}
            </ul>
          ) : (
            <p className={styles.note}>{C.noChange}</p>
          )}
          <h4 className={styles.subheading}>{C.checks}</h4>
          <CheckSummary assistant={assistant} />
          <div className={styles.actions}>
            <button
              type="button"
              className={studio.btnPrimary}
              onClick={() => void assistant.accept()}
              disabled={state.busy}
            >
              {C.accept}
            </button>
            <button
              type="button"
              className={studio.btn}
              onClick={() => void assistant.reject()}
              disabled={state.busy}
            >
              {C.reject}
            </button>
          </div>
          {state.busy ? (
            <p className={styles.status} role="status">
              <Icon name="loading" size={16} />
              <span>{C.accepting}</span>
            </p>
          ) : null}
          <p className={styles.status} data-testid="assist3d-preview-note">
            <Icon name="status-info" size={16} />
            <span>{C.previewNote}</span>
          </p>
          {pro ? (
            <details className={styles.commands} data-testid="assist3d-commands">
              <summary>{C.showCommands}</summary>
              <pre>{JSON.stringify([state.shown.command], null, 2)}</pre>
            </details>
          ) : null}
        </section>
      ) : null}

      {state.kind === 'accepted' || state.kind === 'rejected' ? (
        <>
          <p className={styles.status} role="status" data-testid="assist3d-done">
            <Icon name={state.kind === 'accepted' ? 'status-success' : 'status-info'} size={16} />
            <span>{state.kind === 'accepted' ? C.acceptedNote : C.rejected}</span>
          </p>
          <button type="button" className={studio.btn} onClick={assistant.reset}>
            {C.askDifferent}
          </button>
        </>
      ) : null}

      {state.kind === 'error' ? (
        <>
          <p className={styles.alert} role="alert" data-testid="assist3d-error">
            <Icon name="status-warning" size={16} />
            <span>{ERROR_COPY[state.error]}</span>
          </p>
          <div className={styles.actions}>
            {state.error === 'offline' || state.error === 'conflict' ? (
              <button type="button" className={studio.btn} onClick={assistant.retry}>
                {state.error === 'conflict' ? C.reviewAgain : C.retry}
              </button>
            ) : null}
            <button type="button" className={studio.btn} onClick={assistant.reset}>
              {C.askDifferent}
            </button>
          </div>
        </>
      ) : null}
    </div>
  );
}

function CheckSummary({ assistant }: { assistant: PartAssistant }) {
  const { state } = assistant;
  if (state.kind !== 'proposal') return null;
  const report = state.shown.result.checks;
  const line = checkLine(report);
  const repairs = state.shown.result.repairs ?? 0;
  return (
    <>
      <p className={styles.status} data-testid="assist3d-checks">
        <Icon name={line.icon} size={16} />
        <span>{line.text}</span>
      </p>
      <Findings rows={findingRows(report?.findings)} />
      {repairs > 0 ? <p className={styles.note}>{fill(C.repairs, { n: repairs })}</p> : null}
    </>
  );
}

function Findings({ rows }: { rows: ReturnType<typeof findingRows> }) {
  if (!rows.length) return null;
  return (
    <ul className={styles.findings}>
      {rows.map((f) => (
        <li key={f.id} className={styles.status}>
          <Icon name={f.icon} size={16} />
          <span>
            <strong>{f.word}:</strong> {f.text}
          </span>
        </li>
      ))}
    </ul>
  );
}

export default PartAssistant3D;
