'use client';

import {
  type HomeRequirements,
  type InterpretResult,
  PLAN_CONVERSATION_MAX_TURNS,
  PLAN_CONVERSATION_TEXT_MAX,
  type PlanConversationTurn,
  type RequirementField,
  type RequirementPatch,
} from '@tatva/contracts';
import {
  applyRequirementPatch,
  briefFromRequirements,
  CITY_QUESTION_COPY,
  northCompassPatch,
  PLANNED_QUESTION_TEXT,
  type PlannedQuestion,
  VASTU_NO_DIRECTION_TEXT,
  VASTU_SKIPPED_TEXT,
  VASTU_VIEW_COPY,
} from '@tatva/design';
import { typedCityAnswer } from './city-answer';
import { CircleAlert, MessageCircle, X } from 'lucide-react';
import {
  type CSSProperties,
  type ReactNode,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { createAnnouncer } from '../a11y/announce';
import { CompassPicker } from '../CompassPicker';
import { VASTU_CHIP_COPY, VastuChipLine } from '../VastuQuestion';
import { LiveRegions } from '../a11y/LiveRegions';
import { useKeyboardInset } from '../keyboard-inset';
import type { PlanMode } from '../prefs';
import { Composer } from './Composer';
import { CONV_COPY as C, fill } from './copy';
import styles from './conversation.module.css';
import {
  type ConversationContext,
  type Interpret,
  patchFills,
  readPending,
  replyText,
} from './interpret';
import type { SetRequirementCall } from './LineEditor';
import { MessageList } from './MessageList';
import { QuestionCard } from './QuestionCard';
import {
  applyEdit,
  applyNotSure,
  emptyFlow,
  flowState,
  isGiven,
  mergePending,
  nextStep,
  type RequirementFlowDraft,
  withDefaults,
} from './requirement-flow';
import { initialTurnState, type TurnEvent, turnReducer, type TurnState } from './turn-machine';
import { cardAnnouncement, linesToText, understandingLines, valueWords } from './understanding';
import { UnderstandingCard } from './UnderstandingCard';

/** BF-193: the plot as an outline for the compass (plan millimetres), or null. */
export function plotOutline(req: HomeRequirements): { x: number; y: number }[] | null {
  if (!req.plot) return null;
  const { width_mm: w, depth_mm: d } = req.plot;
  return [
    { x: 0, y: 0 },
    { x: w, y: 0 },
    { x: w, y: d },
    { x: 0, y: d },
  ];
}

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

/**
 * What `onConfirm` reports back: designs made, the person closed it, or it failed. BF-032: or no
 * layout could be offered, with the wizard's own explanation (`no_layouts`), which the
 * conversation shows as a Tatva message while the card stays editable (requirement 9).
 */
export type ConfirmOutcome = 'generated' | 'cancelled' | 'failed' | { no_layouts: string };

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
  flow: flowProp,
  onFlow,
  onUpload,
  confirmGenerates = false,
  sheetRequest = null,
  initialDrawerOpen = true,
  drawerCloseRequest = 0,
  onCommands,
  belowComposer = null,
  regionLabel,
  topSlot = null,
  onSheetChange,
  phoneSheet = false,
  afterMessages = null,
  onAdvanced,
  advancedLabel,
  composerHold = null,
  readErrorText,
  readingText,
  suggestions = [],
  sendRequest = null,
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
  /** BF-021: the requirement flow, kept by the caller with the draft (own state when absent). */
  flow?: RequirementFlowDraft;
  onFlow?: (next: RequirementFlowDraft) => void;
  /** BF-021: "Upload a plan I have" when the plot is not known. */
  onUpload?: () => void;
  /**
   * BF-021 (D-BF-0211): false shows the card and the interim line at the confirm step. BF-032:
   * true makes the confirm card editable line by line, with "Looks right, make my designs".
   */
  confirmGenerates?: boolean;
  /**
   * BF-050: the caller asks the phone sheet for a height (lowered when the option cards arrive,
   * raised for "Change my answers"); a new `key` repeats the same request.
   */
  sheetRequest?: { height: SheetHeight; key: number } | null;
  /** BF-060: the simple workspace opens with the tablet drawer closed ("Talk to Tatva" opens it). */
  initialDrawerOpen?: boolean;
  /**
   * BF-198 (D-BF-1987): a new number closes the tablet drawer (the compare panel opening at 768
   * to 1199 px, so the drawer never covers "Back to the designs"); "Talk to Tatva" opens it again.
   * No effect on the laptop panel or the phone sheet.
   */
  drawerCloseRequest?: number;
  /**
   * BF-051: a `commands` result (for example `regenerate` from "show me another design") goes to
   * the caller after Tatva's reply is shown; the conversation then waits for the next sentence.
   */
  onCommands?: (result: Extract<InterpretResult, { kind: 'commands' }>, words: string) => void;
  /** BF-051: shown under the input (the regenerate chips on the option cards screen). */
  belowComposer?: ReactNode;
  /** BF-062: the region's accessible name ("Conversation with Tatva" in the workspace). */
  regionLabel?: string;
  /** BF-062: shown at the top of the conversation, under its heading (the selected thing). */
  topSlot?: ReactNode;
  /** BF-062: told whenever the phone sheet's height changes. */
  onSheetChange?: (height: SheetHeight) => void;
  /**
   * BF-062: the workspace's phone sheet. Peek shows the last Tatva line above the input, and the
   * handle is itself the "Show more" or "Show less" button (a drag target too, SC 2.5.7).
   */
  phoneSheet?: boolean;
  /** BF-072: shown under the messages, above the input (the workspace's change preview). */
  afterMessages?: ReactNode;
  /** BF-072: "Use Advanced editing" under a reply Tatva could not understand. */
  onAdvanced?: () => void;
  advancedLabel?: string;
  /**
   * BF-073 (item 7): while set, the message box waits and this line shows (for example "Saving
   * your change" until the applied change is saved).
   */
  composerHold?: string | null;
  /** BF-073 (item 11): the words after a failed read (the workspace: the design is unchanged). */
  readErrorText?: string;
  /** BF-194: the words while reading, when the caller has its own ("Looking for a Vastu-friendly
   * change"). */
  readingText?: string;
  /** BF-194: suggestion chips above the message box; a tap sends the chip's words. */
  suggestions?: readonly string[];
  /** BF-194: words to send as the person's turn (a new `key` sends again). */
  sendRequest?: { text: string; key: number } | null;
}) {
  const [machine, setMachine] = useState<TurnState>(() => initialState ?? initialTurnState());
  const machineRef = useRef(machine);
  const [text, setText] = useState('');
  const [pending, setPending] = useState<string | null>(null);
  const [failedText, setFailedText] = useState<string | null>(null);
  const [sheet, setSheet] = useState<SheetHeight>(initialSheet);
  const [drawerOpen, setDrawerOpen] = useState(initialDrawerOpen);
  // A new close request closes the drawer (state adjusted while rendering, not in an effect).
  const [closeSeen, setCloseSeen] = useState(drawerCloseRequest);
  if (drawerCloseRequest !== closeSeen) {
    setCloseSeen(drawerCloseRequest);
    setDrawerOpen(false);
  }
  const announcer = useMemo(() => createAnnouncer(), []);
  const fieldRef = useRef<HTMLTextAreaElement>(null);
  const firstOptionRef = useRef<HTMLButtonElement>(null);
  const regionRef = useRef<HTMLElement>(null);
  const [ownFlow, setOwnFlow] = useState<RequirementFlowDraft>(emptyFlow);
  const flow = flowProp ?? ownFlow;
  // BF-021: the card waiting for an answer may show an error; "Type the size later" hides the
  // blocked buttons until the next step.
  const [cardError, setCardError] = useState<{ field: RequirementField; text: string } | null>(
    null,
  );
  const [typeLater, setTypeLater] = useState(false);
  // BF-193: the north question's compass, opened by "Show me on a compass".
  const [compassOpen, setCompassOpen] = useState(false);
  const turnsRef = useRef(turns);
  const contextRef = useRef(context);
  const flowRef = useRef(flow);
  useLayoutEffect(() => {
    turnsRef.current = turns;
    contextRef.current = context;
    flowRef.current = flow;
  });
  const focusOption = useRef(false);
  const focusQuestion = useRef(false);
  const questionRef = useRef<HTMLParagraphElement>(null);

  useEffect(() => () => announcer.dispose(), [announcer]);

  // BF-050: a new request from the caller sets the sheet's height (state adjusted in render).
  const [seenSheetKey, setSeenSheetKey] = useState<number | null>(null);
  if (sheetRequest && sheetRequest.key !== seenSheetKey) {
    setSeenSheetKey(sheetRequest.key);
    setSheet(sheetRequest.height);
  }
  // BF-062: the caller follows the sheet's height (to raise it for a selection and put it back).
  const onSheetChangeRef = useRef(onSheetChange);
  useLayoutEffect(() => {
    onSheetChangeRef.current = onSheetChange;
  });
  useEffect(() => {
    if (layout === 'sheet') onSheetChangeRef.current?.(sheet);
  }, [layout, sheet]);

  const dispatch = (e: TurnEvent): TurnState => {
    const next = turnReducer(machineRef.current, e, { hasPlan });
    machineRef.current = next;
    setMachine(next);
    return next;
  };

  /** Saves turns, requirements and flow together, so later steps in the same tick build on them. */
  const commit = (next: {
    turns?: PlanConversationTurn[];
    requirements?: HomeRequirements;
    flow?: RequirementFlowDraft;
  }) => {
    if (next.turns) {
      const t = next.turns.slice(-PLAN_CONVERSATION_MAX_TURNS);
      turnsRef.current = t;
      onTurns(t);
    }
    if (next.requirements) {
      contextRef.current = { ...contextRef.current, requirements: next.requirements };
      onRequirements?.(next.requirements);
    }
    if (next.flow) {
      flowRef.current = next.flow;
      if (onFlow) onFlow(next.flow);
      else setOwnFlow(next.flow);
    }
  };

  const tatvaTurn = (text: string, result: InterpretResult): PlanConversationTurn => ({
    id: turnId(),
    at: new Date().toISOString(),
    from: 'tatva',
    text: text.slice(0, PLAN_CONVERSATION_TEXT_MAX),
    result,
  });

  /** A plain Tatva message on the rule path (it carries the honesty label like every reply). */
  const sayTurn = (text: string) =>
    tatvaTurn(text, { kind: 'answer', reader: 'rule', text, sources: [] });

  const questionTurn = (q: PlannedQuestion) =>
    tatvaTurn(q.text, {
      kind: 'question',
      reader: 'rule',
      question: q.text,
      slot: q.field,
      options: q.options.map((o) => ({ id: o.id, label: o.label, patch: o.patch })),
    });

  /**
   * BF-021 (D-BF-0210): after every step, ask the flow what comes next. An open question that is
   * still unanswered stays open; otherwise the next question is asked (the machine's `ask`),
   * or Tatva says it has what it needs, or the flow waits for the plot.
   */
  const advance = (
    req: HomeRequirements,
    flowIn: RequirementFlowDraft,
    turnsIn: readonly PlanConversationTurn[],
  ) => {
    let f = flowIn;
    const t = [...turnsIn];
    let say: string | null = null;
    if (f.open) {
      dispatch({ type: 'ask' });
    } else {
      const step = nextStep(flowState(req, f));
      if (step.kind === 'question') {
        const q = step.question;
        // BF-121: an optional question (the city) comes after "I have what I need".
        const readyFirst = q.optional === true && !f.readySaid;
        if (readyFirst) t.push(sayTurn(C['flow.ready']));
        f = {
          ...f,
          asked: [...f.asked.filter((x) => x !== q.field), q.field],
          // The optional city question does not use one of the four essential questions.
          questionsAsked: f.questionsAsked + (q.optional === true ? 0 : 1),
          open: q.field,
          readySaid: q.optional === true ? f.readySaid || readyFirst : false,
        };
        t.push(questionTurn(q));
        dispatch({ type: 'ask' });
        focusQuestion.current = true;
        if (layout === 'sheet') setSheet((h) => (h === 'peek' ? 'half' : h));
        say = q.text;
      } else if ((step.kind === 'ready' || step.kind === 'cap_reached') && !f.readySaid) {
        f = { ...f, readySaid: true };
        t.push(sayTurn(C['flow.ready']));
        say = C['flow.ready'];
      }
    }
    setTypeLater(false);
    commit({ turns: t, requirements: req, flow: f });
    if (say) announcer.say(say);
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
        const person: PlanConversationTurn = { id: turnId(), at, from: 'person', text: words };
        setPending(null);
        if (result.kind === 'requirements') {
          // BF-021: the words are a patch; fields they fill are "You said", asked questions are
          // not repeated, and the open question closes if its field was filled.
          const req = withDefaults(
            applyRequirementPatch(before, result.patch, 'said').requirements,
          );
          let f: RequirementFlowDraft = { ...flowRef.current, confirmed: false };
          f = {
            ...f,
            pending: mergePending(
              f.pending,
              result.reader === 'rule' ? readPending(words, before) : [],
              req,
            ),
          };
          if (f.open && isGiven(req, f.open)) {
            f = { ...f, open: null };
            setCardError(null);
          }
          const lines = understandingLines(req, f.pending);
          dispatch({ type: 'result', kind: result.kind, seq });
          announcer.say(cardAnnouncement(lines));
          advance(req, f, [...turnsRef.current, person, tatvaTurn(linesToText(lines), result)]);
          return;
        }
        if (result.kind === 'commands' && onCommands) {
          commit({ turns: [...turnsRef.current, person, tatvaTurn(result.summary, result)] });
          dispatch({ type: 'result', kind: result.kind, seq });
          dispatch({ type: 'applied' });
          announcer.say(result.summary);
          onCommands(result, words);
          return;
        }
        const reply = replyText(result, words, before);
        commit({ turns: [...turnsRef.current, person, tatvaTurn(reply, result)] });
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
        announcer.say(readErrorText ?? C['conv.read_error'], { assertive: true });
      },
    );
  };

  /** The open question's turn, so an answer can find its options. */
  const openQuestion = () => {
    const field = flowRef.current.open;
    if (!field) return null;
    const t = turnsRef.current.findLast(
      (x) => x.result?.kind === 'question' && x.result.slot === field,
    );
    return t?.result?.kind === 'question' ? { field, result: t.result } : null;
  };

  /** Starts an answer in the machine: an answer is read like a sentence (send, then result). */
  const startAnswer = (): number => {
    if (machineRef.current.status === 'error') dispatch({ type: 'cancel' });
    return dispatch({ type: 'send' }).seq;
  };

  /** An option was chosen: its patch is applied as "answered", the label being the quote. */
  const choose = (optionId: string) => {
    const q = openQuestion();
    // BF-193: "Show me on a compass" opens the compass under the question; it answers nothing.
    if (q?.field === 'north' && optionId === 'north-compass') {
      setCompassOpen(true);
      return;
    }
    const option = q?.result.options?.find((o) => o.id === optionId);
    if (!q || !option?.patch) return;
    answerWith(option.patch);
  };

  /** BF-193: the compass's bearing answers the north question ("North at 30 degrees"). */
  const answerNorth = (bearing: number) => {
    const patch = northCompassPatch(bearing);
    if (!patch) return;
    setCompassOpen(false);
    answerWith(patch);
  };

  /** Applies an answer's patch to the open question as "answered". */
  const answerWith = (patch: RequirementPatch) => {
    const q = openQuestion();
    if (!q) return;
    const seq = startAnswer();
    const before = contextRef.current.requirements;
    const applied = applyRequirementPatch(before, patch, 'answered');
    if (applied.dropped.length > 0 || !isGiven(applied.requirements, q.field)) {
      // Section 14: requirements stay unchanged and the card stays open.
      setCardError({ field: q.field, text: C['question.option_error'] });
      dispatch({ type: 'result', kind: 'question', seq });
      announcer.say(C['question.option_error'], { assertive: true });
      return;
    }
    setCardError(null);
    const req = withDefaults(applied.requirements);
    const f = {
      ...flowRef.current,
      open: null,
      confirmed: false,
      pending: flowRef.current.pending.filter((x) => x !== q.field),
    };
    dispatch({ type: 'result', kind: 'requirements', seq });
    advance(req, f, turnsRef.current);
  };

  /** "I'm not sure": the plot blocks; other fields take their default, marked "Tatva assumed". */
  const notSure = () => {
    const q = openQuestion();
    if (!q) return;
    setCompassOpen(false);
    const seq = startAnswer();
    setCardError(null);
    const f: RequirementFlowDraft = {
      ...flowRef.current,
      open: null,
      confirmed: false,
      notSure: [...flowRef.current.notSure.filter((x) => x !== q.field), q.field],
    };
    dispatch({ type: 'result', kind: 'requirements', seq });
    if (q.field === 'plot') {
      const words = PLANNED_QUESTION_TEXT.plotNotSure;
      commit({ turns: [...turnsRef.current, sayTurn(words)], flow: f });
      setTypeLater(false);
      announcer.say(words);
      return;
    }
    const req = withDefaults(applyNotSure(contextRef.current.requirements, q.field));
    advance(req, f, turnsRef.current);
  };

  /** "Type my answer": the words go through the same reader and must fill the asked field. */
  const typeAnswer = (words: string) => {
    const q = openQuestion();
    if (!q) return;
    const seq = startAnswer();
    if (machineRef.current.status !== 'reading') return;
    const before = contextRef.current.requirements;
    const typed = words.slice(0, PLAN_CONVERSATION_TEXT_MAX);
    setCardError(null);
    let p: Promise<Awaited<ReturnType<Interpret>>>;
    try {
      p = interpret(typed, contextRef.current);
    } catch (err) {
      p = Promise.reject(err instanceof Error ? err : new Error(String(err)));
    }
    p.then(
      (result) => {
        const now = machineRef.current;
        if (now.seq !== seq || now.status !== 'reading') return;
        const applied =
          result.kind === 'requirements' && patchFills(result.patch, q.field)
            ? applyRequirementPatch(before, result.patch, 'answered')
            : null;
        if (!applied || !isGiven(applied.requirements, q.field)) {
          setCardError({ field: q.field, text: C['question.type_error'] });
          dispatch({ type: 'result', kind: 'question', seq });
          announcer.say(C['question.type_error'], { assertive: true });
          return;
        }
        const req = withDefaults(applied.requirements);
        const f = {
          ...flowRef.current,
          open: null,
          confirmed: false,
          pending: mergePending(
            flowRef.current.pending.filter((x) => x !== q.field),
            result.reader === 'rule' ? readPending(typed, before) : [],
            req,
          ),
        };
        dispatch({ type: 'result', kind: 'requirements', seq });
        advance(req, f, turnsRef.current);
      },
      () => {
        const now = machineRef.current;
        if (now.seq !== seq || now.status !== 'reading') return;
        // Section 14: BF-020's error state; the question stays open.
        setFailedText(typed);
        dispatch({ type: 'fail', seq });
        announcer.say(readErrorText ?? C['conv.read_error'], { assertive: true });
      },
    );
  };

  /**
   * BF-121: a typed answer to the optional city question. Any city is kept as typed (plain text, at
   * most 60 characters); Tatva then says whether it has checked rules for it.
   */
  const typeCity = (words: string) => {
    const q = openQuestion();
    if (!q || q.field !== 'city') return;
    const seq = startAnswer();
    const out = typedCityAnswer(contextRef.current.requirements, words);
    if (!out) {
      setCardError({ field: q.field, text: C['question.type_error'] });
      dispatch({ type: 'result', kind: 'question', seq });
      announcer.say(C['question.type_error'], { assertive: true });
      return;
    }
    setCardError(null);
    const f = { ...flowRef.current, open: null, confirmed: false };
    dispatch({ type: 'result', kind: 'requirements', seq });
    advance(withDefaults(out.requirements), f, [...turnsRef.current, sayTurn(out.reply)]);
  };

  /** "Make my designs": the confirm step with the full understanding card (D-BF-0211). */
  const makeDesigns = () => {
    const req = contextRef.current.requirements;
    const lines = understandingLines(req, flowRef.current.pending, { all: confirmGenerates });
    const t = [
      ...turnsRef.current,
      tatvaTurn(linesToText(lines), {
        kind: 'requirements',
        reader: 'rule',
        patch: { quotes: [] },
        quotes: [],
      }),
    ];
    if (!confirmGenerates) t.push(sayTurn(C['flow.confirm_interim']));
    // BF-121: an open optional question (the city) closes unanswered; it never blocks.
    const open = flowRef.current.open === 'city' ? null : flowRef.current.open;
    commit({ turns: t, flow: { ...flowRef.current, open, confirmed: true } });
    // The machine is at `confirming` after the last answer. After a reload it starts at rest, so
    // the confirm step is reached the same way an answer reaches it (send, then the result).
    if (machineRef.current.status !== 'confirming') {
      const s = dispatch({ type: 'send' });
      if (s.status === 'reading') dispatch({ type: 'result', kind: 'requirements', seq: s.seq });
    }
    announcer.say(
      confirmGenerates
        ? cardAnnouncement(lines)
        : `${cardAnnouncement(lines)} ${C['flow.confirm_interim']}`,
    );
  };

  /** Moves the machine to `confirming` the way an answer does (send, then the result). */
  const toConfirming = () => {
    if (machineRef.current.status === 'confirming') return;
    if (machineRef.current.status === 'error') dispatch({ type: 'cancel' });
    const s = dispatch({ type: 'send' });
    if (s.status === 'reading') dispatch({ type: 'result', kind: 'requirements', seq: s.seq });
  };

  /**
   * BF-032 (D-BF-0321, D-BF-0322): Save on one card line. The `set_requirement` call goes through
   * `applyEdit` (the engine's `applySetRequirement`); the card turn's text follows, so a reload
   * shows the edit. Nothing new is asked, except the facing question after a Vastu edit when it
   * is relevant and the cap allows. Returns the inline error, or null when saved.
   */
  const editLine = (field: RequirementField, call: SetRequirementCall): string | null => {
    const out = applyEdit(contextRef.current.requirements, flowRef.current, call);
    if (out.dropped.length > 0) {
      announcer.say(C['understanding.edit_invalid'], { assertive: true });
      return C['understanding.edit_invalid'];
    }
    const at = turnsRef.current.findLastIndex((t) => t.result?.kind === 'requirements');
    const lines = understandingLines(out.requirements, out.flow.pending, { all: true });
    const t = turnsRef.current.map((x, i) =>
      i === at ? { ...x, text: linesToText(lines).slice(0, PLAN_CONVERSATION_TEXT_MAX) } : x,
    );
    const line = lines.find((l) => l.field === field);
    if (line) announcer.say(`${line.text}. ${C['badge.said']}.`);
    if (out.askFacing) {
      advance(out.requirements, { ...out.flow, open: null, confirmed: false }, t);
      return null;
    }
    commit({ turns: t, requirements: out.requirements, flow: out.flow });
    return null;
  };

  /**
   * BF-193 (D-BF-1930): a chip on the Vastu line (a question the budget left unasked) is the
   * person's answer, "You said"; the field joins `asked` so it is never asked again.
   */
  const chipAnswer = (patch: RequirementPatch) => {
    const field = patch.quotes[0]?.field;
    if (!field) return;
    const applied = applyRequirementPatch(contextRef.current.requirements, patch, 'answered');
    if (applied.dropped.length > 0) return;
    const req = withDefaults(applied.requirements);
    const was = flowRef.current;
    const f: RequirementFlowDraft = {
      ...was,
      asked: [...was.asked.filter((x) => x !== field), field].slice(-40),
      readySaid: true,
      confirmed: false,
    };
    const label = patch.quotes[0]!.quote;
    commit({ requirements: req, flow: f });
    announcer.say(fill(C['question.your_answer'], { answer: label }));
  };

  /** The read-only line of an answered question card. */
  const answerLine = (field: RequirementField): string | null => {
    const req = contextRef.current.requirements;
    const src = req.sources[field];
    if (src && (src.kind === 'said' || src.kind === 'answered')) {
      const line = fill(C['question.your_answer'], { answer: src.quote });
      // BF-193: "Use my front direction" sets no north; the engine assumes it, and says so.
      return field === 'north' && req.north?.source === 'same_as_facing_assumed'
        ? `${line} ${VASTU_VIEW_COPY.assumed_north}`
        : line;
    }
    if (flow.notSure.includes(field)) {
      if (field === 'facing') return C['question.facing.not_sure_reply'];
      // BF-193 (SD-26 open, fallback A): a skipped Vastu question means off, said plainly.
      if (field === 'vastu_mode') return VASTU_SKIPPED_TEXT;
      if (field === 'north')
        return req.facing ? VASTU_VIEW_COPY.assumed_north : VASTU_NO_DIRECTION_TEXT;
      const value =
        src?.kind !== 'assumed'
          ? null
          : field === 'floors' && req.floors?.count === 1
            ? C['value.floors_one'].toLowerCase()
            : field === 'bedrooms' && req.bedrooms !== null
              ? req.bedrooms === 1
                ? C['value.bedroom_one']
                : fill(C['value.bedrooms'], { n: String(req.bedrooms) })
              : valueWords(req, field);
      return value
        ? fill(C['question.assumed_line'], { value })
        : fill(C['question.your_answer'], { answer: C['question.not_sure'] });
    }
    return null;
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

  // BF-194: words sent from outside the conversation ("Show me this alternative"), once per key.
  const sentKey = useRef<number | null>(null);
  const sendRef = useRef(send);
  useLayoutEffect(() => {
    sendRef.current = send;
  });
  useEffect(() => {
    if (!sendRequest || sentKey.current === sendRequest.key) return;
    sentKey.current = sendRequest.key;
    sendRef.current(sendRequest.text);
  }, [sendRequest]);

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
    else if (typeof outcome === 'object') {
      // BF-032 requirement 9: the wizard's explanation as a Tatva message; the card stays.
      dispatch({ type: 'cancel' });
      commit({ turns: [...turnsRef.current, sayTurn(outcome.no_layouts)] });
      toConfirming();
      announcer.say(outcome.no_layouts);
    } else {
      dispatch({ type: 'fail', seq });
      if (confirmGenerates) commit({ turns: [...turnsRef.current, sayTurn(C['generate.failed'])] });
      announcer.say(confirmGenerates ? C['generate.failed'] : C['generate.error'], {
        assertive: true,
      });
    }
  };

  const confirm = () => {
    // BF-032: after a closed wizard or a reload the card is still there; go back to confirming.
    if (confirmGenerates) toConfirming();
    const s = dispatch({ type: 'confirm' });
    if (s.status === 'generating') {
      announcer.say(C['understanding.generating']);
      void generate(s.seq);
    }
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

  // Focus moves to the first option when a question arrives; for a requirement question (BF-021)
  // it moves to the question text, so the question is read first.
  // BF-150 (D-BF-1504): at peek height a phone sheet hides the messages, so a question with
  // choices raises it to half first; the focus moves on the next render, once they show.
  useEffect(() => {
    const wants = (focusQuestion.current || focusOption.current) && machine.status === 'asking';
    if (wants && layout === 'sheet' && sheet === 'peek') {
      setSheet('half');
      return;
    }
    if (focusQuestion.current && machine.status === 'asking') {
      focusQuestion.current = false;
      questionRef.current?.focus();
    } else if (focusOption.current && machine.status === 'asking') {
      focusOption.current = false;
      firstOptionRef.current?.focus();
    }
  }, [machine.status, turns, layout, sheet]);

  // BF-150 (D-BF-1500): phones lift the sheet, with its composer and question card, above the
  // on-screen keyboard (the visual viewport's inset; 0 where the browser resizes the page).
  const keyboard = useKeyboardInset(layout === 'sheet');

  const status = machine.status;
  const busy = status === 'reading' || status === 'generating';
  // BF-021: what the flow offers below the messages when no question is open.
  // BF-121: the optional city question does not hide "Make my designs".
  const step =
    flow.open && flow.open !== 'city' ? null : nextStep(flowState(context.requirements, flow));
  const hasCard = turns.some((t) => t.result?.kind === 'requirements');
  const offerMake =
    hasCard &&
    !flow.confirmed &&
    !busy &&
    status !== 'error' &&
    (step?.kind === 'ready' || step?.kind === 'cap_reached');
  const offerBlocked = hasCard && !busy && step?.kind === 'blocked' && !typeLater;
  const lastQuestionAt = turns.findLastIndex(
    (t) => t.result?.kind === 'question' && t.result.slot !== undefined,
  );
  // BF-032: the confirm card (the latest understanding card after "Make my designs") is editable.
  const liveCardAt =
    confirmGenerates && onConfirm && flow.confirmed && !flow.open
      ? turns.findLastIndex((t) => t.result?.kind === 'requirements')
      : -1;
  const mapped = liveCardAt >= 0 ? briefFromRequirements(context.requirements) : null;

  // BF-062: the last thing Tatva said, shown above the input while the phone sheet peeks.
  const lastTatva = turns.findLast((t) => t.from === 'tatva' && t.text.trim())?.text ?? null;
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
      aria-label={regionLabel ?? C['conv.region_aria']}
      data-layout={layout}
      data-sheet={layout === 'sheet' ? sheet : undefined}
      data-keyboard={layout === 'sheet' && keyboard > 0 ? 'open' : undefined}
      data-phone={phoneSheet && layout === 'sheet' ? 'true' : undefined}
      style={layout === 'sheet' ? ({ '--conv-kb': `${keyboard}px` } as CSSProperties) : undefined}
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
          aria-label={
            phoneSheet
              ? sheet === 'full'
                ? C['sheet.show_less']
                : C['sheet.show_more']
              : C['sheet.handle_aria']
          }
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
            if (sheet === 'full') setSheet(phoneSheet ? 'half' : 'peek');
            else more();
          }}
        />
      ) : null}
      <div className={styles.head}>
        <h2 className={styles.title}>{C['conv.title']}</h2>
        {layout === 'sheet' ? (
          <>
            {/* BF-062: on the workspace's phone sheet the handle already says "Show more" (or
                "Show less" at full height), so only the other direction is a second button. */}
            {sheet !== 'peek' && !(phoneSheet && sheet === 'full') ? (
              <button type="button" className={`${styles.btn} ${styles.btnGhost}`} onClick={less}>
                {C['sheet.show_less']}
              </button>
            ) : null}
            {sheet !== 'full' && !phoneSheet ? (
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
      {topSlot}
      {phoneSheet && layout === 'sheet' && sheet === 'peek' && lastTatva ? (
        <p className={styles.peekLine} data-testid="sheet-peek-line">
          {lastTatva}
        </p>
      ) : null}
      <MessageList
        turns={turns}
        pending={pending}
        onChoose={send}
        firstOptionRef={firstOptionRef}
        disabled={busy}
        scrollKey={`${layout}-${sheet}-${status}`}
        {...(onAdvanced && advancedLabel ? { onAdvanced, advancedLabel } : {})}
        renderCard={(t, i) =>
          i === liveCardAt ? (
            <UnderstandingCard
              lines={understandingLines(context.requirements, flow.pending, { all: true })}
              editing={{
                requirements: context.requirements,
                onSave: editLine,
                onEditing: (open) => {
                  if (open && layout === 'sheet') setSheet('full');
                },
                needs: mapped && !mapped.ok ? mapped.needs : [],
                onGo: confirm,
                busy: busy || status === 'error',
              }}
            />
          ) : undefined
        }
        renderQuestion={(t, i) => {
          const r = t.result;
          if (r?.kind !== 'question' || !r.slot) return null;
          const open = i === lastQuestionAt && flow.open === r.slot;
          const north = open && r.slot === 'north';
          return (
            <>
              <QuestionCard
                question={r.question}
                options={r.options ?? []}
                open={open}
                answer={open ? null : answerLine(r.slot)}
                error={open && cardError?.field === r.slot ? cardError.text : null}
                disabled={busy}
                questionRef={open ? questionRef : undefined}
                onChoose={choose}
                onNotSure={notSure}
                onType={r.slot === 'city' ? typeCity : typeAnswer}
                typeLabel={r.slot === 'city' ? CITY_QUESTION_COPY.type : undefined}
                skipLabel={r.slot === 'city' ? CITY_QUESTION_COPY.skip : undefined}
                onSkip={r.slot === 'city' ? notSure : undefined}
              />
              {north && compassOpen ? (
                <CompassPicker
                  outline={plotOutline(context.requirements)}
                  onSet={answerNorth}
                  onCancel={() => setCompassOpen(false)}
                />
              ) : null}
              {north && onUpload ? (
                <button
                  type="button"
                  className={`${styles.btn} ${styles.btnGhost}`}
                  onClick={onUpload}
                >
                  {VASTU_CHIP_COPY.site_plan}
                </button>
              ) : null}
            </>
          );
        }}
      />
      {layout === 'sheet' && sheet === 'peek' ? null : afterMessages}
      {status === 'reading' || status === 'generating' ? (
        <div className={styles.status} role="status">
          <span>
            {status === 'reading'
              ? (readingText ?? C['conv.reading'])
              : confirmGenerates
                ? C['understanding.generating']
                : C['generate.title']}
          </span>
          <button type="button" className={`${styles.btn} ${styles.btnGhost}`} onClick={cancel}>
            {C['common.cancel']}
          </button>
        </div>
      ) : null}
      {offerMake ? (
        <VastuChipLine
          requirements={context.requirements}
          asked={flow.asked}
          disabled={busy}
          onPatch={chipAnswer}
        />
      ) : null}
      {offerMake ? (
        <div className={styles.status}>
          <button
            type="button"
            className={`${styles.btn} ${styles.btnPrimary}`}
            onClick={makeDesigns}
          >
            {C['flow.make']}
          </button>
        </div>
      ) : null}
      {offerBlocked ? (
        <div className={`${styles.status} ${styles.row}`}>
          {onUpload ? (
            <button type="button" className={styles.btn} onClick={onUpload}>
              {C['flow.upload']}
            </button>
          ) : null}
          <button
            type="button"
            className={`${styles.btn} ${styles.btnGhost}`}
            onClick={() => {
              setTypeLater(true);
              fieldRef.current?.focus();
            }}
          >
            {C['flow.type_later']}
          </button>
        </div>
      ) : null}
      {status === 'error' ? (
        <div className={styles.error}>
          <p>
            <CircleAlert size={16} aria-hidden="true" />{' '}
            {machine.errorFrom === 'generating'
              ? confirmGenerates
                ? C['generate.failed']
                : C['generate.error']
              : (readErrorText ?? C['conv.read_error'])}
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
      {suggestions.length && !busy && !composerHold ? (
        <ul className={styles.chips} data-testid="conversation-suggestions">
          {suggestions.map((s) => (
            <li key={s}>
              <button type="button" className={styles.chip} onClick={() => send(s)}>
                {s}
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      {composerHold ? (
        <p className={styles.status} role="status" data-testid="composer-hold">
          {composerHold}
        </p>
      ) : null}
      <Composer
        value={text}
        onChange={setText}
        onSend={() => send(text)}
        busy={busy || Boolean(composerHold)}
        fieldRef={fieldRef}
      />
      {layout === 'sheet' && sheet === 'peek' ? null : belowComposer}
      <LiveRegions announcer={announcer} />
    </section>
  );
}
