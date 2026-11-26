'use client';

import {
  type BudgetBand,
  type HomeRequirements,
  type Lock,
  PLAN_CONVERSATION_MAX_TURNS,
  PLAN_CONVERSATION_TEXT_MAX,
  type PlanConversationTurn,
  type PlanScene,
  type RegeneratePreference,
} from '@tatva/contracts';
import {
  type ChecksView,
  costAnswer,
  type DesignHistory,
  type DesignStep,
  ESTIMATE_COPY,
  estimateView,
  type RatesInput,
  viewBands,
  type PlanCommand,
  type SelectionSet,
  singleItem,
  VASTU_EDIT_COPY,
  VASTU_IMPROVE_BUDGET_MS,
  VASTU_IMPROVE_PHONE_BUDGET_MS,
  type VastuPlanLabel,
  type VastuRequirements,
} from '@tatva/design';
import { Box, Gauge, List, Maximize, ZoomIn, ZoomOut } from 'lucide-react';
import {
  type ReactNode,
  type Ref,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { readPlanQuotes, type QuotesState } from '@/lib/plan-quotes';
import { loadRates } from '@/lib/rate-cards';
import { ChecksList } from './ChecksList';
import { CHECKS_COPY, ChecksPill } from './ChecksPill';
import { Conversation, type SheetHeight, useConversationLayout } from './conversation/Conversation';
import conv from './conversation/conversation.module.css';
import {
  readPlanConversation,
  writePlanConversation,
  writePlanRequirements,
} from './conversation/draft-store';
import { type Interpret, startRequirements } from './conversation/interpret';
import { emptyFlow, type RequirementFlowDraft } from './conversation/requirement-flow';
import { EDIT_UI_COPY, sayTurn, useWorkspaceEdits } from './conversation/workspace-edits';
import { SAFETY_COPY } from './save-queue';
import type { SaveResult } from './store';
import type { Units } from './format';
import { EstimateView } from './EstimateView';
import { Modal } from './Modal';
import { SelectedThingCard } from './SelectedThingCard';
import { MODE_LABEL } from './ModeSwitch';
import { RegeneratePanel } from './options/RegeneratePanel';
import type { PlanMode } from './prefs';
import type { ProjectMenuEntry } from './ProjectMenu';
import type { SimpleMenuItem } from './SimpleMenu';
import { SimpleTopBar, type SimpleView, TOP_COPY } from './SimpleTopBar';
import styles from './studio.module.css';
import { PHONE_COPY, webglAvailable } from './phone-copy';
import { timingEnd, timingStart } from './timing';
import { VIEW3D_COPY } from './View3DPresets';

/** BF-060: the workspace's own words, by their BF-010 copy deck key. */
export const WS_COPY = {
  'plan.as_list': 'Read my plan as a list',
  'plan.aria': 'Plan of your home. Read my plan as a list gives the same details as text.',
  'ws.empty':
    'This design has no rooms yet. Tell Tatva what you would like, or open Advanced editing to draw.',
  'menu.rename': 'Rename',
  'menu.new': 'Start a new design',
  'menu.new_confirm': 'Start a new design? This one stays in Continue my design.',
  'common.cancel': 'Cancel',
  'plan.zoom_in': 'Zoom in',
  'plan.zoom_out': 'Zoom out',
  'plan.fit': 'Fit to screen',
  'plan.zoom_aria': 'Zoom',
  'ws.sheet_aria': 'Conversation with Tatva',
  'mode.phone_ask': 'Advanced editing works best on a laptop or tablet. Open it anyway?',
  'mode.phone_open': 'Open',
  'mode.note_stay': 'Stay in simple view',
} as const;

/** After "Choose" the requirements are confirmed: the workspace offers no "Make my designs". */
const CHOSEN_FLOW: RequirementFlowDraft = { ...emptyFlow(), readySaid: true, confirmed: true };

/**
 * BF-060 (D-BF-0600, REVIEW): the simple workspace. At most three regions: the plain top bar, the
 * plan (with the checks pill, room names and sizes in the person's units, "Read my plan as a
 * list" and zoom), and the conversation (panel from 1200 px, drawer from 768 px, bottom sheet
 * below). It is a shell around the editor's canvas: `Editor` keeps the one plan history, the
 * selection and the canvas, and passes them in; this component keeps no history and no mode
 * (`mode` comes from `PlanStudioApp`, D-BF-0115). Switching to Advanced and back keeps the undo
 * history, because the editor never unmounts.
 */
/** SI-UI2: the Spatial Intelligence button and window. An estimate, never an assessment. */
export const SPATIAL_PILL_COPY = {
  label: 'Spatial score',
  scored: 'Spatial score {score} / 10',
  title: 'Spatial Intelligence',
} as const;

export function SimpleWorkspace({
  planId,
  doc,
  plan,
  run,
  undo,
  redo,
  history,
  locks,
  onApplyStep,
  onPreview,
  selection,
  unitsKnown = true,
  levelId = null,
  onClearSelection,
  announce,
  units,
  saveText,
  mode,
  onModeChange,
  modeSwitchRef,
  view,
  onView,
  checks,
  elementNames,
  onShowOnPlan,
  vastu,
  spatial,
  spatialScore = null,
  vastuSettings = null,
  vastuLabel = null,
  onTurnOnVastu,
  onSetNorth,
  vastuOutline = null,
  canvas,
  hud,
  overlays,
  requirements,
  onRequirements,
  onGetDrawings,
  onReadList,
  onZoom,
  onFit,
  onReplacePlan,
  onNewDesign,
  extraMenuEntries = [],
  onShare,
  checksBefore,
  reviewNotes,
  onChecksOpen,
  selectedLabel = null,
  before,
  notices,
  after,
}: {
  planId: string;
  /** The whole plan (every floor): what is saved and undone. */
  doc: PlanScene;
  /** The active floor, as the canvas sees it. */
  plan: PlanScene;
  /** Runs commands as one undo step (an array is one step). */
  run: (c: PlanCommand | PlanCommand[]) => void;
  undo: () => void;
  redo: () => void;
  history: DesignHistory;
  /** BF-073: the locks in force (the design history's present entry). */
  locks: readonly Lock[];
  /**
   * BF-073: one checked change (plan commands and lock changes) as one step of the design
   * history, saved at once, with the undo toast; null when the editor refused it.
   */
  onApplyStep: (
    step: DesignStep,
    summary: string,
  ) => { plan: PlanScene; saved: Promise<SaveResult> } | null;
  /** BF-073: the after-state outlines of an open preview on the plan (null clears them). */
  onPreview?: (outlines: { x: number; y: number }[][] | null) => void;
  /** The selection the editor holds: one room, door or window shows the selected-thing card. */
  selection: SelectionSet;
  /** BF-061: false when the person never said their units (the card says it uses feet). */
  unitsKnown?: boolean;
  /** BF-061: the active floor, for changes that add rooms. */
  levelId?: string | null;
  /** BF-061: Escape or Close on the card clears the selection. */
  onClearSelection?: () => void;
  /** BF-061: the editor's polite live region. */
  announce?: (text: string) => void;
  /**
   * BF-062: the one selected room, door or window in words (the canvas's own description), shown
   * at the top of the phone sheet until BF-061's selected-thing card takes this slot.
   */
  selectedLabel?: string | null;
  /** The person's units (the canvas already draws with them). */
  units: Units;
  saveText: string;
  mode: PlanMode;
  onModeChange: (mode: PlanMode) => void;
  modeSwitchRef?: Ref<HTMLButtonElement>;
  view: SimpleView;
  onView: (view: SimpleView) => void;
  /** BF-120: the checks in homeowner words (worked out by the editor from its findings). */
  checks: ChecksView;
  /** Element names for "Why?". */
  elementNames: Readonly<Record<string, string>>;
  /** BF-120 "Show on plan": select, highlight, switch floor and pan (the editor does it). */
  onShowOnPlan: (elementIds: string[], levelId: string | null) => void;
  /** BF-193: the Vastu section in the checks list (gets the list's "Show on plan"). */
  vastu?: (
    showOnPlan: (elementIds: string[], levelId: string | null) => void,
    say?: (words: string) => void,
  ) => ReactNode;
  /**
   * SI-UI2: the Spatial Intelligence panels, in their own window behind a "Spatial score" button
   * under the checks pill. Absent when every spatial switch is off (no button then).
   */
  spatial?: (showOnPlan: (elementIds: string[], levelId: string | null) => void) => ReactNode;
  /** SI-UI2: the overall estimate (0 to 10) shown on the button, or null when not scorable yet. */
  spatialScore?: number | null;
  /** BF-194: the Vastu settings, north and facing (for Vastu edits in words). */
  vastuSettings?: VastuRequirements | null;
  /** BF-194: the plan's Vastu label (the chip shows when Vastu is on and it is not a full match). */
  vastuLabel?: VastuPlanLabel | null;
  /** BF-194: "Turn on Vastu" from the conversation. */
  onTurnOnVastu?: () => void;
  /** BF-194: north from the conversation's compass, as one undo step. */
  onSetNorth?: (bearing_deg: number) => void;
  /** BF-194: the plan outline for the compass. */
  vastuOutline?: readonly { x: number; y: number }[] | null;
  /** The 2D canvas or the 3D view, from the editor. */
  canvas: ReactNode;
  /** Hints, toasts and warnings over the plan (the editor's), under the pill. */
  hud: ReactNode;
  /** The floor bar and the orientation label. */
  overlays: ReactNode;
  requirements: HomeRequirements | null;
  onRequirements: (next: HomeRequirements) => void;
  onGetDrawings: () => void;
  onReadList: () => void;
  onZoom: (factor: number) => void;
  onFit: () => void;
  /** BF-051: a design chosen from "Show me other designs" replaces the plan (one undo step),
   * with the locks rebound to it (BF-073: they are part of the same history entry). */
  onReplacePlan: (scene: PlanScene, locks?: readonly Lock[]) => void;
  /** "Start a new design" confirmed: back to Home (this design stays saved). */
  onNewDesign: () => void;
  /** BF-080's entries, between "Rename" and "Start a new design". */
  extraMenuEntries?: readonly ProjectMenuEntry[];
  /** BF-140: "Share" in the top bar (and the phone menu) when sharing works here. */
  onShare?: () => void;
  /** BF-141: the professional review line, shown at the top of the checks. */
  checksBefore?: ReactNode;
  /** BF-141: reviewer comments by finding key, inside the matching cards. */
  reviewNotes?: ReadonlyMap<string, string[]>;
  /** BF-141: the checks opened (the review line reads the latest state). */
  onChecksOpen?: () => void;
  /** Live regions and skip links, before the top bar. */
  before?: ReactNode;
  /** Storage notices, under the top bar. */
  notices?: ReactNode;
  /** Dialogs and hidden fields, after the workspace. */
  after?: ReactNode;
}) {
  const layout = useConversationLayout();
  const nameRef = useRef<HTMLInputElement>(null);
  const [checksOpen, setChecksOpen] = useState(false);
  const [spatialOpen, setSpatialOpen] = useState(false);
  // BF-130: "What it takes to build your home" (from the menu, the chip or the cost question).
  const [estimateOpen, setEstimateOpen] = useState(false);
  // BF-131: the rate card read, once per page load, when the estimate view first opens. The
  // server answers 404 (off) until the member display is switched on.
  const [rates, setRates] = useState<RatesInput>({ state: 'off' });
  useEffect(() => {
    if (!estimateOpen) return;
    let live = true;
    void loadRates().then((r) => {
      if (live) setRates(r);
    });
    return () => {
      live = false;
    };
  }, [estimateOpen]);
  // EC-016: the quotations linked to this design, read each time the estimate view opens (a
  // professional may have sent one since); shown apart from the bands.
  const [quotes, setQuotes] = useState<QuotesState>({ state: 'loading' });
  const [quotesTry, setQuotesTry] = useState(0);
  useEffect(() => {
    if (!estimateOpen) return;
    let live = true;
    void readPlanQuotes(planId)
      .catch(() => ({ state: 'error' }) as const)
      .then((q) => {
        if (live) setQuotes(q);
      });
    return () => {
      live = false;
    };
  }, [estimateOpen, planId, quotesTry]);
  // BF-130: a budget choice made on a plan with no requirements (kept for this visit only).
  const [budgetHere, setBudgetHere] = useState<BudgetBand | null>(null);
  const [confirmNew, setConfirmNew] = useState(false);
  // The plan's conversation: read once, written through `draft-store.ts` (the one store of turns).
  const [turns, setTurns] = useState<PlanConversationTurn[]>(
    () => readPlanConversation(planId)?.turns ?? [],
  );
  const [flow, setFlow] = useState<RequirementFlowDraft>(CHOSEN_FLOW);
  const [sheetRequest, setSheetRequest] = useState<{ height: SheetHeight; key: number } | null>(
    null,
  );
  // BF-194: words sent to the conversation from outside it ("Show me this alternative").
  const [sendRequest, setSendRequest] = useState<{ text: string; key: number } | null>(null);
  // BF-072: "show me another design" typed in the conversation runs "Show me other designs".
  const [regenRequest, setRegenRequest] = useState<{
    key: number;
    prefer: RegeneratePreference[];
  } | null>(null);
  const selectedRooms = useMemo(
    () => selection.items.filter((i) => i.kind === 'room').map((i) => i.id),
    [selection],
  );
  const say = (t: PlanConversationTurn) =>
    setTurns((prev) => {
      const kept = [...prev, t].slice(-PLAN_CONVERSATION_MAX_TURNS);
      writePlanConversation(planId, { turns: kept });
      return kept;
    });
  // BF-073 (items 7 and 9): after Apply the change is saved before the next turn is read. The
  // message box says "Saving your change" and waits; a failed save keeps the change on screen.
  const [hold, setHold] = useState<string | null>(null);
  const holdSeq = useRef(0);
  const applyStep = (step: DesignStep, summary: string): boolean => {
    // BF-150: the timing readout's "Applying a change" (only with `?timing=1`).
    timingStart('change');
    const done = onApplyStep(step, summary);
    if (!done) return false;
    timingEnd('change');
    const mine = ++holdSeq.current;
    setHold(SAFETY_COPY['save.saving_change']);
    announce?.(SAFETY_COPY['save.saving_change']);
    void done.saved.then(
      (r) => {
        if (holdSeq.current !== mine) return;
        setHold(null);
        if (r.ok) return;
        say(sayTurn(SAFETY_COPY['save.kept_not_saved']));
        announce?.(SAFETY_COPY['save.kept_not_saved']);
      },
      () => {
        if (holdSeq.current !== mine) return;
        setHold(null);
        say(sayTurn(SAFETY_COPY['save.kept_not_saved']));
        announce?.(SAFETY_COPY['save.kept_not_saved']);
      },
    );
    return true;
  };
  // BF-072: edits in words, read by the one interpreter with the design context.
  const edits = useWorkspaceEdits({
    doc,
    levelId: plan.levels[0]?.id ?? null,
    selection: selectedRooms,
    units,
    locks,
    onApplyStep: applyStep,
    onRegenerate: (prefer) => setRegenRequest((r) => ({ key: (r?.key ?? 0) + 1, prefer })),
    onSay: say,
    ...(onPreview ? { onPreview } : {}),
    onAskDifferent: () =>
      bodyRef.current?.querySelector<HTMLTextAreaElement>('section textarea')?.focus(),
    vastu: vastuSettings,
    ...(onTurnOnVastu ? { onTurnOnVastu } : {}),
    ...(onSetNorth ? { onSetNorth } : {}),
    compassOutline: vastuOutline,
    vastuBudgetMs: layout === 'sheet' ? VASTU_IMPROVE_PHONE_BUDGET_MS : VASTU_IMPROVE_BUDGET_MS,
  });
  // BF-130 (D-BF-1302): the cost question in words opens the estimate view with the rule-based
  // reader's answer (the existing `answer` outcome), before any other reader sees the words.
  const interpret: Interpret = (text, context) => {
    const cost = costAnswer(text);
    if (!cost) return edits.interpret(text, context);
    setEstimateOpen(true);
    return Promise.resolve(cost);
  };
  const estimate = useMemo(
    () =>
      estimateOpen
        ? estimateView(doc, budgetHere ? { budget: budgetHere } : requirements, { units })
        : null,
    [estimateOpen, doc, requirements, budgetHere, units],
  );
  const bands = useMemo(
    () => (estimate ? viewBands(estimate, rates) : ({ state: 'off' } as const)),
    [estimate, rates],
  );
  const chooseBudget = (budget: BudgetBand, label: string) => {
    if (!requirements) {
      setBudgetHere(budget);
      return;
    }
    const next: HomeRequirements = {
      ...requirements,
      budget,
      sources: { ...requirements.sources, budget: { kind: 'answered', quote: label } },
    };
    onRequirements(next);
    writePlanRequirements(planId, next);
  };

  // BF-194: "Make it more Vastu friendly" while Vastu is on and the plan is not a full match.
  const vastuOn =
    vastuSettings?.vastu_mode === 'follow' || vastuSettings?.vastu_mode === 'practical';
  const vastuChip =
    vastuOn &&
    vastuLabel !== null &&
    vastuLabel !== 'Matches selected preferences' &&
    vastuLabel !== 'Not evaluated'
      ? [VASTU_EDIT_COPY.chip]
      : [];
  // A preview on a phone raises the sheet so its Apply button shows.
  const hasPreview = edits.preview !== null;
  const [seenPreview, setSeenPreview] = useState(false);
  if (hasPreview !== seenPreview) {
    setSeenPreview(hasPreview);
    if (hasPreview && layout === 'sheet')
      setSheetRequest((r) => ({ height: 'half', key: (r?.key ?? 0) + 1 }));
  }
  // int-7 (BF-051 with BF-060): "Show me other designs" sits under the plan on a laptop and in the
  // conversation's bottom sheet on a phone, as on the option cards screen; the plan's lower edge
  // is under the sheet there, so the panel could not be reached. New designs raise the sheet.
  const regenInSheet = layout === 'sheet';
  const regenerate = (
    <RegeneratePanel
      planId={planId}
      plan={doc}
      locks={locks}
      onLocks={(changes) => applyStep({ commands: [], lock_changes: changes }, '')}
      onReplace={onReplacePlan}
      request={regenRequest}
      onDesigns={() =>
        regenInSheet && setSheetRequest((r) => ({ height: 'full', key: (r?.key ?? 0) + 1 }))
      }
    />
  );
  const view2d = view === '2d';
  const hasRooms = doc.rooms.length > 0;
  const saveTurns = (next: PlanConversationTurn[]) => {
    const kept = next.slice(-PLAN_CONVERSATION_MAX_TURNS);
    setTurns(kept);
    writePlanConversation(planId, { turns: kept });
  };
  // BF-061 (D-BF-0610): a tapped action is a turn of the conversation too. The person's turn says
  // "You chose"; Tatva's reply is plain text with no reader result, so no honesty label is shown
  // (no words were read). The functional update keeps several turns in one tick.
  const addTurn = (from: 'person' | 'tatva', text: string) =>
    setTurns((prev) => {
      const kept = [
        ...prev,
        {
          id: `sel-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
          at: new Date().toISOString(),
          from,
          text: text.slice(0, PLAN_CONVERSATION_TEXT_MAX),
        },
      ].slice(-PLAN_CONVERSATION_MAX_TURNS);
      writePlanConversation(planId, { turns: kept });
      return kept;
    });
  // BF-061: one selected room, door or window shows the card (several, or none, shows nothing).
  const one = singleItem(selection);
  const thing = one && (one.kind === 'room' || one.kind === 'opening') ? one : null;
  const card = (placement: 'float' | 'sheet') =>
    thing ? (
      <SelectedThingCard
        key={`${thing.kind}:${thing.id}`}
        doc={doc}
        plan={plan}
        item={thing}
        units={units}
        unitsKnown={unitsKnown}
        levelId={levelId}
        locks={() => locks}
        placement={placement}
        vastu={vastuSettings}
        onApply={applyStep}
        onTurn={addTurn}
        onClose={() => onClearSelection?.()}
        {...(announce ? { announce } : {})}
      />
    ) : null;
  // BF-062 (D-BF-0620): under 768 px the phone layout: compact top bar with "Menu", the plan
  // between the bar and the sheet's peek, zoom buttons at the plan's bottom-right, and the
  // selected thing at the top of the conversation sheet.
  const phone = layout === 'sheet';
  const [phoneNote, setPhoneNote] = useState(false);
  const bodyRef = useRef<HTMLDivElement>(null);
  const peekPx = useRef<number | null>(null);
  const [sheetNow, setSheetNow] = useState<SheetHeight>('peek');
  // Selecting raises the sheet from peek to half; clearing puts it back if it is still at half.
  const selected = phone && !!selectedLabel;
  const [seenSelected, setSeenSelected] = useState(false);
  const [raisedFrom, setRaisedFrom] = useState<SheetHeight | null>(null);
  if (selected !== seenSelected) {
    setSeenSelected(selected);
    if (selected) {
      if (sheetNow === 'peek') {
        setRaisedFrom('peek');
        setSheetRequest((r) => ({ height: 'half', key: (r?.key ?? 0) + 1 }));
      }
    } else if (raisedFrom) {
      if (sheetNow === 'half')
        setSheetRequest((r) => ({ height: raisedFrom, key: (r?.key ?? 0) + 1 }));
      setRaisedFrom(null);
    }
  }
  // The plan ends where the sheet's peek begins: the peek height is measured while it peeks.
  useLayoutEffect(() => {
    const body = bodyRef.current;
    if (!phone || !body) return;
    const sheet = body.querySelector<HTMLElement>('section[data-layout="sheet"]');
    if (!sheet || typeof ResizeObserver === 'undefined') return;
    // Above peek, the zoom buttons move up with the sheet so it never covers them.
    const measure = () => {
      const h = Math.round(sheet.getBoundingClientRect().height);
      if (sheet.dataset.sheet === 'peek') peekPx.current = h;
      body.style.setProperty('--ws-peek', `${peekPx.current ?? h}px`);
      body.style.setProperty('--ws-sheet-over', `${Math.max(0, h - (peekPx.current ?? h))}px`);
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(sheet);
    return () => ro.disconnect();
  }, [phone, sheetNow]);

  // BF-198 (D-BF-1980, BF-170-R1): on a phone a two-floor plan's floor bar sits under the pill
  // and "See my home in 3D" (the hud), never over them: the hud's bottom edge is measured, so a
  // wrapped pill, a hint or the 3D failure line moves the floor bar down with it.
  const hudRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const hudEl = hudRef.current;
    const main = hudEl?.parentElement;
    if (!phone || !hudEl || !main) return;
    const measure = () => {
      const below = hudEl.getBoundingClientRect().bottom - main.getBoundingClientRect().top;
      main.style.setProperty('--ws-hud-bottom', `${Math.round(below) + 8}px`);
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(hudEl);
    return () => ro.disconnect();
  }, [phone]);

  // BF-150: on a phone 3D opens full screen; if this phone cannot start 3D, the plan stays and
  // says so in words (never a browser alert).
  const [no3d, setNo3d] = useState(false);
  const open3d = () => {
    if (phone && !webglAvailable()) {
      setNo3d(true);
      announce?.(PHONE_COPY['phone.3d_failed']);
      return;
    }
    setNo3d(false);
    onView('3d');
  };
  // BF-100: "See my home in 3D" opens the 3D view "From above" (the top bar's 3D does the same).
  const see3d = (
    <button
      type="button"
      className={styles.btn}
      onClick={open3d}
      disabled={plan.walls.length === 0}
      data-testid="see-3d"
    >
      <Box size={16} aria-hidden="true" /> {VIEW3D_COPY['plan.see_3d']}
    </button>
  );

  const menuEntries: ProjectMenuEntry[] = [
    {
      id: 'rename',
      label: WS_COPY['menu.rename'],
      onSelect: () => {
        const el = nameRef.current;
        el?.focus();
        el?.select();
      },
    },
    ...extraMenuEntries,
    { id: 'estimate', label: ESTIMATE_COPY.entry, onSelect: () => setEstimateOpen(true) },
    { id: 'new', label: WS_COPY['menu.new'], onSelect: () => setConfirmNew(true) },
  ];

  const compactMenu: SimpleMenuItem[] | undefined = phone
    ? [
        {
          id: 'redo',
          label: TOP_COPY['top.redo'],
          onSelect: redo,
          disabled: history.future.length === 0,
        },
        {
          id: 'view-2d',
          label: TOP_COPY['top.view_2d'],
          onSelect: () => onView('2d'),
          pressed: view2d,
          group: 'view',
          groupLabel: TOP_COPY['top.view_aria'],
        },
        {
          id: 'view-3d',
          label: TOP_COPY['top.view_3d'],
          onSelect: open3d,
          pressed: !view2d,
          disabled: plan.walls.length === 0,
          group: 'view',
        },
        {
          id: 'drawings',
          label: TOP_COPY['top.drawings'],
          onSelect: onGetDrawings,
          disabled: plan.walls.length === 0,
        },
        { id: 'as-list', label: WS_COPY['plan.as_list'], onSelect: onReadList },
        ...(onShare ? [{ id: 'share', label: TOP_COPY['top.share'], onSelect: onShare }] : []),
        ...menuEntries,
        { id: 'advanced', label: MODE_LABEL.advanced, onSelect: () => setPhoneNote(true) },
      ]
    : undefined;

  return (
    <div
      className={`${styles.app} ${styles.wsApp} ${phone ? styles.wsPhone : ''} ${phone && !view2d ? styles.wsPhone3d : ''}`}
      data-testid="simple-workspace"
      data-phone={phone ? 'true' : undefined}
    >
      {before}
      <SimpleTopBar
        name={doc.name}
        onRename={(name) => run({ type: 'set_name', name })}
        nameRef={nameRef}
        saveText={saveText}
        canUndo={history.past.length > 0}
        canRedo={history.future.length > 0}
        onUndo={undo}
        onRedo={redo}
        view={view}
        onView={onView}
        can3d={plan.walls.length > 0}
        onGetDrawings={onGetDrawings}
        canGetDrawings={plan.walls.length > 0}
        menuEntries={menuEntries}
        onModeChange={onModeChange}
        modeSwitchRef={modeSwitchRef}
        compactMenu={compactMenu}
        {...(onShare ? { onShare } : {})}
      />
      <div className={styles.wsNotices}>{notices}</div>
      <div
        ref={bodyRef}
        className={`${conv.screen} ${styles.wsBody} ${layout === 'panel' ? conv.screenPanel : ''}`}
      >
        <main className={`${styles.canvasWrap} ${styles.wsPlan}`} aria-label={WS_COPY['plan.aria']}>
          {/* The pill comes first, so the Tab order is top bar, pill, plan, conversation. */}
          <div ref={hudRef} className={styles.hud}>
            <ChecksPill
              view={checks}
              onOpen={() => {
                onChecksOpen?.();
                setChecksOpen(true);
              }}
            />
            {/* BF-100 (section 7 item 12): under the pill, above the plan (a phone too: a floating
                button at the bottom could sit over the pill when the plan is short). */}
            {view2d ? see3d : null}
            {/* SI-UI2: Spatial Intelligence gets its own entry point instead of the bottom of the
                checks list, so a homeowner can find it. */}
            {spatial ? (
              <button
                type="button"
                className={styles.btn}
                onClick={() => setSpatialOpen(true)}
                disabled={!hasRooms}
                data-testid="spatial-pill"
              >
                <Gauge size={16} aria-hidden="true" />{' '}
                {spatialScore === null
                  ? SPATIAL_PILL_COPY.label
                  : SPATIAL_PILL_COPY.scored.replace('{score}', spatialScore.toFixed(1))}
              </button>
            ) : null}
            {no3d && view2d ? (
              <p className={styles.warnLine} role="status" data-testid="phone-3d-failed">
                {PHONE_COPY['phone.3d_failed']}
              </p>
            ) : null}
            {hasRooms ? null : (
              <p className={styles.wsEmpty} role="status">
                {WS_COPY['ws.empty']}
              </p>
            )}
            {hud}
          </div>
          {canvas}
          {/* BF-061: after the plan in the Tab order; on a phone it is in the sheet instead. */}
          {phone ? null : card('float')}
          {overlays}
          {phone ? (
            // BF-062: zoom for people who cannot pinch, at the plan's bottom-right above the peek.
            // BF-150: icons with their names for screen readers, so they cover less of the plan.
            view2d && sheetNow !== 'full' ? (
              <div
                className={styles.wsZoomStack}
                role="group"
                aria-label={WS_COPY['plan.zoom_aria']}
              >
                <button type="button" className={styles.btn} onClick={() => onZoom(0.8)}>
                  <ZoomIn size={20} aria-hidden="true" />
                  <span className={styles.srOnly}>{WS_COPY['plan.zoom_in']}</span>
                </button>
                <button type="button" className={styles.btn} onClick={() => onZoom(1.25)}>
                  <ZoomOut size={20} aria-hidden="true" />
                  <span className={styles.srOnly}>{WS_COPY['plan.zoom_out']}</span>
                </button>
                <button type="button" className={styles.btn} onClick={onFit}>
                  <Maximize size={20} aria-hidden="true" />
                  <span className={styles.srOnly}>{WS_COPY['plan.fit']}</span>
                </button>
              </div>
            ) : null
          ) : (
            <div className={styles.simpleCanvasBar}>
              <button
                type="button"
                className={styles.btn}
                onClick={onReadList}
                data-testid="plan-as-list"
              >
                <List size={16} aria-hidden="true" /> {WS_COPY['plan.as_list']}
              </button>
              {view2d ? (
                <span className={styles.group} role="group" aria-label={WS_COPY['plan.zoom_aria']}>
                  <button type="button" className={styles.btn} onClick={() => onZoom(0.8)}>
                    <ZoomIn size={16} aria-hidden="true" /> {WS_COPY['plan.zoom_in']}
                  </button>
                  <button type="button" className={styles.btn} onClick={() => onZoom(1.25)}>
                    <ZoomOut size={16} aria-hidden="true" /> {WS_COPY['plan.zoom_out']}
                  </button>
                  <button type="button" className={styles.btn} onClick={onFit}>
                    <Maximize size={16} aria-hidden="true" /> {WS_COPY['plan.fit']}
                  </button>
                </span>
              ) : null}
            </div>
          )}
          {/* BF-051: "Show me other designs" under the plan bar (in the sheet on a phone). */}
          {regenInSheet ? null : regenerate}
        </main>
        <Conversation
          turns={turns}
          onTurns={saveTurns}
          interpret={interpret}
          composerHold={hold}
          readErrorText={SAFETY_COPY['edit.read_error']}
          readingText={edits.working ? VASTU_EDIT_COPY.working : undefined}
          suggestions={
            edits.preview ? [] : [...(edits.vastuSpent ? [] : vastuChip), ESTIMATE_COPY.entry]
          }
          sendRequest={sendRequest}
          onCommands={edits.onCommands}
          afterMessages={edits.card}
          onAdvanced={() => (phone ? setPhoneNote(true) : onModeChange('advanced'))}
          advancedLabel={EDIT_UI_COPY['edit.advanced']}
          context={{ requirements: requirements ?? startRequirements() }}
          layout={layout}
          mode={mode}
          hasPlan
          onRequirements={onRequirements}
          flow={flow}
          onFlow={setFlow}
          initialSheet="peek"
          initialDrawerOpen={false}
          sheetRequest={sheetRequest}
          onSheetChange={setSheetNow}
          phoneSheet={phone}
          regionLabel={WS_COPY['ws.sheet_aria']}
          topSlot={
            phone && selectedLabel ? (
              <div className={styles.wsSelected} data-testid="selected-thing-slot">
                {thing ? card('sheet') : <p>{selectedLabel}</p>}
              </div>
            ) : null
          }
          belowComposer={
            // BF-062: while a thing is selected the sheet shows it; other designs come back after.
            regenInSheet && !selected ? (
              <div className={styles.wsSheetRegen}>{regenerate}</div>
            ) : null
          }
        />
      </div>
      <Modal
        open={checksOpen}
        onClose={() => setChecksOpen(false)}
        title={CHECKS_COPY['checks.title']}
      >
        <ChecksList
          view={checks}
          names={elementNames}
          before={checksBefore}
          {...(reviewNotes ? { reviewNotes } : {})}
          onShowOnPlan={(ids, levelId) => {
            setChecksOpen(false);
            // On a phone the sheet drops to peek height first, so the plan shows.
            if (layout === 'sheet')
              setSheetRequest((r) => ({ height: 'peek', key: (r?.key ?? 0) + 1 }));
            onShowOnPlan(ids, levelId);
          }}
          vastu={
            vastu
              ? (show) =>
                  vastu(show, (words) => {
                    // BF-194: "Show me this alternative": the checks close and the words are read.
                    setChecksOpen(false);
                    // The alternative's own move ("Move the kitchen to the south-east"), not its cost.
                    const move = words.replace(/:.*$/s, '').trim();
                    setSendRequest((r) => ({ text: move, key: (r?.key ?? 0) + 1 }));
                  })
              : undefined
          }
        />
      </Modal>
      {spatial ? (
        <Modal
          open={spatialOpen}
          onClose={() => setSpatialOpen(false)}
          title={SPATIAL_PILL_COPY.title}
        >
          {spatial((ids, levelId) => {
            setSpatialOpen(false);
            // On a phone the sheet drops to peek height first, so the plan shows.
            if (layout === 'sheet')
              setSheetRequest((r) => ({ height: 'peek', key: (r?.key ?? 0) + 1 }));
            onShowOnPlan(ids, levelId);
          })}
        </Modal>
      ) : null}
      <Modal
        open={estimateOpen}
        onClose={() => {
          setEstimateOpen(false);
          setQuotes({ state: 'loading' });
        }}
        title={ESTIMATE_COPY.title}
        wide
        sheet
      >
        {estimate ? (
          <EstimateView
            view={estimate}
            bands={bands}
            title={doc.name}
            phone={phone}
            onBudget={chooseBudget}
            quotes={quotes}
            onQuotesRetry={() => {
              setQuotes({ state: 'loading' });
              setQuotesTry((n) => n + 1);
            }}
            onSmaller={() => {
              // BF-051's regenerate, more affordable: a smaller built-up area, a simpler shape.
              setEstimateOpen(false);
              setRegenRequest((r) => ({ key: (r?.key ?? 0) + 1, prefer: ['lower_cost'] }));
            }}
          />
        ) : null}
      </Modal>
      <Modal open={confirmNew} onClose={() => setConfirmNew(false)} title={WS_COPY['menu.new']}>
        <p className={styles.muted}>{WS_COPY['menu.new_confirm']}</p>
        <div className={styles.row}>
          <button
            type="button"
            className={styles.btn}
            onClick={() => {
              setConfirmNew(false);
              onNewDesign();
            }}
          >
            {WS_COPY['menu.new']}
          </button>
          <button type="button" className={styles.btn} onClick={() => setConfirmNew(false)}>
            {WS_COPY['common.cancel']}
          </button>
        </div>
      </Modal>
      {/* BF-062 (D-BF-0621): on a phone, Advanced editing asks first. */}
      <Modal open={phoneNote} onClose={() => setPhoneNote(false)} title={MODE_LABEL.advanced}>
        <p className={styles.muted}>{WS_COPY['mode.phone_ask']}</p>
        <div className={styles.row}>
          <button
            type="button"
            className={styles.btn}
            onClick={() => {
              setPhoneNote(false);
              onModeChange('advanced');
            }}
          >
            {WS_COPY['mode.phone_open']}
          </button>
          <button type="button" className={styles.btn} onClick={() => setPhoneNote(false)}>
            {WS_COPY['mode.note_stay']}
          </button>
        </div>
      </Modal>
      {after}
    </div>
  );
}
