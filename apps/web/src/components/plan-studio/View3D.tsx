'use client';

import type { PlanCamera, PlanFurniture, PlanScene } from '@tatva/contracts';
import {
  analysePlan,
  ceilingSlabs,
  columnPolygon,
  doorLeafSlabs,
  sunAt,
  compareSolids,
  DEFAULT_LIGHTING,
  expectedSolids,
  focusLevel,
  freeWalkStart,
  furnitureBoxes,
  LIGHTING_COPY,
  LIGHTING_PRESETS,
  type LightingId,
  lightingPreset,
  levelView,
  planMaterial,
  roomFinishHex,
  type PresetCamera,
  resolveWalkStep,
  type RoomLabel3D,
  SCENE_COLOURS,
  type SolidBox,
  STAIR_SWITCH_PAUSE_MS,
  stairAt,
  type StairSwitch,
  stairSolids,
  VIEW_AGREEMENT_COPY,
  type ViewMismatch,
  WALL_TYPES,
  wallSolids,
  walkObstacles,
} from '@tatva/design';
import {
  applyPlanCommands,
  partPlanBoxes,
  roomAt,
  type PlanCommand,
  type SelectionItem,
  type SelectionSet,
} from '@tatva/design';
import { Icon } from '@tatva/icons/web';
import {
  failWords,
  loadModel,
  MODEL_COPY,
  MODELS_PER_ROOM,
  MODELS_PER_ROOM_LOW_END,
  NO_VARIANT_MODELS,
  placeModel,
  planVariantIds,
  readVariantModels,
  type VariantModels,
  withinBudget,
} from './3d/furniture-models';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { prefersReducedMotion, WALK_STEP_M, WALK_TURN_RAD } from './a11y/motion';
import { useFurnitureOn } from './furniture-flag';
import { installPlan3dHook, usePlan3dTestHook } from './plan3d-test-hook';
import type { PlanMode } from './prefs';
import styles from './studio.module.css';
import { fromPlanCamera, toPlanCamera, View3DTools } from './3d/View3DTools';
import { spread } from './touch';
import { setWalkFloor, useWalkFloor, VIEW3D_COPY } from './View3DPresets';
import { PieceGizmo } from './editor3d/gizmo';
import {
  type GizmoMode,
  moveCommand,
  pieceRect,
  quarterTurnsOfYaw,
  scaleOfSize,
  sceneToPlan,
  sizeCommand,
  sizeOfScale,
  sizeRefusal,
  SNAP_STEP_MM,
  snapFaces,
  type SnapFace,
  snapMove,
  turnCommand,
  typedMove,
  typedNext,
  typedTurn,
  typedValue,
} from './editor3d/gizmo-map';
import { EDIT3D_COPY, editWords, GIZMO_TOOLS, typingWords } from './editor3d/gizmo-copy';
import vp from './editor3d/viewport.module.css';
import { CLEARANCE3D_COPY, type ClearanceOverlay, tagWords } from './editor3d/clearance-overlay';
import { MEASURE3D_COPY, measuredMm, measureWords } from './editor3d/measure3d';
import type { Units } from './format';

export type Mode3D = 'orbit' | 'iso' | 'walk';

/**
 * EC-013 (D-EC-1304): a first frame slower than this offers the Isometric view. 1,500 ms is a Tatva
 * estimate to be checked on the founder's phones (spec 8.3), not a measured figure.
 */
export const SLOW_FIRST_FRAME_MS = 1_500;

const LIGHTING_KEY = 'tatva.view3d.lighting';

function readLighting(): LightingId {
  try {
    return lightingPreset(window.localStorage.getItem(LIGHTING_KEY)).id;
  } catch {
    return DEFAULT_LIGHTING;
  }
}

function writeLighting(id: LightingId) {
  try {
    window.localStorage.setItem(LIGHTING_KEY, id);
  } catch {
    // Storage blocked (a private window): the choice lasts while the view is open.
  }
}

export const EC013_COPY = {
  slow: '3D is slow on this device. The Isometric view is lighter.',
  use_iso: 'Use Isometric',
  all_floors: 'Show all floors',
  one_floor: 'Show this floor only',
  stacked_note: (floor: string) =>
    `Showing every floor. Room labels and selection are on the ${floor}.`,
  one_floor_note: (floor: string) => `Showing the ${floor} only.`,
} as const;

/** BF-100: a preset's camera, with a counter so the same preset chosen again moves back to it. */
export interface View3DPreset {
  camera: PresetCamera;
  key: number;
  /** True for "Walk through my home". BF-100 showed a preview note with it; BF-101 removed the
   * note, because walls, columns and glass now stop the walker. */
  walkNote?: boolean;
}

const NO_LABELS: readonly RoomLabel3D[] = [];

/** G-22: the extra 3D tools, each switched by its feature flag (`plan_ceilings`, `plan_saved_cameras`). */
export interface View3DExtras {
  ceilings: boolean;
  cameras: boolean;
  saved?: readonly PlanCamera[];
  onSaveCamera?: (c: PlanCamera) => void;
  onDeleteCamera?: (name: string) => void;
}
const NO_EXTRAS: View3DExtras = { ceilings: false, cameras: false };

/**
 * BF-102 (D-BF-1022): a camera shared by two views (compare in 3D). The same turn (`yaw`) and tilt
 * (`pitch`); `zoom` is the distance as a share of the plan's own size, so each view fits its own
 * plan. The point turned about stays each plan's own. Where a walker stands is never shared, only
 * which way they look (D-BF-1021).
 */
/**
 * AHS-P05.1 (doc 23 section 2): the edit layer's channel. Present only while the web 3D editor
 * switch (`editor_3d`) is on and the person may edit; edits leave as PlanCommands through
 * `onCommands` into the editor's `run`, so 2D and 3D share one undo and one validation.
 * AHS-P05.3: the move, turn and size handles send `move_furniture`, `rotate_furniture` and
 * `resize_furniture` here, one array (one undo step) per release, and nothing else.
 */
export interface View3DEdit {
  mode: PlanMode;
  onCommands(cmds: PlanCommand[]): void;
  /**
   * AHS-P05.3: single-character keys (G, E, X, Y, [ and ]) while the 3D view has focus. Off when
   * the person turned single keys off (WCAG 2.2 SC 2.1.4); the toolbar buttons do the same.
   */
  keys?: boolean;
  /**
   * AHS-P05.5: Undo and Redo on the 3D toolbar, the editor's one history (the same steps as 2D),
   * so a person can undo without the keyboard, also while a Details field has focus.
   */
  history?: { canUndo: boolean; canRedo: boolean; undo: () => void; redo: () => void };
}

/**
 * AHS-P05.5 (doc 23 section 4.3): measure and clearances in the 3D editor. Viewers get them too;
 * neither changes the plan. The clearance data is the engine's (`clearanceOverlay`), built by the
 * editor once per plan change; the view only draws it.
 */
export interface View3DOverlay {
  units: Units;
  /** The floor's clearance zones and shortfall tags (null: none). */
  clearance: ClearanceOverlay | null;
  /** Professional: the Clearances toggle, which shows every zone on the floor. */
  zonesToggle: boolean;
  /** A tag was pressed: select its piece and show its finding. */
  onTag: (pieceId: string) => void;
}

/**
 * AHS-P05.2: the editor's one selection, shared with 2D. Present only while the web 3D editor
 * switch is on (for viewers too: selecting changes nothing). With it, a tap picks a room, a piece
 * or, on a piece already selected, the part under the pointer; Shift, Ctrl or Cmd adds; a tap on
 * nothing clears. Without it, the BF-100 room-only path (`selection`, `onSelectRoom`) is unchanged.
 */
export interface View3DPick {
  selection: SelectionSet;
  /** The items picked (empty: clear). `add` is true for Shift, Ctrl or Cmd. */
  onSelect(items: SelectionItem[], add: boolean): void;
  /** Pieces hidden in this view only (the plan and its checks keep them). */
  hidden: ReadonlySet<string>;
  /** Professional: box select (B, or the toolbar button). */
  boxSelect: boolean;
  /** The canvas's words for the selection ("Wardrobe selected, 1800 by 600 by 2100 millimetres"). */
  words: string | null;
}

/** AHS-P05.3: a typed value in progress after G (move along one plan axis) or E (turn). */
interface Typing {
  kind: 'move' | 'turn';
  axis: 'x' | 'y';
  text: string;
}

/** AHS-P05.2: the item a scene object stands for (pick layer tag, `userData.tatva`). */
interface PickTag {
  kind: 'furniture' | 'part';
  id: string;
  part_id?: string;
}

/**
 * AHS-P05.10 (doc 23 section 5.9): a library item dragged onto the view. The drop point is where
 * the pointer meets the floor plane, in plan millimetres; the editor asks the placement engine for
 * the free spot there (the view itself places nothing).
 */
export interface View3DDrop {
  /** The drag data type accepted (other drags are ignored). */
  type: string;
  onDrop(data: string, point: { x_mm: number; y_mm: number }): void;
}

export interface LinkedCamera {
  yaw: number;
  pitch: number;
  /** Absent while walking (a step is not shared). */
  zoom?: number;
}

/** BF-100 (an estimate, D-BF-1001): the longest a preset's camera move takes. */
export const PRESET_MOVE_MS = 400;
/** A press that moves less than this many pixels is a tap (it selects a room). */
const TAP_SLOP_PX = 6;

type Kind = 'orbit' | 'iso' | 'walk';
interface CamState {
  mode: Mode3D;
  kind: Kind;
  yaw: number;
  pitch: number;
  dist: number;
  target: [number, number, number];
  eye: [number, number, number];
}

/** The canvas's name: the rooms counted, and how to move the view (section 7 item 11). */
export function view3dAria(rooms: number, selected?: string | null): string {
  const base =
    rooms === 1
      ? VIEW3D_COPY['view3d.aria_one']
      : VIEW3D_COPY['view3d.aria'].replace('{n}', String(rooms));
  // AHS-P05.2: the canvas names what is selected (sizes from the plan, never the mesh).
  return selected ? `${base} ${selected}.` : base;
}

/** AHS-P05.2 (doc 23 section 2): the words for box select, on the toolbar and in the live region. */
export const PICK_COPY = {
  box: 'Box select',
  boxOn: 'Box select is on. Drag a box around pieces to select them. Press B to stop.',
  boxOff: 'Box select is off.',
} as const;

/**
 * 3D from the same plan (spec §5, D-PS-08): walls with their openings cut, floors per room,
 * glass in windows, the plan's floor and wall styles. Three.js, built when this view opens and
 * disposed when it closes. Orbit: drag to turn, scroll to zoom. Isometric: a fixed 30 degree
 * view, drag turns in quarter steps. Walkthrough: eye height 1,600 mm, arrow keys or W A S D to
 * walk, drag to look. A view of the model, not a photo-style render.
 *
 * BF-100 (D-BF-1000 to D-BF-1004): an optional `preset` moves the camera in one step (no glide
 * under reduced motion, else at most 400 ms); what the person changes afterwards is kept until
 * another preset is chosen, also when the plan changes. Two fingers pinch to zoom. Buttons turn,
 * zoom and reset. A tap on a floor selects that room (the same selection as 2D), shown in the
 * selection colour. Room names and sizes sit on a CSS label layer (no texture text); labels that
 * overlap are hidden by priority (the selected room, then larger rooms).
 *
 * BF-101 (D-BF-1010 to D-BF-1012): walking (the walk view, and the presets that stand inside the
 * home) cannot pass through walls, columns or glass: every move goes through `resolveWalkStep`,
 * which slides along the wall. Doorways let the walker through; windows do not. Standing on a
 * stair's zone for 400 ms shows the other floor and says "Now on <floor name>."
 */
