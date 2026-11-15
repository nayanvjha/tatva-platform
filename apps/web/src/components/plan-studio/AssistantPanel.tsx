'use client';

import type {
  PlanAssistantTurnResult,
  PlanExplanation,
  PlanFinding,
  PlanScene,
} from '@tatva/contracts';
import {
  analysePlan,
  buildProposal,
  explainFinding,
  findingForWhyQuestion,
  type PlanCommand,
  grammarTurn,
  type SelectionSet,
  singleItem,
  validatePlan,
  WHY_NOT_FOUND_REPLY,
} from '@tatva/design';
import { useId, useRef, useState } from 'react';
import { HONESTY_LABELS } from './honesty';
import styles from './studio.module.css';
import { WhyPanel } from './WhyPanel';

/**
 * DS-045 plan assistant panel (sub-tasks 10, 11 and 13; D-DS-263, D-DS-266). The person asks for a
 * change in their own words; the answer comes back as a reply and, when there is a change, a
 * proposal card: the engine's area lines, the checks that appear and disappear, and Apply or
 * Discard. Nothing changes until Apply, which runs the commands through the editor's undo history
 * as one step. Applied proposals are listed under "Assistant changes"; only the latest step can be
 * undone from here (Undo in the toolbar goes further back).
 *
 * The web has no member sign-in yet (DS-008), so the answer always comes from Tatva's fixed reader
 * in the browser (`grammarTurn`), in the same shape the turn route returns. `ask` lets a later
 * signed-in editor call `POST /plans/:id/assistant/turn`; a model answer is labelled as such. A
 * proposal from anywhere is checked again on this plan before the card shows (`buildProposal`).
 */

export type AssistantAsk = (
  text: string,
  plan: PlanScene,
  selection: string[],
) => Promise<PlanAssistantTurnResult>;

/** The fixed reader in the browser (every seed: the `plan_edit` switch is off). */
export const localAsk: AssistantAsk = (text, plan, selection) =>
  Promise.resolve({ ...grammarTurn(text, plan, selection), fallback_reason: 'ai_off' });

export const READER_NOTE = {
  // BF-072 (D-BF-0725): the one reader label, the same words as the Simple workspace.
  grammar: HONESTY_LABELS.ruleReader,
  model: 'Suggested by an AI model; check the preview before you apply',
} as const;

type Stage = 'idle' | 'reading' | 'checking';

interface Message {
  id: number;
  me: boolean;
  text: string;
  reader?: PlanAssistantTurnResult['reader'];
  examples?: string[];
  /** DS-046: a "why" question answered from the rule table. */
  why?: { explanation: PlanExplanation; finding: PlanFinding };
}

interface Card {
  commands: PlanCommand[];
  proposal: NonNullable<PlanAssistantTurnResult['proposal']>;
  reader: PlanAssistantTurnResult['reader'];
}

export interface AssistantEntry {
  id: number;
  at: string;
  summary: string;
  /** The plan the editor held right after this change was applied. */
  after: PlanScene;
}

const time = (iso: string) =>
  new Date(iso).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' });

