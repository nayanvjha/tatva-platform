'use client';

import {
  type HomeRequirements,
  PLAN_CONVERSATION_MAX_TURNS,
  type PlanConversationTurn,
  type PlanScene,
} from '@tatva/contracts';
import type { ChecksView, PlanCommand, PlanHistory, SelectionSet } from '@tatva/design';
import { List, Maximize, ZoomIn, ZoomOut } from 'lucide-react';
import { type ReactNode, type Ref, useRef, useState } from 'react';
import { ChecksList } from './ChecksList';
import { CHECKS_COPY, ChecksPill } from './ChecksPill';
import { Conversation, type SheetHeight, useConversationLayout } from './conversation/Conversation';
import conv from './conversation/conversation.module.css';
import { readPlanConversation, writePlanConversation } from './conversation/draft-store';
import { ruleInterpret, startRequirements } from './conversation/interpret';
import { emptyFlow, type RequirementFlowDraft } from './conversation/requirement-flow';
import type { Units } from './format';
import { Modal } from './Modal';
import { RegeneratePanel } from './options/RegeneratePanel';
import type { PlanMode } from './prefs';
import type { ProjectMenuEntry } from './ProjectMenu';
import { SimpleTopBar, type SimpleView } from './SimpleTopBar';
import styles from './studio.module.css';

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
export function SimpleWorkspace({
  planId,
  doc,
  plan,
  run,
  undo,
  redo,
  history,
  saveText,
  mode,
  onModeChange,
  modeSwitchRef,
  view,
  onView,
  checks,
  elementNames,
  onShowOnPlan,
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
  before,
  notices,
  after,
}: {
  planId: string;
  /** The whole plan (every floor): what is saved and undone. */
  doc: PlanScene;
  /** The active floor, as the canvas sees it. */
  plan: PlanScene;
  run: (c: PlanCommand) => void;
  undo: () => void;
  redo: () => void;
  history: PlanHistory;
  /** The selection the editor holds (BF-061 adds the selected-thing card here). */
  selection: SelectionSet;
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
  /** BF-051: a design chosen from "Show me other designs" replaces the plan (one undo step). */
  onReplacePlan: (scene: PlanScene) => void;
  /** "Start a new design" confirmed: back to Home (this design stays saved). */
  onNewDesign: () => void;
  /** BF-080's entries, between "Rename" and "Start a new design". */
  extraMenuEntries?: readonly ProjectMenuEntry[];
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
  const [confirmNew, setConfirmNew] = useState(false);
  // The plan's conversation: read once, written through `draft-store.ts` (the one store of turns).
  const [turns, setTurns] = useState<PlanConversationTurn[]>(
    () => readPlanConversation(planId)?.turns ?? [],
  );
  const [flow, setFlow] = useState<RequirementFlowDraft>(CHOSEN_FLOW);
  const [sheetRequest, setSheetRequest] = useState<{ height: SheetHeight; key: number } | null>(
    null,
  );
  // int-7 (BF-051 with BF-060): "Show me other designs" sits under the plan on a laptop and in the
  // conversation's bottom sheet on a phone, as on the option cards screen; the plan's lower edge
  // is under the sheet there, so the panel could not be reached. New designs raise the sheet.
  const regenInSheet = layout === 'sheet';
  const regenerate = (
    <RegeneratePanel
      planId={planId}
      plan={doc}
      onReplace={onReplacePlan}
      onDesigns={() =>
        regenInSheet && setSheetRequest((r) => ({ height: 'full', key: (r?.key ?? 0) + 1 }))
      }
    />
  );
  const view2d = view === '2d';
  const hasRooms = doc.rooms.length > 0;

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
    { id: 'new', label: WS_COPY['menu.new'], onSelect: () => setConfirmNew(true) },
  ];

  return (
    <div className={`${styles.app} ${styles.wsApp}`} data-testid="simple-workspace">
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
      />
      <div className={styles.wsNotices}>{notices}</div>
      <div
        className={`${conv.screen} ${styles.wsBody} ${layout === 'panel' ? conv.screenPanel : ''}`}
      >
        <main className={`${styles.canvasWrap} ${styles.wsPlan}`} aria-label={WS_COPY['plan.aria']}>
          {/* The pill comes first, so the Tab order is top bar, pill, plan, conversation. */}
          <div className={styles.hud}>
            <ChecksPill view={checks} onOpen={() => setChecksOpen(true)} />
            {hasRooms ? null : (
              <p className={styles.wsEmpty} role="status">
                {WS_COPY['ws.empty']}
              </p>
            )}
            {hud}
          </div>
          {canvas}
          {overlays}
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
          {/* BF-051: "Show me other designs" under the plan bar (in the sheet on a phone). */}
          {regenInSheet ? null : regenerate}
        </main>
        <Conversation
          turns={turns}
          onTurns={(next) => {
            const kept = next.slice(-PLAN_CONVERSATION_MAX_TURNS);
            setTurns(kept);
            writePlanConversation(planId, { turns: kept });
          }}
          interpret={ruleInterpret}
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
          belowComposer={
            regenInSheet ? <div className={styles.wsSheetRegen}>{regenerate}</div> : null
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
          onShowOnPlan={(ids, levelId) => {
            setChecksOpen(false);
            // On a phone the sheet drops to peek height first, so the plan shows.
            if (layout === 'sheet')
              setSheetRequest((r) => ({ height: 'peek', key: (r?.key ?? 0) + 1 }));
            onShowOnPlan(ids, levelId);
          }}
        />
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
      {after}
    </div>
  );
}
