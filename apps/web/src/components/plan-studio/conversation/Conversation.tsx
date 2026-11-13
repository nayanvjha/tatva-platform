'use client';

import {
  type HomeRequirements,
  PLAN_CONVERSATION_TEXT_MAX,
  type PlanConversationTurn,
} from '@tatva/contracts';
import { applyRequirementPatch } from '@tatva/design';
import { CircleAlert, MessageCircle, X } from 'lucide-react';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createAnnouncer } from '../a11y/announce';
import { LiveRegions } from '../a11y/LiveRegions';
import type { PlanMode } from '../prefs';
import { Composer } from './Composer';
import { CONV_COPY as C } from './copy';
import styles from './conversation.module.css';
import { type ConversationContext, type Interpret, replyText } from './interpret';
import { MessageList } from './MessageList';
import { initialTurnState, type TurnEvent, turnReducer, type TurnState } from './turn-machine';

export type ConversationLayout = 'panel' | 'drawer' | 'sheet';
export type SheetHeight = 'peek' | 'half' | 'full';

/** D-BF-0202: laptop panel from 1200 px, drawer from 768 px, bottom sheet below. */
export const PANEL_MIN_PX = 1_200;
export const DRAWER_MIN_PX = 768;

/** The layout for the window width, following it as the window changes. */
export function useConversationLayout(): ConversationLayout {
  const read = (): ConversationLayout => {
    try {
      if (typeof window === 'undefined' || !window.matchMedia) return 'panel';
      if (window.matchMedia(`(min-width: ${PANEL_MIN_PX}px)`).matches) return 'panel';
      if (window.matchMedia(`(min-width: ${DRAWER_MIN_PX}px)`).matches) return 'drawer';
      return 'sheet';
    } catch {
      return 'panel';
    }
  };
  const [layout, setLayout] = useState<ConversationLayout>(read);
  useEffect(() => {
    const update = () => setLayout(read());
    window.addEventListener('resize', update);
    return () => window.removeEventListener('resize', update);
  }, []);
  return layout;
}

