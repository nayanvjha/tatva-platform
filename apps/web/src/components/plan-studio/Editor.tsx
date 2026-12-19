'use client';

import { outputLevel, outputLevelHint, outputLevelLabel, type PlanScene } from '@tatva/contracts';
import {
  addToSelection,
  toggleSelection,
  checksView,
  type ViewPresetId,
  viewPresets,
  planElementNames,
  ANGLE_STEPS,
  type AngleStep,
  DEFAULT_ANGLE_STEP,
  typedCorner,
  tracedSource,
  analysePlan,
  cabinetFootprints,
  assembleSpatialIndex,
  selectFindings,
  circulationHeatmap,
  cityGeo,
  DEFAULT_SAMPLES,
  DEFAULT_SUNPATH,
  roomSunByHour,
  ventilationEstimate,
  hittable,
  layerState,
  lockedMessage,
  SELECTION_LAYER,
  selectionFromIds,
  chainDimensionCommands,
  applyPlanCommand,
  applyPlanCommands,
  currentStatus,
  deleteCommands,
  type DetectedWall,
  duplicateSelectionCommand,
  EMPTY_SELECTION,
  levelUnderlay,
  moveSelectionCommand,
  newElementIds,
  PlanCommandError,
  type PlanCommand,
  parseLength,
  pruneSelection,
  rotateSelectionCommand,
  selectionSummary,
  type SelectionItem,
  type SelectionSet,
  singleItem,
  pieceOf,
  statusLadder,
  validatePlan,
  defaultLevel,
  focusLevel,
  levelsByElevation,
  STAIR_RULES,
  type VastuEngineVersion,
  withActiveLevel,
  type DesignState,
  type DesignHistory,
  type DesignStep,
  partChangeSummary,
  redoDesign,
  startDesignHistory,
  undoDesign,
  pieceInspectionViews,
  resolveNorth,
  VASTU_VIEW_COPY,
  vastuArea,
  vastuRoomZoneLines,
  vastuSectionView,
  vastuSettingsOf,
  zoneGrid,
  type VastuGridZone,
  REVIEW_COPY,
  BAND_WORDS,
  type ConfidenceBand,
  confidenceBand,
  DEFAULT_BAND_CUTOFFS,
  UPLOAD_PRECISION_LABEL,
  planCameras,
  withCamera,
  withoutCamera,
  calibrationFromReference,
  scaleKnown,
} from '@tatva/design';
import { Icon, type IconName } from '@tatva/icons/web';
import {
  type ComponentProps,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from 'react';
import { Canvas2D, type ChainInfo, type Tool } from './Canvas2D';
import {
  PartModelFlag,
  useEditor3dOn,
  useEditor3dStart,
  useFurnitureOn,
  usePictureFromViewOn,
} from './furniture-flag';
import { InThisRoom, SceneTree } from './editor3d/SceneTree';
import { shellWidth } from './editor3d/layout';
import { buildSceneTree, roomPieces, selectionWords } from './editor3d/scene-tree';
import editor3dStyles from './editor3d/editor3d.module.css';
import { EditorShell3D } from './editor3d/EditorShell3DLazy';
import { ObjectInspector3D, type ShowChecks } from './editor3d/ObjectInspector3D';
import { ASSIST_COPY } from './editor3d/part-assistant';
import { PartAssistant3D } from './editor3d/PartAssistant3D';
import { usePartAssistant } from './editor3d/usePartAssistant';
import {
  FurnitureLibrary3D,
  LIBRARY3D_COPY,
  LIBRARY_DRAG_TYPE,
  libraryDropCommands,
} from './editor3d/FurnitureLibrary3D';
import { opsPieceOf } from './editor3d/part-ops';
import { PartOpsPanel } from './editor3d/PartOpsPanel';
import { clearanceOverlay } from './editor3d/clearance-overlay';
import { frameCamera } from './editor3d/frame';
import { HistoryPanel } from './editor3d/HistoryPanel';
import { entryBefore, historyRows, SIMPLE_HISTORY_ROWS, stepHistory } from './editor3d/history';
import { JobsPanel } from './editor3d/JobsPanel';
import { ValidationPanel } from './editor3d/ValidationPanel';
import { countWords, validationGroups } from './editor3d/validation';
import { TypedEntry } from './TypedEntry';
import { ColumnSizeEntry, type ColumnSizeText, readColumnSize } from './ColumnSizeEntry';
import { ExportDialog } from './ExportDialog';
import { GetDrawingsDialog } from './GetDrawingsDialog';
import { len, lenBoth, STEP_LABEL, type Units } from './format';
import { TapeExtrasLines } from './TapeExtrasLines';
import { Inspector } from './Inspector';
import { LevelBar } from './LevelBar';
import { LevelPartInspector } from './LevelPartInspector';
import { levelDrawing } from './canvas/LevelLayer';
import { LeftPanel, type LeftTab } from './LeftPanel';
import { Modal } from './Modal';
import { MODE_ANNOUNCEMENT, ModeSwitch } from './ModeSwitch';
import { PlanOutline } from './PlanOutline';
import { measureText, measureTotal } from './canvas/ActiveLayer';
import type { Pt } from './canvas/hit';
import {
  type PlanMode,
  readFlag,
  readRoomSizes,
  type RoomSizePrefs,
  SINGLE_KEYS_OFF_KEY,
  SNAP_BACK_KEY,
  writeFlag,
  writeRoomSizes,
} from './prefs';
import { formatKeys, isMac, matchShortcut, shortcut } from './shortcuts';
import { ShortcutSheet } from './ShortcutSheet';
import { type NoteDraft, NoteField } from './NoteField';
import { ContextMenu, type MenuItem } from './ContextMenu';
import { createAnnouncer } from './a11y/announce';
import { describeChange } from './a11y/describe';
import { LiveRegions } from './a11y/LiveRegions';
import { openingLabel, roomLabel, wallLabel } from './a11y/names';
import { type OpenedProject, OpenProjectFile } from './ProjectFileActions';
import { downloadProject } from './project-file';
import { SAVE_COPY, StorageNotice } from './SaveNotice';
import { type SaveResult, storageAvailable } from './store';
import { amendPlanStep, pushDesign, runDesignStep, runPlanStep } from './design-steps';
import { createSaveQueue, SAFETY_COPY } from './save-queue';
import { useAccountSaving } from './account/useAccountSaving';
import { UndoToast } from './UndoToast';
import { type KitchenPick, wetDrawing } from './wet-overlay';
import { PHONE_COPY } from './phone-copy';
import styles from './studio.module.css';
import { findWalls } from './upload';
import { simpleUnits } from './units-display';
import { readPlanLocks, readPlanRequirements } from './conversation/draft-store';
import { SimpleWorkspace } from './SimpleWorkspace';
import { type SpatialFlags, SpatialSection } from './SpatialSection';
import {
  circulationDrawing,
  spatialFindingsDrawing,
  sunShadingDrawing,
  ventilationDrawing,
} from './spatial-overlay';
import type { SpatialSimLayer } from './SpatialSimulationPanel';
import { initialCaptureState, planNeedsCapture } from './spatial-capture';
import { useServerCapture } from './spatial-capture-client';
import { explainSpatialFindingRemote } from './spatial-explain-client';
import { VastuSection } from './VastuSection';
import { VastuSettings } from './VastuSettings';
import { useConversationLayout } from './conversation/Conversation';
import { SIMPLE_SAVE_TEXT } from './SimpleTopBar';
import type { ProjectMenuEntry } from './ProjectMenu';
import { REQUIREMENT_CHIP, requirementListHref } from './requirement-chip';
import { CommentsPanel, COMMENT_COPY, useCommentCount } from './share/CommentsPanel';
import { ShareDialog } from './share/ShareDialog';
import { AskReviewDialog, OpenRequests, ReviewLine, useReviews } from './review/ReviewPieces';
import { ReportDialog } from './review/ReportDialog';
import { SitePanel } from './review/SitePanel';
import { SHARE_COPY } from './share/share-copy';
import type { Mode3D, View3DPreset } from './View3D';
import { View3D } from './View3DLazy';
import { type PresetChoice, VIEW3D_COPY, View3DPresets } from './View3DPresets';

type ViewMode = '2d' | Mode3D;

/** The toolbar. Labels and keys come from the shortcut registry (DS-029, D-DS-080). */
const TOOLS: { id: Tool; shortcut: string; icon: IconName; more?: string }[] = [
  {
    id: 'select',
    shortcut: 'tool.select',
    icon: 'select',
    more: 'Shift-click adds or removes; drag across empty space to select an area (right to left also picks what it touches). Arrow keys nudge (Shift for ten steps), [ and ] rotate, Ctrl or Cmd + D duplicates, Delete removes, Esc clears. Press ? for every shortcut.',
  },
  { id: 'wall', shortcut: 'tool.wall', icon: 'wall' },
  { id: 'room', shortcut: 'tool.room', icon: 'room-boundary' },
  { id: 'door', shortcut: 'tool.door', icon: 'door' },
  { id: 'window', shortcut: 'tool.window', icon: 'window' },
  { id: 'measure', shortcut: 'tool.measure', icon: 'measure' },
  { id: 'dimension', shortcut: 'tool.dimension', icon: 'dimension' },
  { id: 'note', shortcut: 'tool.note', icon: 'sticky' },
  {
    id: 'column',
    shortcut: 'tool.column',
    icon: 'column',
    more: 'Type the width and depth first. Drawn only: Tatva does not size columns or beams.',
  },
  {
    id: 'stair',
    shortcut: 'tool.stair',
    icon: 'stair',
    more: 'Press at the foot, drag the way it goes up, release. Needs a second floor.',
  },
  {
    id: 'pan',
    shortcut: 'tool.pan',
    icon: 'hand',
    more: 'In any tool, hold Space and drag, or drag with the middle button.',
  },
];

const SPATIAL_OFF: SpatialFlags = {
  index: false,
  findings: false,
  recommendations: false,
  report: false,
  simulation: false,
  capture: false,
};

export function Editor({
  planId,
  initial,
  underlayUrl,
  onExit,
  simpleAvailable = false,
  mode = 'advanced',
  onModeChange,
  vastuEngine = 'v1',
  spatial = SPATIAL_OFF,
  privateMode = false,
  onOpenProject,
  notes = [],
  initialFound = null,
  initialNote = null,
}: {
  planId: string;
  initial: PlanScene;
  underlayUrl: string | null;
  /** G-21: walls read from a PDF page's lines, offered for review as soon as the plan opens. */
  initialFound?: DetectedWall[] | null;
  /** G-21: what the reading said (the precision label and counts), shown once on open. */
  initialNote?: string | null;
  onExit: () => void;
  /** BF-011: the server switch `PLAN_STUDIO_SIMPLE=on`. Off: the PS-1 editor, unchanged. */
  simpleAvailable?: boolean;
  /** BF-011 (D-BF-0115): held by `PlanStudioApp`; the editor keeps no mode of its own. */
  mode?: PlanMode;
  onModeChange?: (mode: PlanMode) => void;
  /** BF-191 (D-BF-1917): `PLAN_VASTU_ENGINE`; v1 (today's findings) unless set to v2. */
  vastuEngine?: VastuEngineVersion;
  /** SI-002/004/005/006: which read-only Spatial Intelligence panels to show (per feature flag). */
  spatial?: SpatialFlags;
  /** BF-080 item 14: IndexedDB would not open (private window); designs are not kept. */
  privateMode?: boolean;
  /** BF-080 item 10: a project file opened from the Export dialog, as a new design. */
  onOpenProject?: (p: OpenedProject) => void;
  /** BF-080 section 14: what to say after opening a file (for example an image left out). */
  notes?: readonly string[];
}) {
  // BF-011: Simple mode shows the canvas, Undo, Redo, 2D and 3D, Export and the plan as a list;
  // every other PS-1 control is hidden, not removed (D-BF-0112).
  const simple = simpleAvailable && mode === 'simple';
  // BF-062: under 768 px the simple workspace uses the phone layout (the conversation's sheet).
  const phone = useConversationLayout() === 'sheet';
  // AHS-P05.1 (`editor_3d`, off everywhere until AHS-P05.2 to P05.5 land): the 3D editor shell.
  const editor3d = useEditor3dOn();
  const pictureOn = usePictureFromViewOn();
  // BF-073 (D-BF-0731): BF-070's design history: each entry is the plan and its locks, so Undo
  // and Redo restore both, and every edit (Simple or Advanced) is checked against the locks.
  const [history, setHistory] = useState(() => startDesignHistory(initial, readPlanLocks(planId)));
  // DS-015: `doc` is the whole plan (saved, undone, exported as a file); `plan` is the active
  // floor as the canvas and panels see it (`focusLevel`, D-DS-137). Commands always run on `doc`.
  const doc = history.present.plan;
  const locks = history.present.locks;
  const [activeState, setActiveLevel] = useState(() => defaultLevel(initial).id);
  const activeLevel = doc.levels.some((l) => l.id === activeState)
    ? activeState
    : defaultLevel(doc).id;
  const multi = doc.levels.length > 1;
  const plan = useMemo(() => focusLevel(doc, activeLevel), [doc, activeLevel]);
  const [showGhost, setShowGhost] = useState(true);
  // DS-045: the after-state room outlines of an open assistant proposal.
  const [proposalOutline, setProposalOutline] = useState<{ x: number; y: number }[][] | null>(null);
  const [part, setPart] = useState<{ kind: 'stair' | 'void'; id: string } | null>(null);
  // DS-006: the plan image lives on a level; the editor shows the active level's.
  const underlay = levelUnderlay(plan);
  const [tool, setTool] = useState<Tool>(initial.walls.length ? 'select' : 'wall');
  // DS-014: the Column tool's size, empty until the person types one (kept while the editor is open).
  const [columnText, setColumnText] = useState<ColumnSizeText>({ width: '', depth: '' });
  const [selectionState, setSelection] = useState<SelectionSet>(EMPTY_SELECTION);
  // AHS-P05.10: the dashboard's "Open in 3D" (`?view=3d`) opens the plan in the 3D editor.
  const start3d = useEditor3dStart();
  const [view, setView] = useState<ViewMode>(() => (editor3d && start3d ? 'orbit' : '2d'));
  // BF-100: the 3D preset chosen (null: the mode's own view, as Advanced's buttons give).
  const [preset3d, setPreset3d] = useState<PresetChoice | null>(null);
  // AHS-P05.8: a finding row's camera in the 3D editor (negative keys, never a preset's own).
  const [frame3d, setFrame3d] = useState<View3DPreset | null>(null);
  const pickPreset = useCallback((id: ViewPresetId, roomId?: string) => {
    setFrame3d(null);
    setPreset3d((p) => ({ id, ...(roomId ? { roomId } : {}), key: (p?.key ?? 0) + 1 }));
  }, []);
  // BF-120 "Show on plan": what the canvas outlines and pans to (cleared by the next pick).
  const [highlight, setHighlight] = useState<{ key: number; ids: readonly string[] } | null>(null);
  // DS-006: the plan's unit preference picks the first view; 'both' (every PS-1 plan) shows mm.
  // BF-011 (D-BF-0113): an editor opened in Simple starts Advanced in the person's units too.
  const [advancedUnits, setUnits] = useState<Units>(() =>
    simple
      ? simpleUnits(readPlanRequirements(planId)?.units ?? initial.display_units)
      : initial.display_units === 'imperial'
        ? 'imperial'
        : 'metric',
  );
  // BF-060 (D-BF-0603): the requirements the plan was made from (kept with its conversation). The
  // simple workspace always shows the person's units: theirs from the requirements, else feet and
  // inches (SD-29's recommendation) unless the plan is metric. The engine stays in millimetres;
  // Advanced keeps its own mm and ft choice.
  const [requirements, setRequirements] = useState(() => readPlanRequirements(planId));
  const personUnits = simpleUnits(requirements?.units ?? doc.display_units);
  const units: Units = simple ? personUnits : advancedUnits;
  const columnSize = useMemo(() => {
    const r = readColumnSize(columnText, units);
    return 'message' in r ? null : r;
  }, [columnText, units]);
  const [leftTab, setLeftTab] = useState<LeftTab>(
    initial.origin.kind === 'generated' ? 'assistant' : 'checks',
  );
  const [snapOn, setSnapOn] = useState(true);
  const [gridMm, setGridMm] = useState(100);
  // DS-013: the drawing angle step (45 by default, PS-1's), the open chain, and typed corners.
  const [angleStep, setAngleStep] = useState<AngleStep>(DEFAULT_ANGLE_STEP);
  const [chainInfo, setChainInfo] = useState<ChainInfo | null>(null);
  const [chainTo, setChainTo] = useState<{ n: number; p: Pt }>({ n: 0, p: { x: 0, y: 0 } });
  /** W1.04: the last typed corner as stored and where it is exactly. */
  const typedExact = useRef<{ at: Pt; exact: Pt } | null>(null);
  const [hint, setHint] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(initialNote);
  const [saved, setSaved] = useState<string>('Saved');
  // BF-080: a failed save keeps its reason on screen; storage full also shows the notice (item 13).
  const [saveFailed, setSaveFailed] = useState(false);
  const [saveCode, setSaveCode] = useState<Exclude<SaveResult, { ok: true }>['code'] | null>(null);
  // BF-073 (item 10): "Changed: <summary>." with Undo after each applied change.
  const [undoToast, setUndoToast] = useState<{ key: number; summary: string } | null>(null);
  const [storageFull, setStorageFull] = useState(false);
  const [fitKey, setFitKey] = useState(0);
  // DS-030: the zoom buttons (a single-pointer way to zoom, SC 2.5.1).
  const [zoomRequest, setZoomRequest] = useState({ n: 0, factor: 1 });
  const [exportOpen, setExportOpen] = useState(false);
  // BF-140 (DS-059, DS-060): "Share your home plan" and the comments, for a plan in the account.
  const [shareOpen, setShareOpen] = useState(false);
  const [commentsOpen, setCommentsOpen] = useState(false);
  const [commentsTick, setCommentsTick] = useState(0);
  // BF-141: "Ask an architect to review" and the check report.
  const [reviewOpen, setReviewOpen] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);
  // BF-160: the Simple "Get drawings" dialog with the pack for the architect.
  const [drawingsOpen, setDrawingsOpen] = useState(false);
  const [calib, setCalib] = useState<{
    a: { x: number; y: number };
    b: { x: number; y: number };
  } | null>(null);
  const [calibText, setCalibText] = useState('');
  const [calibError, setCalibError] = useState<string | null>(null);
  const [detected, setDetected] = useState<DetectedWall[] | null>(initialFound);
  const [minConfidence, setMinConfidence] = useState(0.7);
  // G-21: a photo of a hand sketch reads with lighter, thinner lines (and lower confidence).
  const [sketch, setSketch] = useState(false);
  const planInput = spatial.input === true;
  // G-22: running dimensions along every wall, on this device only (not saved with the plan).
  const [wallDims, setWallDims] = useState(false);
  const [finding, setFinding] = useState(false);
  const [leftOpen, setLeftOpen] = useState(false);
  const [rightOpen, setRightOpen] = useState(false);
  const [unavailable, setUnavailable] = useState<{ title: string; body: string } | null>(null);
  const [warn, setWarn] = useState<string | null>(null);
  const [sheetOpen, setSheetOpen] = useState(false);
  // Shift+F10 or the Menu key: the canvas opens the menu at the selection (DS-029).
  const [menuKey, setMenuKey] = useState(0);
  // DS-018: the Site layer (plot, roads, envelope) is shown unless the person hides it.
  const [showSite, setShowSite] = useState(true);
  // DS-052: the "Wet areas" overlay and the kitchen layout card previewed on the canvas.
  const [wetOn, setWetOn] = useState(false);
  // SI-004: the findings overlay on the plan, and the room a finding's "Show on plan" focuses.
  const [spatialOnPlan, setSpatialOnPlan] = useState(false);
  const [spatialFocusRoom, setSpatialFocusRoom] = useState<string | null>(null);
  // SI-005: bumped on each saved version, to roll the before/after rescore baseline (D-SI-10).
  const [committedVersion, setCommittedVersion] = useState(0);
  // SI-007: the active simulation layer and the sun hour (an index into the day's sampled hours).
  const [spatialSimLayer, setSpatialSimLayer] = useState<SpatialSimLayer>('off');
  const [spatialSimHour, setSpatialSimHour] = useState(0);
  // SI-003: the confirm-geometry flags for an uploaded plan (a Studio plan starts confirmed).
  const [captureState, setCaptureState] = useState(() => initialCaptureState(initial));
  const [kitchenPick, setKitchenPick] = useState<KitchenPick | null>(null);
  const [snapBack, setSnapBackState] = useState(() => readFlag(SNAP_BACK_KEY));
  // DS-029: the measure tool's points, and automatic room sizes (on this device, D-DS-085).
  const [measurePts, setMeasurePts] = useState<Pt[]>([]);
  const [measureClearKey, setMeasureClearKey] = useState(0);
  const [noteDraft, setNoteDraft] = useState<NoteDraft | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; at: Pt } | null>(null);
  const inspectorId = useId();
  // DS-030: the skip link, the drawers and their toggles.
  const canvasId = useId();
  const leftId = useId();
  const outlineHeadingId = useId();
  const leftToggle = useRef<HTMLButtonElement>(null);
  const rightToggle = useRef<HTMLButtonElement>(null);
  const [roomSizes, setRoomSizesState] = useState<RoomSizePrefs>(() => readRoomSizes(planId));
  const setRoomSizes = useCallback(
    (next: RoomSizePrefs) => {
      setRoomSizesState(next);
      writeRoomSizes(planId, next);
    },
    [planId],
  );
  // DS-030: screen reader announcements, and the single-key shortcut switch (SC 2.1.4).
  const announcer = useMemo(() => createAnnouncer(), []);
  useEffect(() => () => announcer.dispose(), [announcer]);
  const [errorText, setErrorText] = useState<string | null>(null);
  /** An error: shown in the toast and said at once by the assertive live region (3.3.1). */
  const fail = useCallback(
    (text: string) => {
      setErrorText(text);
      setToast(text);
      announcer.say(text, { assertive: true });
    },
    [announcer],
  );
  const [singleKeys, setSingleKeysState] = useState(() => !readFlag(SINGLE_KEYS_OFF_KEY));
  const setSingleKeys = useCallback((on: boolean) => {
    setSingleKeysState(on);
    writeFlag(SINGLE_KEYS_OFF_KEY, !on);
  }, []);
  // BF-011: switching modes asks `PlanStudioApp` (which saves it), says it politely, and keeps
  // focus on the switch, which moves within the top bar when the mode changes.
  const modeSwitchRef = useRef<HTMLButtonElement>(null);
  const refocusModeSwitch = useRef(false);
  const switchMode = useCallback(
    (next: PlanMode) => {
      refocusModeSwitch.current = true;
      // Isometric and Walk are hidden in Simple mode (D-BF-0112), so either one becomes 3D.
      if (next === 'simple') setView((v) => (v === 'iso' || v === 'walk' ? 'orbit' : v));
      onModeChange?.(next);
      announcer.say(MODE_ANNOUNCEMENT[next]);
    },
    [onModeChange, announcer],
  );
  useEffect(() => {
    if (!refocusModeSwitch.current) return;
    refocusModeSwitch.current = false;
    modeSwitchRef.current?.focus();
  }, [mode]);
  // BF-011 (D-BF-0111): in Simple mode the left panel is hidden, so the plan as a list opens in
  // a dialog instead.
  const [listOpen, setListOpen] = useState(false);
  // BF-060: "Open a project file" in the project menu opens this hidden file field.
  const openFileRef = useRef<HTMLInputElement>(null);
  const lastAction = useRef<'undo' | 'redo' | null>(null);
  const undo = useCallback(() => {
    lastAction.current = 'undo';
    setHistory((h) => undoDesign(h));
  }, []);
  const redo = useCallback(() => {
    lastAction.current = 'redo';
    setHistory((h) => redoDesign(h));
  }, []);
  // AHS-P05.8: the History tab's "Undo back to here" and "Redo up to here": that many steps of
  // the one history at once (positive undoes, negative redoes).
  const stepTo = useCallback((steps: number) => {
    if (!steps) return;
    lastAction.current = steps > 0 ? 'undo' : 'redo';
    setHistory((h) => stepHistory(h, steps, undoDesign, redoDesign));
  }, []);
  // AHS-P05.8: when each entry of the history became the plan on screen, for the History tab's
  // times. Kept beside the history (never in it), so the history itself is unchanged.
  const [stamps] = useState(() => new WeakMap<DesignState, number>());
  // Stamped while the rows are worked out, so the newest change has its time at once.
  const stampNow = useCallback(
    (h: DesignHistory) => {
      if (!stamps.has(h.present)) stamps.set(h.present, Date.now());
      return stamps;
    },
    [stamps],
  );
  // With the 3D editor on, every change is stamped as it happens (2D ones too).
  const stamped = useMemo(
    () => (editor3d ? stampNow(history) : stamps),
    [editor3d, stampNow, history, stamps],
  );
  const setSnapBack = useCallback((on: boolean) => {
    setSnapBackState(on);
    writeFlag(SNAP_BACK_KEY, on);
  }, []);

  const analysis = useMemo(() => analysePlan(plan), [plan]);
  // Scenario 2 W3.03: the stored cabinet modules of this level, drawn on the plan.
  const cabinetDrawing = useMemo(
    () =>
      spatial.modules === true && plan.cabinet_runs?.length
        ? cabinetFootprints(plan.cabinet_runs, analysis, activeLevel)
        : undefined,
    [spatial.modules, plan.cabinet_runs, analysis, activeLevel],
  );
  // SI-004: the findings overlay for the active level. Computed on the deterministic engine only
  // when the person turns it on and the flag is on; the same findings the panel shows.
  const spatialOverlay = useMemo(() => {
    if (!spatialOnPlan || !spatial.findings) return null;
    const index = assembleSpatialIndex(doc, { city: requirements?.city ?? null });
    return spatialFindingsDrawing(analysis, selectFindings(index), spatialFocusRoom);
  }, [spatialOnPlan, spatial.findings, doc, requirements?.city, analysis, spatialFocusRoom]);
  // SI-UI2: is any Spatial panel on, and the overall estimate for the simple view's button.
  const spatialAny =
    spatial.index ||
    spatial.findings ||
    spatial.recommendations ||
    spatial.report ||
    spatial.simulation;
  const spatialScore = useMemo(() => {
    if (!spatial.index) return null;
    return assembleSpatialIndex(doc, { city: requirements?.city ?? null }).overall;
  }, [spatial.index, doc, requirements?.city]);
  // SI-007: the simulation overlays. Labels for the sun slider match roomSunByHour's hours exactly.
  const sunHourLabels = useMemo(() => {
    const labels: string[] = [];
    const { startHour, endHour, stepMinutes } = DEFAULT_SUNPATH;
    for (let h = startHour; h <= endHour; h++) {
      for (let m = 0; m < 60; m += stepMinutes) {
        if (h === endHour && m > 0) break;
        labels.push(`${h}:${m === 0 ? '00' : String(m).padStart(2, '0')}`);
      }
    }
    return labels;
  }, []);
  const spatialNorth = useMemo(() => resolveNorth(doc), [doc]);
  const spatialGeo = useMemo(() => cityGeo(requirements?.city ?? null), [requirements?.city]);
  const spatialSunAvailable = Boolean(spatialGeo && spatialNorth);
  const spatialSun = useMemo(() => {
    if (!spatial.simulation || spatialSimLayer !== 'sun' || !spatialGeo || !spatialNorth)
      return null;
    const equinox =
      DEFAULT_SAMPLES.dates.find((d) => d.season === 'equinox') ?? DEFAULT_SAMPLES.dates[0]!;
    return roomSunByHour(doc, spatialGeo, spatialNorth.bearing_deg, equinox);
  }, [spatial.simulation, spatialSimLayer, spatialGeo, spatialNorth, doc]);
  const spatialSimOverlay = useMemo(() => {
    if (!spatial.simulation || spatialSimLayer === 'off') return null;
    if (spatialSimLayer === 'sun')
      return spatialSun ? sunShadingDrawing(analysis, spatialSun, spatialSimHour) : null;
    if (spatialSimLayer === 'heatmap') return circulationDrawing(analysis, circulationHeatmap(doc));
    if (spatialSimLayer === 'ventilation')
      return ventilationDrawing(analysis, ventilationEstimate(doc));
    return null;
  }, [spatial.simulation, spatialSimLayer, spatialSun, spatialSimHour, analysis, doc]);
  // BF-100 (D-BF-1000): the 3D presets from the same plan and analysis as 2D. The front is the way
  // the person said the house faces, else the plan's own facing, else the main door's side.
  const facing3d = requirements?.facing ?? doc.facing;
  const presets3d = useMemo(
    () => (view === '2d' ? null : viewPresets(plan, analysis, facing3d, units)),
    [view, plan, analysis, facing3d, units],
  );
  const presetCamera = useMemo((): View3DPreset | null => {
    if (!presets3d || !preset3d) return null;
    const r =
      preset3d.id === 'bedroom' && preset3d.roomId
        ? (presets3d.bedrooms.find((b) => b.roomId === preset3d.roomId) ?? presets3d.bedroom)
        : presets3d[preset3d.id];
    return 'camera' in r
      ? { camera: r.camera, key: preset3d.key, walkNote: preset3d.id === 'walk' }
      : null;
  }, [presets3d, preset3d]);
  // After undo or a delete, the selection keeps only what still exists (DS-028).
  const selection = useMemo(() => {
    const s = pruneSelection(plan, selectionState);
    // DS-029: nothing on a hidden or locked layer stays selected.
    const items = hittable(plan, s.items);
    return items.length === s.items.length ? s : addToSelection(EMPTY_SELECTION, items);
  }, [plan, selectionState]);
  // AHS-P03.5: the picked piece, when it has a part spec and `part_model` is on, for its exports.
  const partModel = useContext(PartModelFlag);
  const exportPiece = useMemo(() => {
    if (!partModel || selection.primary === null) return null;
    const item = selection.items[selection.primary];
    if (item?.kind !== 'furniture') return null;
    const f = plan.furniture.find((x) => x.id === item.id && x.part_spec);
    return f ? { id: f.id, name: f.item.label || 'Selected piece' } : null;
  }, [partModel, selection, plan]);
  // BF-100: the selected rooms, highlighted in 3D; a tap on a floor in 3D selects that room.
  const selectedRoomIds = useMemo(
    () => selection.items.filter((i) => i.kind === 'room').map((i) => i.id),
    [selection],
  );
  const selectRoom3d = useCallback(
    (id: string | null) => setSelection(id ? selectionFromIds(plan, [id]) : EMPTY_SELECTION),
    [plan],
  );
  // AHS-P05.2: with the 3D editor on, 3D picks rooms, pieces and parts into the same selection
  // (one state for 2D and 3D). Shift, Ctrl or Cmd adds one item (or takes it out); a box adds.
  const furnitureOn = useFurnitureOn();
  const [hidden3d, setHidden3d] = useState<ReadonlySet<string>>(() => new Set());
  const pick3dSelect = useCallback((items: SelectionItem[], add: boolean) => {
    setSelection((s) => {
      if (!add) return items.length ? addToSelection(EMPTY_SELECTION, items) : EMPTY_SELECTION;
      if (items.length === 1) return toggleSelection(s, items[0]!);
      return addToSelection(s, items);
    });
  }, []);
  const toggleHidden3d = useCallback(
    (id: string) =>
      setHidden3d((h) => {
        const next = new Set(h);
        if (next.has(id)) next.delete(id);
        else next.add(id);
        return next;
      }),
    [],
  );
  // Box select is Professional, and Professional tools show only at medium and wide widths (P05.1
  // decision 4: narrow shows the Simple panels).
  const [narrow3d, setNarrow3d] = useState(false);
  useEffect(() => {
    if (!editor3d) return;
    const read = () => setNarrow3d(shellWidth(window.innerWidth) === 'narrow');
    read();
    window.addEventListener('resize', read);
    return () => window.removeEventListener('resize', read);
  }, [editor3d]);
  const words3d = useMemo(() => selectionWords(plan, selection), [plan, selection]);
  const sceneTree = useMemo(
    () => (editor3d ? buildSceneTree(doc, plan, analysis, activeLevel, furnitureOn) : []),
    [editor3d, doc, plan, analysis, activeLevel, furnitureOn],
  );
  const lockedPieces = useMemo(
    () => new Set(plan.furniture.filter((f) => f.locked).map((f) => f.id)),
    [plan],
  );
  const pick3d = useMemo(
    () =>
      editor3d
        ? {
            selection,
            onSelect: pick3dSelect,
            hidden: hidden3d,
            boxSelect: !simple && !narrow3d,
            words: words3d,
          }
        : null,
    [editor3d, selection, pick3dSelect, hidden3d, simple, narrow3d, words3d],
  );
  // AHS-P05.5: the clearance engine's zones and shortfalls for the floor shown in 3D, built once per
  // plan change (one applied command), never per frame; measure and clearances for viewers too.
  const clearance3d = useMemo(
    () => (editor3d && view !== '2d' ? clearanceOverlay(plan, activeLevel, analysis) : null),
    [editor3d, view, plan, activeLevel, analysis],
  );
  const [showChecks, setShowChecks] = useState<ShowChecks | null>(null);
  const overlay3d = useMemo(
    () =>
      editor3d
        ? {
            units,
            clearance: clearance3d,
            zonesToggle: !simple,
            // A tag selects its piece and brings its checks (the finding's words) into view.
            onTag: (id: string) => {
              pick3dSelect([{ kind: 'furniture', id }], false);
              setShowChecks({ id });
            },
          }
        : null,
    [editor3d, units, clearance3d, simple, pick3dSelect],
  );
  // BF-100 (section 7 item 12): "See my home in 3D" and the top bar's 3D open "From above".
  const open3d = useCallback(() => {
    setView('orbit');
    pickPreset('above');
  }, [pickPreset]);
  // DS-015: checks and the ladder are for the whole home; the canvas gets the active floor's.
  const findings = useMemo(
    () =>
      validatePlan(doc, activeLevel === defaultLevel(doc).id ? analysis : undefined, {
        vastuEngine,
      }),
    [doc, activeLevel, analysis, vastuEngine],
  );
  const canvasFindings = useMemo(
    () =>
      multi
        ? findings
            .filter((f) => f.level_id === activeLevel)
            .map((f) => {
              const { level_id: _l, ...rest } = f;
              return rest;
            })
        : findings,
    [findings, multi, activeLevel],
  );
  const ladder = useMemo(() => statusLadder(doc, findings, null), [doc, findings]);
  // BF-120: the same findings in homeowner words (no second validation pass).
  // BF-121: the rule books behind the checks, with the typed city (alias match only) and today.
  // BF-193: Vastu findings sit in their own section, so they never change the pill's count
  // (D-BF-1932).
  const checks = useMemo(
    () =>
      checksView(doc, findings, {
        requirements,
        today: new Date().toISOString().slice(0, 10),
        separateVastu: true,
      }),
    [doc, findings, requirements],
  );
  // BF-193: the Vastu section (engine v2 grid, D-BF-1933) and the zone grid for the overlay.
  // EC-015 (D-EC-1502): the building findings go in too, so a Vastu card names a daylight,
  // ventilation or size finding on the same room.
  const vastuView = useMemo(
    () => vastuSectionView(doc, { requirements, findings }),
    [doc, requirements, findings],
  );
  // BF-194: the settings Vastu edits in words read (the checks' own settings, north and facing).
  const vastuEditSettings = useMemo(
    () => ({
      ...vastuSettingsOf(doc, requirements),
      north: requirements?.north ?? null,
      facing: requirements?.facing ?? null,
      floors: requirements?.floors ?? null,
    }),
    [doc, requirements],
  );
  const vastuGrid = useMemo(() => {
    const n = resolveNorth(doc, {
      north: requirements?.north ?? null,
      facing: requirements?.facing ?? null,
    });
    const area = vastuArea(doc);
    return n && area ? zoneGrid(area, n.bearing_deg) : null;
  }, [doc, requirements]);
  const vastuZoneLines = useMemo(() => vastuRoomZoneLines(vastuView.report), [vastuView]);
  const vastuOutline = useMemo(() => vastuArea(doc)?.polygon ?? null, [doc]);
  const [showZones, setShowZones] = useState(false);
  const [zoneFocus, setZoneFocus] = useState<VastuGridZone | null>(null);
  const [northError, setNorthError] = useState<string | null>(null);
  const elementNames = useMemo(() => planElementNames(doc), [doc]);
  const drawing = useMemo(
    () => (multi ? levelDrawing(doc, activeLevel, showGhost) : undefined),
    [doc, activeLevel, showGhost, multi],
  );
  /** DS-015: commands from the canvas and panels name the active floor when they create things. */
  const onLevel = useCallback(
    (c: PlanCommand | PlanCommand[]) =>
      (Array.isArray(c) ? c : [c]).map((x) => withActiveLevel(x, activeLevel)),
    [activeLevel],
  );
  const status = currentStatus(ladder);
  // PS-05 (FR-7): with the scale gate on (PS-02), a plan over an uncalibrated picture never reads
  // "Measured layout"; off, the label is as before.
  const planRead = outputLevel({
    planStatus: status,
    ...(spatial.scaleGate ? { scaleKnown: scaleKnown(history.present.plan) } : {}),
  });
  const planLevel = planRead.output_level;
  // The same array until the lines or the threshold change, so the canvas can skip work.
  const shownDetected = useMemo(
    () => detected?.filter((d) => d.confidence >= minConfidence) ?? null,
    [detected, minConfidence],
  );
  const warnRooms = useMemo(
    () =>
      new Set(canvasFindings.filter((f) => f.severity !== 'info').flatMap((f) => f.element_ids)),
    [canvasFindings],
  );

  const run = useCallback(
    (c: PlanCommand | PlanCommand[]) => {
      setHistory((h) => {
        try {
          return runPlanStep(h, onLevel(c));
        } catch (e) {
          fail(e instanceof PlanCommandError ? e.message : 'That change could not be made.');
          return h;
        }
      });
    },
    [fail, onLevel],
  );

  /**
   * BF-193: north from the compass, as one undo step (`set_north`, source `user`). A failure
   * leaves the plan unchanged and says "North could not be set. Try again."
   */
  const setNorth = useCallback(
    (bearing_deg: number) => {
      try {
        const next = runPlanStep(history, [
          { type: 'set_north', north: { bearing_deg, source: 'user', note: null } },
        ]);
        setHistory(next);
        setNorthError(null);
      } catch {
        setNorthError(VASTU_VIEW_COPY.north_failed);
      }
    },
    [history],
  );

  /** BF-193: "Turn on Vastu" and the Advanced switches write the brief (and the requirements). */
  const setVastu = useCallback(
    (patch: { vastu?: boolean; vastu_preferences?: string[] }) => {
      if (doc.brief)
        run({
          type: 'set_vastu',
          ...patch,
          ...(patch.vastu ? { vastu_mode: doc.brief.vastu_mode ?? 'follow' } : {}),
        });
      if (requirements)
        setRequirements({
          ...requirements,
          ...(patch.vastu
            ? {
                vastu_mode: 'follow' as const,
                sources: {
                  ...requirements.sources,
                  vastu_mode: { kind: 'answered' as const, quote: VASTU_VIEW_COPY.turn_on },
                },
              }
            : {}),
          ...(patch.vastu_preferences ? { vastu_preferences: patch.vastu_preferences } : {}),
        });
    },
    [doc.brief, requirements, run],
  );

  /** DS-015: the Stair tool needs two floors; it says so instead of doing nothing. */
  const pickTool = useCallback(
    (id: Tool) => {
      if (id === 'stair' && doc.levels.length < 2) {
        setToast('Add a second floor first. Use Add floor above the plan.');
        return;
      }
      setTool(id);
    },
    [doc.levels.length],
  );
  /** DS-015: switch floors (the switcher, Page Up and Page Down, a finding on another floor). */
  const goToLevel = useCallback(
    (id: string) => {
      setActiveLevel(id);
      setSelection(EMPTY_SELECTION);
      setPart(null);
      const l = doc.levels.find((x) => x.id === id);
      if (l) announcer.say(`Now on the ${l.name}.`);
    },
    [doc.levels, announcer],
  );
  const stepLevel = useCallback(
    (by: 1 | -1) => {
      const list = levelsByElevation(doc);
      const i = list.findIndex((l) => l.id === activeLevel);
      const next = list[i + by];
      if (next) goToLevel(next.id);
      else setToast(by > 0 ? 'This is the top floor.' : 'This is the lowest floor.');
    },
    [doc, activeLevel, goToLevel],
  );
  /** DS-015: the Stair tool released. Defaults are the cited minimum width and going (editable);
   * the riser count is the smallest that keeps risers within the cited maximum. */
  const addStairAt = useCallback(
    (foot: Pt, rotation: 0 | 90 | 180 | 270) => {
      if (doc.levels.length < 2) return fail('Add a second floor first.');
      const width = STAIR_RULES.width_min.value;
      const d = { 0: [0, -1], 90: [1, 0], 180: [0, 1], 270: [-1, 0] }[rotation];
      // The foot is the middle of the first step; the stored corner is on the walker's left.
      const right = { x: -d[1]!, y: d[0]! };
      const before = new Set(doc.stairs.map((x) => x.id));
      setHistory((h) => {
        try {
          const next = runPlanStep(h, {
            type: 'add_stair',
            from_level_id: activeLevel,
            x_mm: foot.x - (right.x * width) / 2,
            y_mm: foot.y - (right.y * width) / 2,
            rotation_deg: rotation,
            width_mm: width,
            going_mm: STAIR_RULES.going_min.value,
          });
          const added = next.present.plan.stairs.find((x) => !before.has(x.id));
          if (added) {
            setPart({ kind: 'stair', id: added.id });
            setRightOpen(true);
          }
          return next;
        } catch (e) {
          fail(e instanceof PlanCommandError ? e.message : 'That stair could not be added.');
          return h;
        }
      });
    },
    [doc, activeLevel, fail],
  );

  /** DS-013: a typed Length and Angle places the next wall corner exactly (as a click would). */
  const placeTypedCorner = (lengthMm: number, angleDeg: number) => {
    if (!chainInfo) return;
    const walls = layerState(plan, 'walls');
    if (walls.locked) return fail(lockedMessage(walls.name));
    if (!walls.visible) return fail('The walls layer is hidden. Show it in Layers first.');
    // W1.04: a chain of typed corners is measured from the exact (unrounded) previous corner, so
    // rounding to whole millimetres never builds up; a corner placed by a click starts afresh.
    const last = typedExact.current;
    const exactFrom =
      last && last.at.x === chainInfo.from.x && last.at.y === chainInfo.from.y
        ? last.exact
        : chainInfo.from;
    const { point: p, exact } = typedCorner(chainInfo.from, lengthMm, angleDeg, exactFrom);
    typedExact.current = { at: p, exact };
    run({ type: 'add_wall', a: chainInfo.from, b: p, source: tracedSource(plan), snap_mm: 2 });
    setChainTo((c) => ({ n: c.n + 1, p }));
  };

  // DS-030: every change to the plan is said once, in words, by the polite live region.
  const spoken = useRef({ plan, analysis });
  useEffect(() => {
    const prev = spoken.current;
    spoken.current = { plan, analysis };
    if (prev.plan === plan) return;
    const act = lastAction.current;
    lastAction.current = null;
    const msg = describeChange(prev.plan, plan, prev.analysis, analysis, units);
    if (msg)
      announcer.say(act === 'undo' ? `Undone: ${msg}` : act === 'redo' ? `Redone: ${msg}` : msg);
  }, [plan, analysis, units, announcer]);

  /** The accessible name of a canvas element, for keyboard focus (DS-030). */
  const describeItem = useCallback(
    (it: { kind: string; id: string }) => {
      if (it.kind === 'room') {
        const g = analysis.rooms.find((r) => r.room.id === it.id);
        return g ? roomLabel(analysis, g, units) : 'Room';
      }
      if (it.kind === 'wall') return wallLabel(plan, analysis, it.id, units);
      if (it.kind === 'opening') return openingLabel(plan, analysis, it.id, units);
      return it.kind;
    },
    [plan, analysis, units],
  );

  // Autosave through BF-073's save queue (one save in flight, the latest queued behind it).
  // BF-080: saving is asynchronous (IndexedDB); the change stays on screen whatever the result.
  // The design history's present entry is saved: the plan and its locks.
  const queue = useMemo(() => createSaveQueue(), []);
  /** An entry already saved by `applyDesignStep`, so the debounced save skips it. */
  const savedNow = useRef<DesignState | null>(null);
  const report = useCallback((r: SaveResult) => {
    setSaveFailed(!r.ok);
    if (!r.ok && r.code === 'quota') setStorageFull(true);
    if (r.ok) setStorageFull(false);
    setSaveCode(r.ok ? null : r.code);
    setSaved(
      r.ok
        ? `Saved ${new Date(r.at).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}`
        : r.code === 'quota'
          ? r.reason
          : SAFETY_COPY['save.not_saved'],
    );
    return r;
  }, []);
  const saveDesign = useCallback(
    (state: DesignState): Promise<SaveResult> => {
      setSaved('Saving');
      return queue
        .saveProject(planId, { plan: state.plan, locks: state.locks })
        .then((r) => report(r));
    },
    [queue, planId, report],
  );
  const present = history.present;
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      void queue.saveProject(planId, { plan: present.plan, locks: present.locks }).then((r) => {
        if (!r.ok) report(r);
      });
      return;
    }
    if (savedNow.current === present) return;
    setSaved('Saving');
    const t = setTimeout(() => {
      void saveDesign(present);
      // SI-005: a new saved version; roll the rescore baseline so the panel shows before/after.
      setCommittedVersion((v) => v + 1);
    }, 500);
    return () => clearTimeout(t);
  }, [present, planId, queue, report, saveDesign]);
  /** "Retry" after a failed save: the queue writes the latest state again. */
  const retrySave = useCallback(() => {
    announcer.say(SIMPLE_SAVE_TEXT.saving);
    void saveDesign(history.present).then((r) => {
      if (r.ok) announcer.say(SAFETY_COPY['save.saved_now']);
      else announcer.say(SAFETY_COPY['save.not_saved'], { assertive: true });
    });
  }, [saveDesign, history.present, announcer]);
  // BF-081 (DS-008, DS-010): account saving, only when web sign-in is available here. The browser
  // copy above is always written first; a linked design is also saved to the account.
  const account = useAccountSaving({
    planId,
    simple,
    doc: history.present.plan,
    locks: history.present.locks,
    requirements,
    savedOnDevice: !saveFailed && saved !== 'Saving',
    onReplaceScene: (scene) => setHistory((h) => pushDesign(h, scene, h.present.locks)),
    // W1.07: a lock kept on the server (another person or device) joins every step of this
    // editor's history, so undo never drops it and the editor's own check obeys it.
    onServerLocks: (fresh) =>
      setHistory((h) => {
        const add = (e: typeof h.present) => ({
          ...e,
          locks: [...e.locks, ...fresh.filter((l) => !e.locks.some((x) => x.id === l.id))],
        });
        return { ...h, past: h.past.map(add), present: add(h.present), future: h.future.map(add) };
      }),
    // PS-06: "Save to my project" for an uploaded plan; "Set the scale" opens the calibrate tool.
    upload: { on: spatial.uploadInProject === true, onSetScale: () => setTool('calibrate') },
  });
  // AHS-P05.10 (doc 23 section 5.9): the furniture library, for a person who may edit, with the
  // furniture switch on. Opened by "+ Add", the empty-room line or Shift+A; closing it gives focus
  // back to whatever opened it.
  const libraryAllowed = editor3d && furnitureOn && !account.viewOnly;
  const [libraryOpen, setLibraryOpen] = useState(false);
  const libraryOpener = useRef<HTMLElement | null>(null);
  const openLibrary = useCallback(() => {
    libraryOpener.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setLibraryOpen(true);
  }, []);
  const closeLibrary = useCallback(() => {
    setLibraryOpen(false);
    requestAnimationFrame(() => libraryOpener.current?.focus());
  }, []);
  // SI-003 server path: an uploaded account plan keeps its confirmations and image on the server.
  useServerCapture({
    accountPlanId: account.accountPlanId,
    enabled: spatial.capture,
    needs: planNeedsCapture(doc),
    state: captureState,
    setState: setCaptureState,
    underlayUrl,
  });
  // BF-140: comments open only to the people on an account plan (the menu shows the new count).
  const commentCount = useCommentCount(account.accountPlanId, commentsTick);
  const refreshComments = useCallback(() => setCommentsTick((t) => t + 1), []);
  // BF-141: the owner's reviews of the account plan (the Simple line and the reviewer's notes).
  const reviews = useReviews(account.accountPlanId, commentsTick);
  const reviewEntries: ProjectMenuEntry[] = [
    { id: 'report', label: 'Check report', onSelect: () => setReportOpen(true) },
    ...(account.active
      ? [{ id: 'review', label: REVIEW_COPY.ask, onSelect: () => setReviewOpen(true) }]
      : []),
  ];
  const reviewLine = account.accountPlanId ? (
    <>
      <ReviewLine
        reviews={reviews.reviews}
        currentVersion={reviews.currentVersion ?? 0}
        onAsk={() => setReviewOpen(true)}
      />
      <OpenRequests
        planId={account.accountPlanId}
        reviews={reviews.reviews}
        onChanged={reviews.refresh}
      />
    </>
  ) : null;
  const commentEntries: ProjectMenuEntry[] =
    account.accountPlanId && commentCount !== null
      ? [
          {
            id: 'comments',
            label: commentCount > 0 ? COMMENT_COPY.menu_count(commentCount) : COMMENT_COPY.menu,
            onSelect: () => setCommentsOpen(true),
          },
        ]
      : [];
  // BF-073 (item 9): leaving the page while a change is not saved asks first (only then).
  useEffect(() => {
    if (!saveFailed) return;
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [saveFailed]);

  /**
   * BF-073 (items 5, 7, 10): one checked change from the conversation, the selected-thing card or
   * the assistant: its plan commands and lock changes as ONE entry of the design history, saved
   * at once (not after the 500 ms wait), with the undo toast. The promise settles when the save
   * does, so the conversation can wait for it before reading the next turn. Null when the engine
   * or a lock refused the step (the history is unchanged and the reason is shown).
   */
  const applyDesignStep = useCallback(
    (step: DesignStep, summary: string): { plan: PlanScene; saved: Promise<SaveResult> } | null => {
      let next;
      try {
        next = runDesignStep(history, step);
      } catch (e) {
        fail(e instanceof PlanCommandError ? e.message : 'That change could not be made.');
        return null;
      }
      setHistory(next);
      setProposalOutline(null);
      savedNow.current = next.present;
      // AHS-P03.6: a step that changed a modelled piece says what changed, from the part diff.
      const said = partChangeSummary(history.present.plan, next.present.plan) ?? summary;
      if (said) setUndoToast((t) => ({ key: (t?.key ?? 0) + 1, summary: said }));
      return { plan: next.present.plan, saved: saveDesign(next.present) };
    },
    [history, fail, saveDesign],
  );
  /** DS-045: an assistant proposal applied as one undo step; the new plan, or null when refused. */
  const applyAssistant = useCallback(
    (commands: PlanCommand[], summary: string): PlanScene | null =>
      applyDesignStep({ commands: onLevel(commands), lock_changes: [] }, summary)?.plan ?? null,
    [applyDesignStep, onLevel],
  );
  // AHS-P05.9: the 3D editor's Tatva AI panel for one selected piece (an account plan only). An
  // accepted suggestion is the server's new version (recorded on the run) and the same command as
  // one step of this history, so undo is a normal change saved as the next version.
  const assistPieceId = pieceOf(singleItem(selection));
  const assistPiece = assistPieceId ? doc.furniture.find((f) => f.id === assistPieceId) : undefined;
  const partAssistant = usePartAssistant({
    doc,
    pieceId: assistPiece ? assistPiece.id : null,
    pieceLabel: assistPiece?.item.label || 'Piece',
    units,
    account,
    onApply: (command, summary) =>
      applyDesignStep({ commands: [command], lock_changes: [] }, summary) !== null,
  });
  // While a suggestion is open, the 3D view shows it (the same engine on a copy); nothing is saved.
  const assistPreview = editor3d && view !== '2d' ? partAssistant.preview : null;
  const assistPreviewPlan = useMemo(
    () => (assistPreview ? focusLevel(assistPreview, activeLevel) : null),
    [assistPreview, activeLevel],
  );

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 4_000);
    return () => clearTimeout(t);
  }, [toast]);

  // Selection actions (DS-028): the keyboard, the inspector buttons and the canvas share them.
  const deleteSelection = useCallback(() => {
    const cmds = deleteCommands(plan, selection);
    if (cmds.length) run(cmds);
    setSelection(EMPTY_SELECTION);
  }, [plan, selection, run]);
  const rotateSelection = useCallback(
    (turns: number) => {
      const cmd = rotateSelectionCommand(plan, analysis, selection, turns);
      if (cmd) run(cmd);
      else setToast('Select walls or rooms to rotate; doors and windows turn with their wall.');
    },
    [plan, analysis, selection, run],
  );
  const duplicateSelection = useCallback(() => {
    const cmd = duplicateSelectionCommand(plan, analysis, selection);
    if (!cmd) {
      setToast(
        'Select walls or rooms to duplicate; doors and windows are copied with their walls.',
      );
      return;
    }
    try {
      const after = applyPlanCommand(doc, withActiveLevel(cmd, activeLevel));
      const copy = newElementIds(plan, focusLevel(after, activeLevel));
      setHistory((h) => {
        try {
          return pushDesign(h, after);
        } catch (e) {
          fail(e instanceof PlanCommandError ? e.message : 'That copy could not be made.');
          return h;
        }
      });
      setSelection(copy);
      setToast(`Copied ${selectionSummary(after, copy)} to the right. Undo removes the copy.`);
    } catch (e) {
      fail(e instanceof PlanCommandError ? e.message : 'That copy could not be made.');
    }
  }, [doc, plan, analysis, selection, fail, activeLevel]);
  // A held arrow key is one undo step: the first press adds a step, repeats amend it.
  const nudgeHeld = useRef(false);
  const nudge = useCallback(
    (dx: number, dy: number, repeat: boolean) => {
      const cmd = moveSelectionCommand(plan, analysis, selection, dx, dy);
      if (!cmd) {
        setToast('Arrow keys move walls and rooms. Move a door or window in the inspector.');
        return;
      }
      const amend = repeat && nudgeHeld.current;
      setHistory((h) => {
        try {
          const next = amend ? amendPlanStep(h, cmd) : runPlanStep(h, cmd);
          nudgeHeld.current = true;
          return next;
        } catch (e) {
          fail(e instanceof PlanCommandError ? e.message : 'That change could not be made.');
          return h;
        }
      });
    },
    [plan, analysis, selection, fail],
  );

  // Keyboard shortcuts (not while typing), from the one registry (DS-029, `shortcuts.ts`).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target instanceof Element ? e.target : null;
      if (el?.closest('input, textarea, select, [contenteditable="true"], dialog, [role="menu"]'))
        return;
      const in3d = view !== '2d' && el?.tagName === 'CANVAS';
      if (in3d && !editor3d) return;
      // AHS-P05.10: Shift+A opens the furniture library anywhere in the 3D editor (not while typing),
      // with the other character keys (off when the person turned them off).
      if (
        libraryAllowed &&
        view !== '2d' &&
        singleKeys &&
        e.shiftKey &&
        !e.metaKey &&
        !e.ctrlKey &&
        !e.altKey &&
        e.key.toLowerCase() === 'a'
      ) {
        e.preventDefault();
        openLibrary();
        return;
      }
      const has = selection.items.length > 0 && view === '2d';
      // BF-011 (D-BF-0114): single-key tool shortcuts are off in Simple mode.
      const s = matchShortcut(e, { selection: has, singleKeys: singleKeys && !simple });
      if (!s) return;
      // AHS-P05.3: on the 3D editor's view only undo and redo come here (one history with 2D);
      // the view handles its own keys.
      if (in3d && s.id !== 'edit.undo' && s.id !== 'edit.redo') return;
      switch (s.id) {
        case 'selection.duplicate':
          e.preventDefault();
          duplicateSelection();
          return;
        case 'edit.undo':
          e.preventDefault();
          undo();
          return;
        case 'edit.redo':
          e.preventDefault();
          redo();
          return;
        case 'selection.delete':
          e.preventDefault();
          deleteSelection();
          return;
        case 'edit.escape':
          // Clears the selection first; pressed again, it returns to the Select tool.
          if (selection.items.length) setSelection(EMPTY_SELECTION);
          else setTool('select');
          return;
        case 'selection.nudge':
        case 'selection.nudge10': {
          e.preventDefault();
          const step = gridMm * (e.shiftKey ? 10 : 1);
          const [dx, dy] =
            e.key === 'ArrowLeft'
              ? [-step, 0]
              : e.key === 'ArrowRight'
                ? [step, 0]
                : e.key === 'ArrowUp'
                  ? [0, -step]
                  : [0, step];
          nudge(dx, dy, e.repeat);
          return;
        }
        case 'selection.rotateLeft':
        case 'selection.rotateRight':
          e.preventDefault();
          rotateSelection(s.id === 'selection.rotateRight' ? 1 : -1);
          return;
        case 'view.shortcuts':
          e.preventDefault();
          setSheetOpen(true);
          return;
        case 'view.levelUp':
        case 'view.levelDown':
          e.preventDefault();
          stepLevel(s.id === 'view.levelUp' ? 1 : -1);
          return;
        case 'edit.menu':
          if (view !== '2d') return;
          e.preventDefault();
          setMenuKey((k) => k + 1);
          return;
        default: {
          const t = TOOLS.find((x) => x.shortcut === s.id);
          if (t && view === '2d') pickTool(t.id);
        }
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.key.startsWith('Arrow')) nudgeHeld.current = false;
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, [
    selection,
    view,
    gridMm,
    deleteSelection,
    duplicateSelection,
    nudge,
    rotateSelection,
    singleKeys,
    simple,
    undo,
    redo,
    stepLevel,
    pickTool,
    editor3d,
    libraryAllowed,
    openLibrary,
  ]);

  const applyCalibration = () => {
    if (!calib || !underlay) return;
    const v = parseLength(calibText);
    // PS-02 (FR-1): the pure calibration step (design), with its named errors in plain words.
    const r = v
      ? calibrationFromReference({
          mmPerPx: underlay.mm_per_px,
          a: calib.a,
          b: calib.b,
          realLengthMm: v,
        })
      : null;
    if (!r || !r.ok) {
      const msg = !r
        ? 'Type the real length, for example 3600, 3.6 m or 11 ft 10 in.'
        : r.error === 'reference_too_short_pixels'
          ? 'Pick two points further apart.'
          : 'Use a length between 100 mm and 200 m.';
      setCalibError(msg);
      announcer.say(msg, { assertive: true });
      return;
    }
    // DS-002-A: one command scales the plan and upgrades the walls traced or checked on the image;
    // wall-finder walls stay "found" until checked.
    const k = r.factor;
    const u = underlay;
    const cmds: PlanCommand[] = [{ type: 'calibrate_underlay', factor: k }];
    run(cmds);
    setCalib(null);
    setCalibText('');
    setCalibError(null);
    setTool('wall');
    setFitKey((x) => x + 1);
    setToast(
      `Scale set: 1 image pixel is ${(u.mm_per_px * k).toFixed(1)} mm. Walls traced or checked on the image now rest on this scale; walls from the wall finder still need checking.`,
    );
  };

  const runFinder = async () => {
    if (!underlay || !underlayUrl) return;
    setFinding(true);
    setHint(
      'Looking for straight, dark, wall-thick lines in your image. This runs on your device.',
    );
    try {
      const found = await findWalls(
        underlayUrl,
        underlay.width_px,
        underlay.height_px,
        planInput && sketch,
      );
      setDetected(found);
      setHint(
        found.length
          ? `Found ${found.length} wall lines. Check them against your plan, then accept.`
          : 'No wall lines found. Trace the walls by hand with the Wall tool.',
      );
    } catch {
      setHint('The wall finder could not read this image. Trace the walls by hand.');
    } finally {
      setFinding(false);
    }
  };

  const acceptDetected = () => {
    if (!detected || !underlay) return;
    const k = underlay.mm_per_px;
    const keep = detected.filter((d) => d.confidence >= minConfidence);
    // Lines on the outer edge of everything found are taken as outer walls.
    const xs = keep.flatMap((d) => [d.x1, d.x2]);
    const ys = keep.flatMap((d) => [d.y1, d.y2]);
    const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
    const edge = (d: DetectedWall) => {
      const tol = d.thickness_px * 1.5;
      const vertical = Math.abs(d.x1 - d.x2) < Math.abs(d.y1 - d.y2);
      return vertical
        ? Math.abs(d.x1 - x0) < tol || Math.abs(d.x1 - x1) < tol
        : Math.abs(d.y1 - y0) < tol || Math.abs(d.y1 - y1) < tol;
    };
    const cmds: PlanCommand[] = keep.map((d) => ({
      type: 'add_wall',
      a: { x: Math.round(d.x1 * k), y: Math.round(d.y1 * k) },
      b: { x: Math.round(d.x2 * k), y: Math.round(d.y2 * k) },
      thickness_mm: Math.max(75, Math.min(450, Math.round((d.thickness_px * k) / 5) * 5)),
      kind: edge(d) ? 'exterior' : 'interior',
      source: 'extracted',
      confidence: d.confidence,
      snap_mm: Math.max(20, Math.round(k * 6)),
    }));
    // Walls shorter than 100 mm are skipped by the command; keep going past them.
    let h = history;
    let added = 0;
    for (const c of cmds) {
      try {
        h = runPlanStep(h, withActiveLevel(c, activeLevel));
        added++;
      } catch {
        /* too short: skipped */
      }
    }
    try {
      setHistory(pushDesign(history, h.present.plan));
    } catch (e) {
      fail(e instanceof PlanCommandError ? e.message : 'Those walls could not be added.');
      return;
    }
    setDetected(null);
    setToast(
      `${added} walls added as "found in your plan image". Confirm each in the inspector, or select and delete the wrong ones.`,
    );
    setLeftTab('checks');
  };

  /** The note tool picked a point: open the inline field, attached to what is under it. */
  const startNote = useCallback(
    (at: Pt, target: { kind: string; id: string } | null) => {
      const name =
        target?.kind === 'room'
          ? (plan.rooms.find((r) => r.id === target.id)?.name ?? 'this room')
          : target?.kind === 'wall'
            ? 'this wall'
            : target
              ? 'this door or window'
              : null;
      setNoteDraft({
        id: null,
        at,
        text: '',
        size: 'medium',
        rotation: 0,
        target: target && name ? { id: target.id, name } : null,
        attach: true,
      });
    },
    [plan.rooms],
  );
  const editNote = useCallback(
    (id: string) => {
      const n = plan.annotations.find((x) => x.id === id);
      if (!n) return;
      setNoteDraft({
        id,
        at: { x: n.at.x_mm, y: n.at.y_mm },
        text: n.text,
        size: n.size,
        rotation: n.rotation_deg === 90 ? 90 : 0,
        target: null,
        attach: n.target_id !== null,
      });
    },
    [plan.annotations],
  );
  const saveNote = (d: NoteDraft) => {
    if (d.id)
      run({
        type: 'update_annotation',
        id: d.id,
        patch: { text: d.text, size: d.size, rotation_deg: d.rotation },
      });
    else
      run({
        type: 'add_annotation',
        text: d.text,
        at: { x_mm: d.at.x, y_mm: d.at.y },
        size: d.size,
        rotation_deg: d.rotation,
        target_id: d.target && d.attach ? d.target.id : null,
      });
    setNoteDraft(null);
  };

  /** The context menu's items for the selection (DS-029). Each runs the same action as its
   * shortcut or inspector button; a refusal shows the engine's message in the toast. */
  const menuItems = (at: Pt): MenuItem[] => {
    const mac = isMac();
    const hint = (id: string) => formatKeys(shortcut(id), mac);
    const items = selection.items;
    const primary = selection.primary !== null ? items[selection.primary] : undefined;
    const shape = items.some((x) => x.kind === 'wall' || x.kind === 'room');
    const out: MenuItem[] = [];
    if (items.length) {
      out.push({
        id: 'delete',
        label: 'Delete',
        hint: hint('selection.delete'),
        onSelect: deleteSelection,
      });
      if (shape) {
        out.push(
          {
            id: 'duplicate',
            label: 'Duplicate',
            hint: hint('selection.duplicate'),
            onSelect: duplicateSelection,
          },
          {
            id: 'rotate-left',
            label: 'Rotate left',
            hint: hint('selection.rotateLeft'),
            onSelect: () => rotateSelection(-1),
          },
          {
            id: 'rotate-right',
            label: 'Rotate right',
            hint: hint('selection.rotateRight'),
            onSelect: () => rotateSelection(1),
          },
        );
      }
    }
    const wall = primary?.kind === 'wall' ? plan.walls.find((w) => w.id === primary.id) : undefined;
    out.push({
      id: 'add-dimension',
      label: wall ? 'Add dimension to this wall' : 'Add dimension',
      hint: hint('tool.dimension'),
      onSelect: () => {
        if (wall) {
          run({
            type: 'add_dimension',
            a: { type: 'node', node_id: wall.a },
            b: { type: 'node', node_id: wall.b },
            offset_mm: Math.max(600, wall.thickness_mm * 3),
          });
        } else setTool('dimension');
      },
    });
    out.push({
      id: 'add-note',
      label: 'Add note here',
      hint: hint('tool.note'),
      onSelect: () => {
        const target =
          primary &&
          (primary.kind === 'room' || primary.kind === 'wall' || primary.kind === 'opening')
            ? primary
            : null;
        const st = layerState(plan, 'annotations');
        if (st.locked) setToast(lockedMessage(st.name));
        else startNote(at, target);
      },
    });
    const key = primary ? SELECTION_LAYER[primary.kind] : undefined;
    if (primary && key) {
      const st = layerState(plan, key);
      out.push(
        {
          id: 'lock-layer',
          label: `Lock the ${st.name.toLowerCase()} layer`,
          onSelect: () => run({ type: 'set_layer', layer: key, locked: true }),
        },
        {
          id: 'hide-layer',
          label: `Hide the ${st.name.toLowerCase()} layer`,
          onSelect: () => run({ type: 'set_layer', layer: key, visible: false }),
        },
        {
          id: 'properties',
          label: 'Properties',
          onSelect: () => {
            setRightOpen(true);
            requestAnimationFrame(() => document.getElementById(inspectorId)?.focus());
          },
        },
        {
          id: 'select-kind',
          label: 'Select all of this kind',
          onSelect: () => {
            const ids: string[] =
              primary.kind === 'wall' || primary.kind === 'node'
                ? plan.walls.map((x) => x.id)
                : primary.kind === 'room'
                  ? plan.rooms.map((x) => x.id)
                  : primary.kind === 'opening'
                    ? plan.openings.map((x) => x.id)
                    : primary.kind === 'annotation'
                      ? plan.annotations.map((x) => x.id)
                      : plan.dimensions.map((x) => x.id);
            setSelection(selectionFromIds(plan, ids));
          },
        },
      );
    }
    out.push({
      id: 'shortcuts',
      label: 'Keyboard shortcuts',
      hint: hint('view.shortcuts'),
      onSelect: () => setSheetOpen(true),
    });
    return out;
  };

  /** "Keep as dimension": the measured path becomes stored dimensions, one undo step. */
  const keepMeasure = () => {
    const cmds = chainDimensionCommands(plan, measurePts, 0);
    if (!cmds.length) return;
    try {
      const after = applyPlanCommands(doc, onLevel(cmds));
      setHistory((h) => {
        try {
          return pushDesign(h, after);
        } catch (e) {
          fail(e instanceof PlanCommandError ? e.message : 'That dimension could not be kept.');
          return h;
        }
      });
      setMeasureClearKey((k) => k + 1);
      setToast(
        cmds.length === 1
          ? 'Kept as a dimension. Undo takes it back.'
          : `Kept as ${cmds.length} dimensions. Undo takes them back.`,
      );
    } catch (e) {
      fail(e instanceof PlanCommandError ? e.message : 'That change could not be made.');
    }
  };

  /** "Plan as a list": the left panel's list tab, with focus on its heading (DS-030). */
  const openOutline = () => {
    if (simple) {
      setListOpen(true);
      requestAnimationFrame(() => document.getElementById(outlineHeadingId)?.focus());
      return;
    }
    setLeftTab('outline');
    setLeftOpen(true);
    requestAnimationFrame(() => document.getElementById(outlineHeadingId)?.focus());
  };

  /** Below 1,024 px the side panels are drawers (D-PS-02). */
  const drawerMode = () => {
    try {
      return window.matchMedia('(max-width: 64rem)').matches;
    } catch {
      return false;
    }
  };
  /** Opening a drawer moves focus into it; closing it returns focus to its toggle (DS-030). */
  const toggleDrawer = (side: 'left' | 'right') => {
    const open = side === 'left' ? leftOpen : rightOpen;
    (side === 'left' ? setLeftOpen : setRightOpen)(!open);
    if (!open)
      requestAnimationFrame(() =>
        document.getElementById(side === 'left' ? leftId : inspectorId)?.focus(),
      );
  };
  /** Escape inside an open drawer closes it and returns focus to its toggle. */
  const drawerKey = (e: React.KeyboardEvent, side: 'left' | 'right') => {
    if (e.key !== 'Escape' || !drawerMode()) return;
    const el = e.target instanceof Element ? e.target : null;
    if (el?.closest('input, textarea, select, dialog, [role="menu"]')) return;
    e.stopPropagation();
    (side === 'left' ? setLeftOpen : setRightOpen)(false);
    (side === 'left' ? leftToggle : rightToggle).current?.focus();
  };

  const view2d = view === '2d';
  const has3d = !view2d;
  // BF-011: Simple mode has no drawing toolbar, so the canvas only selects (and pans and zooms).
  const shownTool: Tool = simple ? 'select' : tool;
  const unavailableButton = (label: string, title: string, body: string) => (
    <button
      type="button"
      className={`${styles.btn} ${styles.unavailable}`}
      aria-disabled="true"
      onClick={() => setUnavailable({ title, body })}
    >
      {label}
    </button>
  );

  const skipLinks = (
    <>
      <a
        className={styles.skipLink}
        href={`#${canvasId}`}
        onClick={(e) => {
          e.preventDefault();
          if (view !== '2d') setView('2d');
          requestAnimationFrame(() => document.getElementById(canvasId)?.focus());
        }}
      >
        Skip to the plan
      </a>
      <a
        className={styles.skipLink}
        href={`#${outlineHeadingId}`}
        onClick={(e) => {
          e.preventDefault();
          openOutline();
        }}
      >
        Skip to the plan as a list
      </a>
    </>
  );
  // BF-073 (item 9, section 14): a failed save keeps the change and offers Retry; a browser that
  // does not allow saving at all offers the drawings instead.
  const saveNotice = saveFailed ? (
    <div className={styles.saveRetry} data-testid="save-retry">
      {saveCode === 'blocked' || !storageAvailable() ? (
        <>
          <p>{SAFETY_COPY['save.blocked']}</p>
          <button
            type="button"
            className={styles.btn}
            onClick={() => (simple ? setDrawingsOpen(true) : setExportOpen(true))}
          >
            {SAFETY_COPY['save.get_drawings']}
          </button>
        </>
      ) : (
        <>
          <p>{saveCode === 'quota' ? saved : SAFETY_COPY['save.not_saved_short']}</p>
          <button type="button" className={styles.btn} onClick={retrySave}>
            {SAFETY_COPY['save.retry']}
          </button>
        </>
      )}
    </div>
  ) : null;
  const toastNode = <UndoToast toast={undoToast} onUndo={undo} onDone={() => setUndoToast(null)} />;
  const notices = (
    <>
      {saveNotice}
      <StorageNotice
        problem={storageFull ? 'quota' : privateMode ? 'private' : null}
        onDownload={() => void downloadProject(planId, doc)}
        onSeeDesigns={onExit}
      />
      {notes.map((n) => (
        <p key={n} className={styles.storageNotice} role="status">
          {n}
        </p>
      ))}
    </>
  );
  const canvasNode = (
    <>
      {view2d ? (
        <Canvas2D
          domId={canvasId}
          zoomRequest={zoomRequest}
          plan={plan}
          analysis={analysis}
          findings={canvasFindings}
          selection={selection}
          tool={shownTool}
          units={units}
          snapOn={snapOn}
          gridMm={gridMm}
          angleStep={angleStep}
          onChain={setChainInfo}
          chainTo={chainTo}
          columnSize={columnSize}
          warnRooms={warnRooms}
          underlayUrl={underlayUrl}
          detected={shownDetected}
          fitKey={fitKey}
          snapBack={snapBack}
          showSite={showSite}
          wetDrawing={wetDrawing(plan, analysis, wetOn, kitchenPick)}
          cabinets={cabinetDrawing}
          spatialOverlay={spatialOverlay}
          spatialSimOverlay={spatialSimOverlay}
          onSelect={(s) => {
            setSelection(s);
            setPart(null);
            setHighlight(null);
            setZoneFocus(null);
            setSpatialFocusRoom(null);
            if (s.items.length) setRightOpen(true);
          }}
          highlight={highlight}
          vastuZones={
            vastuGrid && (showZones || zoneFocus)
              ? { grid: vastuGrid, show: showZones, focus: zoneFocus }
              : null
          }
          levelDrawing={drawing}
          proposalOutline={simple || leftTab === 'assistant' ? proposalOutline : null}
          selectedPart={part?.id ?? null}
          onPickPart={(p) => {
            setPart(p);
            setRightOpen(true);
          }}
          onStairAt={addStairAt}
          onCommand={run}
          onCalibrate={(a, b) => setCalib({ a, b })}
          onHint={setHint}
          onWarn={setWarn}
          onToast={fail}
          announce={(text) => announcer.say(text)}
          describe={describeItem}
          onKeyboardFocus={() => {
            if (!drawerMode()) return;
            setLeftOpen(false);
            setRightOpen(false);
          }}
          menuKey={menuKey}
          roomSizes={roomSizes}
          runningDims={spatial.runningDims === true && wallDims}
          // BF-060 (D-BF-0604): Simple labels every room with its size in the person's units,
          // without writing the per-plan room size choice (Advanced keeps the person's own).
          roomLabelSizes={simple ? personUnits : undefined}
          // BF-062: Simple touch rules (one finger pans, a tap selects); crowded labels drop
          // their size line on a phone (D-BF-0620, D-BF-0623).
          simpleTouch={simple}
          crowdedSizes={simple && phone}
          onMeasure={setMeasurePts}
          measureClearKey={measureClearKey}
          onNoteAt={startNote}
          onEditNote={editNote}
          pendingNote={noteDraft && !noteDraft.id ? noteDraft.at : null}
          onContextMenu={(m) => setMenu({ x: m.clientX, y: m.clientY, at: m.at })}
        />
      ) : (
        <View3D
          plan={assistPreviewPlan ?? plan}
          mode={view}
          doc={assistPreview ?? doc}
          levelId={activeLevel}
          preset={frame3d ?? presetCamera}
          labels={presets3d?.labels}
          // AHS-P05.2: the shared selection with the 3D editor on; else BF-100's rooms only.
          {...(pick3d
            ? { pick: pick3d }
            : { selection: selectedRoomIds, onSelectRoom: selectRoom3d })}
          onBack={() => setView('2d')}
          // G-22: ceilings, door leaves, sun and saved views, each behind its switch. A saved view
          // is an undoable plan change (kept with the plan version).
          extras={{
            ceilings: spatial.ceilings === true,
            cameras: spatial.cameras === true,
            saved: planCameras(doc),
            onSaveCamera: (c) =>
              setHistory((h) => pushDesign(h, withCamera(h.present.plan, c), h.present.locks)),
            onDeleteCamera: (n) =>
              setHistory((h) => pushDesign(h, withoutCamera(h.present.plan, n), h.present.locks)),
            // AHS-P07.1: "Picture from this view", on a plan saved to the account by someone who
            // may edit it (the server checks again).
            picture:
              pictureOn && account.accountPlanId && !account.viewOnly
                ? {
                    planId: account.accountPlanId,
                    savedVersion: account.savedVersion,
                    unsaved: account.unsaved,
                    saveNow: account.saveNow,
                  }
                : null,
          }}
          // EC-013 (D-EC-1304): a slow first frame offers the lighter Isometric view (Advanced
          // only: Simple has no Isometric view, so there the note says it without a button).
          {...(simple ? {} : { onUseIso: () => setView('iso') })}
          // BF-150: if 3D cannot start on a phone, stay on the plan and say so in words.
          {...(simple && phone
            ? {
                onFail: () => {
                  setView('2d');
                  fail(PHONE_COPY['phone.3d_failed']);
                },
              }
            : {})}
          // AHS-P05.1: the edit channel, only with the 3D editor on and for a person who may edit.
          // Commands go through `run`, the same undo and checks as 2D (AHS-P05.3: the handles' moves,
          // turns and sizes). Single keys follow the shortcut sheet's switch.
          {...(editor3d
            ? {
                // AHS-P05.9: no handles on a Tatva AI preview (it is not the plan yet).
                edit:
                  account.viewOnly || assistPreview
                    ? null
                    : {
                        mode: simple ? ('simple' as const) : ('advanced' as const),
                        onCommands: run,
                        keys: singleKeys,
                        // AHS-P05.5: Undo and Redo on the 3D toolbar (the same history as 2D).
                        history: {
                          canUndo: history.past.length > 0,
                          canRedo: history.future.length > 0,
                          undo,
                          redo,
                        },
                      },
                overlay: overlay3d,
                // AHS-P05.10: a library item dropped on the view, placed by the engine there.
                drop: libraryAllowed
                  ? {
                      type: LIBRARY_DRAG_TYPE,
                      onDrop: (raw: string, at: { x_mm: number; y_mm: number }) => {
                        const r = libraryDropCommands(plan, raw, activeLevel, at);
                        if (r.ok) run(r.commands);
                        else fail(r.message);
                      },
                    }
                  : null,
              }
            : {})}
        />
      )}
    </>
  );
  const levelBar = (
    <>
      {/* BF-011: Simple mode shows the floor bar for multi-floor plans only. */}
      {view2d && (!simple || multi) ? (
        <LevelBar
          doc={doc}
          active={activeLevel}
          onActive={goToLevel}
          run={run}
          showGhost={showGhost}
          onShowGhost={setShowGhost}
        />
      ) : null}
    </>
  );
  const hudItems = (
    <>
      {plan.walls.length === 0 && view2d && shownTool === 'wall' && !underlay ? (
        <p className={styles.hint}>Start here: click to place the first corner of a wall.</p>
      ) : null}
      {/* BF-060: the tool hints (Shift-click, Space and drag) are drafting help, kept for Advanced. */}
      {hint && view2d && !simple ? <p className={styles.hint}>{hint}</p> : null}
      {view2d && noteDraft ? (
        <NoteField
          key={`${noteDraft.id ?? 'new'}-${noteDraft.at.x}-${noteDraft.at.y}`}
          draft={noteDraft}
          onSave={saveNote}
          onCancel={() => setNoteDraft(null)}
        />
      ) : null}
      {view2d && shownTool === 'measure' && measurePts.length >= 2 ? (
        <div className={styles.measurePanel} role="status" aria-label="Measurement">
          <span>
            {measureText(measurePts[measurePts.length - 2]!, measurePts[measurePts.length - 1]!)}
          </span>
          {measurePts.length > 2 ? (
            <strong>{`Total ${lenBoth(measureTotal(measurePts))}`}</strong>
          ) : null}
          {spatial.runningDims ? <TapeExtrasLines analysis={analysis} points={measurePts} /> : null}
          <div className={styles.row}>
            <button type="button" className={styles.btn} onClick={keepMeasure}>
              Keep as dimension
            </button>
            <span className={styles.caption}>Nothing in the plan changes until you press it.</span>
          </div>
        </div>
      ) : null}
      {warn && view2d ? (
        <p className={styles.warnLine} role="status">
          <Icon name="status-warning" size={16} className={styles.warnIcon} />
          <span>{warn}</span>
        </p>
      ) : null}
      {/* BF-100 (D-BF-1002): the presets in Simple 3D and in Advanced's 3D (not Isometric or Walk). */}
      {presets3d && (simple || view === 'orbit') ? (
        <View3DPresets
          presets={presets3d}
          active={preset3d}
          onPreset={pickPreset}
          levels={doc.levels.map((l) => ({ id: l.id, name: l.name }))}
          activeLevel={activeLevel}
          onLevel={goToLevel}
          onBack={simple ? () => setView('2d') : undefined}
          // BF-150: on a phone 3D is full screen, so the way out says where it goes.
          {...(simple && phone ? { backLabel: PHONE_COPY['phone.back_to_plan'] } : {})}
        />
      ) : null}
      {view === 'walk' ? (
        <p className={styles.hint}>
          Click the view, then use the arrow keys or W, A, S, D to walk; drag to look around.
        </p>
      ) : null}
      {/* BF-100: on a phone the move buttons say how; the hint would cover the view. */}
      {(view === 'orbit' || view === 'iso') && !(simple && phone) ? (
        <p className={styles.hint}>
          {view === 'iso'
            ? 'Drag to turn a quarter at a time; scroll to zoom.'
            : 'Drag to turn, scroll to zoom.'}
          {/* BF-060, BF-100: the word "AI" appears only in the exact honesty labels (BF-001). */}
          {` ${VIEW3D_COPY['view3d.hint']}`}
        </p>
      ) : null}
      {detected ? (
        planInput ? (
          <FoundReview
            detected={detected}
            minConfidence={minConfidence}
            onMinConfidence={setMinConfidence}
            onAccept={acceptDetected}
            onClear={() => setDetected(null)}
            onDrop={(i) => setDetected(detected.filter((_, k) => k !== i))}
          />
        ) : (
          <div className={styles.preview}>
            <strong>{`${detected.filter((d) => d.confidence >= minConfidence).length} of ${detected.length} wall lines shown`}</strong>
            <label className={styles.field}>
              <span>{`Show lines with confidence of at least ${Math.round(minConfidence * 100)}%`}</span>
              <input
                type="range"
                min={0.3}
                max={0.95}
                step={0.05}
                value={minConfidence}
                onChange={(e) => setMinConfidence(Number(e.target.value))}
              />
            </label>
            <p className={styles.caption}>
              Experimental: straight, dark lines about as thick as a wall. Diagonal and curved walls
              are not found. Check every wall.
            </p>
            <div className={styles.row}>
              <button type="button" className={styles.btnPrimary} onClick={acceptDetected}>
                Add these walls
              </button>
              <button type="button" className={styles.btn} onClick={() => setDetected(null)}>
                Clear
              </button>
            </div>
          </div>
        )
      ) : null}
      {toast ? (
        // Errors are said by the assertive region already; other toasts are a status.
        <p className={styles.hint} role={toast === errorText ? undefined : 'status'}>
          {toast}
        </p>
      ) : null}
    </>
  );
  const northLabel = (
    <div className={styles.north}>
      {plan.facing ? `Entrance (top) faces ${plan.facing}` : 'Orientation not given'}
    </div>
  );
  const dialogs = (
    <>
      <ShortcutSheet
        open={sheetOpen}
        onClose={() => setSheetOpen(false)}
        singleKeys={singleKeys}
        onSingleKeys={setSingleKeys}
      />
      {/* BF-060: in Simple the live regions sit under the top bar, before the conversation's. */}
      {simple ? null : <LiveRegions announcer={announcer} />}
      {menu && view2d ? (
        <ContextMenu
          x={menu.x}
          y={menu.y}
          label={
            selection.items.length
              ? `Actions for ${selectionSummary(plan, selection)}`
              : 'Plan actions'
          }
          items={menuItems(menu.at)}
          onClose={() => setMenu(null)}
        />
      ) : null}
      {simple ? (
        <GetDrawingsDialog
          open={drawingsOpen}
          onClose={() => setDrawingsOpen(false)}
          plan={doc}
          planId={planId}
          levelId={activeLevel}
          status={status}
          requirements={requirements}
          units={personUnits}
          vastuEngine={vastuEngine}
          sheets={account.sheets}
          onMore={() => {
            setDrawingsOpen(false);
            setExportOpen(true);
          }}
        />
      ) : null}
      <ExportDialog
        open={exportOpen}
        onClose={() => setExportOpen(false)}
        // G-23: IFC4 and the BOQ spreadsheet, behind their switches; the IFC says "Not confirmed" for
        // an uploaded plan that has not passed the confirm step.
        pro={{
          ifc: spatial.exportIfc === true,
          xlsx: spatial.exportXlsx === true,
          confirmed:
            doc.origin.kind !== 'uploaded' ||
            !doc.walls.some((w) => w.length.source === 'extracted'),
          // G-23: with the "Wall lengths" switch on, the DXF carries the running dimensions too.
          runningDims: spatial.runningDims === true && wallDims,
        }}
        plan={doc}
        levelId={activeLevel}
        status={status}
        has3d={has3d}
        // BF-160 (D-BF-1602): DS-063 sheets when signed in with the design saved to the account.
        sheets={account.sheets}
        // AHS-P03.5: the selected piece's exports, while `part_model` is on and it has a part spec.
        piece={exportPiece}
        // AHS-P05.8: from the 3D editor, file names carry the saved version (account plans).
        fileVersion={editor3d && view !== '2d' ? (account.sheets?.savedVersion ?? null) : null}
        // BF-060: in the simple workspace the project entries are in the project menu instead.
        planId={simple ? undefined : planId}
        onOpenProject={simple ? undefined : onOpenProject}
      />
      <Modal open={calib !== null} onClose={() => setCalib(null)} title="Set the scale">
        <p
          className={styles.muted}
        >{`You picked two points ${len(calib ? Math.hypot(calib.b.x - calib.a.x, calib.b.y - calib.a.y) : 0, units)} apart at the current scale. What is the real length between them, as printed on the plan?`}</p>
        <form
          className={styles.field}
          onSubmit={(e) => {
            e.preventDefault();
            applyCalibration();
          }}
        >
          <input
            className={`${styles.input} ${calibError ? styles.inputError : ''}`}
            value={calibText}
            onChange={(e) => setCalibText(e.target.value)}
            placeholder="3600, 3.6 m or 11 ft 10 in"
            aria-label="Real length"
            aria-invalid={calibError ? true : undefined}
            aria-describedby={calibError ? `${canvasId}-calib-error` : undefined}
          />
          {calibError ? (
            <p id={`${canvasId}-calib-error`} className={styles.error}>
              {calibError}
            </p>
          ) : null}
          <div className={styles.row}>
            <button type="submit" className={styles.btnPrimary}>
              Set scale
            </button>
            <button type="button" className={styles.btn} onClick={() => setCalib(null)}>
              Cancel
            </button>
          </div>
        </form>
      </Modal>
      {simple ? (
        <Modal open={listOpen} onClose={() => setListOpen(false)} title="Read my plan as a list">
          <PlanOutline
            plan={plan}
            analysis={analysis}
            findings={findings}
            status={status}
            headingId={outlineHeadingId}
            vastuZones={vastuZoneLines}
            onSelect={(s) => {
              setSelection(s);
              setView('2d');
              setListOpen(false);
            }}
          />
        </Modal>
      ) : null}
      <Modal
        open={unavailable !== null}
        onClose={() => setUnavailable(null)}
        title={unavailable?.title ?? ''}
      >
        <p className={styles.muted}>{unavailable?.body}</p>
        <button type="button" className={styles.btn} onClick={() => setUnavailable(null)}>
          Close
        </button>
      </Modal>
    </>
  );

  const selectedOne = singleItem(selection);
  const selectedRoom =
    selectedOne && selectedOne.kind === 'room'
      ? (() => {
          const room = doc.rooms.find((r) => r.id === selectedOne.id);
          return room ? { id: room.id, name: room.name, level_id: room.level_id } : null;
        })()
      : null;
  const shareDialogs = (
    <>
      <AskReviewDialog
        open={reviewOpen}
        onClose={() => setReviewOpen(false)}
        accountPlanId={account.accountPlanId}
        currentVersion={reviews.currentVersion}
        unsaved={account.unsaved}
        onSaveNow={account.saveNow}
        onSaveToAccount={() => {
          setReviewOpen(false);
          account.startSave();
        }}
        onSent={reviews.refresh}
      />
      <ReportDialog
        open={reportOpen}
        onClose={() => setReportOpen(false)}
        accountPlanId={account.accountPlanId}
        scene={doc}
        reviewNotes={reviews.notes}
      />
      <ShareDialog
        open={shareOpen}
        onClose={() => setShareOpen(false)}
        accountPlanId={account.accountPlanId}
        onSaveToAccount={account.startSave}
      />
      {account.accountPlanId ? (
        <Modal
          open={commentsOpen}
          onClose={() => setCommentsOpen(false)}
          title={COMMENT_COPY.title}
        >
          {commentsOpen ? (
            <CommentsPanel
              planId={account.accountPlanId}
              selectedRoom={selectedRoom}
              onRead={refreshComments}
              onShowOnPlan={(id) => {
                setCommentsOpen(false);
                const sel = selectionFromIds(plan, [id]);
                if (sel.items.length) setSelection(sel);
                setView('2d');
              }}
            />
          ) : null}
        </Modal>
      ) : null}
    </>
  );

  // SI-002/004/005/006: the read-only Spatial Intelligence panels, each per feature flag, computed
  // in the browser on the deterministic @tatva/design engine (no server, no model). SI-UI2: one
  // renderer, used by the simple view's own window and by the advanced editor's Checks tab.
  const renderSpatial = (
    show: (elementIds: string[], levelId: string | null) => void,
  ): ReactNode => (
    <SpatialSection
      scene={doc}
      city={requirements?.city ?? null}
      flags={spatial}
      planTitle="Your plan"
      committedVersion={committedVersion}
      sim={{
        layer: spatialSimLayer,
        onLayer: setSpatialSimLayer,
        hour: spatialSimHour,
        onHour: setSpatialSimHour,
        hourLabels: sunHourLabels,
        sunAvailable: spatialSunAvailable,
      }}
      // SI-008: plain-words explanations need the stored plan, so account plans only.
      {...(account.accountPlanId
        ? {
            onExplain: (findingId: string) =>
              explainSpatialFindingRemote(account.accountPlanId!, findingId),
          }
        : {})}
      capture={{
        needs: planNeedsCapture(doc),
        state: captureState,
        onChange: setCaptureState,
        onSetScale: () => setTool('calibrate'),
      }}
      showOnPlan={spatialOnPlan}
      onToggleShowOnPlan={() => {
        setSpatialOnPlan((on) => !on);
        setSpatialFocusRoom(null);
      }}
      onShowOnPlan={(roomId, levelId) => {
        setSpatialOnPlan(true);
        setSpatialFocusRoom(roomId);
        show([roomId], levelId);
      }}
    />
  );

  // AHS-P05.1: with the 3D editor on, 3D opens in its own workspace around the same View3D. The
  // editor stays mounted (one history, one selection); "Back to plan" returns to the 2D layout.
  // AHS-P05.2 (P05.1 decision 7): the 2D layout (the Simple workspace or Advanced's side panels)
  // stays mounted but hidden while the workspace shows, so its own state (a half-typed message,
  // an open panel, a scroll position) is still there on the way back. Only the one View3D, the
  // toast and the 3D hints move into the workspace.
  const shellOn = editor3d && !view2d;
  // AHS-P05.4: one set of inspector props for the 2D inspector and the 3D editor's, which reuses
  // it for rooms, walls and multi-selections.
  const inspectorProps: ComponentProps<typeof Inspector> = {
    plan,
    scaleGate: spatial.scaleGate,
    analysis,
    selection,
    findings,
    units,
    run,
    onSelect: setSelection,
    onRotate: rotateSelection,
    onDuplicate: duplicateSelection,
    onDelete: deleteSelection,
    snapBack,
    onSnapBack: setSnapBack,
    roomSizes,
    onRoomSizes: setRoomSizes,
    showSite,
    onShowSite: setShowSite,
    wetOverlay: wetOn,
    onWetOverlay: setWetOn,
    kitchenPick,
    onKitchenPick: setKitchenPick,
    roomDesigner: account.roomDesigner,
    ceilings: spatial.ceilings === true,
    modules: spatial.modules === true,
    readOnly: !!account.viewOnly,
  };
  const addButton = libraryAllowed ? (
    <div className={editor3dStyles.addRow}>
      <button
        type="button"
        className={styles.btn}
        aria-haspopup="true"
        aria-expanded={libraryOpen}
        aria-keyshortcuts="Shift+A"
        title={`${LIBRARY3D_COPY.openLong} (Shift+A)`}
        data-testid="library-open"
        onClick={openLibrary}
      >
        {LIBRARY3D_COPY.open}
      </button>
    </div>
  ) : null;
  // AHS-P05.8: the dock's History, Validation and Jobs tabs. History reads the one design
  // history; Validation the checks view and each modelled piece's part checks (no new checks);
  // Jobs the account plan's detailed 3D previews. Worked out only while the workspace shows.
  const pro3d = !simple && !narrow3d;
  const rows3d = useMemo(
    () =>
      shellOn ? historyRows(history, units, stamped, pro3d ? Infinity : SIMPLE_HISTORY_ROWS) : [],
    [shellOn, history, units, pro3d, stamped],
  );
  const { groups: groups3d, partsVersion } = useMemo(() => {
    if (!shellOn) return { groups: [], partsVersion: null };
    const modelled = partModel ? doc.furniture.filter((f) => f.part_spec) : [];
    const views = modelled.length
      ? pieceInspectionViews(
          doc,
          modelled.map((f) => f.id),
        )
      : new Map<string, never>();
    const pieces = modelled.flatMap((f) => {
      const view = views.get(f.id);
      return view ? [{ label: f.item.label, level_id: f.level_id, view }] : [];
    });
    return {
      groups: validationGroups(checks, pieces),
      partsVersion: pieces[0]?.view.checks_version ?? null,
    };
  }, [shellOn, partModel, doc, checks]);
  /** A finding row: select what it names on its floor and bring it into view in 3D. */
  const showIn3d = (ids: string[], levelId: string | null) => {
    const level = multi && levelId ? levelId : activeLevel;
    if (level !== activeLevel) goToLevel(level);
    const onFloor = multi ? focusLevel(doc, level) : plan;
    const sel = selectionFromIds(onFloor, ids);
    if (sel.items.length) setSelection(sel);
    const above = presets3d?.above;
    const yaw = above && 'camera' in above ? above.camera.yaw : 0;
    const cam = frameCamera(
      onFloor,
      level === activeLevel ? analysis : analysePlan(onFloor),
      ids,
      yaw,
    );
    if (cam) setFrame3d((f) => ({ camera: cam, key: Math.min(-1, (f?.key ?? 0) - 1) }));
    const name = ids.map((id) => elementNames[id]).find(Boolean);
    if (name) announcer.say(`Shown in 3D: ${name}.`);
  };
  const shell = shellOn ? (
    <EditorShell3D
      mode={simple ? 'simple' : 'advanced'}
      modeSwitchAvailable={simpleAvailable}
      {...(onModeChange ? { onModeChange } : {})}
      viewOnly={!!account.viewOnly}
      onBack={() => setView('2d')}
      viewport={
        <>
          {canvasNode}
          {toastNode}
        </>
      }
      hud={
        <>
          {hudItems}
          {assistPreview ? (
            <p className={editor3dStyles.selectionLine} role="status" data-testid="assist3d-hud">
              {ASSIST_COPY.previewNote}
            </p>
          ) : null}
        </>
      }
      // AHS-P05.2: the scene hierarchy (Professional only; Simple lists "In this room" instead).
      {...(simple
        ? {}
        : {
            scene: (
              <>
                <SceneTree
                  tree={sceneTree}
                  selection={selection}
                  onSelect={pick3dSelect}
                  hidden={hidden3d}
                  onToggleHidden={toggleHidden3d}
                  locked={lockedPieces}
                  {...(account.viewOnly
                    ? {}
                    : {
                        onToggleLock: (id: string) =>
                          run({
                            type: 'set_furniture_lock',
                            id,
                            locked: !lockedPieces.has(id),
                          }),
                      })}
                  onOpenLevel={goToLevel}
                />
                {narrow3d ? null : addButton}
              </>
            ),
          })}
      selected={
        <>
          <p className={editor3dStyles.selectionLine} data-testid="editor3d-selection">
            {words3d ?? 'Nothing selected.'}
          </p>
          {simple ? (
            <InThisRoom
              room={roomPieces(plan, analysis, selection)}
              selection={selection}
              onSelect={pick3dSelect}
            />
          ) : null}
          {simple || narrow3d ? addButton : null}
        </>
      }
      inspector={
        <ObjectInspector3D
          plan={plan}
          selection={selection}
          findings={findings}
          units={units}
          run={run}
          pro={!simple && !narrow3d}
          viewOnly={!!account.viewOnly}
          onSelect={setSelection}
          onBack={() => setView('2d')}
          inspector={shellOn ? <Inspector {...inspectorProps} /> : null}
          showChecks={showChecks}
        />
      }
      assistant={
        <PartAssistant3D
          assistant={partAssistant}
          available={partModel}
          viewOnly={!!account.viewOnly}
          accountPlanId={account.accountPlanId}
          piece={
            partAssistant.state.kind === 'proposal'
              ? {
                  id: partAssistant.state.shown.result.proposal.object_id,
                  label:
                    doc.furniture.find(
                      (f) =>
                        partAssistant.state.kind === 'proposal' &&
                        f.id === partAssistant.state.shown.result.proposal.object_id,
                    )?.item.label || 'Piece',
                }
              : assistPiece
                ? { id: assistPiece.id, label: assistPiece.item.label || 'Piece' }
                : null
          }
          pro={!simple && !narrow3d}
          onStartSave={account.active ? account.startSave : null}
          onBack={() => setView('2d')}
        />
      }
      library={
        libraryAllowed && libraryOpen ? (
          <FurnitureLibrary3D
            plan={plan}
            levelId={activeLevel}
            roomId={roomPieces(plan, analysis, selection)?.roomId ?? null}
            units={units}
            run={run}
            pro={!simple && !narrow3d}
            onClose={closeLibrary}
          />
        ) : null
      }
      // AHS-P05.6: the modelling operations (the shell shows the tab in Professional only).
      operations={
        <PartOpsPanel
          plan={plan}
          furnitureId={opsPieceOf(selection)}
          units={units}
          run={run}
          viewOnly={!!account.viewOnly}
        />
      }
      history={
        <HistoryPanel
          rows={rows3d}
          pro={pro3d}
          viewOnly={!!account.viewOnly}
          canUndo={history.past.length > 0}
          canRedo={history.future.length > 0}
          onUndo={undo}
          onRedo={redo}
          onSteps={stepTo}
          beforeOf={(i) => entryBefore(history, i)?.plan ?? null}
          now={doc}
          levelId={activeLevel}
          onVersions={account.openVersions}
        />
      }
      validation={
        <ValidationPanel
          groups={groups3d}
          pro={pro3d}
          partsVersion={partsVersion}
          onShow={showIn3d}
        />
      }
      jobs={<JobsPanel on={!!partModel} accountPlanId={account.accountPlanId} plan={doc} />}
      checksSummary={countWords(groups3d)}
      // AHS-P05.8 (doc 23 section 5.14): Simple gets the picture and PDF; Professional every
      // format, named with the saved version on an account plan.
      onExport={() => (simple ? setDrawingsOpen(true) : setExportOpen(true))}
    />
  ) : null;
  // The wrapper is there whenever the switch is on (in 2D too), so entering 3D never changes the
  // layout's place in the tree (a change there would remount it and lose its state). In 2D it is
  // `display: contents`, so it adds no box.
  // AHS-P05.8: the dialogs (export, saved versions, shortcuts) sit outside the hidden 2D layout
  // while the workspace shows, so Export and Saved versions open from 3D too. One copy each.
  const allDialogs = (
    <>
      {dialogs}
      {account.dialogs}
      {shareDialogs}
    </>
  );
  const dialogsIn2d = shellOn ? null : allDialogs;
  const keep2d = (layout: ReactNode) =>
    editor3d ? (
      <>
        {shell}
        {shellOn ? allDialogs : null}
        <div
          hidden={shellOn}
          className={shellOn ? undefined : editor3dStyles.keep2d}
          data-testid="editor2d-layout"
        >
          {layout}
        </div>
      </>
    ) : (
      layout
    );
  const layoutCanvas = shellOn ? null : canvasNode;
  const layoutToast = shellOn ? null : toastNode;
  const layoutHud = shellOn ? null : hudItems;

  if (simple) {
    // BF-060 (D-BF-0600): the simple workspace wraps the same canvas, history and selection; the
    // editor never unmounts on a mode switch, so one undo history spans both modes.
    // BF-081 item 5: a design saved to the account says so; signed out keeps BF-080's words.
    const saveText =
      account.saveText ??
      (saved === 'Saving' ? SIMPLE_SAVE_TEXT.saving : saveFailed ? saved : SIMPLE_SAVE_TEXT.saved);
    const projectEntries: ProjectMenuEntry[] = [
      ...(account.projectId
        ? [
            {
              id: 'requirements',
              label: REQUIREMENT_CHIP,
              onSelect: () =>
                window.location.assign(requirementListHref(account.projectId as string)),
            },
          ]
        : []),
      {
        id: 'download',
        label: SAVE_COPY['menu.download'],
        onSelect: () =>
          void downloadProject(planId, doc).then(
            () => setToast('Project file downloaded.'),
            () => fail('The project file could not be made. Try again.'),
          ),
      },
      ...(onOpenProject
        ? [
            {
              id: 'open-file',
              label: SAVE_COPY['menu.open_file'],
              onSelect: () => openFileRef.current?.click(),
            },
          ]
        : []),
    ];
    return keep2d(
      <SimpleWorkspace
        planId={planId}
        doc={doc}
        plan={plan}
        run={run}
        undo={undo}
        redo={redo}
        history={history}
        locks={locks}
        onApplyStep={applyDesignStep}
        onPreview={setProposalOutline}
        selection={selection}
        // BF-061: the selected-thing card (units unknown: feet and inches, said in its footer).
        unitsKnown={Boolean(requirements?.units) || doc.display_units !== 'both'}
        levelId={activeLevel}
        onClearSelection={() => setSelection(EMPTY_SELECTION)}
        announce={(text) => announcer.say(text)}
        selectedLabel={(() => {
          // BF-062: the selected room, door or window for the phone sheet (BF-061's card fills it).
          const one = singleItem(selection);
          return one && (one.kind === 'room' || one.kind === 'opening') ? describeItem(one) : null;
        })()}
        units={units}
        saveText={saveText}
        mode={mode}
        onModeChange={switchMode}
        modeSwitchRef={modeSwitchRef}
        view={view2d ? '2d' : '3d'}
        onView={(v) => (v === '2d' ? setView('2d') : open3d())}
        checks={checks}
        vastu={(show, say) => (
          <>
            <VastuSection
              view={vastuView}
              onTurnOn={doc.brief || requirements ? () => setVastu({ vastu: true }) : undefined}
              onShowOnPlan={(card) => {
                setZoneFocus(card.zone);
                show(card.element_ids, card.level_id);
              }}
              onSetNorth={setNorth}
              northError={northError}
              outline={vastuOutline}
              {...(say ? { onAlternative: say } : {})}
            />
          </>
        )}
        {...(spatialAny ? { spatial: renderSpatial, spatialScore } : {})}
        // BF-194: Vastu edits in words read the same settings, north and facing as the checks.
        vastuSettings={vastuEditSettings}
        vastuLabel={vastuView.state === 'ready' ? vastuView.label : null}
        {...(doc.brief || requirements ? { onTurnOnVastu: () => setVastu({ vastu: true }) } : {})}
        onSetNorth={setNorth}
        vastuOutline={vastuOutline}
        elementNames={elementNames}
        onShowOnPlan={(ids, levelId) => {
          // BF-120: switch to the finding's floor, select and outline what it names, pan to it.
          const level = multi && levelId ? levelId : activeLevel;
          if (level !== activeLevel) goToLevel(level);
          const sel = selectionFromIds(multi ? focusLevel(doc, level) : plan, ids);
          if (sel.items.length) setSelection(sel);
          setView('2d');
          setHighlight((h) => ({ key: (h?.key ?? 0) + 1, ids }));
          const name = ids.map((id) => elementNames[id]).find(Boolean);
          if (name) announcer.say(`Shown on the plan: ${name}.`);
        }}
        canvas={layoutCanvas}
        hud={layoutHud}
        overlays={
          <>
            {levelBar}
            {northLabel}
            {layoutToast}
          </>
        }
        requirements={requirements}
        onRequirements={setRequirements}
        onGetDrawings={() => setDrawingsOpen(true)}
        onReadList={openOutline}
        onZoom={(factor) => setZoomRequest((z) => ({ n: z.n + 1, factor }))}
        onFit={() => setFitKey((x) => x + 1)}
        // BF-051: "Show me other designs" under the plan; choosing one is one undoable step.
        onReplacePlan={(scene, rebound) => setHistory((h) => pushDesign(h, scene, rebound))}
        onNewDesign={onExit}
        extraMenuEntries={[
          ...projectEntries,
          ...account.menuEntries,
          ...commentEntries,
          ...reviewEntries,
        ]}
        checksBefore={reviewLine}
        reviewNotes={reviews.notes}
        onChecksOpen={reviews.refresh}
        // BF-140 (section 7 item 2): Share only where it works (web sign-in available here).
        // BF-196 item 3: not on a plan shared with this member to view or comment on.
        {...(account.active && !account.viewOnly ? { onShare: () => setShareOpen(true) } : {})}
        before={skipLinks}
        notices={
          <>
            {account.notices}
            {notices}
            <LiveRegions announcer={announcer} />
          </>
        }
        after={
          <>
            {onOpenProject ? (
              <OpenProjectFile inputRef={openFileRef} onOpened={onOpenProject} />
            ) : null}
            {dialogsIn2d}
          </>
        }
      />,
    );
  }

  return keep2d(
    <div className={`${styles.app} ${phone ? styles.appPhoneAdvanced : ''}`}>
      {skipLinks}
      {/* BF-150 (04 section 7): Advanced editing on a phone says what is easier elsewhere. */}
      {phone ? (
        <p className={styles.phoneAdvancedLine} data-testid="phone-advanced-line">
          {PHONE_COPY['phone.advanced_line']}
        </p>
      ) : null}
      <header className={styles.topbar}>
        <button type="button" className={styles.btnGhost} onClick={onExit}>
          <Icon name="back" size={16} /> Plans
        </button>
        <input
          className={styles.nameInput}
          defaultValue={plan.name}
          key={plan.name}
          aria-label="Plan name"
          maxLength={80}
          onBlur={(e) =>
            e.target.value.trim() &&
            e.target.value !== plan.name &&
            run({ type: 'set_name', name: e.target.value })
          }
        />
        <span
          className={`${styles.badge} ${status === 'ai_generated' ? '' : styles.badgeOk}`}
          title="Status ladder: see the Status tab"
        >
          {STEP_LABEL[status]}
        </span>
        {/* W1.01: the plan's own level. Without the approval record here it is never shown above 3. */}
        <span
          className={styles.badge}
          data-output-level={planLevel}
          title={outputLevelHint(planRead)}
        >
          {outputLevelLabel(planRead)}
        </span>
        {account.projectId ? (
          // MVP-T18: the project's requirement list (Met, Open, Conflict), not the plan's brief.
          <a
            className={styles.badge}
            href={requirementListHref(account.projectId)}
            data-testid="requirements-chip"
          >
            {REQUIREMENT_CHIP}
          </a>
        ) : null}
        <span className={styles.saved} role="status" title={SAVE_COPY['save.explain']}>
          {account.saveText ?? saved}
        </span>
        <span className={styles.spacer} />
        {simpleAvailable ? (
          <ModeSwitch ref={modeSwitchRef} mode="advanced" onSwitch={switchMode} />
        ) : null}
        <span className={styles.group}>
          <button
            type="button"
            className={styles.iconBtn}
            aria-label="Undo"
            title="Undo (Ctrl or Cmd + Z)"
            disabled={!history.past.length}
            onClick={undo}
          >
            <Icon name="undo" size={16} />
          </button>
          <button
            type="button"
            className={styles.iconBtn}
            aria-label="Redo"
            title="Redo (Shift + Ctrl or Cmd + Z)"
            disabled={!history.future.length}
            onClick={redo}
          >
            <Icon name="redo" size={16} />
          </button>
        </span>
        <span className={styles.seg} role="group" aria-label="View">
          {(
            [
              ['2d', '2D'],
              ['orbit', '3D'],
              ['iso', 'Isometric'],
              ['walk', 'Walk'],
            ] as [ViewMode, string][]
          ).map(([v, label]) => (
            <button
              key={v}
              type="button"
              className={`${styles.btn} ${view === v ? styles.active : ''}`}
              aria-pressed={view === v}
              onClick={() => {
                setView(v);
                // BF-100: Advanced's own buttons give each view's own camera, as before.
                setPreset3d(null);
              }}
              disabled={!plan.walls.length && v !== '2d'}
            >
              {label}
            </button>
          ))}
        </span>
        <>
          <span className={styles.seg} role="group" aria-label="Units">
            <button
              type="button"
              className={`${styles.btn} ${units === 'metric' ? styles.active : ''}`}
              aria-pressed={units === 'metric'}
              onClick={() => setUnits('metric')}
            >
              mm
            </button>
            <button
              type="button"
              className={`${styles.btn} ${units === 'imperial' ? styles.active : ''}`}
              aria-pressed={units === 'imperial'}
              onClick={() => setUnits('imperial')}
            >
              ft
            </button>
          </span>
          <button
            type="button"
            className={styles.btn}
            onClick={openOutline}
            aria-controls={leftId}
            data-testid="plan-as-list"
          >
            <Icon name="view-list" size={16} /> Plan as a list
          </button>
          <button
            type="button"
            className={styles.btn}
            onClick={() => setSheetOpen(true)}
            title="Keyboard shortcuts (?)"
          >
            <Icon name="shortcuts" size={16} /> Shortcuts
          </button>
          {unavailableButton(
            'Render',
            'Tatva AI render is not connected',
            'Photo-style Tatva AI renders need a paid image model, which is a founder decision (OD-02, OD-08). Until then, the 3D view with your chosen floor and wall finishes is the honest picture of this plan, and you can download it from Export.',
          )}
          {/* BF-140 / DS-059: Share is live where web sign-in is available; elsewhere it says why. */}
          {account.active ? (
            account.viewOnly ? null : (
              <button type="button" className={styles.btn} onClick={() => setShareOpen(true)}>
                {SHARE_COPY.button}
              </button>
            )
          ) : (
            unavailableButton(
              'Share',
              'Sharing needs sign-in',
              'A share link needs the plan saved to a Tatva account. Sign-in on the web is not switched on here. Export a PDF or PNG to share for now.',
            )
          )}
          {commentEntries.map((e) => (
            <button key={e.id} type="button" className={styles.btn} onClick={e.onSelect}>
              {e.label}
            </button>
          ))}
          {/* BF-081 (DS-008, DS-010): the account entries, when web sign-in is available. */}
          {account.menuEntries.map((e) => (
            <button key={e.id} type="button" className={styles.btn} onClick={e.onSelect}>
              {e.label}
            </button>
          ))}
        </>
        <button
          type="button"
          className={styles.btnPrimary}
          onClick={() => setExportOpen(true)}
          disabled={!plan.walls.length}
        >
          Export
        </button>
        <>
          <button
            ref={leftToggle}
            type="button"
            className={`${styles.iconBtn} ${styles.drawerToggle}`}
            aria-label="Assistant and checks panel"
            aria-expanded={leftOpen}
            aria-controls={leftId}
            onClick={() => toggleDrawer('left')}
          >
            <Icon name="panel-left" size={16} />
          </button>
          <button
            ref={rightToggle}
            type="button"
            className={`${styles.iconBtn} ${styles.drawerToggle}`}
            aria-label="Inspector panel"
            aria-expanded={rightOpen}
            aria-controls={inspectorId}
            onClick={() => toggleDrawer('right')}
          >
            <Icon name="panel-right" size={16} />
          </button>
        </>
      </header>
      {notices}

      <div className={styles.body}>
        <aside
          id={leftId}
          tabIndex={-1}
          className={`${styles.left} ${leftOpen ? '' : styles.drawerClosed}`}
          aria-label="Assistant and checks"
          onKeyDown={(e) => drawerKey(e, 'left')}
        >
          <LeftPanel
            tab={leftTab}
            onTab={setLeftTab}
            plan={plan}
            analysis={analysis}
            findings={findings}
            ladder={ladder}
            selection={selection}
            units={units}
            planId={planId}
            run={run}
            readOnly={!!account.viewOnly}
            ceilings={spatial.ceilings === true}
            panels={spatial.panels === true}
            onSelect={(s) => {
              setSelection(s);
              setView('2d');
            }}
            status={status}
            outlineHeadingId={outlineHeadingId}
            doc={doc}
            activeLevel={activeLevel}
            checksExtra={
              <button type="button" className={styles.btn} onClick={() => setReportOpen(true)}>
                Report
              </button>
            }
            statusExtra={
              account.active ? (
                <>
                  {reviewLine}
                  {account.accountPlanId ? null : (
                    <p className={styles.muted}>{REVIEW_COPY.askNeedsAccount}</p>
                  )}
                  <button type="button" className={styles.btn} onClick={() => setReviewOpen(true)}>
                    Ask a professional to review
                  </button>
                  {account.accountPlanId ? (
                    <SitePanel
                      planId={account.accountPlanId}
                      reviews={reviews.reviews}
                      currentVersion={reviews.currentVersion}
                      onShowOnPlan={(ids) => {
                        const sel = selectionFromIds(plan, ids);
                        if (sel.items.length) setSelection(sel);
                        setView('2d');
                      }}
                    />
                  ) : null}
                  {account.accountPlanId ? (
                    <a
                      className={styles.linkBtn}
                      href={`/studio/plan/approve/${account.accountPlanId}`}
                    >
                      Approval for execution
                    </a>
                  ) : null}
                </>
              ) : null
            }
            onLevelFinding={(levelId, ids) => {
              goToLevel(levelId);
              const s = selectionFromIds(focusLevel(doc, levelId), ids);
              if (s.items.length) setSelection(s);
              const pick = ids.find((id) => doc.stairs.some((x) => x.id === id));
              if (pick) setPart({ kind: 'stair', id: pick });
              setView('2d');
            }}
            vastuZones={vastuZoneLines}
            vastu={
              <>
                <VastuSection
                  view={vastuView}
                  onTurnOn={doc.brief || requirements ? () => setVastu({ vastu: true }) : undefined}
                  onShowOnPlan={(card) => {
                    setZoneFocus(card.zone);
                    const s = selectionFromIds(plan, card.element_ids);
                    if (s.items.length) setSelection(s);
                    setView('2d');
                    setHighlight((h) => ({ key: (h?.key ?? 0) + 1, ids: card.element_ids }));
                  }}
                  onSetNorth={setNorth}
                  northError={northError}
                  outline={vastuOutline}
                />
                <VastuSettings
                  settings={vastuSettingsOf(doc, requirements)}
                  onPreferences={
                    doc.brief || requirements
                      ? (ids) => setVastu({ vastu_preferences: ids })
                      : undefined
                  }
                  showZones={showZones}
                  onShowZones={setShowZones}
                  zonesAvailable={vastuGrid !== null}
                />
                {/* SI-UI2: the same Spatial panels in the advanced Checks tab, after Vastu. */}
                {spatialAny
                  ? renderSpatial((ids, levelId) => {
                      if (levelId) goToLevel(levelId);
                      const sel = selectionFromIds(levelId ? focusLevel(doc, levelId) : plan, ids);
                      if (sel.items.length) setSelection(sel);
                      setView('2d');
                      setHighlight((h) => ({ key: (h?.key ?? 0) + 1, ids }));
                    })
                  : null}
              </>
            }
            assistant={{
              present: doc,
              apply: applyAssistant,
              undo,
              preview: setProposalOutline,
            }}
            onRestore={(scene) => {
              setHistory((h) => pushDesign(h, scene, h.present.locks));
              setFitKey((x) => x + 1);
              setToast('Version restored. Undo goes back.');
            }}
          />
        </aside>

        <main className={styles.canvasWrap} aria-label="Plan">
          {layoutCanvas}
          {layoutToast}
          {levelBar}

          <div className={styles.hud}>{layoutHud}</div>
          {northLabel}
        </main>

        <aside
          id={inspectorId}
          tabIndex={-1}
          className={`${styles.right} ${rightOpen ? '' : styles.drawerClosed}`}
          aria-label="Inspector"
          onKeyDown={(e) => drawerKey(e, 'right')}
        >
          {part ? (
            <LevelPartInspector
              doc={doc}
              part={part}
              findings={findings}
              units={units}
              run={run}
              onClose={() => setPart(null)}
            />
          ) : null}
          <Inspector {...inspectorProps} />
        </aside>
      </div>

      <footer className={styles.bottombar} role="toolbar" aria-label="Drawing tools">
        {TOOLS.map((t) => {
          const s = shortcut(t.shortcut);
          const key = s.keys[0]!;
          return (
            <button
              key={t.id}
              type="button"
              className={`${styles.tool} ${tool === t.id && view2d ? styles.toolActive : ''}`}
              aria-pressed={tool === t.id}
              disabled={!view2d}
              onClick={() => pickTool(t.id)}
              title={`${s.label} (${key})${t.more ? `. ${t.more}` : ''}`}
            >
              <Icon name={t.icon} px={18} />
              {s.label}
              <span className={styles.kbd}>{key}</span>
            </button>
          );
        })}
        {underlay ? (
          <>
            <span className={styles.divider} />
            <button
              type="button"
              className={`${styles.tool} ${tool === 'calibrate' ? styles.toolActive : ''}`}
              disabled={!view2d}
              onClick={() => setTool('calibrate')}
            >
              <Icon name="measure" px={18} />
              Calibrate
              <span className={styles.kbd}>{underlay.calibrated ? 'set' : 'needed'}</span>
            </button>
            <button
              type="button"
              className={styles.tool}
              disabled={!view2d || finding || !underlayUrl}
              onClick={() => void runFinder()}
              title={
                underlayUrl
                  ? 'Experimental wall finder'
                  : 'Open the image again to use the wall finder'
              }
            >
              <Icon name="scan" px={18} />
              {finding ? 'Finding' : 'Find walls'}
              <span className={styles.kbd}>beta</span>
            </button>
            {planInput ? (
              <label className={styles.row}>
                <input
                  type="checkbox"
                  checked={sketch}
                  onChange={(e) => setSketch(e.target.checked)}
                />
                <span className={styles.muted}>Hand sketch</span>
              </label>
            ) : null}
          </>
        ) : null}
        <span className={styles.divider} />
        {spatial.runningDims ? (
          <label className={styles.row}>
            <input
              type="checkbox"
              checked={wallDims}
              onChange={(e) => setWallDims(e.target.checked)}
            />
            <span className={styles.muted}>Wall lengths</span>
          </label>
        ) : null}
        <label className={styles.row}>
          <input type="checkbox" checked={snapOn} onChange={(e) => setSnapOn(e.target.checked)} />
          <span className={styles.muted}>Snap</span>
        </label>
        <label className={styles.row}>
          <span className={styles.muted}>Grid</span>
          <select
            className={styles.select}
            value={gridMm}
            onChange={(e) => setGridMm(Number(e.target.value))}
            aria-label="Grid step"
          >
            <option value={50}>{len(50, units)}</option>
            <option value={100}>{len(100, units)}</option>
            <option value={250}>{len(250, units)}</option>
            <option value={500}>{len(500, units)}</option>
          </select>
        </label>
        <label className={styles.row}>
          <span className={styles.muted}>Angle step</span>
          <select
            className={styles.select}
            value={angleStep === null ? 'off' : String(angleStep)}
            onChange={(e) =>
              setAngleStep(e.target.value === 'off' ? null : (Number(e.target.value) as AngleStep))
            }
            aria-label="Angle step"
          >
            {ANGLE_STEPS.map((a) => (
              <option key={a} value={String(a)}>{`${a} degrees`}</option>
            ))}
            <option value="off">Off</option>
          </select>
        </label>
        {view2d && tool === 'wall' ? (
          <TypedEntry units={units} chain={chainInfo} onPlace={placeTypedCorner} />
        ) : null}
        {view2d && tool === 'column' ? (
          <ColumnSizeEntry value={columnText} units={units} onChange={setColumnText} />
        ) : null}
        <span className={styles.spacer} />
        <span className={styles.group} role="group" aria-label="Zoom">
          <button
            type="button"
            className={styles.iconBtn}
            aria-label="Zoom out"
            title="Zoom out (or pinch, or scroll)"
            onClick={() => setZoomRequest((z) => ({ n: z.n + 1, factor: 1.25 }))}
            disabled={!view2d}
          >
            <Icon name="zoom-out" size={16} />
          </button>
          <button
            type="button"
            className={styles.iconBtn}
            aria-label="Zoom in"
            title="Zoom in (or pinch, or scroll)"
            onClick={() => setZoomRequest((z) => ({ n: z.n + 1, factor: 0.8 }))}
            disabled={!view2d}
          >
            <Icon name="zoom-in" size={16} />
          </button>
          <button
            type="button"
            className={styles.btn}
            onClick={() => setFitKey((x) => x + 1)}
            disabled={!view2d}
          >
            <Icon name="fullscreen" size={16} /> Fit
          </button>
        </span>
        <span className={styles.caption}>
          <Icon name="view-3d" px={12} />{' '}
          {`${analysis.rooms.filter((r) => r.polygon).length} rooms · ${findings.filter((f) => f.severity === 'error').length} errors · ${findings.filter((f) => f.severity === 'warning').length} warnings`}
        </span>
      </footer>

      {account.notices}
      {dialogsIn2d}
    </div>,
  );
}

