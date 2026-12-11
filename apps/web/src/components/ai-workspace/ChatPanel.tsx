'use client';

/*
 * ARD 10 Chat tab (prompt 10 E "Frontend web", G): the member says what to change in their own
 * words; every reply says what it plans before anything changes. The list shows member and Tatva
 * turns from the project payload (oldest first) plus older pages from GET turns; each reply shows
 * its words, "What will change", "What stays" (when not empty) and one action line tied to the run
 * or edit it started (the same `StageIndicator` and edit stage words as the canvas). An `ask`
 * reply shows its options as buttons that send. There is no chat poller: after a send the page's
 * one poller reads the project again.
 * States: sending and planning (the POST in flight), queued, generating (stages), done, failed
 * (nothing used up when the server says so), blocked (the reply's own words), not set up, limit
 * reached, offline and consent needed.
 */

import {
  TURN_TEXT_MAX,
  type CreateTurnRequest,
  type CreateTurnResponse,
  type MaskSelection,
  type WorkspaceProject,
  type WorkspaceTurn,
  type WorkspaceTurnList,
} from '@tatva/contracts';
import { useId, useRef, useState, type KeyboardEvent } from 'react';
import type { MemberResult } from '@/lib/member-api';
import {
  TURNS_IN_PAYLOAD,
  actionView,
  askOptions,
  chatRefusalOf,
  chipWords,
  orderedTurns,
  type ChatRefusal,
} from './chat-model';
import { editStageLine, newNonce } from './mask-model';
import { FigureList, MemoryList, type MemoryState } from './MemoryPanel';
import { StageIndicator } from './StageIndicator';
import { t } from './workspace-copy';
import styles from './workspace.module.css';

export interface ChatPanelProps {
  project: Pick<
    WorkspaceProject,
    'turns' | 'chat_state' | 'reading' | 'versions' | 'runs' | 'edits'
  >;
  /** The version on screen (null on a photo-only project). */
  versionId: string | null;
  /** The area drawn in the edit mode's MaskEditor, or null (the checkbox is then not shown). */
  selection: MaskSelection | null;
  online: boolean;
  send: (body: CreateTurnRequest) => Promise<MemberResult<CreateTurnResponse>>;
  earlier: (before: string | null) => Promise<MemberResult<WorkspaceTurnList>>;
  /** Runs `go` once AI use is allowed on this photo (asks first when it is not). */
  withConsent: (go: () => void) => void;
  /** Called when a send answered "consent needed", so the page reads the AI status again. */
  onConsentNeeded?: () => void;
  onSeeVersion: (versionId: string) => void;
  onSeeDesigns: () => void;
  /** AI3-06: "What Tatva remembers" (shown above the messages when it has lines). */
  memory?: MemoryState;
}

type Draft = Omit<CreateTurnRequest, 'nonce'>;