const turnId = () => {
  try {
    return crypto.randomUUID();
  } catch {
    return `t${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
  }
};

/** What `onConfirm` reports back: designs made, the person closed it, or it failed. */
export type ConfirmOutcome = 'generated' | 'cancelled' | 'failed';

/**
 * BF-020: the conversation shell (message list, composer, live regions, turn machine). It holds
 * only the machine and the words being typed; the turns and requirements belong to the caller,
 * which keeps them with the project (`draft-store.ts`). `mode` comes from `PlanStudioApp`
 * (D-BF-0115); this component never reads or writes it.
 */
export function Conversation({
  turns,
  onTurns,
  interpret,
  context,
  layout,
  mode,
  hasPlan = false,
  initialText = null,
  onRequirements,
  onConfirm,
  initialState,
  initialSheet = 'half',
}: {
  turns: readonly PlanConversationTurn[];
  onTurns: (turns: PlanConversationTurn[]) => void;
  interpret: Interpret;
  context: ConversationContext;
  layout: ConversationLayout;
  mode: PlanMode;
  hasPlan?: boolean;
  /** The home ask box's words: sent once, on first show. */
  initialText?: string | null;
  onRequirements?: (next: HomeRequirements) => void;
  /** "Looks right, make my designs". */
  onConfirm?: () => Promise<ConfirmOutcome>;
  /** Tests only: start in a given machine state. */
  initialState?: TurnState;
  initialSheet?: SheetHeight;
}) {
  const [machine, setMachine] = useState<TurnState>(() => initialState ?? initialTurnState());
  const machineRef = useRef(machine);
  const [text, setText] = useState('');
  const [pending, setPending] = useState<string | null>(null);
  const [failedText, setFailedText] = useState<string | null>(null);
  const [sheet, setSheet] = useState<SheetHeight>(initialSheet);
  const [drawerOpen, setDrawerOpen] = useState(true);
  const announcer = useMemo(() => createAnnouncer(), []);
  const fieldRef = useRef<HTMLTextAreaElement>(null);
  const firstOptionRef = useRef<HTMLButtonElement>(null);
  const regionRef = useRef<HTMLElement>(null);
  const turnsRef = useRef(turns);
  const contextRef = useRef(context);
  useLayoutEffect(() => {
    turnsRef.current = turns;
    contextRef.current = context;
  });
  const focusOption = useRef(false);

  useEffect(() => () => announcer.dispose(), [announcer]);

  const dispatch = (e: TurnEvent): TurnState => {
    const next = turnReducer(machineRef.current, e, { hasPlan });
    machineRef.current = next;
    setMachine(next);
    return next;
  };

  const read = (words: string, seq: number) => {
    const before = contextRef.current.requirements;
    setPending(words);
    setFailedText(null);
    let p: Promise<Awaited<ReturnType<Interpret>>>;
    try {
      p = interpret(words, contextRef.current);
    } catch (err) {
      p = Promise.reject(err instanceof Error ? err : new Error(String(err)));
    }
    p.then(
      (result) => {
        const now = machineRef.current;
        // A late answer after cancel or a newer sentence is ignored.
        if (now.seq !== seq || now.status !== 'reading') return;
        const at = new Date().toISOString();
        const reply = replyText(result, words, before);
        onTurns([
          ...turnsRef.current,
          { id: turnId(), at, from: 'person', text: words },
          { id: turnId(), at, from: 'tatva', text: reply, result },
        ]);
        if (result.kind === 'requirements' && onRequirements)
          onRequirements(applyRequirementPatch(before, result.patch, 'said').requirements);
        setPending(null);
        focusOption.current = result.kind === 'question' && (result.options?.length ?? 0) > 0;
        dispatch({ type: 'result', kind: result.kind, seq });
        announcer.say(reply);
      },
      () => {
        const now = machineRef.current;
        if (now.seq !== seq || now.status !== 'reading') return;
        setPending(null);
        setFailedText(words);
        setText(words);
        dispatch({ type: 'fail', seq });
        announcer.say(C['conv.read_error'], { assertive: true });
      },
    );
  };

  const send = (raw: string) => {
    const words = raw.trim().slice(0, PLAN_CONVERSATION_TEXT_MAX);
    if (!words) return;
    const m = machineRef.current;
    // In an error after a read, Send is "Try again" with the words now in the box.
    if (m.status === 'error' && m.errorFrom !== 'reading') return;
    const s = dispatch({ type: m.status === 'error' ? 'retry' : 'send' });
    if (s.status !== 'reading') return;
    setText('');
    fieldRef.current?.focus();
    read(words, s.seq);
  };

  const retry = () => {
    const from = machineRef.current.errorFrom;
    const s = dispatch({ type: 'retry' });
    if (from === 'generating') void generate(s.seq);
    else if (s.status === 'reading') {
      const words = (text.trim() || failedText || '').slice(0, PLAN_CONVERSATION_TEXT_MAX);
      if (!words) return;
      setText('');
      read(words, s.seq);
    }
  };

  const cancel = () => {
    const was = machineRef.current.status;
    dispatch({ type: 'cancel' });
    if (was === 'reading' && pending) setText(pending);
    setPending(null);
    setFailedText(null);
    fieldRef.current?.focus();
  };

  const generate = async (seq: number) => {
    if (!onConfirm) return;
    let outcome: ConfirmOutcome;
    try {
      outcome = await onConfirm();
    } catch {
      outcome = 'failed';
    }
    const now = machineRef.current;
    if (now.seq !== seq || now.status !== 'generating') return;
    if (outcome === 'generated') dispatch({ type: 'generated', seq });
    else if (outcome === 'cancelled') dispatch({ type: 'cancel' });
    else {
      dispatch({ type: 'fail', seq });
      announcer.say(C['generate.error'], { assertive: true });
    }
  };

  const confirm = () => {
    const s = dispatch({ type: 'confirm' });
    if (s.status === 'generating') void generate(s.seq);
  };

  // The home ask box's words are the first sentence (BF-020 requirement 8).
  const sentInitial = useRef(false);
  useEffect(() => {
    if (sentInitial.current) return;
    sentInitial.current = true;
    if (initialText?.trim()) send(initialText);
    else fieldRef.current?.focus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Focus moves to the first option when a question arrives.
  useEffect(() => {
    if (focusOption.current && machine.status === 'asking') {
      focusOption.current = false;
      firstOptionRef.current?.focus();
    }
  }, [machine.status, turns]);

  // Phones: lift the sheet above the on-screen keyboard (full phone fixes are BF-150).
  useEffect(() => {
    if (layout !== 'sheet') return;
    const vv = typeof window !== 'undefined' ? window.visualViewport : null;
    const el = regionRef.current;
    if (!vv || !el) return;
    const lift = () => {
      const kb = Math.max(0, window.innerHeight - vv.height - vv.offsetTop);
      el.style.setProperty('--conv-kb', `${Math.round(kb)}px`);
    };
    lift();
    vv.addEventListener('resize', lift);
    vv.addEventListener('scroll', lift);
    return () => {
      vv.removeEventListener('resize', lift);
      vv.removeEventListener('scroll', lift);
    };
  }, [layout]);

  const status = machine.status;
  const busy = status === 'reading' || status === 'generating';

  const more = () => setSheet((h) => (h === 'peek' ? 'half' : 'full'));
  const less = () => setSheet((h) => (h === 'full' ? 'half' : 'peek'));

  // The drag handle: up shows more, down shows less; a tap shows more (or back to peek at full).
  const drag = useRef<{ y: number } | null>(null);
  const dragged = useRef(false);

  if (layout === 'drawer' && !drawerOpen)
    return (
      <>
        <button
          type="button"
          className={`${styles.btn} ${styles.drawerOpen}`}
          onClick={() => setDrawerOpen(true)}
        >
          <MessageCircle size={16} aria-hidden="true" />
          {C['conv.open']}
        </button>
        <LiveRegions announcer={announcer} />
      </>
    );

  const sheetClass =
    layout === 'sheet'
      ? `${styles.sheet} ${sheet === 'peek' ? styles.sheetPeek : sheet === 'half' ? styles.sheetHalf : styles.sheetFull}`
      : layout === 'drawer'
        ? styles.drawer
        : styles.panel;

  return (
    <section
      ref={regionRef}
      className={`${styles.conv} ${sheetClass}`}
      aria-label={C['conv.region_aria']}
      data-layout={layout}
      data-sheet={layout === 'sheet' ? sheet : undefined}
      data-status={status}
      data-mode={mode}
      onKeyDown={(e) => {
        if (e.key !== 'Escape') return;
        if (layout === 'sheet' && sheet !== 'peek') {
          e.stopPropagation();
          setSheet('peek');
        } else if (layout === 'drawer') {
          e.stopPropagation();
          setDrawerOpen(false);
        }
      }}
    >
      {layout === 'sheet' ? (
        <button
          type="button"
          className={styles.handle}
          aria-label={C['sheet.handle_aria']}
          onPointerDown={(e) => {
            drag.current = { y: e.clientY };
          }}
          onPointerUp={(e) => {
            const start = drag.current;
            drag.current = null;
            if (!start) return;
            const dy = e.clientY - start.y;
            dragged.current = Math.abs(dy) > 24;
            if (dy < -24) more();
            else if (dy > 24) less();
          }}
          onClick={() => {
            // A drag already moved the sheet; a tap (or Enter and Space) shows more.
            if (dragged.current) {
              dragged.current = false;
              return;
            }
            if (sheet === 'full') setSheet('peek');
            else more();
          }}
        />
      ) : null}
      <div className={styles.head}>
        <h2 className={styles.title}>{C['conv.title']}</h2>
        {layout === 'sheet' ? (
          <>
            {sheet !== 'peek' ? (
              <button type="button" className={`${styles.btn} ${styles.btnGhost}`} onClick={less}>
                {C['sheet.show_less']}
              </button>
            ) : null}
            {sheet !== 'full' ? (
              <button type="button" className={`${styles.btn} ${styles.btnGhost}`} onClick={more}>
                {C['sheet.show_more']}
              </button>
            ) : null}
          </>
        ) : null}
        {layout === 'drawer' ? (
          <button
            type="button"
            className={`${styles.btn} ${styles.btnGhost}`}
            onClick={() => setDrawerOpen(false)}
          >
            <X size={16} aria-hidden="true" />
            {C['common.close']}
          </button>
        ) : null}
      </div>
      <MessageList
        turns={turns}
        pending={pending}
        onChoose={send}
        firstOptionRef={firstOptionRef}
        disabled={busy}
        scrollKey={`${layout}-${sheet}-${status}`}
      />
      {status === 'reading' || status === 'generating' ? (
        <div className={styles.status} role="status">
          <span>{status === 'reading' ? C['conv.reading'] : C['generate.title']}</span>
          <button type="button" className={`${styles.btn} ${styles.btnGhost}`} onClick={cancel}>
            {C['common.cancel']}
          </button>
        </div>
      ) : null}
      {status === 'confirming' && onConfirm ? (
        <div className={styles.status}>
          <button type="button" className={styles.btn} onClick={confirm}>
            {C['understanding.go']}
          </button>
        </div>
      ) : null}
      {status === 'error' ? (
        <div className={styles.error}>
          <p>
            <CircleAlert size={16} aria-hidden="true" />{' '}
            {machine.errorFrom === 'generating' ? C['generate.error'] : C['conv.read_error']}
          </p>
          <div className={styles.row}>
            <button type="button" className={styles.btn} onClick={retry}>
              {C['common.retry']}
            </button>
            <button type="button" className={`${styles.btn} ${styles.btnGhost}`} onClick={cancel}>
              {C['common.cancel']}
            </button>
          </div>
        </div>
      ) : null}
      <Composer
        value={text}
        onChange={setText}
        onSend={() => send(text)}
        busy={busy}
        fieldRef={fieldRef}
      />
      <LiveRegions announcer={announcer} />
    </section>
  );
}