export function AssistantPanel({
  plan,
  selection,
  present,
  onApply,
  onUndo,
  onPreview,
  ask = localAsk,
}: {
  plan: PlanScene;
  selection: SelectionSet;
  /** The editor's current plan (history present), to tell whether a change is the latest step. */
  present: PlanScene;
  /** Runs the commands as one undoable step; the new plan, or null when the engine refused. */
  onApply: (commands: PlanCommand[], summary: string) => PlanScene | null;
  onUndo: () => void;
  /** The after-state room outlines to show on the canvas while a card is open (null: none). */
  onPreview?: (outlines: { x: number; y: number }[][] | null) => void;
  ask?: AssistantAsk;
}) {
  const inputId = useId();
  const seq = useRef(1);
  const [messages, setMessages] = useState<Message[]>([
    {
      id: 0,
      me: false,
      text: 'Tell me one change at a time, in your own words. I show you the change and the checks first, and change nothing until you press Apply.',
    },
  ]);
  const [text, setText] = useState('');
  const [stage, setStage] = useState<Stage>('idle');
  const [card, setCard] = useState<Card | null>(null);
  const [entries, setEntries] = useState<AssistantEntry[]>([]);
  const one = singleItem(selection);
  const selectedRoom = one?.kind === 'room' ? plan.rooms.find((r) => r.id === one.id) : undefined;
  const selectedIds = selection.items.map((i) => i.id);

  const say = (m: Omit<Message, 'id'>) =>
    setMessages((list) => [...list, { ...m, id: seq.current++ }]);

  const showCard = (next: Card | null) => {
    setCard(next);
    if (!onPreview) return;
    if (!next) return onPreview(null);
    const built = buildProposal(plan, next.commands, next.proposal.summary);
    if (!built.ok) return onPreview(null);
    const an = analysePlan(built.after);
    onPreview(
      an.rooms
        .filter((r) => next.proposal.room_ids.includes(r.room.id) && r.polygon)
        .map((r) => r.polygon!),
    );
  };

  const send = async (value: string) => {
    const t = value.trim();
    if (!t || stage !== 'idle') return;
    setText('');
    showCard(null);
    say({ me: true, text: t });
    // DS-046 (sub-task 10): a "why" question that names a room with a check is explained from
    // the rule table in the browser; any other "why" gets the fixed answer. No model is asked.
    const why = findingForWhyQuestion(t, plan, validatePlan(plan));
    if (why) {
      if (why.finding)
        say({
          me: false,
          text: `Here is why ${why.finding.rule_id} is raised.`,
          reader: 'grammar',
          why: { explanation: explainFinding(why.finding, plan), finding: why.finding },
        });
      else say({ me: false, text: WHY_NOT_FOUND_REPLY, reader: 'grammar' });
      return;
    }
    setStage('reading');
    let res: PlanAssistantTurnResult;
    try {
      res = await ask(t, plan, selectedIds);
    } catch {
      setStage('idle');
      say({ me: false, text: 'That could not be read just now. Your text is kept; try again.' });
      setText(t);
      return;
    }
    setStage('checking');
    const extra = res.fallback_reason === 'model_timeout' ? ' The AI model took too long.' : '';
    if (!res.proposal) {
      setStage('idle');
      say({
        me: false,
        text: `${res.reply}${res.ask ? ` ${res.ask.text}` : ''}${extra}`,
        reader: res.reader,
        ...(res.examples ? { examples: res.examples } : {}),
      });
      return;
    }
    // Checked again on the plan as it is now, in the browser (the plan may have changed).
    const commands = res.proposal.commands as unknown as PlanCommand[];
    const built = buildProposal(plan, commands, res.proposal.summary);
    setStage('idle');
    if (!built.ok) {
      say({ me: false, text: `That cannot be done: ${built.error}`, reader: res.reader });
      return;
    }
    say({ me: false, text: `${res.reply}${extra}`, reader: res.reader });
    showCard({ commands, proposal: built.proposal, reader: res.reader });
  };

  const apply = () => {
    if (!card || card.proposal.apply_blocked) return;
    const after = onApply(card.commands, card.proposal.summary);
    if (!after) {
      say({ me: false, text: 'The editor could not make that change. Nothing changed.' });
      showCard(null);
      return;
    }
    const at = new Date().toISOString();
    setEntries((list) => [
      { id: seq.current++, at, summary: card.proposal.summary, after },
      ...list,
    ]);
    say({ me: false, text: 'Applied. The checks have run again; Undo takes it back.' });
    showCard(null);
  };

  const discard = () => {
    showCard(null);
    say({ me: false, text: 'Discarded. Nothing changed.' });
  };

  const busy = stage !== 'idle';
  return (
    <div className={`${styles.panel} ${styles.panelGrow}`}>
      <p className={styles.caption} aria-label="What this room refers to">
        {selectedRoom ? (
          <span className={styles.selChip}>This room: {selectedRoom.name}</span>
        ) : (
          <span className={styles.selChip}>No room selected</span>
        )}
      </p>
      <div className={styles.chat} aria-live="polite">
        {messages.map((m) => (
          <div key={m.id} className={m.me ? styles.bubbleMe : styles.bubbleAi}>
            <p className={styles.bubbleText}>{m.text}</p>
            {m.why ? (
              <WhyPanel
                explanation={m.why.explanation}
                findings={[m.why.finding]}
                label={`Why ${m.why.finding.rule_id}`}
              />
            ) : null}
            {m.reader ? <p className={styles.readerNote}>{READER_NOTE[m.reader]}</p> : null}
            {m.examples ? (
              <div
                className={styles.chips}
                role="group"
                aria-label="Phrases the fixed reader reads"
              >
                {m.examples.slice(0, 6).map((x) => (
                  <button
                    key={x}
                    type="button"
                    className={styles.chip}
                    disabled={busy}
                    onClick={() => void send(x)}
                  >
                    {x}
                  </button>
                ))}
              </div>
            ) : null}
          </div>
        ))}
        {busy ? (
          <p className={styles.caption} role="status">
            {stage === 'reading' ? 'Reading your request' : 'Checking the change'}
          </p>
        ) : null}
      </div>
      {card ? (
        <section className={styles.preview} aria-label="Proposed change">
          <strong>Proposed change</strong>
          <p className={styles.muted}>{card.proposal.summary}</p>
          <ul className={styles.list} aria-label="What changes">
            {card.proposal.lines.map((l, i) => (
              <li key={i} className={styles.muted}>
                {l}
              </li>
            ))}
          </ul>
          {card.proposal.findings_added.length ? (
            <ul className={styles.list} aria-label="Checks that appear">
              {card.proposal.findings_added.map((f, i) => (
                <li key={i} className={f.severity === 'error' ? styles.error : styles.muted}>
                  New: {f.rule_id}: {f.message}
                </li>
              ))}
            </ul>
          ) : null}
          {card.proposal.findings_removed.length ? (
            <ul className={styles.list} aria-label="Checks that clear">
              {card.proposal.findings_removed.map((f, i) => (
                <li key={i} className={styles.muted}>
                  Clears: {f.rule_id}: {f.message}
                </li>
              ))}
            </ul>
          ) : null}
          {card.proposal.apply_blocked ? (
            <p className={styles.error} id={`${inputId}-blocked`}>
              {card.proposal.apply_blocked}
            </p>
          ) : null}
          <div className={styles.row}>
            <button
              type="button"
              className={styles.btnPrimary}
              onClick={apply}
              disabled={Boolean(card.proposal.apply_blocked)}
              aria-describedby={card.proposal.apply_blocked ? `${inputId}-blocked` : undefined}
            >
              Apply
            </button>
            <button type="button" className={styles.btn} onClick={discard}>
              Discard
            </button>
          </div>
        </section>
      ) : null}
      <form
        className={styles.field}
        onSubmit={(e) => {
          e.preventDefault();
          void send(text);
        }}
      >
        <label htmlFor={inputId}>Ask for a change</label>
        <textarea
          id={inputId}
          className={styles.textarea}
          value={text}
          maxLength={600}
          placeholder="For example: make the study 1 ft wider"
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              void send(text);
            }
          }}
        />
        <div className={styles.between}>
          <span className={styles.caption}>{`${text.length}/600`}</span>
          <button type="submit" className={styles.btnPrimary} disabled={!text.trim() || busy}>
            Send
          </button>
        </div>
      </form>
      {entries.length ? (
        <section aria-label="Assistant changes">
          <strong>Assistant changes</strong>
          <ul className={styles.list}>
            {entries.map((e) => {
              const latest = present === e.after;
              return (
                <li
                  key={e.id}
                  className={styles.between}
                  aria-label={`${time(e.at)}: ${e.summary}`}
                >
                  <span className={styles.muted}>
                    {time(e.at)} · {e.summary}
                  </span>
                  <button
                    type="button"
                    className={styles.btn}
                    disabled={!latest}
                    title={
                      latest
                        ? 'Undo this change'
                        : 'Only the latest change can be undone here. Use Undo to go back.'
                    }
                    onClick={onUndo}
                  >
                    {latest ? 'Undo this' : 'Use undo to go back'}
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
      ) : null}
      <p className={styles.caption}>
        Answers come from Tatva&apos;s fixed reader in your browser. A hosted AI model is not
        connected (a founder decision). Either way, the engine makes every change and checks it.
      </p>
    </div>
  );
}