/**
 * G-21: the review of walls read from a drawing. Every line shows its band in words (never a raw
 * number); "Check these" lists the unsure ones first, each can be dropped before the walls are
 * added. Added walls keep provenance `extracted` with their confidence, so the inspector's "Mark as
 * correct" (confirm_extracted) and the SI-003 confirm gate work on them unchanged.
 */
function FoundReview({
  detected,
  minConfidence,
  onMinConfidence,
  onAccept,
  onClear,
  onDrop,
}: {
  detected: DetectedWall[];
  minConfidence: number;
  onMinConfidence: (n: number) => void;
  onAccept: () => void;
  onClear: () => void;
  onDrop: (i: number) => void;
}) {
  const banded = detected.map((d, i) => ({ d, i, band: confidenceBand(d.confidence) }));
  const count = (b: ConfidenceBand) => banded.filter((x) => x.band === b).length;
  const check = banded
    .filter((x) => x.band !== 'high')
    .sort((a, b) => a.d.confidence - b.d.confidence)
    .slice(0, 12);
  // The three choices map to the band cut-offs: high only, high and check, or everything.
  const show =
    minConfidence >= DEFAULT_BAND_CUTOFFS.high
      ? 'high'
      : minConfidence >= DEFAULT_BAND_CUTOFFS.low
        ? 'check'
        : 'low';
  return (
    <div className={styles.preview} data-testid="found-review">
      <strong>{`${detected.length} wall lines read`}</strong>
      <p className={styles.caption}>
        {`${count('high')} ${BAND_WORDS.high.toLowerCase()}, ${count('check')} to check, ${count('low')} not sure.`}
      </p>
      <label className={styles.field}>
        <span>Show</span>
        <select
          aria-label="Which walls to show"
          value={show}
          onChange={(e) =>
            onMinConfidence(
              e.target.value === 'high'
                ? DEFAULT_BAND_CUTOFFS.high
                : e.target.value === 'check'
                  ? DEFAULT_BAND_CUTOFFS.low
                  : 0,
            )
          }
        >
          <option value="high">{BAND_WORDS.high} only</option>
          <option value="check">{`${BAND_WORDS.high} and ${BAND_WORDS.check.toLowerCase()}`}</option>
          <option value="low">Everything, including not sure</option>
        </select>
      </label>
      {check.length ? (
        <div>
          <p className={styles.caption}>Check these first</p>
          <ul className={styles.list}>
            {check.map((x) => (
              <li key={x.i} className={styles.row}>
                <span>{`Wall ${x.i + 1}: ${BAND_WORDS[x.band]}`}</span>
                <button type="button" className={styles.btn} onClick={() => onDrop(x.i)}>
                  Drop
                </button>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      <p className={styles.caption}>{UPLOAD_PRECISION_LABEL}</p>
      <div className={styles.row}>
        <button type="button" className={styles.btnPrimary} onClick={onAccept}>
          Add these walls
        </button>
        <button type="button" className={styles.btn} onClick={onClear}>
          Clear
        </button>
      </div>
    </div>
  );
}