export function ChatPanel({
  project,
  versionId,
  selection,
  online,
  send,
  earlier,
  withConsent,
  onConsentNeeded,
  onSeeVersion,
  onSeeDesigns,
  memory,
}: ChatPanelProps) {
  const id = useId();
  const [text, setText] = useState('');
  const [sending, setSending] = useState<string | null>(null);
  const [refusal, setRefusal] = useState<ChatRefusal | null>(null);
  const [useSelection, setUseSelection] = useState(false);
  const [older, setOlder] = useState<WorkspaceTurn[]>([]);
  /** undefined: no older page read yet; null: nothing older. */
  const [cursor, setCursor] = useState<string | null | undefined>(undefined);
  const [loadingEarlier, setLoadingEarlier] = useState(false);
  const nonce = useRef<{ key: string; sig: string } | null>(null);
  const lastDraft = useRef<Draft | null>(null);

  const turns = orderedTurns(older, project.turns ?? []);
  const notSetUp = project.chat_state !== 'on' || refusal?.kind === 'not_set_up';
  const limited = refusal?.kind === 'limit';
  const canEarlier =
    cursor === undefined ? (project.turns ?? []).length >= TURNS_IN_PAYLOAD : cursor !== null;
  const newestAssistant = [...turns].reverse().find((x) => x.role === 'assistant') ?? null;
  const inputDisabled = notSetUp;
  const sendBlocked = notSetUp || limited || !online || sending !== null;
  const hasSelection = selection !== null;

  async function doSend(draft: Draft) {
    // One nonce per send; the same one again only when this same send is retried.
    const sig = JSON.stringify(draft);
    if (!nonce.current || nonce.current.sig !== sig) nonce.current = { key: newNonce(), sig };
    lastDraft.current = draft;
    setSending(draft.text);
    setRefusal(null);
    const r = await send({ ...draft, nonce: nonce.current.key });
    setSending(null);
    if (r.ok) {
      nonce.current = null;
      lastDraft.current = null;
      setText((now) => (now.trim() === draft.text ? '' : now));
      return;
    }
    const why = chatRefusalOf(r);
    if (!(why.kind === 'send_failed' && why.network)) nonce.current = null;
    setRefusal(why);
    if (why.kind === 'consent') onConsentNeeded?.();
  }

  function submit(words: string) {
    const trimmed = words.trim();
    if (!trimmed || trimmed.length > TURN_TEXT_MAX || sendBlocked) return;
    const draft: Draft = {
      text: trimmed,
      version_id: versionId,
      ...(useSelection && selection ? { selection } : {}),
    };
    withConsent(() => void doSend(draft));
  }

  function retry() {
    const d = lastDraft.current;
    if (d) withConsent(() => void doSend(d));
  }

  async function loadEarlier() {
    if (loadingEarlier) return;
    setLoadingEarlier(true);
    const known = new Set(turns.map((x) => x.id));
    let c: string | null = cursor ?? null;
    const fresh: WorkspaceTurn[] = [];
    // The first pages repeat what the payload holds; read on until something older comes.
    for (let i = 0; i < 5; i += 1) {
      const r = await earlier(c);
      if (!r.ok) break;
      for (const x of r.data.items) if (!known.has(x.id)) fresh.push(x);
      c = r.data.next;
      if (fresh.length > 0 || !c) break;
    }
    setOlder((prev) => [...fresh, ...prev]);
    setCursor(c);
    setLoadingEarlier(false);
  }

  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing) return;
    e.preventDefault();
    submit(text);
  };

  const count = text.length;
  const tooLong = text.trim().length > TURN_TEXT_MAX;

  return (
    <section className={styles.chat} aria-label={t('ws.chat.title')} data-chat="">
      {memory ? <MemoryList memory={memory} /> : null}
      {canEarlier ? (
        <button
          type="button"
          className={styles.linkButton}
          disabled={loadingEarlier}
          onClick={() => void loadEarlier()}
        >
          {t('ws.chat.earlier')}
        </button>
      ) : null}

      {turns.length === 0 && sending === null ? (
        <div className={styles.dialogFields}>
          <p className={styles.help}>{t('ws.chat.empty')}</p>
          {!notSetUp ? (
            <ul className={styles.chips} data-chat-chips="">
              {chipWords(project).map((words) => (
                <li key={words}>
                  <button type="button" className={styles.chip} onClick={() => setText(words)}>
                    {words}
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : (
        <ol className={styles.chatList} data-chat-list="">
          {turns.map((turn) => (
            <TurnItem
              key={turn.id}
              turn={turn}
              project={project}
              newest={turn.id === newestAssistant?.id}
              canSend={!sendBlocked}
              onOption={submit}
              onSeeVersion={onSeeVersion}
              onSeeDesigns={onSeeDesigns}
            />
          ))}
          {sending !== null ? (
            <li className={styles.chatTurn} data-turn-role="member" data-pending="">
              <p className={styles.meta}>{t('ws.chat.you')}</p>
              <p className={styles.chatText}>{sending}</p>
            </li>
          ) : null}
        </ol>
      )}

      {sending !== null ? (
        <p className={styles.meta} role="status" data-chat-state="planning">
          {t('ws.chat.planning')}
        </p>
      ) : null}

      <div role="status" aria-live="polite" className={styles.dialogFields}>
        {notSetUp ? (
          <p className={styles.help} data-chat-state="not_set_up">
            {t('ws.chat.not_set_up')}
          </p>
        ) : null}
        {!online && !notSetUp ? (
          <p className={styles.help} data-chat-state="offline">
            {t('ws.chat.offline')}
          </p>
        ) : null}
        {refusal?.kind === 'limit' ? (
          <p className={styles.help} data-chat-state="limit">
            {refusal.line}
          </p>
        ) : null}
        {refusal?.kind === 'paused' ? (
          <p className={styles.help} data-chat-state="paused">
            {refusal.line}
          </p>
        ) : null}
      </div>
      {refusal?.kind === 'paused' ? (
        <div className={styles.dialogFields} data-chat-state="paused">
          <div>
            <button type="button" className={styles.iconButton} onClick={retry}>
              {t('ws.chat.retry')}
            </button>
          </div>
        </div>
      ) : null}
      {refusal?.kind === 'consent' ? (
        <div className={styles.dialogFields} data-chat-state="consent">
          <p className={styles.help}>{t('ws.chat.consent')}</p>
          <div>
            <button type="button" className={styles.iconButton} onClick={retry}>
              {t('ws.chat.retry')}
            </button>
          </div>
        </div>
      ) : null}
      {refusal?.kind === 'send_failed' ? (
        <div className={styles.dialogFields} data-chat-state="send_failed">
          <p className={styles.error} role="alert">
            {t('ws.chat.send_failed')}
          </p>
          <div>
            <button type="button" className={styles.iconButton} disabled={!online} onClick={retry}>
              {t('ws.chat.retry')}
            </button>
          </div>
        </div>
      ) : null}

      <form
        className={styles.dialogFields}
        onSubmit={(e) => {
          e.preventDefault();
          submit(text);
        }}
      >
        <label htmlFor={`${id}-input`} className={styles.label}>
          {t('ws.chat.input_label')}
        </label>
        <textarea
          id={`${id}-input`}
          className={styles.textarea}
          rows={3}
          value={text}
          placeholder={t('ws.chat.placeholder')}
          disabled={inputDisabled}
          aria-describedby={`${id}-count`}
          aria-invalid={tooLong || undefined}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={onKey}
          data-chat-input=""
        />
        <p id={`${id}-count`} className={`${styles.meta} ${styles.counter}`}>
          {t('ws.chat.counter', { count, max: TURN_TEXT_MAX })}
        </p>
        {hasSelection && !notSetUp ? (
          <label className={styles.row}>
            <input
              type="checkbox"
              checked={useSelection}
              onChange={(e) => setUseSelection(e.target.checked)}
              data-chat-selection=""
            />
            <span>{t('ws.chat.use_selection')}</span>
          </label>
        ) : null}
        <div>
          <button
            type="submit"
            className={styles.iconButton}
            disabled={sendBlocked || !text.trim() || tooLong}
            data-chat-send=""
          >
            {sending !== null ? t('ws.chat.sending') : t('ws.chat.send')}
          </button>
        </div>
      </form>
    </section>
  );
}

function TurnItem({
  turn,
  project,
  newest,
  canSend,
  onOption,
  onSeeVersion,
  onSeeDesigns,
}: {
  turn: WorkspaceTurn;
  project: ChatPanelProps['project'];
  newest: boolean;
  canSend: boolean;
  onOption: (words: string) => void;
  onSeeVersion: (versionId: string) => void;
  onSeeDesigns: () => void;
}) {
  const headingId = useId();
  const member = turn.role === 'member';
  const planned = turn.planned_changes ?? [];
  const keep = turn.keep ?? [];
  const options = newest ? askOptions(turn) : [];
  const view = member ? ({ state: 'none' } as const) : actionView(turn, project);
  return (
    <li
      className={styles.chatTurn}
      data-turn-role={turn.role}
      data-turn-status={turn.status}
      aria-labelledby={headingId}
    >
      <p id={headingId} className={styles.meta}>
        {member ? t('ws.chat.you') : t('ws.chat.assistant')}
      </p>
      <p className={styles.chatText}>{turn.text}</p>
      {!member && turn.figures?.length ? <FigureList figures={turn.figures} /> : null}
      {!member && planned.length > 0 ? (
        <div data-chat-changes="">
          <p className={styles.label}>{t('ws.chat.what_changes')}</p>
          <ul className={styles.chatPoints}>
            {planned.map((line, i) => (
              <li key={i}>{line}</li>
            ))}
          </ul>
        </div>
      ) : null}
      {!member && keep.length > 0 ? (
        <div data-chat-keep="">
          <p className={styles.label}>{t('ws.chat.what_stays')}</p>
          <ul className={styles.chatPoints}>
            {keep.map((line, i) => (
              <li key={i}>{line}</li>
            ))}
          </ul>
        </div>
      ) : null}
      {view.state === 'settings' ? (
        <p className={styles.meta} data-chat-action="settings">
          {view.line}
        </p>
      ) : null}
      {view.state === 'queued' ? (
        <div data-chat-action="queued">
          <p className={styles.meta}>{view.line}</p>
          {view.run ? <StageIndicator run={view.run} /> : null}
          {view.edit ? (
            <p className={styles.meta} data-edit-stage={view.edit.stage}>
              {editStageLine(view.edit.stage)}
            </p>
          ) : null}
        </div>
      ) : null}
      {view.state === 'done' ? (
        <div className={styles.row} data-chat-action="done">
          <span className={styles.meta}>{t('ws.chat.action_done')}</span>
          {view.version ? (
            <button
              type="button"
              className={styles.linkButton}
              onClick={() => onSeeVersion(view.version!.id)}
            >
              {t('ws.chat.see_version', { number: view.version.number })}
            </button>
          ) : null}
          {view.designs ? (
            <button type="button" className={styles.linkButton} onClick={onSeeDesigns}>
              {t('ws.chat.see_designs')}
            </button>
          ) : null}
        </div>
      ) : null}
      {view.state === 'failed' ? (
        <div data-chat-action="failed">
          <p className={styles.meta}>{t('ws.chat.failed')}</p>
          {view.useReturned ? <p className={styles.meta}>{t('ws.chat.use_returned')}</p> : null}
        </div>
      ) : null}
      {options.length > 0 ? (
        <div data-chat-options="">
          <p className={styles.meta}>{t('ws.chat.option_hint')}</p>
          <ul className={styles.chips}>
            {options.map((o) => (
              <li key={o}>
                <button
                  type="button"
                  className={styles.chip}
                  disabled={!canSend}
                  onClick={() => onOption(o)}
                >
                  {o}
                </button>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </li>
  );
}