export function View3D({
  plan,
  mode,
  doc,
  levelId,
  preset = null,
  labels = [],
  selection = [],
  onSelectRoom,
  onBack,
  camera = null,
  onCameraChange,
  ariaLabel,
  testName,
  onFail,
  loadingText = VIEW3D_COPY['view3d.loading'],
  onUseIso,
  extras = NO_EXTRAS,
  edit = null,
  pick = null,
  overlay = null,
  drop = null,
}: {
  plan: PlanScene;
  mode: Mode3D;
  /** DS-015: the whole plan, for the stairs going up from the floor shown. */
  doc?: PlanScene;
  levelId?: string;
  /** BF-100: the camera of the preset chosen (null: the mode's own view). */
  preset?: View3DPreset | null;
  /** BF-100: room names and sizes in the person's units (from `viewPresets`). */
  labels?: readonly RoomLabel3D[];
  /** BF-100: the selected room ids (the same selection as 2D). */
  selection?: readonly string[];
  /** BF-100: a tap on a room's floor (null: on the ground outside). */
  onSelectRoom?: (roomId: string | null) => void;
  /** BF-100: "Back to 2D" beside the WebGL messages. */
  onBack?: () => void;
  /** BF-102: a shared camera to follow (turn, tilt and zoom; never while walking). */
  camera?: LinkedCamera | null;
  /** BF-102: called when the person turns or zooms this view (not for presets or walking). */
  onCameraChange?: (c: LinkedCamera) => void;
  /** BF-102: the canvas's name, in place of the room count (for example "3D view of Option A"). */
  ariaLabel?: string;
  /** BF-102: this view's name in the test hook (`window.__plan3d.view(name)`). */
  testName?: string;
  /** BF-102: the browser would not give this view a WebGL context (another view may hold one). */
  onFail?: () => void;
  /** BF-102: the words while building (null: none, another view says it). */
  loadingText?: string | null;
  /** EC-013 (D-EC-1304): "Use Isometric" when the first 3D frame was slow on this device. */
  onUseIso?: () => void;
  /** G-22: ceilings, door leaves, the sun by time of day and saved views (each behind its flag). */
  extras?: View3DExtras;
  /** AHS-P05.1: the 3D editor's edit channel (absent or null: today's view, nothing editable). */
  edit?: View3DEdit | null;
  /** AHS-P05.10: library items dropped on the view (the 3D editor, for a person who may edit). */
  drop?: View3DDrop | null;
  /** AHS-P05.2: the shared selection while the 3D editor is on (absent: BF-100 rooms only). */
  pick?: View3DPick | null;
  /** AHS-P05.5: measure and clearances (with the 3D editor on; absent: neither). */
  overlay?: View3DOverlay | null;
}) {
  const mount = useRef<HTMLDivElement>(null);
  // BF-090: generic furniture as plain boxes, only while PLAN_STUDIO_FURNITURE is on.
  const furnitureOn = useFurnitureOn();
  const testHook = usePlan3dTestHook();
  // BF-101 (D-BF-1012): a stair walked onto shows the other floor here, until the person picks a
  // floor or a preset (the floor buttons in `View3DPresets` show it too). The labels come from the
  // editor's floor, so they are left out on the other floor.
  const walkFloor = useWalkFloor();
  const walkLevel =
    doc && levelId && walkFloor?.from === levelId && doc.levels.some((l) => l.id === walkFloor.to)
      ? walkFloor.to
      : null;
  const shown = useMemo(
    () => (walkLevel && doc ? focusLevel(doc, walkLevel) : plan),
    [walkLevel, doc, plan],
  );
  const shownLevel = walkLevel ?? levelId;
  const shownLabels = walkLevel ? NO_LABELS : labels;
  const [said, setSaid] = useState('');
  // Leaving the 3D view forgets the floor reached by the stairs.
  useEffect(() => () => setWalkFloor(null), []);
  // A stair is walked off before it switches again (no bounce on arrival); kept across rebuilds.
  const stairArmed = useRef(true);
  const boxes = furnitureOn ? furnitureBoxes(shown) : [];
  const [hoverLabel, setHoverLabel] = useState<string | null>(null);
  // W2.09: the real 3D models of the plan's catalogue pieces (read once per set of variants), and
  // each piece's words once its model has loaded or failed ("Real model", or why it is a box).
  const variantKey = furnitureOn ? planVariantIds(shown).join(',') : '';
  const [modelsRead, setModelsRead] = useState<{ key: string; models: VariantModels }>({
    key: '',
    models: NO_VARIANT_MODELS,
  });
  const variantModels = modelsRead.key === variantKey ? modelsRead.models : NO_VARIANT_MODELS;
  const [pieceNotes, setPieceNotes] = useState<ReadonlyMap<string, string>>(new Map());
  useEffect(() => {
    if (!variantKey) return;
    let live = true;
    readVariantModels(variantKey.split(','))
      .then((m) => live && setModelsRead({ key: variantKey, models: m }))
      .catch(() => live && setModelsRead({ key: variantKey, models: NO_VARIANT_MODELS }));
    return () => {
      live = false;
    };
  }, [variantKey]);
  const lowEnd = useRef(false);
  /** W2.09: a piece's name with its model words, once known (else the name alone). */
  const pieceWords = (b: { id: string; label: string }) => {
    const n = pieceNotes.get(b.id);
    return n ? `${b.label}. ${n}` : b.label;
  };
  const [error] = useState<string | null>(() => {
    try {
      const c = document.createElement('canvas');
      return c.getContext('webgl2') || c.getContext('webgl')
        ? null
        : '3D needs WebGL, which this browser has turned off. The 2D plan still works.';
    } catch {
      return '3D needs WebGL, which this browser has turned off. The 2D plan still works.';
    }
  });
  const [lost, setLost] = useState(false);
  const [retry, setRetry] = useState(0);
  const [ready, setReady] = useState(false);
  const [slow, setSlow] = useState(false);
  // EC-013 (D-EC-1302): the light mood, a viewer's choice kept in this browser only.
  const [lighting, setLighting] = useState<LightingId>(readLighting);
  const lightingRef = useRef(lighting);
  // EC-013 (D-EC-1303): objects the 3D view built in a different place from the 2D plan.
  const [mismatches, setMismatches] = useState<readonly ViewMismatch[]>([]);
  // EC-013 (D-EC-1304): the first frame took longer than SLOW_FIRST_FRAME_MS on this device.
  const [tooSlow, setTooSlow] = useState(false);
  // EC-013 (D-EC-1301): every floor of the home stacked (orbit and isometric only).
  const [allFloors, setAllFloors] = useState(false);
  const stacked = allFloors && mode !== 'walk' && !!doc && doc.levels.length > 1 && !walkLevel;
  // The camera survives a rebuild (a plan change, "Try 3D again"); a new mode (Advanced's 3D,
  // Isometric or Walk) starts from its own view, because the saved state names its mode.
  const camState = useRef<CamState | null>(null);
  const presetRef = useRef(preset);
  const selectionRef = useRef(selection);
  const onSelectRef = useRef(onSelectRoom);
  const pickRef = useRef(pick);
  const [boxChoice, setBoxMode] = useState(false);
  // Box select is Professional only (it reads as off whenever `pick` does not offer it).
  const boxMode = boxChoice && !!pick?.boxSelect;
  const boxModeRef = useRef(false);
  const toggleBoxRef = useRef<() => void>(() => undefined);
  const [boxRect, setBoxRect] = useState<{ x: number; y: number; w: number; h: number } | null>(
    null,
  );
  // AHS-P05.3: the gizmo action chosen (Select shows no handles), a typed value in progress (G or
  // E, then a number), the words under the toolbar, the View menu, and the scene builds so far
  // (the test hook checks one rebuild per release, never one per pointer move).
  const [gizmoMode, setGizmoMode] = useState<GizmoMode>('select');
  const gizmoModeRef = useRef<GizmoMode>('select');
  const [typing, setTyping] = useState<Typing | null>(null);
  const typingRef = useRef<Typing | null>(null);
  const [editSaid, setEditSaid] = useState<string | null>(null);
  const [viewMenu, setViewMenu] = useState(false);
  // AHS-P05.5: the measure tool (M), its points (kept across rebuilds, like the camera), the length
  // between the last two, the Clearances toggle (Professional) and the tag layer.
  const [measuring, setMeasuring] = useState(false);
  const measuringRef = useRef(false);
  const measurePts = useRef<THREE.Vector3[]>([]);
  const [measured, setMeasured] = useState<number | null>(null);
  const [zonesChoice, setZonesOn] = useState(false);
  const zonesOn = zonesChoice && !!overlay?.zonesToggle;
  const zonesOnRef = useRef(false);
  const overlayRef = useRef(overlay);
  const tagLayer = useRef<HTMLDivElement>(null);
  const toggleMeasureRef = useRef<(on?: boolean) => void>(() => undefined);
  const editRef = useRef(edit);
  const dropRef = useRef(drop);
  const builds = useRef(0);
  const labelsRef = useRef(shownLabels);
  const cameraRef = useRef(camera);
  const onCameraRef = useRef(onCameraChange);
  const onFailRef = useRef(onFail);
  // The latest props for the scene's handlers, kept without rebuilding the scene.
  useLayoutEffect(() => {
    presetRef.current = preset;
    selectionRef.current = selection;
    onSelectRef.current = onSelectRoom;
    pickRef.current = pick;
    editRef.current = edit;
    dropRef.current = drop;
    gizmoModeRef.current = gizmoMode;
    typingRef.current = typing;
    boxModeRef.current = boxMode;
    // AHS-P05.2: B and the toolbar button turn box select on or off and say so.
    toggleBoxRef.current = () => {
      setBoxMode(!boxMode);
      setSaid(!boxMode ? PICK_COPY.boxOn : PICK_COPY.boxOff);
    };
    measuringRef.current = measuring;
    zonesOnRef.current = zonesOn;
    overlayRef.current = overlay;
    // AHS-P05.5: M and the toolbar button turn measuring on or off and say so. Measuring puts the
    // handles and box select away (a tap sets a point instead).
    toggleMeasureRef.current = (on = !measuring) => {
      setMeasuring(on);
      if (on) {
        setBoxMode(false);
        setGizmoMode('select');
        setTyping(null);
      }
      setSaid(on ? MEASURE3D_COPY.on : MEASURE3D_COPY.off);
    };
    labelsRef.current = shownLabels;
    cameraRef.current = camera;
    onCameraRef.current = onCameraChange;
    onFailRef.current = onFail;
  });
  const ctrl = useRef<{
    apply: (c: PresetCamera, animate: boolean) => void;
    turn: (dir: 1 | -1) => void;
    zoom: (factor: number) => void;
    reset: () => void;
    select: (ids: readonly string[]) => void;
    /** AHS-P05.2: the shared selection, the hidden pieces and the canvas's selection words. */
    pick: (p: View3DPick | null) => void;
    /** AHS-P05.3: puts the handles on the selected piece for the chosen action (or takes them off). */
    gizmo: () => void;
    /** AHS-P05.3: sends a typed move or turn, or a quarter turn ([ and ]), through the edit path. */
    command: (make: (f: PlanFurniture) => PlanCommand | null | { refused: string }) => void;
    labels: (l: readonly RoomLabel3D[]) => void;
    /** AHS-P05.5: redraws the clearance zones and places the tags and the measure label again. */
    overlay: () => void;
    /** AHS-P05.5: forgets the measure points. */
    measureClear: () => void;
    follow: (c: LinkedCamera) => void;
    light: (id: LightingId) => void;
    /** G-22: ceilings shown or hidden, the sun at an hour (null: the mood's own sun), the camera now. */
    ceilings: (on: boolean) => void;
    sun: (hour: number | null) => string | null;
    snapshot: () => PresetCamera;
  } | null>(null);
  const appliedKey = useRef<number | null>(null);
  // G-22: kept across rebuilds (a plan edit rebuilds the scene; the switches stay as set).
  const ceilingsRef = useRef<boolean | null>(null);
  const sunHourRef = useRef<number | null>(null);

  // "Building your home in 3D" shows only after one second.
  useEffect(() => {
    if (ready || error) return;
    const t = setTimeout(() => setSlow(true), 1_000);
    return () => clearTimeout(t);
  }, [ready, error]);

  useEffect(() => {
    const el = mount.current;
    if (!el || error) return;
    const plan = shown;
    builds.current += 1;
    // W2.09: a model that loads after this scene was torn down is dropped.
    let gone = false;
    const lvl = shownLevel;
    const startedAt = performance.now();
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
    } catch {
      onFailRef.current?.();
      return;
    }
    renderer.setPixelRatio(Math.min(2, window.devicePixelRatio));
    renderer.shadowMap.enabled = true;
    const canvas = renderer.domElement;
    canvas.className = styles.webgl ?? '';
    canvas.setAttribute('role', 'img');
    const an = analysePlan(plan);
    const roomCount = an.rooms.filter((r) => r.polygon).length;
    const ariaBase =
      ariaLabel ??
      (mode === 'walk'
        ? 'Walkthrough view. Arrow keys walk, drag to look.'
        : mode === 'iso'
          ? '3D view of the plan. Drag to turn, scroll to zoom.'
          : view3dAria(roomCount));
    // AHS-P05.2: the canvas's name says what is selected, updated without a rebuild.
    const setAria = (words: string | null) =>
      canvas.setAttribute(
        'aria-label',
        !ariaLabel && mode !== 'walk' && mode !== 'iso'
          ? view3dAria(roomCount, words)
          : words
            ? `${ariaBase} ${words}.`
            : ariaBase,
      );
    setAria(null);
    canvas.tabIndex = 0;
    el.appendChild(canvas);
    // BF-100: the label layer (plain text, never HTML), above the canvas, hidden from screen
    // readers (the canvas's name and "Read my plan as a list" say the same).
    const layer = document.createElement('div');
    layer.className = styles.v3Labels ?? '';
    layer.setAttribute('aria-hidden', 'true');
    el.appendChild(layer);

    const scene = new THREE.Scene();
    const css = getComputedStyle(el);
    const bg = css.getPropertyValue('--tv-bg-sunken').trim();
    scene.background = new THREE.Color(bg || 'white');
    // Plan mm to scene metres; plan y becomes scene z.
    const k = 1 / 1000;
    const wallHex = planMaterial(plan.style.wall)?.hex ?? SCENE_COLOURS.wall;
    const floorHex = planMaterial(plan.style.floor)?.hex ?? SCENE_COLOURS.floor;
    const wallMat = new THREE.MeshStandardMaterial({ color: wallHex, roughness: 0.9 });
    const extMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(wallHex).multiplyScalar(0.92),
      roughness: 0.95,
    });
    const glassMat = new THREE.MeshStandardMaterial({
      color: SCENE_COLOURS.glass,
      transparent: true,
      opacity: 0.35,
      roughness: 0.1,
    });
    const floorMat = new THREE.MeshStandardMaterial({
      color: floorHex,
      roughness: 0.8,
      side: THREE.DoubleSide,
    });
    // BF-100: the selected room's floor, in the selection token colour.
    const selHex = css.getPropertyValue('--tv-border-selected').trim();
    const selMat = new THREE.MeshStandardMaterial({
      color: selHex ? new THREE.Color(selHex) : new THREE.Color(floorHex).multiplyScalar(0.6),
      roughness: 0.8,
      side: THREE.DoubleSide,
    });
    const disposables: { dispose: () => void }[] = [wallMat, extMat, glassMat, floorMat, selMat];

    const group = new THREE.Group();
    // DS-014: walls are the face polygons (joins resolved, openings cut) extruded upwards. The
    // shape is drawn in plan x and y, turned so plan y becomes scene z, and extruded downwards
    // from the top of the piece.
    const extrude = (poly: { x: number; y: number }[], z0: number, z1: number) => {
      const shape = new THREE.Shape(poly.map((p) => new THREE.Vector2(p.x * k, p.y * k)));
      const geo = new THREE.ExtrudeGeometry(shape, { depth: (z1 - z0) * k, bevelEnabled: false });
      disposables.push(geo);
      return geo;
    };
    const partitionMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(wallHex).multiplyScalar(0.97),
      roughness: 0.7,
    });
    disposables.push(partitionMat);
    const materialFor = (s: { kind: string; wall_kind: keyof typeof WALL_TYPES }) => {
      if (s.kind === 'glass') return glassMat;
      const m = WALL_TYPES[s.wall_kind].material;
      if (m === 'glass' && s.kind === 'wall') return glassMat;
      return m === 'exterior' ? extMat : m === 'partition' ? partitionMat : wallMat;
    };
    // BF-100: walls, columns, stairs and furniture hide the labels of rooms behind them.
    const solids: THREE.Object3D[] = [];
    const addSolid = (mesh: THREE.Mesh, z1: number, shadow: boolean) => {
      mesh.rotation.x = Math.PI / 2;
      mesh.position.y = z1 * k;
      mesh.castShadow = shadow;
      mesh.receiveShadow = true;
      group.add(mesh);
      solids.push(mesh);
    };
    for (const s of wallSolids(plan, an)) {
      const mat = materialFor(s);
      addSolid(new THREE.Mesh(extrude(s.polygon, s.z0, s.z1), mat), s.z1, mat !== glassMat);
    }
    // Columns: drawn to the clear height with the outer-wall material (drawn only, never sized).
    const H3 = plan.wall_height.value_mm;
    for (const c of levelView(plan).columns) {
      addSolid(new THREE.Mesh(extrude(columnPolygon(c), 0, H3), extMat), H3, true);
    }
    // DS-015: stairs going up from this floor, as simple tread and landing blocks.
    if (doc && lvl)
      for (const st of doc.stairs.filter((x) => x.from_level_id === lvl))
        for (const b of stairSolids(st, doc.levels))
          addSolid(new THREE.Mesh(extrude(b.polygon, b.z0, b.z1), extMat), b.z1, true);
    // BF-090: each piece as a box of its true width, depth and height, in a neutral colour, from
    // the same plan as the 2D view. Its label shows on hover (and on focus in the list below).
    const furnMeshes: THREE.Mesh[] = [];
    const meshById = new Map<string, THREE.Mesh>();
    // AHS-P05.2: loaded real models by piece, the part pick layer and the selection now.
    const modelById = new Map<string, THREE.Object3D>();
    const proxies: THREE.Mesh[] = [];
    const proxyByKey = new Map<string, THREE.Mesh>();
    const partKey = (id: string, part: string) => `${id}\u0000${part}`;
    let pickNow: View3DPick | null = pickRef.current;
    if (furnitureOn) {
      const furnMat = new THREE.MeshStandardMaterial({
        color: SCENE_COLOURS.furniture,
        roughness: 0.85,
      });
      disposables.push(furnMat);
      for (const b of furnitureBoxes(plan)) {
        const mesh = new THREE.Mesh(extrude([...b.polygon], b.z0, b.z1), furnMat);
        // BF-092: a verified product with no checked model says so ("No 3D model yet").
        mesh.userData.label = b.model_line ? `${b.label}. ${b.model_line}` : b.label;
        mesh.userData.solid = { id: `furniture:${b.id}`, kind: 'furniture', label: b.label };
        // AHS-P05.2: the pick layer's tag.
        mesh.userData.tatva = { kind: 'furniture', id: b.id } satisfies PickTag;
        addSolid(mesh, b.z1, true);
        furnMeshes.push(mesh);
        meshById.set(b.id, mesh);
      }
      // W2.09: the box stays until the real model has loaded, then the model takes its place (the
      // hidden box still answers hover and taps). A failure, a refusal or the room budget keeps
      // the box and says why. Models past the budget per room stay boxes (fewer on a slow device).
      const notes = new Map<string, string>();
      const pieces = plan.furniture.filter((f) => meshById.has(f.id));
      const budget = withinBudget(
        pieces.map((f) => ({
          id: f.id,
          variant: f.item.kind === 'catalogue' ? (f.item.variant_ref ?? null) : null,
          room: roomAt(an, { x: f.x_mm, y: f.y_mm })?.room.id ?? null,
        })),
        variantModels.models,
        lowEnd.current ? MODELS_PER_ROOM_LOW_END : MODELS_PER_ROOM,
      );
      const say = (mesh: THREE.Mesh, label: string, words: string, id: string) => {
        mesh.userData.label = `${label}. ${words}`;
        notes.set(id, words);
      };
      for (const f of pieces) {
        const mesh = meshById.get(f.id)!;
        const variant = f.item.kind === 'catalogue' ? f.item.variant_ref : null;
        if (!variant) continue;
        const refused = variantModels.refused.get(variant);
        if (refused) say(mesh, f.item.label, refused, f.id);
        if (budget.over.has(f.id)) say(mesh, f.item.label, MODEL_COPY.budget, f.id);
        const m = variantModels.models.get(variant);
        if (!m || !budget.shown.has(f.id)) continue;
        loadModel(m).then(
          (template) => {
            if (gone) return;
            const g = placeModel(template, f);
            if (!g) {
              say(mesh, f.item.label, MODEL_COPY.failed, f.id);
            } else {
              g.userData.modelOf = f.id;
              group.add(g);
              mesh.visible = false;
              // AHS-P05.2: a piece hidden in this view stays hidden once its model arrives.
              modelById.set(f.id, g);
              g.visible = !(pickNow?.hidden.has(f.id) ?? false);
              say(mesh, f.item.label, MODEL_COPY.real, f.id);
            }
            setPieceNotes(new Map(notes));
          },
          (err: unknown) => {
            if (gone) return;
            say(mesh, f.item.label, failWords(err), f.id);
            setPieceNotes(new Map(notes));
          },
        );
      }
      queueMicrotask(() => {
        if (!gone) setPieceNotes(new Map(notes));
      });
    }
    // AHS-P05.2 (doc 23 section 2): each part of a modelled piece as an unseen pick box, placed
    // from the plan's own part spec (never from a mesh). Kept out of `group`, so the view
    // agreement check and the label occlusion see only what 2D places.
    const pickGroup = new THREE.Group();
    if (furnitureOn) {
      const proxyMat = new THREE.MeshBasicMaterial();
      disposables.push(proxyMat);
      for (const f of plan.furniture) {
        if (!f.part_spec || !meshById.has(f.id)) continue;
        for (const b of partPlanBoxes(f)) {
          const m = new THREE.Mesh(extrude([...b.polygon], b.z0, b.z1), proxyMat);
          m.rotation.x = Math.PI / 2;
          m.position.y = b.z1 * k;
          m.visible = false;
          m.userData.tatva = { kind: 'part', id: f.id, part_id: b.part_id } satisfies PickTag;
          pickGroup.add(m);
          proxies.push(m);
          proxyByKey.set(partKey(f.id, b.part_id), m);
        }
      }
    }
    scene.add(pickGroup);
    // BF-100: each floor is tagged with its room id, for a tap to select it.
    // DS-033 task 14 (BF-092, D-DS-313): a room with its own floor finish shows that swatch colour;
    // walls keep the plan's one wall colour (a wall between two rooms has no single owner).
    const floorMeshes = new Map<string, THREE.Mesh>();
    const roomFloorMat = new Map<string, THREE.MeshStandardMaterial>();
    const floorMatFor = (roomId: string) => {
      const hex = roomFinishHex(plan, roomId, 'floor', floorHex);
      if (hex === floorHex) return floorMat;
      let m = roomFloorMat.get(hex);
      if (!m) {
        m = new THREE.MeshStandardMaterial({ color: hex, roughness: 0.8, side: THREE.DoubleSide });
        roomFloorMat.set(hex, m);
        disposables.push(m);
      }
      return m;
    };
    for (const r of an.rooms) {
      if (!r.polygon) continue;
      const shape = new THREE.Shape(r.polygon.map((p) => new THREE.Vector2(p.x * k, p.y * k)));
      const geo = new THREE.ShapeGeometry(shape);
      disposables.push(geo);
      const mesh = new THREE.Mesh(geo, floorMatFor(r.room.id));
      mesh.userData.floorMat = mesh.material;
      mesh.rotation.x = Math.PI / 2;
      mesh.position.y = 0.001;
      mesh.receiveShadow = true;
      mesh.userData.roomId = r.room.id;
      mesh.userData.solid = { id: `floor:${r.room.id}`, kind: 'floor', label: r.room.name };
      floorMeshes.set(r.room.id, mesh);
      group.add(mesh);
    }
    scene.add(group);

    // G-22: open door leaves (hinged doors) and ceilings, in their own group so the view-agreement
    // check above measures only what 2D places. Ceilings start hidden in orbit and isometric (they
    // would hide the rooms) and shown in walk; the toolbar switch changes that.
    const extrasGroup = new THREE.Group();
    const ceilingGroup = new THREE.Group();
    if (extras.ceilings) {
      const leafMat = new THREE.MeshStandardMaterial({
        color: SCENE_COLOURS.furniture,
        roughness: 0.7,
      });
      const ceilMat = new THREE.MeshStandardMaterial({
        color: wallHex,
        roughness: 0.9,
        side: THREE.DoubleSide,
      });
      disposables.push(leafMat, ceilMat);
      for (const l of doorLeafSlabs(an))
        extrasGroup.add(new THREE.Mesh(extrude(l.polygon, l.z0, l.z1), leafMat));
      for (const c of ceilingSlabs(plan, an)) {
        const m = new THREE.Mesh(extrude(c.polygon, c.z0, c.z1), ceilMat);
        m.receiveShadow = true;
        ceilingGroup.add(m);
      }
      ceilingGroup.visible = ceilingsRef.current ?? mode === 'walk';
      extrasGroup.add(ceilingGroup);
    }
    scene.add(extrasGroup);

    // EC-013 (D-EC-1303): measure what was built and compare it with what the 2D plan places.
    group.updateMatrixWorld(true);
    const measured: SolidBox[] = [];
    const box3 = new THREE.Box3();
    for (const o of group.children) {
      const tag = o.userData.solid as Pick<SolidBox, 'id' | 'kind' | 'label'> | undefined;
      if (!tag) continue;
      box3.setFromObject(o);
      measured.push({
        ...tag,
        min_x: box3.min.x / k,
        max_x: box3.max.x / k,
        min_y: box3.min.z / k,
        max_y: box3.max.z / k,
        z0: box3.min.y / k,
        z1: box3.max.y / k,
      });
    }
    setMismatches(compareSolids(expectedSolids(plan, { furniture: furnitureOn }), measured));

    // EC-013 (D-EC-1301): the other floors, stacked at their own heights, for looking only (no
    // selection, labels or walking). Built from each floor's own plan, as the editor's floor is.
    if (stacked && doc) {
      const here = doc.levels.find((l) => l.id === lvl)?.elevation.value_mm ?? 0;
      const others = new THREE.Group();
      for (const L of doc.levels) {
        if (L.id === lvl) continue;
        const lp = focusLevel(doc, L.id);
        const sub = new THREE.Group();
        sub.position.y = (L.elevation.value_mm - here) * k;
        const put = (mesh: THREE.Mesh, z1: number) => {
          mesh.rotation.x = Math.PI / 2;
          mesh.position.y = z1 * k;
          mesh.castShadow = true;
          mesh.receiveShadow = true;
          sub.add(mesh);
        };
        const lan = analysePlan(lp);
        for (const s of wallSolids(lp, lan))
          put(new THREE.Mesh(extrude(s.polygon, s.z0, s.z1), materialFor(s)), s.z1);
        for (const r of lan.rooms) {
          if (!r.polygon) continue;
          const geo = new THREE.ShapeGeometry(
            new THREE.Shape(r.polygon.map((p) => new THREE.Vector2(p.x * k, p.y * k))),
          );
          disposables.push(geo);
          const mesh = new THREE.Mesh(geo, floorMat);
          put(mesh, 1);
        }
        if (furnitureOn) {
          const furnMat = new THREE.MeshStandardMaterial({ color: SCENE_COLOURS.furniture });
          disposables.push(furnMat);
          for (const b of furnitureBoxes(lp))
            put(new THREE.Mesh(extrude([...b.polygon], b.z0, b.z1), furnMat), b.z1);
        }
        others.add(sub);
      }
      scene.add(others);
    }

    const xs = plan.nodes.map((n) => n.x_mm * k);
    const zs = plan.nodes.map((n) => n.y_mm * k);
    const cx = xs.length ? (Math.min(...xs) + Math.max(...xs)) / 2 : 5;
    const cz = zs.length ? (Math.min(...zs) + Math.max(...zs)) / 2 : 5;
    const span = xs.length
      ? Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...zs) - Math.min(...zs), 4)
      : 10;
    const ground = new THREE.Mesh(
      new THREE.PlaneGeometry(span * 4, span * 4),
      new THREE.MeshStandardMaterial({ color: SCENE_COLOURS.ground, roughness: 1 }),
    );
    disposables.push(ground.geometry, ground.material);
    ground.rotation.x = -Math.PI / 2;
    ground.position.set(cx, -0.002, cz);
    ground.receiveShadow = true;
    scene.add(ground);

    // EC-013 (D-EC-1302): the two lights take the chosen mood (Daylight is the scene before 013).
    const mood = lightingPreset(lightingRef.current);
    const hemi = new THREE.HemisphereLight(mood.sky, mood.ground, mood.sky_intensity);
    scene.add(hemi);
    const sun = new THREE.DirectionalLight(mood.sun, mood.sun_intensity);
    const light = (id: LightingId) => {
      const m = lightingPreset(id);
      hemi.color.set(m.sky);
      hemi.groundColor.set(m.ground);
      hemi.intensity = m.sky_intensity;
      sun.color.set(m.sun);
      sun.intensity = m.sun_intensity;
    };
    sun.position.set(cx + span, span * 1.5, cz - span * 0.6);
    sun.target.position.set(cx, 0, cz);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    const sc = sun.shadow.camera;
    sc.left = -span;
    sc.right = span;
    sc.top = span;
    sc.bottom = -span;
    scene.add(sun, sun.target);

    const H = plan.wall_height.value_mm * k;
    let camera: THREE.PerspectiveCamera | THREE.OrthographicCamera;
    // BF-100: the camera's behaviour follows the preset (a room preset walks inside the orbit
    // view); with no preset it is the mode's own, as before.
    let kind: Kind = mode;
    let yaw = mode === 'walk' ? 0 : Math.PI / 4;
    let pitch = mode === 'iso' ? Math.atan(1 / Math.SQRT2) : mode === 'walk' ? 0 : 0.75;
    let dist = span * 1.5;
    const target = new THREE.Vector3(cx, H * 0.3, cz);
    // Walk starts at the main door when there is one, else the middle.
    const entrance = an.openings.find(
      (o) => o.opening.kind === 'door' && o.opening.width_mm >= 1_000 && o.centre,
    );
    const eye = new THREE.Vector3(
      entrance?.centre ? entrance.centre.x * k : cx,
      1.6,
      entrance?.centre ? entrance.centre.y * k + 0.8 : cz,
    );
    // BF-101 (D-BF-1010 to D-BF-1012): what stops the walker on this floor, built once per plan and
    // floor. Scene metres and plan millimetres meet only in `planOf` and `setEyeAt`.
    const obstacles = walkObstacles(plan, an, doc && lvl ? { doc, levelId: lvl } : {});
    const doorMm = entrance?.centre ?? null;
    const planOf = (v: THREE.Vector3) => ({ x: v.x / k, y: v.z / k });
    const setEyeAt = (p: { x: number; y: number }) => {
      eye.x = p.x * k;
      eye.z = p.y * k;
    };
    // A walk that would start inside a wall or column starts at the nearest free point instead,
    // reached from the main door inwards.
    const settleEye = () => {
      if (kind === 'walk') setEyeAt(freeWalkStart(obstacles, planOf(eye), doorMm));
    };
    let pending: { s: StairSwitch; since: number } | null = null;
    const checkStair = (p: { x: number; y: number }) => {
      if (!doc || !lvl) return;
      const s = stairAt(doc, lvl, p);
      if (!s) {
        stairArmed.current = true;
        pending = null;
        return;
      }
      if (!stairArmed.current) return;
      if (!pending || pending.s.stair_id !== s.stair_id) pending = { s, since: performance.now() };
    };
    // Every walk move (keys, buttons, pinch) goes through the same collision.
    const walkBy = (v: THREE.Vector3) => {
      const p = resolveWalkStep(obstacles, planOf(eye), planOf(eye.clone().add(v)));
      setEyeAt(p);
      checkStair(p);
    };
    const switchFloor = (s: StairSwitch) => {
      pending = null;
      stairArmed.current = false;
      yaw = Math.atan2(s.facing.x, s.facing.y);
      setEyeAt(s.at);
      place();
      setWalkFloor(
        s.to_level_id === levelId || !levelId ? null : { from: levelId, to: s.to_level_id },
      );
      const name = doc?.levels.find((l) => l.id === s.to_level_id)?.name ?? 'the next floor';
      setSaid(VIEW3D_COPY['view3d.floor_now'].replace('{floor}', name));
    };
    const defaults = {
      kind,
      yaw,
      pitch,
      dist,
      target: target.clone(),
      eye: eye.clone(),
    };
    if (mode === 'iso') {
      camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 500);
    } else {
      camera = new THREE.PerspectiveCamera(mode === 'walk' ? 70 : 45, 1, 0.05, 500);
    }
    const setFov = () => {
      if (camera instanceof THREE.PerspectiveCamera) {
        camera.fov = kind === 'walk' ? 70 : 45;
        camera.updateProjectionMatrix();
      }
    };

    let labelsDirty = true;
    const place = () => {
      labelsDirty = true;
      camState.current = {
        mode,
        kind,
        yaw,
        pitch,
        dist,
        target: [target.x, target.y, target.z],
        eye: [eye.x, eye.y, eye.z],
      };
      if (kind === 'walk') {
        camera.position.copy(eye);
        const dir = new THREE.Vector3(
          Math.sin(yaw) * Math.cos(pitch),
          Math.sin(pitch),
          Math.cos(yaw) * Math.cos(pitch),
        );
        camera.lookAt(eye.clone().add(dir));
        return;
      }
      camera.position.set(
        target.x + dist * Math.cos(pitch) * Math.sin(yaw),
        target.y + dist * Math.sin(pitch),
        target.z + dist * Math.cos(pitch) * Math.cos(yaw),
      );
      camera.lookAt(target);
      if (camera instanceof THREE.OrthographicCamera) {
        const aspect = el.clientWidth / Math.max(1, el.clientHeight);
        const half = (dist / 1.5) * 0.75;
        camera.left = -half * aspect;
        camera.right = half * aspect;
        camera.top = half;
        camera.bottom = -half;
        camera.updateProjectionMatrix();
      }
    };

    // BF-102: a turn, tilt or zoom by the person is shared with a linked view. A step while
    // walking is not (D-BF-1021): each walker stands where they walked; only the look is shared.
    const moved = (walkStep = false) => {
      place();
      if (kind === 'walk' && walkStep) return;
      onCameraRef.current?.(kind === 'walk' ? { yaw, pitch } : { yaw, pitch, zoom: dist / span });
    };
    const follow = (c: LinkedCamera) => {
      glide = null;
      yaw = c.yaw;
      if (kind === 'walk') pitch = Math.max(-1.2, Math.min(1.2, c.pitch));
      else {
        pitch = Math.max(0.1, Math.min(1.5, c.pitch));
        if (c.zoom !== undefined) dist = Math.max(2, Math.min(span * 6, c.zoom * span));
      }
      place();
    };

    // BF-100: a preset's camera, in one step or a short glide (never under reduced motion).
    const reduced = prefersReducedMotion();
    let glide: {
      from: { yaw: number; pitch: number; dist: number; target: THREE.Vector3; eye: THREE.Vector3 };
      to: { yaw: number; pitch: number; dist: number; target: THREE.Vector3; eye: THREE.Vector3 };
      start: number;
    } | null = null;
    const fitDist = (c: PresetCamera) => {
      const d = c.distance ?? dist;
      if (!c.fit) return d;
      const aspect = el.clientWidth / Math.max(1, el.clientHeight);
      return aspect < 1 ? d / Math.max(0.4, aspect) : d;
    };
    const apply = (c: PresetCamera, animate: boolean) => {
      if (mode === 'iso') return;
      const to = {
        yaw: c.yaw,
        pitch: c.pitch,
        dist: fitDist(c),
        target: new THREE.Vector3(c.target.x, c.target.y, c.target.z),
        eye: c.eye ? new THREE.Vector3(c.eye.x, c.eye.y, c.eye.z) : eye.clone(),
      };
      if (animate && !reduced && c.kind === kind) {
        // The shorter way round.
        let dy = to.yaw - yaw;
        dy = Math.atan2(Math.sin(dy), Math.cos(dy));
        to.yaw = yaw + dy;
        glide = {
          from: { yaw, pitch, dist, target: target.clone(), eye: eye.clone() },
          to,
          start: performance.now(),
        };
        return;
      }
      glide = null;
      kind = c.kind;
      setFov();
      yaw = to.yaw;
      pitch = to.pitch;
      dist = to.dist;
      target.copy(to.target);
      eye.copy(to.eye);
      settleEye();
      place();
    };
    const restore = (s: CamState) => {
      kind = s.kind;
      setFov();
      yaw = s.yaw;
      pitch = s.pitch;
      dist = s.dist;
      target.set(...s.target);
      eye.set(...s.eye);
    };
    const reset = () => {
      glide = null;
      const p = presetRef.current;
      if (p) {
        apply(p.camera, false);
        moved();
        return;
      }
      kind = defaults.kind;
      setFov();
      yaw = defaults.yaw;
      pitch = defaults.pitch;
      dist = defaults.dist;
      target.copy(defaults.target);
      eye.copy(defaults.eye);
      settleEye();
      moved();
    };
    const zoomBy = (factor: number) => {
      glide = null;
      if (kind === 'walk') {
        const fwd = new THREE.Vector3(Math.sin(yaw), 0, Math.cos(yaw));
        walkBy(fwd.multiplyScalar(factor < 1 ? WALK_STEP_M : -WALK_STEP_M));
      } else {
        dist = Math.max(2, Math.min(span * 6, dist * factor));
      }
      moved(kind === 'walk');
    };
    const turnBy = (dir: 1 | -1) => {
      glide = null;
      yaw += dir * (kind === 'iso' ? Math.PI / 2 : WALK_TURN_RAD);
      moved();
    };

    // Restore the person's camera after a rebuild, else the preset's, else the mode's own.
    const saved = camState.current;
    const resize = () => {
      const w = el.clientWidth;
      const h = el.clientHeight;
      renderer.setSize(w, h, false);
      canvas.width = w * renderer.getPixelRatio();
      canvas.height = h * renderer.getPixelRatio();
      if (camera instanceof THREE.PerspectiveCamera) {
        camera.aspect = w / Math.max(1, h);
        camera.updateProjectionMatrix();
      }
      place();
    };
    if (saved && saved.mode === mode) {
      restore(saved);
      settleEye();
    } else if (presetRef.current && mode !== 'iso') {
      apply(presetRef.current.camera, false);
      appliedKey.current = presetRef.current.key;
    } else settleEye();
    setFov();
    // BF-102: a linked camera (the other option's, or the one kept by the phone's toggle).
    if (!(saved && saved.mode === mode) && cameraRef.current) follow(cameraRef.current);
    const ro = new ResizeObserver(resize);
    ro.observe(el);
    resize();

    // BF-100: the selection highlight and the label layer.
    let selected = new Set(selectionRef.current);
    const select = (ids: readonly string[]) => {
      selected = new Set(ids);
      for (const [id, m] of floorMeshes)
        m.material = selected.has(id) ? selMat : (m.userData.floorMat as THREE.Material);
      labelsDirty = true;
    };
    select(selectionRef.current);

    // AHS-P05.2: selection and hover outlines, an edge overlay drawn over the scene in the
    // selection token's colour (`--tv-border-selected`, read above); hover is the same colour,
    // fainter. Selected rows in the scene list also say "Selected" (not colour alone).
    const outlineGroup = new THREE.Group();
    scene.add(outlineGroup);
    const lineColour = selHex
      ? new THREE.Color(selHex)
      : new THREE.Color(floorHex).multiplyScalar(0.6);
    const lineSel = new THREE.LineBasicMaterial({
      color: lineColour,
      depthTest: false,
      transparent: true,
    });
    const lineHover = new THREE.LineBasicMaterial({
      color: lineColour,
      depthTest: false,
      transparent: true,
      opacity: 0.5,
    });
    disposables.push(lineSel, lineHover);
    const edges = new Map<THREE.Mesh, THREE.EdgesGeometry>();
    const outlineOf = (mesh: THREE.Mesh, mat: THREE.Material) => {
      let g = edges.get(mesh);
      if (!g) {
        g = new THREE.EdgesGeometry(mesh.geometry);
        edges.set(mesh, g);
        disposables.push(g);
      }
      const line = new THREE.LineSegments(g, mat);
      line.position.copy(mesh.position);
      line.rotation.copy(mesh.rotation);
      line.renderOrder = 10;
      return line;
    };
    const meshOfTag = (t: PickTag) =>
      t.kind === 'part' ? proxyByKey.get(partKey(t.id, t.part_id ?? '')) : meshById.get(t.id);
    const sameTag = (a: PickTag, b: { kind: string; id: string; part_id?: string }) =>
      a.kind === b.kind && a.id === b.id && (a.part_id ?? null) === (b.part_id ?? null);
    let hoverTag: PickTag | null = null;
    const drawOutlines = () => {
      outlineGroup.clear();
      const items = pickNow?.selection.items ?? [];
      const hidden = pickNow?.hidden;
      for (const it of items) {
        if ((it.kind !== 'furniture' && it.kind !== 'part') || hidden?.has(it.id)) continue;
        const m = meshOfTag(it as PickTag);
        if (m) outlineGroup.add(outlineOf(m, lineSel));
      }
      if (hoverTag && !hidden?.has(hoverTag.id) && !items.some((x) => sameTag(hoverTag!, x))) {
        const m = meshOfTag(hoverTag);
        if (m) outlineGroup.add(outlineOf(m, lineHover));
      }
    };
    // AHS-P05.3 (doc 23 sections 4.1 and 4.3): the move, turn and size handles, on one selected
    // piece only, for a person who may edit, never while walking, on a floor reached by the stairs,
    // with every floor stacked, or on a hidden or locked piece. Colours from existing tokens.
    const tok = (name: string, fallback: string) => css.getPropertyValue(name).trim() || fallback;
    const gizmo = furnitureOn
      ? new PieceGizmo(camera, scene, {
          x: tok('--tv-color-brand', wallHex),
          y: tok('--tv-color-olive', wallHex),
          ring: tok('--tv-color-brand', wallHex),
          active: selHex || wallHex,
        })
      : null;
    let gizmoPiece: PlanFurniture | null = null;
    let faces: SnapFace[] = [];
    let altHeld = false;
    const pieceOfSelection = (): PlanFurniture | null => {
      const items = pickNow?.selection.items ?? [];
      const only = items.length === 1 ? items[0]! : null;
      if (!only || (only.kind !== 'furniture' && only.kind !== 'part')) return null;
      return plan.furniture.find((f) => f.id === only.id) ?? null;
    };
    const syncGizmo = () => {
      if (!gizmo || gizmo.dragging) return;
      const f = pieceOfSelection();
      const mode = gizmoModeRef.current;
      const off =
        !editRef.current ||
        !f ||
        mode === 'select' ||
        kind === 'walk' ||
        stacked ||
        lvl !== levelId ||
        !!pickNow?.hidden.has(f.id) ||
        f.locked ||
        (mode === 'size' && sizeRefusal(f) !== null);
      gizmoPiece = off ? null : f;
      gizmo.attach(
        off || !f
          ? null
          : {
              x: f.x_mm * k,
              y: meshById.get(f.id)?.position.y ?? 0,
              z: f.y_mm * k,
              objects: () =>
                [
                  meshById.get(f.id),
                  modelById.get(f.id),
                  ...proxies.filter((m) => (m.userData.tatva as PickTag).id === f.id),
                  outlineGroup,
                ].filter((o): o is THREE.Object3D => !!o),
            },
        mode,
      );
    };
    /**
     * Sends commands only when they apply: a dry run on this plan first (the same package `run`
     * uses), so a refused change snaps back here with its reason in words and nothing is sent, and
     * a change that changes nothing sends nothing. One release is one array: one undo step.
     */
    const commit = (cmds: PlanCommand[], f: PlanFurniture): boolean => {
      const e = editRef.current;
      if (!e || !cmds.length) return false;
      try {
        if (applyPlanCommands(plan, cmds) === plan) return false;
      } catch (err) {
        setEditSaid(err instanceof Error ? err.message : EDIT3D_COPY.refused);
        return false;
      }
      setEditSaid(editWords(f.item.label, cmds));
      e.onCommands(cmds);
      return true;
    };
    if (gizmo) {
      gizmo.onStart = () => {
        hoverTag = null;
        hoverAt = null;
        drawOutlines();
        faces = gizmoPiece ? snapFaces(plan, gizmoPiece.id) : [];
        setEditSaid(null);
      };
      const step = () => SNAP_STEP_MM[editRef.current?.mode === 'simple' ? 'simple' : 'advanced'];
      gizmo.onChange = () => {
        const f = gizmoPiece;
        if (!f) return;
        const d = gizmo.delta();
        const start = new THREE.Vector3().setFromMatrixPosition(gizmo.startMatrix());
        if (gizmo.active === 'move') {
          const raw = sceneToPlan(d.sx, d.sz);
          const ax = gizmo.axis;
          const s = snapMove({
            rect: pieceRect(f),
            dx: raw.dx,
            dy: raw.dy,
            faces,
            step: step(),
            snap: !altHeld,
            axis: ax === 'x' || ax === 'y' ? ax : null,
          });
          gizmo.pivot.position.set(start.x + s.dx * k, start.y, start.z + s.dy * k);
        } else if (gizmo.active === 'size') {
          const size = sizeOfScale(f, d.scaleX, d.scaleZ, step(), !altHeld);
          const sc = scaleOfSize(f, size);
          gizmo.pivot.scale.set(sc.sx, 1, sc.sz);
        }
      };
      gizmo.onRelease = () => {
        const f = gizmoPiece;
        if (!f) return gizmo.restore();
        const d = gizmo.delta();
        let cmd: PlanCommand | null = null;
        if (gizmo.active === 'move') {
          const m = sceneToPlan(d.sx, d.sz);
          cmd = moveCommand(f.id, m.dx, m.dy);
        } else if (gizmo.active === 'turn') {
          cmd = turnCommand(f, quarterTurnsOfYaw(d.yaw));
        } else if (gizmo.active === 'size') {
          cmd = sizeCommand(f, sizeOfScale(f, d.scaleX, d.scaleZ, step(), !altHeld));
        }
        if (cmd && commit([cmd], f)) gizmo.keep();
        else gizmo.restore();
      };
    }
    const applyPick = (p: View3DPick | null) => {
      pickNow = p;
      if (!p) return;
      select(p.selection.items.filter((x) => x.kind === 'room').map((x) => x.id));
      for (const [id, m] of meshById) m.visible = !p.hidden.has(id) && !modelById.has(id);
      for (const [id, g] of modelById) g.visible = !p.hidden.has(id);
      drawOutlines();
      setAria(p.words);
      syncGizmo();
    };
    applyPick(pickNow);
    /** The piece (or, on a piece already selected alone, the part) under a ray's hits. */
    const tagOfHits = (hits: THREE.Intersection[]): PickTag | null => {
      const hidden = pickNow?.hidden;
      const visible = hits.filter((h) => {
        const t = h.object.userData.tatva as PickTag | undefined;
        return !(t && hidden?.has(t.id));
      });
      const t = visible[0]?.object.userData.tatva as PickTag | undefined;
      if (!t) return null;
      const items = pickNow?.selection.items ?? [];
      const only = items.length === 1 ? items[0]! : null;
      const drill =
        !!only && (only.kind === 'furniture' || only.kind === 'part') && only.id === t.id;
      if (drill) {
        const part = visible
          .map((h) => h.object.userData.tatva as PickTag | undefined)
          .find((x) => x?.kind === 'part' && x.id === t.id);
        if (part) return part;
      }
      return { kind: 'furniture', id: t.id };
    };
    let labelEls: { l: RoomLabel3D; el: HTMLDivElement; w: number; h: number }[] = [];
    const setLabels = (list: readonly RoomLabel3D[]) => {
      layer.replaceChildren();
      labelEls = list.map((l) => {
        const d = document.createElement('div');
        d.className = styles.v3Label ?? '';
        const name = document.createElement('span');
        name.textContent = l.name;
        const size = document.createElement('span');
        size.className = styles.v3LabelSize ?? '';
        size.textContent = l.size;
        d.append(name, size);
        layer.appendChild(d);
        return { l, el: d, w: 0, h: 0 };
      });
      labelsDirty = true;
    };
    setLabels(labelsRef.current);
    const v = new THREE.Vector3();
    const toScreen = (x: number, z: number) => {
      v.set(x, 0.05, z).project(camera);
      if (v.z < -1 || v.z > 1) return null;
      return {
        x: ((v.x + 1) / 2) * el.clientWidth,
        y: ((1 - v.y) / 2) * el.clientHeight,
      };
    };
    const occlusion = new THREE.Raycaster();
    const floorPoint = new THREE.Vector3();
    const hiddenBehind = (x: number, z: number) => {
      floorPoint.set(x, 0.05, z).sub(camera.position);
      const d = floorPoint.length();
      occlusion.set(camera.position, floorPoint.normalize());
      occlusion.far = Math.max(0, d - 0.05);
      return occlusion.intersectObjects(solids, false).length > 0;
    };
    const updateLabels = () => {
      labelsDirty = false;
      const order = [...labelEls].sort(
        (a, b) =>
          Number(selected.has(b.l.roomId)) - Number(selected.has(a.l.roomId)) ||
          b.l.area_mm2 - a.l.area_mm2,
      );
      const taken: { x0: number; y0: number; x1: number; y1: number }[] = [];
      for (const it of order) {
        const p = toScreen(it.l.x, it.l.z);
        if (!it.w) {
          it.w = it.el.offsetWidth;
          it.h = it.el.offsetHeight;
        }
        const box = p && {
          x0: p.x - it.w / 2,
          y0: p.y - it.h / 2,
          x1: p.x + it.w / 2,
          y1: p.y + it.h / 2,
        };
        // Wholly on screen, not over a label already placed, and not behind a wall.
        const show =
          !!box &&
          box.x0 >= 0 &&
          box.y0 >= 0 &&
          box.x1 <= el.clientWidth &&
          box.y1 <= el.clientHeight &&
          !taken.some((t) => box.x0 < t.x1 && box.x1 > t.x0 && box.y0 < t.y1 && box.y1 > t.y0) &&
          !hiddenBehind(it.l.x, it.l.z);
        it.el.style.visibility = show ? 'visible' : 'hidden';
        it.el.dataset.selected = selected.has(it.l.roomId) ? 'true' : 'false';
        if (show && box) {
          taken.push(box);
          it.el.style.transform = `translate(${Math.round(box.x0)}px, ${Math.round(box.y0)}px)`;
        }
      }
    };

    // AHS-P05.5: the clearance zones (the engine's polygons, on the floor) and the measure line, in
    // their own group outside `group`, so taps, hover and the view-agreement check never meet them.
    // Colours are the status and selection tokens (no new colours).
    const overlayGroup = new THREE.Group();
    scene.add(overlayGroup);
    const tokenColour = (name: string) => {
      const hex = css.getPropertyValue(name).trim();
      return hex ? new THREE.Color(hex) : new THREE.Color(floorHex).multiplyScalar(0.6);
    };
    const shortColour = tokenColour('--tv-status-warning-text');
    const clearColour = tokenColour('--tv-status-success-text');
    const markColour = tokenColour('--tv-border-selected');
    let zoneParts: { dispose: () => void }[] = [];
    const zoneGroup = new THREE.Group();
    overlayGroup.add(zoneGroup);
    const drawZones = () => {
      zoneGroup.clear();
      for (const d of zoneParts) d.dispose();
      zoneParts = [];
      const c = overlayRef.current?.clearance;
      if (!c || !zonesOnRef.current || kind === 'walk' || stacked) return;
      for (const z of c.zones) {
        const colour = z.short ? shortColour : clearColour;
        const geo = new THREE.ShapeGeometry(
          new THREE.Shape(z.polygon.map((p) => new THREE.Vector2(p.x * k, p.y * k))),
        );
        const fill = new THREE.MeshBasicMaterial({
          color: colour,
          transparent: true,
          opacity: 0.25,
          depthWrite: false,
          side: THREE.DoubleSide,
        });
        const patch = new THREE.Mesh(geo, fill);
        patch.rotation.x = Math.PI / 2;
        patch.position.y = 0.012;
        patch.renderOrder = 2;
        const edge = new THREE.BufferGeometry().setFromPoints(
          z.polygon.map((p) => new THREE.Vector3(p.x * k, 0.014, p.y * k)),
        );
        const line = new THREE.LineBasicMaterial({ color: colour });
        zoneGroup.add(patch, new THREE.LineLoop(edge, line));
        zoneParts.push(geo, fill, edge, line);
      }
    };
    const markGeo = new THREE.SphereGeometry(0.03, 12, 8);
    const markMat = new THREE.MeshBasicMaterial({ color: markColour, depthTest: false });
    const measureLineMat = new THREE.LineBasicMaterial({ color: markColour, depthTest: false });
    disposables.push(markGeo, markMat, measureLineMat);
    const measureGroup = new THREE.Group();
    overlayGroup.add(measureGroup);
    let measureLine: THREE.BufferGeometry | null = null;
    const drawMeasure = () => {
      measureGroup.clear();
      measureLine?.dispose();
      measureLine = null;
      const pts = measurePts.current;
      for (const p of pts) {
        const m = new THREE.Mesh(markGeo, markMat);
        m.position.copy(p);
        m.renderOrder = 3;
        measureGroup.add(m);
      }
      if (pts.length === 2) {
        measureLine = new THREE.BufferGeometry().setFromPoints(pts);
        const l = new THREE.Line(measureLine, measureLineMat);
        l.renderOrder = 3;
        measureGroup.add(l);
      }
      overlayDirty = true;
    };
    /** The first hit whose object and every parent are shown (hidden boxes and ceilings skipped). */
    const shownHit = (hits: THREE.Intersection[]) =>
      hits.find((h) => {
        for (let o: THREE.Object3D | null = h.object; o; o = o.parent) if (!o.visible) return false;
        return true;
      });
    /** AHS-P05.5: a tap while measuring sets a point where it meets a surface. */
    const measureAt = (clientX: number, clientY: number) => {
      ray.setFromCamera(ndcOf(clientX, clientY), camera);
      const hit = shownHit(ray.intersectObjects([...group.children, ground], true));
      if (!hit) {
        setSaid(MEASURE3D_COPY.missed);
        return;
      }
      if (measurePts.current.length >= 2) measurePts.current = [];
      measurePts.current = [...measurePts.current, hit.point.clone()];
      drawMeasure();
      const [a, b] = measurePts.current;
      if (a && b) {
        const mm = measuredMm(a, b);
        setMeasured(mm);
        setSaid(measureWords(mm, overlayRef.current?.units ?? 'metric'));
      } else {
        setMeasured(null);
        setSaid(MEASURE3D_COPY.second);
      }
    };
    // Tags and the measure label: buttons and text on the view, placed after the camera moves.
    let overlayDirty = true;
    const at3 = new THREE.Vector3();
    const putAt = (node: HTMLElement, x: number, y: number, z: number, shown: boolean) => {
      at3.set(x, y, z).project(camera);
      const sx = ((at3.x + 1) / 2) * el.clientWidth;
      const sy = ((1 - at3.y) / 2) * el.clientHeight;
      const inView =
        shown &&
        at3.z >= -1 &&
        at3.z <= 1 &&
        sx >= 0 &&
        sy >= 0 &&
        sx <= el.clientWidth &&
        sy <= el.clientHeight;
      node.style.visibility = inView ? 'visible' : 'hidden';
      if (!inView) return;
      const w = node.offsetWidth;
      const h = node.offsetHeight;
      const left = Math.max(0, Math.min(el.clientWidth - w, sx - w / 2));
      // Never under the toolbar column (a tag there could not be pressed): below it instead.
      // Never under the toolbar column or the shell's presets (a tag there could not be pressed).
      const bar = el.querySelector<HTMLElement>('[data-testid="view3d-top"]');
      const barBottom = bar ? bar.offsetTop + bar.offsetHeight + 8 : 0;
      const hud = el.parentElement?.querySelector<HTMLElement>('[data-region="hud"]');
      const hudTop = hud
        ? hud.getBoundingClientRect().top - el.getBoundingClientRect().top - 8
        : el.clientHeight;
      const top = Math.max(barBottom, Math.min(hudTop - h, el.clientHeight - h, sy - h / 2));
      node.style.transform = `translate(${Math.round(left)}px, ${Math.round(top)}px)`;
    };
    const placeOverlay = () => {
      overlayDirty = false;
      const box = tagLayer.current;
      if (!box) return;
      const tags = overlayRef.current?.clearance?.tags ?? [];
      const onFloor = kind !== 'walk' && !stacked;
      for (const node of box.querySelectorAll<HTMLElement>('[data-tag]')) {
        const t = tags.find((x) => x.key === node.dataset.tag);
        putAt(node, (t?.at.x ?? 0) * k, 0.05, (t?.at.y ?? 0) * k, !!t && onFloor);
      }
      const label = box.querySelector<HTMLElement>('[data-measure-label]');
      const [a, b] = measurePts.current;
      if (label && a && b)
        putAt(label, (a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2, kind !== 'walk');
    };
    drawZones();
    drawMeasure();

    const ray = new THREE.Raycaster();
    const ndcOf = (clientX: number, clientY: number) => {
      const r = canvas.getBoundingClientRect();
      return new THREE.Vector2(
        ((clientX - r.left) / Math.max(1, r.width)) * 2 - 1,
        -((clientY - r.top) / Math.max(1, r.height)) * 2 + 1,
      );
    };
    // Pointers: one drags to turn (or look), two pinch to zoom; a tap selects a room.
    const pointers = new Map<number, { x: number; y: number }>();
    let dragging: { x: number; y: number; yaw: number; pitch: number } | null = null;
    let press: { id: number; x: number; y: number; moved: boolean } | null = null;
    let pinch: { spread: number; dist: number; last: number } | null = null;
    // AHS-P05.2: box select's start corner, and the pointer to hover at on the next frame.
    let boxStart: { x: number; y: number } | null = null;
    let hoverAt: { x: number; y: number } | null = null;
    let hoverMs = 0;
    const pts = () => [...pointers.values()];
    const down = (e: PointerEvent) => {
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      try {
        canvas.setPointerCapture(e.pointerId);
      } catch {
        // A pointer that is no longer active cannot be captured; the view still follows it.
      }
      canvas.focus();
      glide = null;
      // AHS-P05.3 (doc 23 section 4.1): a press on a handle gives the drag to the gizmo; the camera
      // does not turn and the press is not a tap.
      if (gizmo?.dragging) return;
      if (
        pointers.size === 1 &&
        !measuringRef.current &&
        gizmo?.down(ndcOf(e.clientX, e.clientY))
      ) {
        altHeld = e.altKey;
        dragging = null;
        press = null;
        return;
      }
      if (pointers.size === 2) {
        const [a, b] = pts() as [{ x: number; y: number }, { x: number; y: number }];
        const s = spread(a, b);
        pinch = { spread: s, dist, last: s };
        dragging = null;
        press = null;
        return;
      }
      if (pointers.size > 2) return;
      // AHS-P05.2: with box select on, one pointer draws the box instead of turning the view.
      if (boxModeRef.current && pickRef.current && !measuringRef.current) {
        boxStart = { x: e.clientX, y: e.clientY };
        dragging = null;
        press = null;
        return;
      }
      dragging = { x: e.clientX, y: e.clientY, yaw, pitch };
      press = { id: e.pointerId, x: e.clientX, y: e.clientY, moved: false };
    };
    const move = (e: PointerEvent) => {
      if (pointers.has(e.pointerId)) pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (gizmo?.dragging) {
        altHeld = e.altKey;
        gizmo.move(ndcOf(e.clientX, e.clientY));
        return;
      }
      if (!dragging && e.pointerType !== 'touch') gizmo?.hover(ndcOf(e.clientX, e.clientY));
      if (pinch && pointers.size === 2) {
        const [a, b] = pts() as [{ x: number; y: number }, { x: number; y: number }];
        const s = spread(a, b);
        if (kind === 'walk') {
          const fwd = new THREE.Vector3(Math.sin(yaw), 0, Math.cos(yaw));
          walkBy(fwd.multiplyScalar((s - pinch.last) * 0.01));
        } else {
          dist = Math.max(2, Math.min(span * 6, (pinch.dist * pinch.spread) / s));
        }
        pinch.last = s;
        moved(kind === 'walk');
        return;
      }
      if (press && Math.hypot(e.clientX - press.x, e.clientY - press.y) > TAP_SLOP_PX)
        press.moved = true;
      if (boxStart) {
        const r = canvas.getBoundingClientRect();
        setBoxRect({
          x: Math.min(boxStart.x, e.clientX) - r.left,
          y: Math.min(boxStart.y, e.clientY) - r.top,
          w: Math.abs(e.clientX - boxStart.x),
          h: Math.abs(e.clientY - boxStart.y),
        });
        return;
      }
      if (!dragging) {
        // AHS-P05.2 (doc 23 section 2): hover is one raycast per animation frame, in `tick`.
        if (furnMeshes.length) hoverAt = { x: e.clientX, y: e.clientY };
        return;
      }
      const dx = (e.clientX - dragging.x) / 200;
      const dy = (e.clientY - dragging.y) / 200;
      if (kind === 'iso') {
        yaw = dragging.yaw - Math.round(dx * 2) * (Math.PI / 2);
      } else if (kind === 'walk') {
        yaw = dragging.yaw - dx;
        pitch = Math.max(-1.2, Math.min(1.2, dragging.pitch - dy));
      } else {
        yaw = dragging.yaw - dx;
        pitch = Math.max(0.1, Math.min(1.5, dragging.pitch + dy));
      }
      moved();
    };
    /** AHS-P05.2: selects the pieces whose whole box is inside the dragged screen box. */
    const finishBox = (e: PointerEvent, start: { x: number; y: number }) => {
      const p = pickRef.current;
      setBoxRect(null);
      if (!p) return;
      const r = canvas.getBoundingClientRect();
      const x0 = Math.min(start.x, e.clientX) - r.left;
      const x1 = Math.max(start.x, e.clientX) - r.left;
      const y0 = Math.min(start.y, e.clientY) - r.top;
      const y1 = Math.max(start.y, e.clientY) - r.top;
      const add = e.shiftKey || e.ctrlKey || e.metaKey;
      if (x1 - x0 < TAP_SLOP_PX && y1 - y0 < TAP_SLOP_PX) return;
      const b3 = new THREE.Box3();
      const c = new THREE.Vector3();
      const items: SelectionItem[] = [];
      for (const [id, m] of meshById) {
        if (p.hidden.has(id)) continue;
        b3.setFromObject(m);
        let inside = true;
        for (let i = 0; i < 8 && inside; i++) {
          c.set(
            i & 1 ? b3.max.x : b3.min.x,
            i & 2 ? b3.max.y : b3.min.y,
            i & 4 ? b3.max.z : b3.min.z,
          ).project(camera);
          const sx = ((c.x + 1) / 2) * el.clientWidth;
          const sy = ((1 - c.y) / 2) * el.clientHeight;
          inside = c.z >= -1 && c.z <= 1 && sx >= x0 && sx <= x1 && sy >= y0 && sy <= y1;
        }
        if (inside) items.push({ kind: 'furniture', id });
      }
      if (items.length || !add) p.onSelect(items, add);
    };
    const up = (e: PointerEvent) => {
      pointers.delete(e.pointerId);
      if (pointers.size < 2) pinch = null;
      if (gizmo?.dragging) {
        altHeld = e.altKey;
        if (e.type === 'pointercancel') gizmo.cancel();
        else gizmo.up(ndcOf(e.clientX, e.clientY));
        press = null;
        dragging = null;
        return;
      }
      if (boxStart) {
        const start = boxStart;
        boxStart = null;
        finishBox(e, start);
        return;
      }
      // AHS-P05.5: while measuring, a tap sets a point (it selects nothing).
      if (measuringRef.current && press && press.id === e.pointerId && !press.moved) {
        measureAt(e.clientX, e.clientY);
        press = null;
        dragging = null;
        return;
      }
      // AHS-P05.2: with the 3D editor on, a tap (pointer up only) picks from the shared selection.
      const p = pickRef.current;
      if (p && press && press.id === e.pointerId && !press.moved) {
        ray.setFromCamera(ndcOf(e.clientX, e.clientY), camera);
        const hits = ray.intersectObjects([...group.children, ...proxies, ground], false);
        const add = e.shiftKey || e.ctrlKey || e.metaKey;
        const tag = tagOfHits(hits);
        const first = hits.find((h) => {
          const t = h.object.userData.tatva as PickTag | undefined;
          return !(t && p.hidden.has(t.id));
        });
        const roomId = first?.object.userData.roomId as string | undefined;
        if (tag) p.onSelect([tag], add);
        else if (roomId) p.onSelect([{ kind: 'room', id: roomId }], add);
        else if ((!first || first.object === ground) && !add) p.onSelect([], false);
      } else if (press && press.id === e.pointerId && !press.moved && onSelectRef.current) {
        ray.setFromCamera(ndcOf(e.clientX, e.clientY), camera);
        const hit = ray.intersectObjects([...group.children, ground], false)[0];
        const roomId = hit?.object.userData.roomId as string | undefined;
        if (roomId) onSelectRef.current(roomId);
        else if (hit?.object === ground) onSelectRef.current(null);
      }
      press = null;
      dragging = null;
    };
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      if (kind === 'walk') return;
      glide = null;
      dist = Math.max(2, Math.min(span * 6, dist * Math.exp(Math.sign(e.deltaY) * 0.1)));
      moved();
    };
    const leave = () => {
      hoverAt = null;
      if (hoverTag) {
        hoverTag = null;
        drawOutlines();
      }
    };
    /**
     * AHS-P05.3 (doc 23 section 4.4, 3D scope): G moves (then X or Y, a number in millimetres and
     * Enter), E turns (a number of degrees in quarter turns and Enter), [ and ] turn a quarter, and
     * Escape cancels the action in progress, then clears the selection. R and S stay unbound here
     * (they are Room box and Stair in 2D; the founder has not recorded a 3D meaning). True when the
     * key was used.
     */
    const editKey = (e: KeyboardEvent): boolean => {
      const ed = editRef.current;
      if (!gizmo || !ed || kind === 'walk' || e.metaKey || e.ctrlKey) return false;
      const t = typingRef.current;
      if (e.key === 'Escape') {
        if (gizmo.dragging) {
          gizmo.cancel();
          return true;
        }
        if (t) {
          setTyping(null);
          return true;
        }
        if (pickNow?.selection.items.length) {
          pickNow.onSelect([], false);
          return true;
        }
        return false;
      }
      const f = pieceOfSelection();
      if (t) {
        if (e.key === 'Enter') {
          setTyping(null);
          const n = typedValue(t.text);
          if (f && n !== null) {
            const r = t.kind === 'move' ? { cmd: typedMove(f.id, t.axis, n) } : typedTurn(f, n);
            if ('refused' in r) setEditSaid(r.refused);
            else if (r.cmd) commit([r.cmd], f);
          }
          return true;
        }
        if (
          t.kind === 'move' &&
          (e.key === 'x' || e.key === 'X' || e.key === 'y' || e.key === 'Y')
        ) {
          setTyping({ ...t, axis: e.key.toLowerCase() as 'x' | 'y' });
          return true;
        }
        const next = typedNext(t.text, e.key);
        if (next !== null) {
          setTyping({ ...t, text: next });
          return true;
        }
      }
      if (ed.keys === false || e.altKey) return false;
      const k1 = e.key.toLowerCase();
      if ((k1 === 'g' || k1 === 'e' || k1 === '[' || k1 === ']') && f) {
        const refusal = f.locked ? EDIT3D_COPY.locked(f.item.label) : null;
        if (refusal) {
          setEditSaid(refusal);
          return true;
        }
        if (k1 === '[' || k1 === ']') {
          const c = turnCommand(f, k1 === ']' ? 1 : -1);
          if (c) commit([c], f);
          return true;
        }
        const mode = k1 === 'g' ? 'move' : 'turn';
        setGizmoMode(mode);
        setTyping({ kind: mode, axis: 'x', text: '' });
        setEditSaid(null);
        return true;
      }
      return false;
    };
    const keys = new Set<string>();
    // DS-030: with "reduce motion" on, each key press jumps one step or a turn of 15 degrees
    // instead of gliding while the key is held. The camera never eases or turns by itself.
    /**
     * AHS-P05.5: M (the 2D measure key, here in the 3D scope) turns measuring on or off; while
     * measuring, Escape cancels the points, and pressed again turns measuring off, before it would
     * clear the selection. True when the key was used.
     */
    const measureKey = (e: KeyboardEvent): boolean => {
      if (!overlayRef.current || kind === 'walk' || e.metaKey || e.ctrlKey || e.altKey)
        return false;
      if (e.key === 'Escape' && measuringRef.current) {
        if (measurePts.current.length) {
          measurePts.current = [];
          drawMeasure();
          setMeasured(null);
          setSaid(MEASURE3D_COPY.cancelled);
        } else toggleMeasureRef.current(false);
        return true;
      }
      if (
        (e.key === 'm' || e.key === 'M') &&
        editRef.current?.keys !== false &&
        !typingRef.current &&
        !gizmo?.dragging
      ) {
        toggleMeasureRef.current();
        return true;
      }
      return false;
    };
    const kd = (e: KeyboardEvent) => {
      if (measureKey(e)) {
        e.preventDefault();
        return;
      }
      if (editKey(e)) {
        e.preventDefault();
        return;
      }
      // AHS-P05.2: B turns box select on or off (Professional, with the 3D editor on).
      if ((e.key === 'b' || e.key === 'B') && pickRef.current?.boxSelect && kind !== 'walk') {
        e.preventDefault();
        toggleBoxRef.current();
        return;
      }
      // BF-100: plus and minus zoom (a step in the walk view) in every view.
      if (e.key === '+' || e.key === '=' || e.key === '-' || e.key === '_') {
        e.preventDefault();
        zoomBy(e.key === '+' || e.key === '=' ? 0.8 : 1.25);
        return;
      }
      if (kind !== 'walk') {
        // BF-100: arrow keys turn the orbit view (left and right) and tilt it (up and down).
        if (kind === 'orbit' && e.key.startsWith('Arrow')) {
          e.preventDefault();
          glide = null;
          if (e.key === 'ArrowLeft') yaw += WALK_TURN_RAD;
          if (e.key === 'ArrowRight') yaw -= WALK_TURN_RAD;
          if (e.key === 'ArrowUp') pitch = Math.min(1.5, pitch + WALK_TURN_RAD / 2);
          if (e.key === 'ArrowDown') pitch = Math.max(0.1, pitch - WALK_TURN_RAD / 2);
          moved();
        }
        return;
      }
      if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'w', 'a', 's', 'd'].includes(e.key)) {
        e.preventDefault();
        if (!reduced) {
          keys.add(e.key);
          return;
        }
        const fwd = new THREE.Vector3(Math.sin(yaw), 0, Math.cos(yaw));
        if (e.key === 'ArrowUp' || e.key === 'w') walkBy(fwd.multiplyScalar(WALK_STEP_M));
        if (e.key === 'ArrowDown' || e.key === 's') walkBy(fwd.multiplyScalar(-WALK_STEP_M));
        if (e.key === 'ArrowLeft' || e.key === 'a') yaw += WALK_TURN_RAD;
        if (e.key === 'ArrowRight' || e.key === 'd') yaw -= WALK_TURN_RAD;
        moved(!['ArrowLeft', 'ArrowRight', 'a', 'd'].includes(e.key));
      }
    };
    const ku = (e: KeyboardEvent) => keys.delete(e.key);
    const lostCtx = (e: Event) => {
      e.preventDefault();
      setLost(true);
    };
    canvas.addEventListener('pointerdown', down);
    canvas.addEventListener('pointermove', move);
    canvas.addEventListener('pointerup', up);
    canvas.addEventListener('pointercancel', up);
    canvas.addEventListener('pointerleave', leave);
    canvas.addEventListener('wheel', wheel, { passive: false });
    canvas.addEventListener('keydown', kd);
    canvas.addEventListener('keyup', ku);
    canvas.addEventListener('webglcontextlost', lostCtx);
    // AHS-P05.10: a library item dropped on the view, at the floor plane under the pointer.
    const floorPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
    const dropWanted = (e: globalThis.DragEvent) => {
      const d = dropRef.current;
      return d && e.dataTransfer?.types.includes(d.type) ? d : null;
    };
    const dragOver = (e: globalThis.DragEvent) => {
      if (!dropWanted(e)) return;
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
    };
    const dropped = (e: globalThis.DragEvent) => {
      const d = dropWanted(e);
      if (!d) return;
      e.preventDefault();
      ray.setFromCamera(ndcOf(e.clientX, e.clientY), camera);
      const hit = ray.ray.intersectPlane(floorPlane, new THREE.Vector3());
      if (!hit) return;
      d.onDrop(e.dataTransfer?.getData(d.type) ?? '', {
        x_mm: Math.round(hit.x / k),
        y_mm: Math.round(hit.z / k),
      });
    };
    canvas.addEventListener('dragover', dragOver);
    canvas.addEventListener('drop', dropped);

    // G-22: the sun at an hour of today for this plan (null puts the mood's own sun back).
    const moodSun = sun.position.clone();
    const sunHour = (hour: number | null): string | null => {
      if (hour === null) {
        sun.position.copy(moodSun);
        light(lightingRef.current);
        return null;
      }
      const at = sunAt(plan, hour, new Date());
      const d = Math.max(span * 2, 4);
      sun.position.set(cx + at.dir.x * d, Math.max(0.05, at.dir.y) * d, cz + at.dir.z * d);
      light(lightingRef.current);
      if (at.night) sun.intensity = 0.05;
      return at.note;
    };
    if (sunHourRef.current !== null) sunHour(sunHourRef.current);
    ctrl.current = {
      apply,
      turn: turnBy,
      zoom: zoomBy,
      reset,
      select,
      pick: applyPick,
      gizmo: syncGizmo,
      command: (make) => {
        const f = pieceOfSelection();
        if (!f || !editRef.current) return;
        if (f.locked) {
          setEditSaid(EDIT3D_COPY.locked(f.item.label));
          return;
        }
        const r = make(f);
        if (r && 'refused' in r) setEditSaid(r.refused);
        else if (r) commit([r], f);
      },
      labels: setLabels,
      overlay: () => {
        drawZones();
        overlayDirty = true;
      },
      measureClear: () => {
        measurePts.current = [];
        drawMeasure();
        setMeasured(null);
      },
      follow,
      light,
      ceilings: (on: boolean) => {
        ceilingsRef.current = on;
        ceilingGroup.visible = on;
      },
      sun: (hour: number | null) => {
        sunHourRef.current = hour;
        return sunHour(hour);
      },
      snapshot: () => ({
        kind: kind === 'walk' ? 'walk' : 'orbit',
        target: { x: target.x, y: target.y, z: target.z },
        yaw,
        pitch,
        ...(kind === 'walk' ? { eye: { x: eye.x, y: eye.y, z: eye.z } } : { distance: dist }),
      }),
    };

    let raf = 0;
    let last = performance.now();
    let first = true;
    const tick = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      if (glide) {
        const t = Math.min(1, (now - glide.start) / PRESET_MOVE_MS);
        const e = 1 - (1 - t) ** 3;
        const { from, to } = glide;
        yaw = from.yaw + (to.yaw - from.yaw) * e;
        pitch = from.pitch + (to.pitch - from.pitch) * e;
        dist = from.dist + (to.dist - from.dist) * e;
        target.lerpVectors(from.target, to.target, e);
        eye.lerpVectors(from.eye, to.eye, e);
        if (t >= 1) {
          glide = null;
          settleEye();
        }
        place();
      }
      if (kind === 'walk' && keys.size) {
        const speed = 1.4 * dt;
        const fwd = new THREE.Vector3(Math.sin(yaw), 0, Math.cos(yaw));
        if (keys.has('ArrowUp') || keys.has('w')) walkBy(fwd.clone().multiplyScalar(speed));
        if (keys.has('ArrowDown') || keys.has('s')) walkBy(fwd.clone().multiplyScalar(-speed));
        if (keys.has('ArrowLeft') || keys.has('a')) yaw += 1.6 * dt;
        if (keys.has('ArrowRight') || keys.has('d')) yaw -= 1.6 * dt;
        moved(!['ArrowLeft', 'ArrowRight', 'a', 'd'].some((k) => keys.has(k)));
      }
      // D-BF-1012: standing on a stair's zone for 400 ms (an estimate) changes the floor.
      if (pending && kind === 'walk' && now - pending.since >= STAIR_SWITCH_PAUSE_MS)
        switchFloor(pending.s);
      if (hoverAt) {
        // AHS-P05.2: at most one hover raycast per frame (timed for the record).
        const t0 = performance.now();
        ray.setFromCamera(ndcOf(hoverAt.x, hoverAt.y), camera);
        const hits = ray.intersectObjects(
          pickNow ? [...furnMeshes, ...proxies] : furnMeshes,
          false,
        );
        const hit = hits.find((h) => !pickNow?.hidden.has((h.object.userData.tatva as PickTag).id));
        const label = hit
          ? ((meshById.get((hit.object.userData.tatva as PickTag).id)?.userData.label as string) ??
            null)
          : null;
        setHoverLabel(label);
        if (pickNow) {
          const tag = tagOfHits(hits);
          if (!(tag && hoverTag && sameTag(tag, hoverTag)) && (tag || hoverTag)) {
            hoverTag = tag;
            drawOutlines();
          }
        }
        hoverMs = performance.now() - t0;
        hoverAt = null;
      }
      renderer.render(scene, camera);
      if (labelsDirty) {
        updateLabels();
        placeOverlay();
      } else if (overlayDirty) placeOverlay();
      if (first) {
        first = false;
        setReady(true);
        // EC-013 (D-EC-1304): a slow first frame on this device offers the lighter view.
        if (mode !== 'iso' && now - startedAt > SLOW_FIRST_FRAME_MS) setTooSlow(true);
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    if (mode === 'walk') canvas.focus();

    // BF-100 (D-BF-1004): the read-only test hook, only when APP_ENV=test. Plan units (mm).
    const removeHook = installPlan3dHook(
      testHook,
      {
        camera: () => ({
          yaw,
          pitch,
          dist: dist * 1000,
          eye: { x: eye.x * 1000, y: eye.y * 1000, z: eye.z * 1000 },
        }),
        // AHS-P05.2: where a piece (or one of its parts) is on screen, and the last hover's cost.
        screenPointOfObject: (id: string, partId?: string) => {
          const m = partId ? proxyByKey.get(partKey(id, partId)) : meshById.get(id);
          if (!m) return null;
          const c = new THREE.Box3().setFromObject(m).getCenter(new THREE.Vector3());
          c.project(camera);
          if (c.z < -1 || c.z > 1) return null;
          const r = canvas.getBoundingClientRect();
          return {
            x: r.left + ((c.x + 1) / 2) * r.width,
            y: r.top + ((1 - c.y) / 2) * r.height,
          };
        },
        hoverMs: () => hoverMs,
        // AHS-P05.5: the last measurement (whole mm, null until two points) and the overlay drawn.
        measured: () => {
          const [a, b] = measurePts.current;
          return a && b ? measuredMm(a, b) : null;
        },
        overlay: () => ({
          zones: zoneGroup.children.length / 2,
          tags: overlayRef.current?.clearance?.tags.length ?? 0,
        }),
        // AHS-P05.3: scene builds so far (one per applied release, never one per pointer move),
        // a piece as the plan has it, and where a gizmo handle is on screen (for a real drag).
        builds: () => builds.current,
        piece: (id: string) => {
          const f = plan.furniture.find((x) => x.id === id);
          return f
            ? {
                x_mm: f.x_mm,
                y_mm: f.y_mm,
                rotation_deg: f.rotation_deg,
                width_mm: f.size.width_mm,
                depth_mm: f.size.depth_mm,
              }
            : null;
        },
        gizmoPoint: (handle: 'X' | 'Z' | 'XZ' | 'Y', local: [number, number, number]) => {
          const w = gizmo?.handlePoint(handle, local);
          if (!w) return null;
          w.project(camera);
          if (w.z < -1 || w.z > 1) return null;
          const r = canvas.getBoundingClientRect();
          return { x: r.left + ((w.x + 1) / 2) * r.width, y: r.top + ((1 - w.y) / 2) * r.height };
        },
        gizmoState: () => ({
          mode: gizmo?.active ?? 'select',
          dragging: gizmo?.dragging ?? false,
          axis: gizmo?.axis ?? null,
          yaw: gizmo?.delta().yaw ?? 0,
        }),
        // Where a plan point on the floor (mm) is on screen, to drag a handle by a known distance.
        screenPointOfPlan: (x_mm: number, y_mm: number) => {
          const w = new THREE.Vector3(x_mm * k, 0, y_mm * k).project(camera);
          const r = canvas.getBoundingClientRect();
          return { x: r.left + ((w.x + 1) / 2) * r.width, y: r.top + ((1 - w.y) / 2) * r.height };
        },
        screenPointOfRoom: (roomId: string) => {
          const l = labelsRef.current.find((x) => x.roomId === roomId);
          const p = l ? toScreen(l.x, l.z) : null;
          if (!p) return null;
          const r = canvas.getBoundingClientRect();
          return { x: r.left + p.x, y: r.top + p.y };
        },
      },
      testName,
    );

    return () => {
      gone = true;
      cancelAnimationFrame(raf);
      ro.disconnect();
      canvas.removeEventListener('pointerdown', down);
      canvas.removeEventListener('pointermove', move);
      canvas.removeEventListener('pointerup', up);
      canvas.removeEventListener('pointercancel', up);
      canvas.removeEventListener('pointerleave', leave);
      canvas.removeEventListener('wheel', wheel);
      canvas.removeEventListener('keydown', kd);
      canvas.removeEventListener('keyup', ku);
      canvas.removeEventListener('webglcontextlost', lostCtx);
      canvas.removeEventListener('dragover', dragOver);
      canvas.removeEventListener('drop', dropped);
      removeHook();
      for (const d of zoneParts) d.dispose();
      measureLine?.dispose();
      gizmo?.dispose();
      ctrl.current = null;
      for (const d of disposables) d.dispose();
      renderer.dispose();
      layer.remove();
      canvas.remove();
    };
  }, [
    shown,
    shownLevel,
    mode,
    error,
    doc,
    levelId,
    furnitureOn,
    stacked,
    testHook,
    retry,
    ariaLabel,
    testName,
    extras.ceilings,
    variantModels,
  ]);
  // W2.09: once a first frame was slow, later rebuilds draw fewer real models per room.
  useEffect(() => {
    lowEnd.current = tooSlow;
  }, [tooSlow]);

  // BF-100: a newly chosen preset moves the camera (the same key is not applied twice).
  useEffect(() => {
    if (!preset || appliedKey.current === preset.key) return;
    appliedKey.current = preset.key;
    ctrl.current?.apply(preset.camera, true);
    // BF-101: a preset is on the editor's floor, so a floor reached by the stairs is left.
    setWalkFloor(null);
  }, [preset]);

  useEffect(() => {
    // AHS-P05.2: with the shared selection, rooms come from `pick` instead.
    if (!pickRef.current) ctrl.current?.select(selection);
  }, [selection]);

  // AHS-P05.2: the shared selection, hidden pieces and the canvas's words, without a rebuild; the
  // live region says the new selection.
  const saidWords = useRef<string | null | undefined>(undefined);
  useEffect(() => {
    ctrl.current?.pick(pick);
    if (!pick) return;
    if (saidWords.current !== undefined && saidWords.current !== pick.words)
      setSaid(pick.words ?? 'Nothing selected.');
    saidWords.current = pick.words;
  }, [pick]);

  useEffect(() => {
    ctrl.current?.labels(shownLabels);
  }, [shownLabels]);

  // AHS-P05.5: new clearance data (built once per applied command), the toggle, the units or a new
  // measurement redraw the overlay without rebuilding the scene.
  const clearanceNow = overlay?.clearance;
  const unitsNow = overlay?.units;
  useEffect(() => {
    ctrl.current?.overlay();
  }, [clearanceNow, zonesOn, measured, unitsNow]);
  // Turning measuring on or off forgets the points.
  useEffect(() => {
    ctrl.current?.measureClear();
  }, [measuring]);

  // EC-013: a new light mood changes the lights without rebuilding, and is remembered here.
  useEffect(() => {
    lightingRef.current = lighting;
    ctrl.current?.light(lighting);
    writeLighting(lighting);
  }, [lighting]);

  // BF-102: the linked view was turned or zoomed.
  useEffect(() => {
    if (camera) ctrl.current?.follow(camera);
  }, [camera]);

  // AHS-P05.3: the handles follow the chosen action and whether the person may edit.
  const editOn = !!edit;
  const editMode = edit?.mode;
  useEffect(() => {
    ctrl.current?.gizmo();
  }, [gizmoMode, editOn, editMode]);
  // A new selection drops a typed value and the last change's words.
  // (React's "adjust state when a prop changes" pattern: during render, not in an effect.)
  const selectionNow = pick?.selection;
  const [selectionSeen, setSelectionSeen] = useState(selectionNow);
  if (selectionSeen !== selectionNow) {
    setSelectionSeen(selectionNow);
    setTyping(null);
    setEditSaid(null);
  }
  const editorUi = !!pick;
  const selPiece = useMemo(() => {
    const items = pick?.selection.items ?? [];
    const it = items.length === 1 ? items[0]! : null;
    if (!it || (it.kind !== 'furniture' && it.kind !== 'part')) return null;
    return shown.furniture.find((f) => f.id === it.id) ?? null;
  }, [pick, shown]);
  const sizeOff = selPiece ? sizeRefusal(selPiece) : null;
  const editStatus = !edit
    ? null
    : typing
      ? typingWords(typing)
      : selPiece?.locked && gizmoMode !== 'select'
        ? EDIT3D_COPY.locked(selPiece.item.label)
        : gizmoMode === 'size' && sizeOff
          ? sizeOff
          : editSaid;
  const chooseTool = (id: GizmoMode) => {
    setTyping(null);
    setEditSaid(null);
    setGizmoMode(id);
    // AHS-P05.5: choosing an edit tool ends measuring.
    if (measuring) toggleMeasureRef.current(false);
  };

  const btn = (label: string, onClick: () => void) => (
    <button type="button" className={styles.btn} onClick={onClick}>
      {label}
    </button>
  );

  // EC-013: the floor shown, with the switch to every floor (multi-floor homes only).
  const floorNote =
    doc && doc.levels.length > 1 ? (
      <>
        {(() => {
          const floor = doc.levels.find((l) => l.id === shownLevel)?.name ?? 'floor';
          return stacked ? EC013_COPY.stacked_note(floor) : EC013_COPY.one_floor_note(floor);
        })()}{' '}
        {mode !== 'walk' && !walkLevel
          ? btn(allFloors ? EC013_COPY.one_floor : EC013_COPY.all_floors, () =>
              setAllFloors((v) => !v),
            )
          : null}
      </>
    ) : null;
  const tools3d = (
    <View3DTools
      ceilings={extras.ceilings}
      cameras={extras.cameras}
      walk={mode === 'walk'}
      saved={extras.saved ?? []}
      onCeilings={(on) => ctrl.current?.ceilings(on)}
      onSun={(h) => ctrl.current?.sun(h) ?? null}
      onSave={(name) => {
        const c = ctrl.current?.snapshot();
        if (c) extras.onSaveCamera?.(toPlanCamera(name, shownLevel ?? null, c));
      }}
      onGo={(c) => ctrl.current?.apply(fromPlanCamera(c), true)}
      onDelete={(n) => extras.onDeleteCamera?.(n)}
    />
  );
  /**
   * AHS-P05.3 (closes the P05.2 overlap): in the 3D editor every viewport control sits in one
   * column at the top left, in the page's flow, so nothing overlaps at any width. One row holds the
   * edit tools (with the editor's edit channel), box select (Professional), zoom and a View menu;
   * the View menu holds turn, reset, the light moods and the extra 3D tools. Below it, the edit
   * words, the slow-device note, the floor note and the hovered piece's name. The shell's presets
   * and hint stay at the bottom. Simple shows fewer: no box select.
   */
  const editorTop = (
    <div className={vp.top} data-testid="view3d-top">
      <div className={vp.toolbar} role="group" aria-label={EDIT3D_COPY.toolbar}>
        {/* AHS-P05.5: Undo and Redo, the editor's one history (2D and 3D). */}
        {edit?.history ? (
          <div className={vp.group} role="group" aria-label={EDIT3D_COPY.history}>
            <button
              type="button"
              className={`${styles.btn} ${vp.icon}`}
              aria-label={EDIT3D_COPY.undo}
              title={EDIT3D_COPY.undoHint}
              disabled={!edit.history.canUndo}
              onClick={edit.history.undo}
            >
              <Icon name="undo" px={18} />
            </button>
            <button
              type="button"
              className={`${styles.btn} ${vp.icon}`}
              aria-label={EDIT3D_COPY.redo}
              title={EDIT3D_COPY.redoHint}
              disabled={!edit.history.canRedo}
              onClick={edit.history.redo}
            >
              <Icon name="redo" px={18} />
            </button>
          </div>
        ) : null}
        {edit && mode !== 'walk' ? (
          <div className={vp.group} role="group" aria-label={EDIT3D_COPY.tools}>
            {GIZMO_TOOLS.map((t) => (
              <button
                key={t.id}
                type="button"
                className={styles.btn}
                aria-pressed={gizmoMode === t.id}
                aria-keyshortcuts={t.key && edit.keys !== false ? t.key : undefined}
                title={
                  t.id === 'size' && sizeOff ? sizeOff : `${t.hint}${t.key ? ` (${t.key})` : ''}`
                }
                disabled={t.id === 'size' && !!sizeOff}
                onClick={() => chooseTool(t.id)}
                data-gizmo={t.id}
              >
                {t.label}
              </button>
            ))}
          </div>
        ) : null}
        {pick?.boxSelect && mode !== 'walk' ? (
          <button
            type="button"
            className={styles.btn}
            aria-pressed={boxMode}
            aria-keyshortcuts="B"
            onClick={() => toggleBoxRef.current()}
          >
            {PICK_COPY.box}
          </button>
        ) : null}
        {/* AHS-P05.5: Measure (M) for everyone; the Clearances toggle in Professional. */}
        {overlay && mode !== 'walk' ? (
          <button
            type="button"
            className={styles.btn}
            aria-pressed={measuring}
            aria-keyshortcuts={edit?.keys !== false ? 'M' : undefined}
            title={`${MEASURE3D_COPY.hint} (M)`}
            onClick={() => toggleMeasureRef.current()}
          >
            {MEASURE3D_COPY.tool}
          </button>
        ) : null}
        {overlay?.zonesToggle && mode !== 'walk' ? (
          <button
            type="button"
            className={styles.btn}
            aria-pressed={zonesOn}
            title={CLEARANCE3D_COPY.toggleHint}
            onClick={() => {
              setZonesOn(!zonesOn);
              setSaid(zonesOn ? CLEARANCE3D_COPY.hidden : CLEARANCE3D_COPY.shown);
            }}
          >
            {CLEARANCE3D_COPY.toggle}
          </button>
        ) : null}
        <div className={vp.group} role="group" aria-label={VIEW3D_COPY['view3d.controls_aria']}>
          <button
            type="button"
            className={`${styles.btn} ${vp.icon}`}
            aria-label={EDIT3D_COPY.zoomIn}
            title={EDIT3D_COPY.zoomIn}
            onClick={() => ctrl.current?.zoom(0.8)}
          >
            <Icon name="zoom-in" px={18} />
          </button>
          <button
            type="button"
            className={`${styles.btn} ${vp.icon}`}
            aria-label={EDIT3D_COPY.zoomOut}
            title={EDIT3D_COPY.zoomOut}
            onClick={() => ctrl.current?.zoom(1.25)}
          >
            <Icon name="zoom-out" px={18} />
          </button>
          <button
            type="button"
            className={styles.btn}
            aria-expanded={viewMenu}
            aria-controls="view3d-view-menu"
            onClick={() => setViewMenu((v) => !v)}
          >
            {EDIT3D_COPY.view}
            <Icon name="chevron-down" px={16} />
          </button>
        </div>
      </div>
      {viewMenu ? (
        <div
          id="view3d-view-menu"
          className={vp.menu}
          role="group"
          aria-label={EDIT3D_COPY.viewMenu}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              e.stopPropagation();
              setViewMenu(false);
            }
          }}
        >
          <div className={vp.group}>
            <button type="button" className={styles.btn} onClick={() => ctrl.current?.turn(1)}>
              {VIEW3D_COPY['view3d.turn_left']}
            </button>
            <button type="button" className={styles.btn} onClick={() => ctrl.current?.turn(-1)}>
              {VIEW3D_COPY['view3d.turn_right']}
            </button>
            <button type="button" className={styles.btn} onClick={() => ctrl.current?.reset()}>
              {VIEW3D_COPY['view3d.reset']}
            </button>
          </div>
          <div className={vp.group} role="group" aria-label={LIGHTING_COPY.group}>
            {LIGHTING_PRESETS.map((p) => (
              <button
                key={p.id}
                type="button"
                className={styles.btn}
                aria-pressed={lighting === p.id}
                onClick={() => setLighting(p.id)}
              >
                {p.label}
              </button>
            ))}
          </div>
          {tools3d}
        </div>
      ) : null}
      {editStatus ? (
        <p className={vp.status} role="status" data-testid="view3d-edit-status">
          {selPiece?.locked && edit ? (
            <span className={vp.chip}>
              <Icon name="locked" px={14} />
              {EDIT3D_COPY.lockedChip}
            </span>
          ) : null}
          <span>{editStatus}</span>
        </p>
      ) : null}
      {measuring && overlay && mode !== 'walk' ? (
        <p className={vp.status} data-testid="view3d-measure">
          <span>
            {measured !== null ? measureWords(measured, overlay.units) : MEASURE3D_COPY.on}
          </span>
        </p>
      ) : null}
      {(mode === 'walk' || preset?.camera.kind === 'walk') && shown.walls.length === 0 ? (
        <p className={styles.v3Note} role="note">
          {VIEW3D_COPY['view3d.no_walls']}
        </p>
      ) : null}
      {tooSlow ? (
        <p className={styles.v3Note} role="note" data-testid="view3d-slow">
          {EC013_COPY.slow}{' '}
          {onUseIso
            ? btn(EC013_COPY.use_iso, () => {
                setTooSlow(false);
                onUseIso();
              })
            : null}
        </p>
      ) : null}
      {floorNote ? (
        <p className={styles.v3Note} role="note">
          {floorNote}
        </p>
      ) : null}
      {hoverLabel ? (
        <p className={vp.status} data-testid="furniture-3d-label">
          {hoverLabel}
        </p>
      ) : null}
    </div>
  );

  return (
    <div
      ref={mount}
      className={styles.fill}
      data-testid="view3d"
      // AHS-P05.1: which edit layer the editor asked for (absent: view only, as before).
      data-edit-mode={edit ? edit.mode : undefined}
      // AHS-P05.2: box select is on (the cursor and the toolbar say so).
      data-box-select={boxMode ? 'on' : undefined}
    >
      {boxRect ? (
        <div
          className={styles.v3Box}
          aria-hidden="true"
          data-testid="view3d-box"
          style={{ left: boxRect.x, top: boxRect.y, width: boxRect.w, height: boxRect.h }}
        />
      ) : null}
      {error ? (
        <div className={styles.v3Message} role="status">
          <p className={styles.hint}>{error}</p>
          {onBack ? btn(VIEW3D_COPY['plan.back_2d'], onBack) : null}
        </div>
      ) : null}
      {lost ? (
        <div className={styles.v3Message} role="status">
          <p className={styles.hint}>{VIEW3D_COPY['view3d.lost']}</p>
          {btn(VIEW3D_COPY['view3d.try_again'], () => {
            setLost(false);
            setReady(false);
            setRetry((n) => n + 1);
          })}
          {onBack ? btn(VIEW3D_COPY['plan.back_2d'], onBack) : null}
        </div>
      ) : null}
      {!error && !ready && slow && loadingText ? (
        <p className={styles.v3Loading} role="status">
          {loadingText}
        </p>
      ) : null}
      {mismatches.length ? (
        <div className={styles.v3Message} role="alert" data-testid="view3d-mismatch">
          <p className={styles.hint}>
            <strong>{VIEW_AGREEMENT_COPY.title}</strong> {VIEW_AGREEMENT_COPY.body}
          </p>
          <ul>
            {mismatches.slice(0, 3).map((m) => (
              <li key={m.id}>{VIEW_AGREEMENT_COPY.line(m)}</li>
            ))}
            {mismatches.length > 3 ? (
              <li>{VIEW_AGREEMENT_COPY.more(mismatches.length - 3)}</li>
            ) : null}
          </ul>
          {btn(VIEW3D_COPY['view3d.try_again'], () => {
            setMismatches([]);
            setReady(false);
            setRetry((n) => n + 1);
          })}
          {onBack ? btn(VIEW3D_COPY['plan.back_2d'], onBack) : null}
        </div>
      ) : null}
      {tooSlow && !editorUi ? (
        <p className={styles.v3Note} role="note" data-testid="view3d-slow">
          {EC013_COPY.slow}{' '}
          {onUseIso
            ? btn(EC013_COPY.use_iso, () => {
                setTooSlow(false);
                onUseIso();
              })
            : null}
        </p>
      ) : null}
      {hoverLabel && !editorUi ? (
        <p className={styles.furn3dLabel} role="status" data-testid="furniture-3d-label">
          {hoverLabel}
        </p>
      ) : null}
      {/* AHS-P05.3: in the 3D editor the scene list (or "In this room") names the pieces. */}
      {boxes.length && !editorUi ? (
        <ul className={styles.furn3dList} aria-label="Furniture in 3D">
          {boxes.map((b) => (
            <li key={b.id}>
              <button
                type="button"
                className={styles.btn}
                onFocus={() => setHoverLabel(pieceWords(b))}
                onBlur={() => setHoverLabel(null)}
                onMouseEnter={() => setHoverLabel(pieceWords(b))}
                onMouseLeave={() => setHoverLabel(null)}
              >
                {pieceWords(b)}
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      {error || editorUi ? null : tools3d}
      {/* AHS-P05.5: the clearance tags (icon and words; a press selects the piece and shows its
          finding) and the measured length, placed over the view after each camera move. */}
      {overlay && !error && mode !== 'walk' ? (
        <div
          ref={tagLayer}
          className={vp.tags}
          role="group"
          aria-label={CLEARANCE3D_COPY.tagsAria}
          data-testid="clearance-tags"
        >
          {(overlay.clearance?.tags ?? []).map((t) => (
            <button
              key={t.key}
              type="button"
              className={vp.tag}
              data-tag={t.key}
              data-testid="clearance-tag"
              title={t.message}
              onClick={() => {
                overlay.onTag(t.piece_id);
                setSaid(t.message);
              }}
            >
              <Icon name="status-warning" px={16} />
              <span>{tagWords(t, overlay.units)}</span>
            </button>
          ))}
          {measured !== null ? (
            <span className={vp.measureLabel} data-measure-label aria-hidden="true">
              {measureWords(measured, overlay.units)}
            </span>
          ) : null}
        </div>
      ) : null}
      {error || !editorUi ? null : editorTop}
      {error || editorUi ? null : (
        <div className={styles.v3Controls} data-testid="view3d-controls">
          {(mode === 'walk' || preset?.camera.kind === 'walk') && shown.walls.length === 0 ? (
            <p className={styles.v3Note} role="note">
              {VIEW3D_COPY['view3d.no_walls']}
            </p>
          ) : null}
          <div
            className={styles.v3Group}
            role="group"
            aria-label={VIEW3D_COPY['view3d.controls_aria']}
          >
            <button type="button" className={styles.btn} onClick={() => ctrl.current?.turn(1)}>
              {VIEW3D_COPY['view3d.turn_left']}
            </button>
            <button type="button" className={styles.btn} onClick={() => ctrl.current?.turn(-1)}>
              {VIEW3D_COPY['view3d.turn_right']}
            </button>
            <button type="button" className={styles.btn} onClick={() => ctrl.current?.zoom(0.8)}>
              {VIEW3D_COPY['view3d.zoom_in']}
            </button>
            <button type="button" className={styles.btn} onClick={() => ctrl.current?.zoom(1.25)}>
              {VIEW3D_COPY['view3d.zoom_out']}
            </button>
            <button type="button" className={styles.btn} onClick={() => ctrl.current?.reset()}>
              {VIEW3D_COPY['view3d.reset']}
            </button>
          </div>
          <div className={styles.v3Group} role="group" aria-label={LIGHTING_COPY.group}>
            {LIGHTING_PRESETS.map((p) => (
              <button
                key={p.id}
                type="button"
                className={styles.btn}
                aria-pressed={lighting === p.id}
                onClick={() => setLighting(p.id)}
              >
                {p.label}
              </button>
            ))}
          </div>
        </div>
      )}
      {floorNote && !editorUi ? (
        <p className={styles.honestNote} role="note">
          {floorNote}
        </p>
      ) : null}
      <p className={styles.srOnly} role="status" data-testid="view3d-live">
        {said}
      </p>
    </div>
  );
}
