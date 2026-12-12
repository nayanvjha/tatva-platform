'use client';

import {
  type PlanFinding,
  type PlanLayerSystemKey,
  PlanLimits,
  type PlanScene,
} from '@tatva/contracts';
import {
  addToSelection,
  alignmentGuides,
  anchorAt,
  dimensionGeom,
  hittable,
  hitLayers,
  isLayerVisible,
  layerState,
  lockedMessage,
  MIN_DIMENSION_MM,
  NOTE_LIMIT_MESSAGE,
  offsetFor,
  type AngleStep,
  applyPlanCommand,
  boxGuidePoints,
  directionDeg,
  buildPlanSpatialIndex,
  EMPTY_SELECTION,
  type GuideLine,
  isSelected,
  levelUnderlay,
  nodesOf,
  type DetectedWall,
  type PlanAnalysis,
  type PlanCommand,
  PlanCommandError,
  pointAt,
  projectOnWall,
  roomDragNodes,
  segmentTouchesRect,
  roomAt,
  type SelectionItem,
  type SelectionSet,
  selectOne,
  pieceOf,
  singleItem,
  toggleSelection,
  tracedSource,
  validatePlan,
  type WallGeom,
  type VastuGridZone,
  type ZoneGrid,
} from '@tatva/design';
import {
  type PointerEvent as RPointerEvent,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { ActiveLayer, type LiveWarning, type MovePreview } from './canvas/ActiveLayer';
import { AnnotationLayer, type RoomSizes } from './canvas/AnnotationLayer';
import {
  type Lookups,
  lookupsFor,
  type Pt,
  snapMeasurePoint,
  snapPoint as snapWith,
  wallAt as wallAtWith,
} from './canvas/hit';
import { Backdrop, StaticLayer, type View } from './canvas/StaticLayer';
import { GhostLayer, type LevelDrawing, StairLayer } from './canvas/LevelLayer';
import { FurnitureLayer } from './canvas/FurnitureLayer';
import { useFurnitureOn } from './furniture-flag';
import { furnitureName } from './furniture-copy';
import { elementDomId } from './a11y/names';
import {
  type Direction,
  itemCentre,
  nearestInDirection,
  readingOrder,
  sameItem,
} from './a11y/order';
import { len, type Units } from './format';
import {
  type Finger,
  isDoubleTap,
  isSimpleTap,
  LONG_PRESS_MS,
  midpoint,
  movedPast,
  panView,
  pinchView,
  SIMPLE_ZOOM_STEP,
  simpleGestureFor,
  simpleTapTarget,
  spread,
  zoomAboutCentre,
  zoomAboutPoint,
} from './touch';
import { PAN_HINT_KEY, readFlag, writeFlag } from './prefs';
import { OpenSpaceShape } from './canvas/OpenSpace';
import { SiteShapes } from './canvas/SiteLayer';
import { VastuZoneLayer } from './canvas/VastuZoneLayer';
import styles from './studio.module.css';
import type { SimpleUnits } from './units-display';
import { WORK_POINT_LABEL, type WetDrawing } from './wet-overlay';
import type { SpatialOverlayDrawing, SpatialSimDrawing } from './spatial-overlay';

export type Tool =
  | 'select'
  | 'wall'
  | 'room'
  | 'door'
  | 'window'
  | 'measure'
  | 'dimension'
  | 'note'
  | 'pan'
  | 'calibrate'
  /** DS-014: click to place a column of the size typed in the toolbar. */
  | 'column'
  /** DS-015: press at the foot of a stair, drag the way it goes up, release. */
  | 'stair';

export interface CanvasProps {
  plan: PlanScene;
  analysis: PlanAnalysis;
  /** The findings of `plan`, to tell which ones a move would add. */
  findings: PlanFinding[];
  selection: SelectionSet;
  tool: Tool;
  units: Units;
  snapOn: boolean;
  gridMm: number;
  warnRooms: Set<string>;
  underlayUrl: string | null;
  detected: DetectedWall[] | null;
  /** G-22: running dimensions along every wall (the "Wall lengths" switch). */
  runningDims?: boolean;
  fitKey: number;
  /** "Undo moves that cut off a room" (on this device). */
  snapBack: boolean;
  /** DS-018: draw the Site layer (plot polygon, roads, envelope, setbacks) when the plan has one. */
  showSite?: boolean;
  onSelect: (s: SelectionSet) => void;
  onCommand: (c: PlanCommand | PlanCommand[]) => void;
  onCalibrate: (a: Pt, b: Pt) => void;
  onHint: (text: string | null) => void;
  /** What the move being dragged would break, live (null when nothing). */
  onWarn: (text: string | null) => void;
  /** A message for the toast (a refused or undone move). */
  onToast: (text: string) => void;
  /** Bumped by Shift+F10 or the Menu key: open the context menu at the selection (DS-029). */
  menuKey?: number;
  /** Automatic room sizes, on this device (DS-029, D-DS-085). */
  roomSizes?: RoomSizes;
  /** BF-060: room labels show width by depth in these units (the simple workspace). */
  roomLabelSizes?: SimpleUnits;
  /** BF-062 (D-BF-0623): room labels drop their size line where labels would overlap. */
  crowdedSizes?: boolean;
  /**
   * BF-062 (D-BF-0620): Simple touch rules. One finger pans and never draws or drags; two
   * fingers pinch; a tap selects a room, door or window (empty space clears); a long press does
   * nothing extra; a double tap zooms in one step. Mouse and pen are unchanged.
   */
  simpleTouch?: boolean;
  /** The measure tool's points, for the editor's measure panel (DS-029). */
  onMeasure?: (points: Pt[]) => void;
  /** Bumped to clear the measurement (after "Keep as dimension"). */
  measureClearKey?: number;
  /** The note tool picked a point; `target` is the room, wall or opening under it (DS-029). */
  onNoteAt?: (at: Pt, target: { kind: string; id: string } | null) => void;
  /** A note was double-clicked. */
  onEditNote?: (id: string) => void;
  /** Where a note is being written, marked on the canvas. */
  pendingNote?: Pt | null;
  /** Open the context menu at a screen point, for a plan point (DS-029). */
  onContextMenu?: (m: { clientX: number; clientY: number; at: Pt }) => void;
  /** The canvas element's id, for the skip link (DS-030). */
  domId?: string;
  /** Bumped by the zoom buttons: zoom by `factor` about the middle of the view (DS-030). */
  zoomRequest?: { n: number; factor: number };
  /** Says a short message in the polite live region (DS-030). */
  announce?: (text: string) => void;
  /** The accessible name of an element, for keyboard focus announcements (DS-030). */
  describe?: (item: SelectionItem) => string;
  /** Keyboard focus moved inside the canvas (the editor closes drawers on narrow screens). */
  onKeyboardFocus?: () => void;
  /** DS-013: the drawing angle step (15, 45, 90 or off; 45 by default). */
  angleStep?: AngleStep;
  /** DS-013: the open wall chain's next corner as the pointer has it (null when no chain). */
  onChain?: (info: ChainInfo | null) => void;
  /** DS-013: the editor placed a typed corner (its own command); the chain carries on from `p`. */
  chainTo?: { n: number; p: Pt };
  /** DS-014: the column size typed in the toolbar, or null while a field is empty or wrong. */
  columnSize?: { width_mm: number; depth_mm: number } | null;
  /** DS-015: the ghost of the floor below, and the stairs and floor openings on this floor. */
  levelDrawing?: LevelDrawing;
  /** DS-015: the picked stair or floor opening (shown in the inspector). */
  selectedPart?: string | null;
  /** DS-045: the after-state outlines of the rooms an open assistant proposal changes. */
  proposalOutline?: { x: number; y: number }[][] | null;
  /** DS-052: the "Wet areas" overlay and the picked kitchen layout (computed, never stored). */
  wetDrawing?: WetDrawing | null;
  /** Scenario 2 W3.03: the stored cabinet modules of this level (floor units filled, wall units
   * outlined), each labelled with its width in mm. */
  cabinets?: readonly {
    module_id: string;
    tier: 'base' | 'wall';
    kind: string;
    width_mm: number;
    poly: { x: number; y: number }[];
  }[];
  /** DS-015: a stair or floor opening was clicked with the Select tool. */
  onPickPart?: (part: { kind: 'stair' | 'void'; id: string }) => void;
  /** DS-015: the Stair tool: the foot point and the way the stair goes up (quarter turns). */
  onStairAt?: (foot: Pt, rotation: 0 | 90 | 180 | 270) => void;
  /** BF-120 "Show on plan": outline these rooms, walls or openings and pan them into view when
   * `key` changes. */
  highlight?: { key: number; ids: readonly string[] } | null;
  /** BF-193: the Vastu zone grid (all cells when `show`, else only the `focus` cell). */
  vastuZones?: { grid: ZoneGrid; show: boolean; focus: VastuGridZone | null } | null;
  /** SI-004: the findings tint overlay. */
  spatialOverlay?: SpatialOverlayDrawing | null;
  /** SI-007: the environmental simulation overlay (sun shading, circulation heatmap, ventilation). */
  spatialSimOverlay?: SpatialSimDrawing | null;
}

type HighlightShapes = { rooms: Pt[][]; segs: [Pt, Pt][] };

/** BF-120: the outlines of these rooms, walls and openings (null when none is on this floor). */
export function highlightShapesOf(
  analysis: PlanAnalysis,
  idList: readonly string[],
): HighlightShapes | null {
  const ids = new Set(idList);
  if (!ids.size) return null;
  const rooms = analysis.rooms
    .filter((g) => ids.has(g.room.id) && g.polygon && g.polygon.length > 2)
    .map((g) => g.polygon!);
  const segs: [Pt, Pt][] = [];
  for (const [id, g] of analysis.walls) if (ids.has(id)) segs.push([g.a, g.b]);
  for (const o of analysis.openings) {
    if (!ids.has(o.opening.id) || !o.wall || !o.centre) continue;
    const half = o.opening.width_mm / 2;
    const { dir } = o.wall;
    segs.push([
      { x: o.centre.x - dir.x * half, y: o.centre.y - dir.y * half },
      { x: o.centre.x + dir.x * half, y: o.centre.y + dir.y * half },
    ]);
  }
  return rooms.length || segs.length ? { rooms, segs } : null;
}

/**
 * BF-120: the view with these shapes in it: unchanged when they already show; else centred on
 * them, zoomed out only as far as needed (with a margin).
 */
export function panToShapes(v: View, shapes: HighlightShapes | null): View {
  if (!shapes) return v;
  const pts = [...shapes.rooms.flat(), ...shapes.segs.flat()];
  if (!pts.length) return v;
  const x0 = Math.min(...pts.map((q) => q.x));
  const x1 = Math.max(...pts.map((q) => q.x));
  const y0 = Math.min(...pts.map((q) => q.y));
  const y1 = Math.max(...pts.map((q) => q.y));
  const pad = 1_000;
  const k = Math.max(1, (x1 - x0 + pad * 2) / v.w, (y1 - y0 + pad * 2) / v.h);
  if (k === 1 && x0 >= v.x && x1 <= v.x + v.w && y0 >= v.y && y1 <= v.y + v.h) return v;
  const w = v.w * k;
  const h = v.h * k;
  return { x: (x0 + x1) / 2 - w / 2, y: (y0 + y1) / 2 - h / 2, w, h };
}

/** The open wall chain, for the typed Length and Angle fields (DS-013). */
export interface ChainInfo {
  /** The chain's last corner. */
  from: Pt;
  length_mm: number | null;
  angle_deg: number | null;
  label: string | null;
}

const NO_ROOM_SIZES: RoomSizes = { all: false, rooms: {} };
const NO_LOOKUPS: Lookups = { nearestNode: () => null, wallsNear: () => [], allWalls: () => [] };

/** Snapping and guide reach, in screen pixels (DS-027; guides D-DS-043). */
export const SNAP_PX = 12;
/** Live checks run once a frame while they take under this long, else on a pause (D-DS-042). */
const LIVE_FRAME_BUDGET_MS = 8;
const LIVE_PAUSE_MS = 120;

const SELECT_HINT =
  'Click to select; Shift-click adds or removes. Drag across empty space to select an area. Hold Space and drag to pan.';

const findingKey = (f: PlanFinding) => `${f.rule_id}|${f.element_ids.join(',')}`;

/** The findings a changed plan has that the current plan does not (by rule and elements). */
function newFindings(base: PlanFinding[], next: PlanFinding[]): PlanFinding[] {
  const had = new Set(base.map(findingKey));
  return next.filter((f) => f.severity !== 'info' && !had.has(findingKey(f)));
}

/** "Bedroom 2 would be cut off from the entrance." for each room a change would cut off. */
export function liveWarnings(next: PlanScene, added: PlanFinding[]): LiveWarning[] {
  return added.slice(0, 4).map((f) => {
    if (f.rule_id === 'PL-GEO-04') {
      const room = next.rooms.find((r) => r.id === f.element_ids[0]);
      return {
        text: `${room?.name ?? 'A room'} would be cut off from the entrance.`,
        at: room ? { x: room.anchor.x_mm, y: room.anchor.y_mm } : null,
        cutOff: room?.id ?? null,
      };
    }
    return { text: f.message, at: null, cutOff: null };
  });
}

type Drag =
  | { kind: 'node' | 'opening' | 'wall'; id: string; start: Pt; moved: boolean }
  /** DS-029: a dimension line dragged to a new offset, or a note moved. */
  | { kind: 'dimension' | 'annotation'; id: string; start: Pt; moved: boolean }
  /** MVP-T20: a furniture piece dragged across the floor (one move_furniture on release). */
  | { kind: 'furniture'; id: string; start: Pt; moved: boolean }
  | {
      kind: 'group';
      start: Pt;
      moved: boolean;
      nodes: ReadonlySet<string>;
      walls: WallGeom[];
      points: Pt[];
      dx: number;
      dy: number;
      /** A click without a move picks just this item. */
      item: SelectionItem;
    }
  | {
      kind: 'room';
      id: string;
      start: Pt;
      moved: boolean;
      x: ReadonlySet<string>;
      y: ReadonlySet<string>;
      walls: WallGeom[];
      points: Pt[];
      dx: number;
      dy: number;
    }
  | { kind: 'marquee'; start: Pt; moved: boolean; additive: boolean };

function dist(a: Pt, b: Pt) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

/** What a pointer down needs; a finger tap is replayed from this when it lifts (DS-030). */
type DownEv = Pick<
  RPointerEvent<SVGSVGElement>,
  | 'clientX'
  | 'clientY'
  | 'button'
  | 'altKey'
  | 'shiftKey'
  | 'metaKey'
  | 'ctrlKey'
  | 'detail'
  | 'target'
  | 'pointerId'
>;

/** Tools that act the moment a mouse button goes down; a finger acts when it lifts instead, so
 * a second finger arriving makes it a pinch, not a wall (DS-030). */
const TAP_TOOLS: ReadonlySet<Tool> = new Set([
  'wall',
  'door',
  'window',
  'measure',
  'dimension',
  'note',
  'calibrate',
  'column',
]);

/** What a pointer move needs, kept after the event is gone (moves are handled once a frame). */
interface Move {
  clientX: number;
  clientY: number;
  altKey: boolean;
}

/**
 * The 2D plan canvas. One SVG in three parts (DS-027, D-DS-031): the backdrop (paper and grid),
 * the static layer (plan shapes and labels, memoised) and the active layer (handles, previews,
 * snap marker). Pointer moves are queued and handled once per animation frame, in order, so the
 * result is the same as handling each move, with one render per frame. Snapping and wall look-ups
 * use the spatial index (D-DS-030).
 */
export function Canvas2D(props: CanvasProps) {
  const { plan, analysis, selection, tool, units, snapOn, gridMm } = props;
  // DS-006: the plan image lives on a level; the editor shows the lowest level.
  const underlay = levelUnderlay(plan);
  const svg = useRef<SVGSVGElement>(null);
  const patternId = `grid${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`;
  // DS-030: element ids for `aria-activedescendant`, and the canvas instructions.
  const idPrefix = `${patternId}-el`;
  const helpId = `${patternId}-help`;
  // DS-030 keyboard model (D-DS-090): the element with the keyboard focus ring, and the keyboard
  // cursor of the Wall and Room box tools.
  const [kbFocus, setKbFocus] = useState<SelectionItem | null>(null);
  const [kbCursor, setKbCursor] = useState<Pt | null>(null);
  const spaceSelect = useRef(false);
  const [view, setView] = useState<View>({ x: -2_000, y: -2_000, w: 16_000, h: 12_000 });
  const [cursor, setCursor] = useState<Pt | null>(null);
  const [chain, setChain] = useState<Pt | null>(null);
  // DS-013: a typed corner was placed by the editor; carry the chain on from it.
  const [prevChainTo, setPrevChainTo] = useState(props.chainTo?.n);
  if (props.chainTo && prevChainTo !== props.chainTo.n) {
    setPrevChainTo(props.chainTo.n);
    if (chain) setChain(props.chainTo.p);
  }
  const [dragStart, setDragStart] = useState<Pt | null>(null);
  // DS-015: where the Stair tool was pressed (the stair's foot).
  const stairStart = useRef<Pt | null>(null);
  // DS-015: one element per ghost, so the memoised plan shapes do not redraw on every render.
  const ghostBands = props.levelDrawing?.ghost ?? null;
  const ghostEl = useMemo(
    () => (ghostBands ? <GhostLayer ghost={ghostBands} /> : null),
    [ghostBands],
  );
  const [measure, setMeasure] = useState<Pt[]>([]);
  // DS-029 dimension tool: the points picked so far, and the offset a chain carries on at.
  const [dimPts, setDimPts] = useState<Pt[]>([]);
  const [chainOffset, setChainOffset] = useState<number | null>(null);
  const [draft, setDraftState] = useState<PlanCommand | null>(null);
  // The latest draft, readable at pointer up even before React has rendered it.
  const draftRef = useRef<PlanCommand | null>(null);
  const setDraft = useCallback((c: PlanCommand | null) => {
    draftRef.current = c;
    setDraftState(c);
  }, []);
  const [marquee, setMarquee] = useState<{ a: Pt; b: Pt } | null>(null);
  const [preview, setPreview] = useState<MovePreview | null>(null);
  const [guides, setGuides] = useState<GuideLine[]>([]);
  const [live, setLive] = useState<LiveWarning[]>([]);
  const space = useRef(false);
  const [pxW, setPxW] = useState(1_000);
  const [prevTool, setPrevTool] = useState(tool);
  if (prevTool !== tool) {
    setPrevTool(tool);
    setKbCursor(null);
    setChain(null);
    setDragStart(null);
    setMeasure([]);
    setDimPts([]);
    setChainOffset(null);
  }
  const [prevClear, setPrevClear] = useState(props.measureClearKey);
  if (prevClear !== props.measureClearKey) {
    setPrevClear(props.measureClearKey);
    setMeasure([]);
  }
  const onMeasure = props.onMeasure;
  useEffect(() => {
    onMeasure?.(tool === 'measure' ? measure : []);
  }, [measure, tool, onMeasure]);
  const pan = useRef<{ sx: number; sy: number; view: View } | null>(null);
  // The inverse screen matrix, cached until the view, the size or the page position changes.
  const ctm = useRef<{ key: string; inv: DOMMatrix } | null>(null);
  useEffect(() => {
    const el = svg.current;
    if (!el) return;
    const ro = new ResizeObserver(() => {
      ctm.current = null;
      setPxW(Math.max(1, el.clientWidth));
    });
    ro.observe(el);
    const forget = () => {
      ctm.current = null;
    };
    window.addEventListener('scroll', forget, true);
    window.addEventListener('resize', forget);
    // DS-030: Safari's own pinch gesture would zoom the page; inside the canvas it is ours.
    const noPageZoom = (ev: Event) => ev.preventDefault();
    el.addEventListener('gesturestart', noPageZoom);
    return () => {
      el.removeEventListener('gesturestart', noPageZoom);
      ro.disconnect();
      window.removeEventListener('scroll', forget, true);
      window.removeEventListener('resize', forget);
    };
  }, []);
  const drag = useRef<Drag | null>(null);

  // Fit the plan into view when asked (load, new plan, "Fit").
  useEffect(() => {
    const xs = plan.nodes.map((n) => n.x_mm);
    const ys = plan.nodes.map((n) => n.y_mm);
    if (plan.plot) {
      xs.push(0, plan.plot.width.value_mm);
      ys.push(0, plan.plot.depth.value_mm);
    }
    // DS-018: the site's corners are part of the drawing.
    for (const p of plan.site?.plot ?? []) {
      xs.push(p.x_mm);
      ys.push(p.y_mm);
    }
    if (underlay) {
      xs.push(0, underlay.width_px * underlay.mm_per_px);
      ys.push(0, underlay.height_px * underlay.mm_per_px);
    }
    const box = xs.length
      ? { x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) }
      : { x0: 0, x1: 10_000, y0: 0, y1: 8_000 };
    const el = svg.current;
    const aspect = el ? el.clientWidth / Math.max(1, el.clientHeight) : 4 / 3;
    const pad = 1_500;
    let w = box.x1 - box.x0 + pad * 2;
    let h = box.y1 - box.y0 + pad * 2;
    if (w / h > aspect) h = w / aspect;
    else w = h * aspect;
    setView({ x: (box.x0 + box.x1) / 2 - w / 2, y: (box.y0 + box.y1) / 2 - h / 2, w, h });
    // Only on an explicit fit request.
  }, [props.fitKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const mmPerPx = useCallback(() => view.w / pxW, [view.w, pxW]);

  const toPlan = useCallback((e: { clientX: number; clientY: number }): Pt => {
    const el = svg.current!;
    const pt = el.createSVGPoint();
    pt.x = e.clientX;
    pt.y = e.clientY;
    const key = el.getAttribute('viewBox') ?? '';
    if (!ctm.current || ctm.current.key !== key) {
      const m = el.getScreenCTM();
      ctm.current = m ? { key, inv: m.inverse() } : null;
    }
    const p = ctm.current ? pt.matrixTransform(ctm.current.inv) : pt;
    return { x: p.x, y: p.y };
  }, []);

  // The selection by kind, as stable sets so the static layer only redraws when it changes.
  const {
    selectedRooms,
    selectedWalls,
    selectedOpenings,
    selectedDims,
    selectedNotes,
    selectedColumns,
  } = useMemo(() => {
    const of = (k: SelectionItem['kind']) =>
      new Set(selection.items.filter((x) => x.kind === k).map((x) => x.id));
    return {
      selectedRooms: of('room'),
      selectedWalls: of('wall'),
      selectedOpenings: of('opening'),
      selectedDims: of('dimension'),
      selectedNotes: of('annotation'),
      selectedColumns: of('column'),
    };
  }, [selection]);
  const single = singleItem(selection);
  // BF-090: furniture is drawn and picked only while PLAN_STUDIO_FURNITURE is on.
  const furnitureOn = useFurnitureOn();

  // Nodes, walls and rooms by place, rebuilt only when the plan changes.
  const index = useMemo(() => buildPlanSpatialIndex(plan.nodes, analysis), [plan.nodes, analysis]);
  // DS-029: a hidden walls layer is not hit-tested, so nothing snaps to it.
  const wallsShown = isLayerVisible(plan, 'walls');
  const look = useCallback(
    () => (wallsShown ? lookupsFor(index, plan.nodes, analysis) : NO_LOOKUPS),
    [wallsShown, index, plan.nodes, analysis],
  );

  /** Snaps a point with the engine's drawing rules (DS-013, D-DS-107). */
  const snapPoint = useCallback(
    (p: Pt, from: Pt | null, alt: boolean) =>
      snapWith(look(), p, from, alt, {
        snapOn,
        tol: SNAP_PX * mmPerPx(),
        gridMm,
        angleStep: props.angleStep,
      }),
    [look, snapOn, mmPerPx, gridMm, props.angleStep],
  );

  /** Snapping for drawing: PS-1's rules, then, for a first corner (no chain to follow) that
   * found no corner or wall, alignment guides (D-DS-043). Alt turns both off. */
  const drawSnap = (raw: Pt, from: Pt | null, alt: boolean) => {
    const r = snapPoint(raw, from, alt);
    if (from || alt || r.label || (tool !== 'wall' && tool !== 'room'))
      return { ...r, lines: [] as GuideLine[] };
    const g = alignmentGuides(index, [r.p], { tol: SNAP_PX * mmPerPx(), extent: viewRect() });
    const p = snapOn ? { x: Math.round(r.p.x + g.dx), y: Math.round(r.p.y + g.dy) } : r.p;
    return { p, label: g.lines.length ? 'in line' : null, lines: g.lines };
  };

  /** Snapping for the measure and dimension tools: corners, wall faces and centre lines, grid. */
  const measureSnap = (raw: Pt, alt: boolean) =>
    snapMeasurePoint(look(), raw, alt, {
      snapOn,
      tol: SNAP_PX * mmPerPx(),
      gridMm,
    });

  /** A dimension line's offset, on the grid step while snapping (10 mm otherwise). */
  const stepOffset = (o: number, alt: boolean) => {
    const step = snapOn && !alt ? gridMm : 10;
    return Math.max(-20_000, Math.min(20_000, Math.round(o / step) * step));
  };

  /** The wall under a point and where along it, for doors and windows. */
  const wallAt = useCallback((p: Pt) => wallAtWith(look(), p, 8 * mmPerPx()), [look, mmPerPx]);

  const endLive = useRef<() => void>(() => {});

  // Escape ends a wall chain or a drag. A drag or a box selection in progress is cancelled
  // without also clearing the selection (the editor's Escape), so this listens first.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (drag.current) {
          drag.current = null;
          e.stopImmediatePropagation();
        }
        setChain(null);
        setDragStart(null);
        setKbCursor(null);
        setMeasure([]);
        setDimPts([]);
        setChainOffset(null);
        setDraft(null);
        setMarquee(null);
        setPreview(null);
        setGuides([]);
        endLive.current();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [setDraft]);

  // Space held turns a left drag into a pan (D-DS-038).
  useEffect(() => {
    const typing = (e: KeyboardEvent) =>
      e.target instanceof Element &&
      !!e.target.closest('input, textarea, select, [contenteditable="true"]');
    const down = (e: KeyboardEvent) => {
      if (e.key !== ' ' || typing(e)) return;
      space.current = true;
      if (e.target === svg.current || e.target === document.body) e.preventDefault();
    };
    const up = (e: KeyboardEvent) => {
      if (e.key === ' ') space.current = false;
    };
    const blur = () => {
      space.current = false;
    };
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    window.addEventListener('blur', blur);
    return () => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
      window.removeEventListener('blur', blur);
    };
  }, []);

  useEffect(() => {
    const hints: Record<Tool, string | null> = {
      select: SELECT_HINT,
      wall: 'Click to start a wall, click again for each corner. Double-click or Esc to finish. Alt turns snapping off.',
      room: 'Drag a rectangle to add a room with four walls.',
      door: 'Click on a wall to add a 900 mm door. The side you click is the side it opens into.',
      window: 'Click on a wall to add a 1,200 mm window.',
      measure:
        'Click two points to measure. Shift-click adds points for a running total. Nothing in the plan changes.',
      dimension:
        'Click two points, then a third to place the dimension line. Hold Shift on the third click to carry on in a chain. Esc ends.',
      note: 'Click where the note goes; on a room or wall it is attached and moves with it.',
      pan: 'Drag to move around. Scroll to zoom. In other tools, hold Space and drag.',
      calibrate: 'Click the two ends of a length printed on your plan, then type that length.',
      column:
        'Type the column width and depth in the toolbar, then click where its centre goes. Tatva draws columns; it does not size them.',
      stair:
        'Press where the stair starts (its foot), drag the way it goes up, and release. Its opening is cut in the floor above.',
    };
    props.onHint(hints[tool]);
  }, [tool]); // eslint-disable-line react-hooks/exhaustive-deps

  const viewRect = () => ({ x0: view.x, y0: view.y, x1: view.x + view.w, y1: view.y + view.h });

  // ---- Live checks while dragging (DS-028 sub-task 10, D-DS-042). ----
  const liveCost = useRef(0);
  const liveFrame = useRef<number | null>(null);
  const liveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastWarn = useRef<string | null>(null);
  const warn = (text: string | null) => {
    if (text === lastWarn.current) return;
    lastWarn.current = text;
    props.onWarn(text);
  };
  const cancelLive = () => {
    if (liveFrame.current !== null) cancelAnimationFrame(liveFrame.current);
    if (liveTimer.current !== null) clearTimeout(liveTimer.current);
    liveFrame.current = null;
    liveTimer.current = null;
  };

  /** The command a release would apply, and the plan it gives. A room drag that would bend a
   * wall slides along one axis instead (the larger part of the move first). Throws the refusal. */
  const resolve = (cmd: PlanCommand): { cmd: PlanCommand; next: PlanScene } => {
    if (cmd.type !== 'move_room') return { cmd, next: applyPlanCommand(plan, cmd) };
    const { dx_mm: dx, dy_mm: dy } = cmd;
    const tries: [number, number][] = [[dx, dy]];
    const axes: [number, number][] =
      Math.abs(dx) >= Math.abs(dy)
        ? [
            [dx, 0],
            [0, dy],
          ]
        : [
            [0, dy],
            [dx, 0],
          ];
    for (const t of axes) if ((t[0] || t[1]) && (t[0] !== dx || t[1] !== dy)) tries.push(t);
    let first: unknown = null;
    for (const [x, y] of tries) {
      const c: PlanCommand = { ...cmd, dx_mm: x, dy_mm: y };
      try {
        return { cmd: c, next: applyPlanCommand(plan, c) };
      } catch (err) {
        first ??= err;
      }
    }
    throw first;
  };

  const runLive = () => {
    liveFrame.current = null;
    liveTimer.current = null;
    const d = drag.current;
    const cmd = draftRef.current;
    if (!d || !cmd || !d.moved) return;
    const t0 = performance.now();
    let warnings: LiveWarning[] = [];
    let refused: string | null = null;
    try {
      const r = resolve(cmd);
      if (r.cmd !== cmd && r.cmd.type === 'move_room' && d.kind === 'room') {
        // Show where the room will really go.
        setPreview({ x: d.x, y: d.y, walls: d.walls, dx: r.cmd.dx_mm, dy: r.cmd.dy_mm });
      }
      warnings = liveWarnings(r.next, newFindings(props.findings, validatePlan(r.next)));
    } catch (err) {
      refused = err instanceof PlanCommandError ? err.message : 'That move cannot be made.';
    }
    liveCost.current = performance.now() - t0;
    setLive((l) => (l.length || warnings.length ? warnings : l));
    warn(refused ?? (warnings.length ? warnings.map((w) => w.text).join(' ') : null));
  };
  const runLiveRef = useRef(runLive);
  useLayoutEffect(() => {
    runLiveRef.current = runLive;
    endLive.current = () => {
      cancelLive();
      setLive((l) => (l.length ? [] : l));
      warn(null);
    };
  });
  /** Once a frame while checks are quick; on a 120 ms pause when they are not. */
  const scheduleLive = () => {
    cancelLive();
    if (liveCost.current <= LIVE_FRAME_BUDGET_MS)
      liveFrame.current = requestAnimationFrame(() => runLiveRef.current());
    else liveTimer.current = setTimeout(() => runLiveRef.current(), LIVE_PAUSE_MS);
  };
  useEffect(() => () => cancelLive(), []);

  /** One pointer move, exactly as PS-1 handled it; called for each queued move in order. */
  const handleMove = (e: Move) => {
    if (pan.current) {
      const k = view.w / Math.max(1, svg.current!.clientWidth);
      const v = pan.current.view;
      setView({
        ...v,
        x: v.x - (e.clientX - pan.current.sx) * k,
        y: v.y - (e.clientY - pan.current.sy) * k,
      });
      return;
    }
    const raw = toPlan(e);
    const d = drag.current;
    if (d) {
      if (dist(raw, d.start) < 3 * mmPerPx() && !d.moved) return;
      d.moved = true;
      if (d.kind === 'marquee') {
        setMarquee({ a: d.start, b: raw });
        return;
      }
      if (d.kind === 'group' || d.kind === 'room') {
        const step = snapOn && !e.altKey ? gridMm : 10;
        let dx = Math.round((raw.x - d.start.x) / step) * step;
        let dy = Math.round((raw.y - d.start.y) / step) * step;
        let lines: GuideLine[] = [];
        if (!e.altKey) {
          const g = alignmentGuides(
            index,
            boxGuidePoints(d.points.map((q) => ({ x: q.x + dx, y: q.y + dy }))),
            {
              tol: SNAP_PX * mmPerPx(),
              extent: viewRect(),
              excludeNodes: d.kind === 'group' ? d.nodes : new Set([...d.x, ...d.y]),
              excludeRooms: d.kind === 'room' ? new Set([d.id]) : selectedRooms,
            },
          );
          if (snapOn) {
            dx = Math.round(dx + g.dx);
            dy = Math.round(dy + g.dy);
          }
          lines = g.lines;
        }
        setGuides(lines);
        if (dx === d.dx && dy === d.dy) return;
        d.dx = dx;
        d.dy = dy;
        if (d.kind === 'group') {
          setDraft({ type: 'move_elements', node_ids: [...d.nodes], dx_mm: dx, dy_mm: dy });
          setPreview({ x: d.nodes, y: d.nodes, walls: d.walls, dx, dy });
        } else {
          setDraft({ type: 'move_room', id: d.id, dx_mm: dx, dy_mm: dy });
          setPreview({ x: d.x, y: d.y, walls: d.walls, dx, dy });
        }
        scheduleLive();
        return;
      }
      if (d.kind === 'node') {
        const snapped = snapPoint(raw, null, e.altKey);
        let p = snapped.p;
        // Guides line a corner up with others when it has not snapped to a corner or wall.
        let lines: GuideLine[] = [];
        if (!e.altKey && !snapped.label) {
          const g = alignmentGuides(index, [p], {
            tol: SNAP_PX * mmPerPx(),
            extent: viewRect(),
            excludeNodes: new Set([d.id]),
          });
          if (snapOn) p = { x: Math.round(p.x + g.dx), y: Math.round(p.y + g.dy) };
          lines = g.lines;
        }
        setGuides(lines);
        setDraft({ type: 'move_node', id: d.id, x_mm: p.x, y_mm: p.y });
        scheduleLive();
      } else if (d.kind === 'opening') {
        const o = plan.openings.find((x) => x.id === d.id);
        const w = o && analysis.walls.get(o.wall_id);
        if (o && w) {
          const t = Math.max(
            o.width_mm / 2,
            Math.min(w.length_mm - o.width_mm / 2, projectOnWall(w, raw).t),
          );
          setDraft({
            type: 'update_opening',
            id: o.id,
            patch: { offset_mm: Math.round(t / 10) * 10 },
          });
          scheduleLive();
        }
      } else if (d.kind === 'furniture') {
        // MVP-T20: on the grid step (Alt for 10 mm), through move_furniture, with the live
        // checks (walking space, door swings, walls) from the furniture findings as it goes.
        const f = plan.furniture.find((x) => x.id === d.id);
        if (f) {
          const step = snapOn && !e.altKey ? gridMm : 10;
          const dx = Math.round((raw.x - d.start.x) / step) * step;
          const dy = Math.round((raw.y - d.start.y) / step) * step;
          setDraft({
            type: 'move_furniture',
            id: f.id,
            to: { x_mm: f.x_mm + dx, y_mm: f.y_mm + dy },
          });
          scheduleLive();
        }
      } else if (d.kind === 'annotation') {
        const note = plan.annotations.find((x) => x.id === d.id);
        if (note) {
          const step = snapOn && !e.altKey ? gridMm : 10;
          const dx = Math.round((raw.x - d.start.x) / step) * step;
          const dy = Math.round((raw.y - d.start.y) / step) * step;
          setDraft({
            type: 'update_annotation',
            id: note.id,
            patch: { at: { x_mm: note.at.x_mm + dx, y_mm: note.at.y_mm + dy } },
          });
        }
      } else if (d.kind === 'dimension') {
        const dim = plan.dimensions.find((x) => x.id === d.id);
        const g = dim && dimensionGeom(plan, dim);
        if (dim && g) {
          // The offset is measured square to the dimension's own direction.
          const q = { x: g.lb.x - g.la.x + g.a.x, y: g.lb.y - g.la.y + g.a.y };
          setDraft({
            type: 'update_dimension',
            id: dim.id,
            patch: { offset_mm: stepOffset(offsetFor(g.a, q, raw), e.altKey) },
          });
        }
      } else if (d.kind === 'wall') {
        const w = analysis.walls.get(d.id);
        if (w) {
          // Walls move square to themselves, on the grid step.
          const n = { x: -w.dir.y, y: w.dir.x };
          const s = (raw.x - d.start.x) * n.x + (raw.y - d.start.y) * n.y;
          const step = snapOn && !e.altKey ? gridMm : 10;
          const off = Math.round(s / step) * step;
          setDraft({
            type: 'move_wall',
            id: d.id,
            dx_mm: Math.round(n.x * off),
            dy_mm: Math.round(n.y * off),
          });
          scheduleLive();
        }
      }
      return;
    }
    if (tool === 'measure' || tool === 'dimension') {
      const m = measureSnap(raw, e.altKey);
      setCursor(m.p);
      setGuides((g) => (g.length ? [] : g));
      return;
    }
    const { p, label, lines } = drawSnap(raw, tool === 'wall' ? chain : null, e.altKey);
    setCursor(p);
    setGuides((g) => (g.length || lines.length ? lines : g));
    if (tool === 'wall' && chain) {
      // DS-013: "3,600 mm at 30 degrees, parallel to wall w3" (angles per D-DS-105).
      const length = dist(chain, p);
      const angle =
        length > 0
          ? Math.round(directionDeg({ x: p.x - chain.x, y: p.y - chain.y }) * 10) / 10
          : null;
      props.onHint(
        `${len(length, units)}${angle !== null ? ` at ${angle} degrees` : ''}${label ? `, ${label}` : ''}. Click to place or type a length, Esc to finish.`,
      );
      props.onChain?.({ from: chain, length_mm: length, angle_deg: angle, label });
    }
  };

  // Moves wait for the next animation frame; any other pointer event handles them first.
  const queue = useRef<Move[]>([]);
  const frame = useRef<number | null>(null);
  const handleMoveRef = useRef(handleMove);
  useLayoutEffect(() => {
    handleMoveRef.current = handleMove;
  });
  const flushMoves = useCallback(() => {
    if (frame.current !== null) {
      cancelAnimationFrame(frame.current);
      frame.current = null;
    }
    const moves = queue.current;
    queue.current = [];
    for (const m of moves) handleMoveRef.current(m);
  }, []);
  useEffect(
    () => () => {
      if (frame.current !== null) cancelAnimationFrame(frame.current);
    },
    [],
  );

  const queueMove = (e: RPointerEvent<SVGSVGElement>) => {
    queue.current.push({ clientX: e.clientX, clientY: e.clientY, altKey: e.altKey });
    if (frame.current === null)
      frame.current = requestAnimationFrame(() => {
        frame.current = null;
        flushMoves();
      });
  };

  const onWheel = (e: React.WheelEvent) => {
    flushMoves();
    const p = toPlan(e);
    const k = Math.exp(Math.sign(e.deltaY) * 0.12);
    const w = Math.min(200_000, Math.max(1_000, view.w * k));
    const h = (view.h * w) / view.w;
    setView({
      x: p.x - ((p.x - view.x) * w) / view.w,
      y: p.y - ((p.y - view.y) * h) / view.h,
      w,
      h,
    });
  };

  /** DS-029: tools that would change a locked or hidden layer say so and do nothing. */
  const blockedByLayers = () => {
    const needs: Partial<Record<Tool, PlanLayerSystemKey[]>> = {
      wall: ['walls'],
      room: ['walls', 'rooms'],
      door: ['walls', 'openings'],
      window: ['walls', 'openings'],
    };
    for (const key of needs[tool] ?? []) {
      const st = layerState(plan, key);
      if (st.locked) {
        props.onHint(lockedMessage(st.name));
        return true;
      }
      if (!st.visible) {
        props.onHint(`The ${st.name.toLowerCase()} layer is hidden. Show it in Layers first.`);
        return true;
      }
    }
    return false;
  };

  /** The Wall tool places a corner at `p` (a click, or Enter at the keyboard cursor). */
  const placeWallPoint = (p: Pt) => {
    if (chain && dist(chain, p) >= 100) {
      props.onCommand({
        type: 'add_wall',
        a: chain,
        b: p,
        source: tracedSource(plan),
        snap_mm: 2,
      });
      setChain(p);
    } else setChain(p);
  };

  // DS-013: the typed fields follow the chain; a typed length places the next corner exactly.
  const onChain = props.onChain;
  useEffect(() => {
    onChain?.(chain ? { from: chain, length_mm: null, angle_deg: null, label: null } : null);
  }, [chain, onChain]);
  /** The Room box tool finishes a rectangle from `dragStart` to `q`. */
  const finishRoom = (start: Pt, q: Pt) => {
    const x = Math.min(start.x, q.x);
    const y = Math.min(start.y, q.y);
    const w = Math.abs(q.x - start.x);
    const h = Math.abs(q.y - start.y);
    setDragStart(null);
    if (w >= 600 && h >= 600) {
      props.onCommand({
        type: 'add_rect_room',
        x_mm: x,
        y_mm: y,
        w_mm: w,
        h_mm: h,
        name: `Room ${plan.rooms.length + 1}`,
        room_type: 'other',
        source: tracedSource(plan),
      });
    } else props.onHint('A room needs at least 600 mm each way.');
  };

  const pointerDownCore = (e: DownEv) => {
    flushMoves();
    spaceSelect.current = false;
    svg.current?.focus();
    const raw = toPlan(e);
    // Pan: the Pan tool, the middle button, or Space held (D-DS-038). Shift-drag no longer pans.
    if (tool === 'pan' || e.button === 1 || (e.button === 0 && space.current)) {
      pan.current = { sx: e.clientX, sy: e.clientY, view };
      (e.target as Element).setPointerCapture?.(e.pointerId);
      return;
    }
    if (e.button !== 0) return;
    const { p } = drawSnap(raw, chain, e.altKey);
    if (blockedByLayers()) return;
    if (tool === 'wall') {
      placeWallPoint(p);
      return;
    }
    if (tool === 'room') {
      setDragStart(drawSnap(raw, null, e.altKey).p);
      (e.target as Element).setPointerCapture?.(e.pointerId);
      return;
    }
    if (tool === 'stair') {
      // DS-015: the foot is where the press lands (snapped to the grid); release sets the way up.
      const st = layerState(plan, 'stairs');
      if (st.locked) {
        props.onHint(lockedMessage(st.name));
        return;
      }
      if (!st.visible) {
        props.onHint('The stairs layer is hidden. Show it in Layers to add stairs.');
        return;
      }
      const step = snapOn && !e.altKey ? gridMm : 10;
      stairStart.current = {
        x: Math.round(raw.x / step) * step,
        y: Math.round(raw.y / step) * step,
      };
      (e.target as Element).setPointerCapture?.(e.pointerId);
      props.onHint('Drag the way the stair goes up, then release.');
      return;
    }
    if (tool === 'door' || tool === 'window') {
      const hit = wallAt(raw);
      if (!hit) {
        props.onHint('Click on a wall.');
        return;
      }
      const door = tool === 'door';
      props.onCommand({
        type: 'add_opening',
        opening: {
          wall_id: hit.id,
          kind: door ? 'door' : 'window',
          offset_mm: Math.round(hit.t / 50) * 50,
          width_mm: door ? 900 : 1_200,
          height_mm: door ? 2_100 : 1_200,
          sill_mm: door ? 0 : 900,
          swing: door ? 'left' : 'none',
          side: hit.off >= 0 ? 1 : -1,
          source: 'user',
        },
      });
      return;
    }
    if (tool === 'calibrate') {
      const next = measure.length >= 2 ? [p] : [...measure, p];
      setMeasure(next);
      if (next.length === 2) props.onCalibrate(next[0]!, next[1]!);
      return;
    }
    if (tool === 'measure') {
      // Shift-click adds a point to a running total; a plain click after two starts again.
      const q = measureSnap(raw, e.altKey).p;
      setMeasure((m) => (e.shiftKey && m.length ? [...m, q] : m.length >= 2 ? [q] : [...m, q]));
      return;
    }
    if (tool === 'column') {
      // DS-014: columns are drawn, never sized: the size comes from the toolbar fields.
      const st = layerState(plan, 'walls');
      if (st.locked) {
        props.onHint(lockedMessage(st.name));
        return;
      }
      if (!st.visible) {
        props.onHint('The walls layer is hidden. Show it in Layers to add columns.');
        return;
      }
      if (!props.columnSize) {
        props.onHint(
          'Type the column width and depth in the toolbar first. Tatva does not size columns.',
        );
        return;
      }
      if (plan.columns.length >= PlanLimits.columns) {
        props.onHint(`A plan can hold ${PlanLimits.columns} columns.`);
        return;
      }
      const step = snapOn && !e.altKey ? gridMm : 10;
      props.onCommand({
        type: 'add_column',
        x_mm: Math.round(raw.x / step) * step,
        y_mm: Math.round(raw.y / step) * step,
        width_mm: props.columnSize.width_mm,
        depth_mm: props.columnSize.depth_mm,
      });
      return;
    }
    if (tool === 'note') {
      const st = layerState(plan, 'annotations');
      if (st.locked) {
        props.onHint(lockedMessage(st.name));
        return;
      }
      if (!st.visible) {
        props.onHint('The notes layer is hidden. Show it in Layers to add notes.');
        return;
      }
      if (plan.annotations.length >= PlanLimits.annotations) {
        props.onHint(NOTE_LIMIT_MESSAGE);
        return;
      }
      const t = e.target as Element;
      const k = t.getAttribute('data-kind');
      const tid = t.getAttribute('data-id');
      const target =
        tid && (k === 'room' || k === 'wall' || k === 'opening') ? { kind: k, id: tid } : null;
      const step = snapOn && !e.altKey ? gridMm : 10;
      props.onNoteAt?.(
        { x: Math.round(raw.x / step) * step, y: Math.round(raw.y / step) * step },
        target,
      );
      return;
    }
    if (tool === 'dimension') {
      const st = layerState(plan, 'dimensions');
      if (st.locked) {
        props.onHint(lockedMessage(st.name));
        return;
      }
      if (!st.visible) {
        props.onHint('The dimensions layer is hidden. Show it in Layers to add dimensions.');
        return;
      }
      const q = measureSnap(raw, e.altKey).p;
      const first = dimPts[0];
      if (first && dist(first, q) < MIN_DIMENSION_MM) {
        props.onHint('Pick a second point away from the first.');
        return;
      }
      // In a chain the next point places the next dimension on the same line.
      if (first && chainOffset !== null) {
        props.onCommand({
          type: 'add_dimension',
          a: anchorAt(plan, first),
          b: anchorAt(plan, q),
          offset_mm: chainOffset,
        });
        if (e.shiftKey) setDimPts([q]);
        else {
          setDimPts([]);
          setChainOffset(null);
        }
        return;
      }
      if (dimPts.length < 2) {
        setDimPts([...dimPts, q]);
        return;
      }
      const [a, b] = dimPts as [Pt, Pt];
      const offset = stepOffset(offsetFor(a, b, raw), e.altKey);
      props.onCommand({
        type: 'add_dimension',
        a: anchorAt(plan, a),
        b: anchorAt(plan, b),
        offset_mm: offset,
      });
      if (e.shiftKey) {
        setDimPts([b]);
        setChainOffset(offset);
        props.onHint('Chain: click the next point. Shift-click carries on; Esc ends.');
      } else setDimPts([]);
      return;
    }
    // Select: what was hit carries data attributes.
    const target = e.target as Element;
    const kind = target.getAttribute('data-kind');
    const id = target.getAttribute('data-id');
    const capture = () => target.setPointerCapture?.(e.pointerId);
    const toggle = e.shiftKey || e.metaKey || e.ctrlKey;
    if (kind === 'node' && id) {
      drag.current = { kind: 'node', id, start: raw, moved: false };
      capture();
      return;
    }
    if ((kind === 'stair' || kind === 'void') && id) {
      // DS-015: a stair or floor opening is picked here and changed in the inspector.
      props.onSelect(EMPTY_SELECTION);
      props.onPickPart?.({ kind, id });
      return;
    }
    if (kind === 'furniture' && id) {
      // BF-090: a piece is picked here and turned or removed in the inspector or by keys.
      // MVP-T20: pressing on a piece that is not locked also starts a drag; a press without a
      // move only selects it.
      props.onSelect(selectOne({ kind, id }));
      const f = plan.furniture.find((x) => x.id === id);
      if (f && !f.locked) {
        drag.current = { kind, id, start: raw, moved: false };
        // A press sent by a script (no live pointer) cannot be captured; the drag still works.
        try {
          capture();
        } catch {
          /* no live pointer to capture */
        }
      }
      return;
    }
    if (kind === 'column' && id) {
      // DS-014: a column is picked here and moved or sized in the inspector.
      const item: SelectionItem = { kind, id };
      props.onSelect(toggle ? toggleSelection(selection, item) : selectOne(item));
      return;
    }
    if ((kind === 'dimension' || kind === 'annotation') && id) {
      const item: SelectionItem = { kind, id };
      if (toggle) {
        props.onSelect(toggleSelection(selection, item));
        return;
      }
      props.onSelect(selectOne(item));
      drag.current = { kind, id, start: raw, moved: false };
      capture();
      return;
    }
    if ((kind === 'opening' || kind === 'wall' || kind === 'room') && id) {
      const item: SelectionItem = { kind, id };
      if (toggle) {
        props.onSelect(toggleSelection(selection, item));
        return;
      }
      if (selection.items.length > 1 && isSelected(selection, item)) {
        // Dragging any selected item moves the whole set.
        const nodes = new Set(nodesOf(plan, analysis, selection));
        if (!nodes.size) {
          props.onHint('Drag doors and windows one at a time, along their wall.');
          return;
        }
        drag.current = {
          kind: 'group',
          start: raw,
          moved: false,
          nodes,
          walls: [...analysis.walls.values()].filter(
            (w) => nodes.has(w.wall.a) || nodes.has(w.wall.b),
          ),
          points: plan.nodes.filter((n) => nodes.has(n.id)).map((n) => ({ x: n.x_mm, y: n.y_mm })),
          dx: 0,
          dy: 0,
          item,
        };
        props.onHint(
          `Drag to move ${selection.items.length} items. Alt turns snapping off. Esc cancels.`,
        );
        capture();
        return;
      }
      if (kind === 'room') {
        const one = singleItem(selection);
        if (one?.kind === 'room' && one.id === id) {
          // A selected room drags as a room (D-DS-040).
          let carried: { x: string[]; y: string[] };
          try {
            carried = roomDragNodes(plan, id, analysis);
          } catch (err) {
            props.onHint(err instanceof PlanCommandError ? err.message : null);
            return;
          }
          const x = new Set(carried.x);
          const y = new Set(carried.y);
          const g = analysis.rooms.find((r) => r.room.id === id);
          drag.current = {
            kind: 'room',
            id,
            start: raw,
            moved: false,
            x,
            y,
            walls: [...analysis.walls.values()].filter(
              (w) => x.has(w.wall.a) || x.has(w.wall.b) || y.has(w.wall.a) || y.has(w.wall.b),
            ),
            points: g?.polygon ?? [],
            dx: 0,
            dy: 0,
          };
          props.onHint(
            `Drag to move ${g?.room.name ?? 'the room'}; neighbours give or take. Alt turns snapping off. Esc cancels.`,
          );
          capture();
          return;
        }
        props.onSelect(selectOne(item));
        return;
      }
      props.onSelect(selectOne(item));
      drag.current = { kind, id, start: raw, moved: false };
      capture();
      return;
    }
    // Empty canvas: a box selection; Shift adds to the set (D-DS-038, D-DS-039).
    drag.current = { kind: 'marquee', start: raw, moved: false, additive: toggle };
    capture();
    if (e.shiftKey && !readFlag(PAN_HINT_KEY)) {
      writeFlag(PAN_HINT_KEY, true);
      props.onHint(
        'Pan now uses Space and drag (or the middle button, or the Pan tool). Shift and drag adds to the selection.',
      );
    }
  };

  /** What a box selection picks. Left to right: what is wholly inside. Right to left: what it
   * touches (D-DS-039). */
  const marqueeItems = (a: Pt, b: Pt): SelectionItem[] => {
    const r = {
      x0: Math.min(a.x, b.x),
      y0: Math.min(a.y, b.y),
      x1: Math.max(a.x, b.x),
      y1: Math.max(a.y, b.y),
    };
    const crossing = b.x < a.x;
    const inside = (p: Pt) => p.x >= r.x0 && p.x <= r.x1 && p.y >= r.y0 && p.y <= r.y1;
    const centreRoom = index.roomAt({ x: (r.x0 + r.x1) / 2, y: (r.y0 + r.y1) / 2 });
    const rooms = analysis.rooms.filter((g) => {
      const poly = g.polygon;
      if (!poly) return false;
      if (!crossing) return poly.every(inside);
      return (
        centreRoom?.room.id === g.room.id ||
        poly.some((p, i) => segmentTouchesRect(p, poly[(i + 1) % poly.length]!, r))
      );
    });
    const touched = index.wallsInRect(r);
    const walls = crossing ? touched : touched.filter((w) => inside(w.a) && inside(w.b));
    const openings = analysis.openings.filter((o) => {
      if (!o.wall) return false;
      const p = pointAt(o.wall, o.opening.offset_mm - o.opening.width_mm / 2);
      const q = pointAt(o.wall, o.opening.offset_mm + o.opening.width_mm / 2);
      return crossing ? segmentTouchesRect(p, q, r) : inside(p) && inside(q);
    });
    // DS-029: nothing on a hidden or locked layer is picked.
    return hittable(plan, [
      ...rooms.map((g): SelectionItem => ({ kind: 'room', id: g.room.id })),
      ...walls.map((w): SelectionItem => ({ kind: 'wall', id: w.wall.id })),
      ...openings.map((o): SelectionItem => ({ kind: 'opening', id: o.opening.id })),
    ]);
  };

  /** Applies a finished move: a room drag slides along one axis if it must; with snap back on,
   * a move that would cut a room off is undone with the reason (D-DS-042). */
  const commit = (cmd: PlanCommand) => {
    if (cmd.type !== 'move_room' && !props.snapBack) {
      props.onCommand(cmd);
      return;
    }
    let c = cmd;
    try {
      const r = resolve(cmd);
      c = r.cmd;
      if (props.snapBack) {
        const cut = liveWarnings(
          r.next,
          newFindings(props.findings, validatePlan(r.next)).filter(
            (f) => f.rule_id === 'PL-GEO-04',
          ),
        );
        if (cut.length) {
          props.onToast(
            `Move undone: ${cut.map((w) => w.text.replace(/\.$/, '')).join('; ')}. To keep moves like this, turn off "Undo moves that cut off a room" in the plan panel.`,
          );
          return;
        }
      }
    } catch (err) {
      props.onToast(
        err instanceof PlanCommandError ? err.message : 'That change could not be made.',
      );
      return;
    }
    props.onCommand(c);
  };

  const pointerUpCore = (e: RPointerEvent<SVGSVGElement>) => {
    flushMoves();
    if (pan.current) {
      pan.current = null;
      return;
    }
    if (drag.current) {
      const d = drag.current;
      drag.current = null;
      if (d.kind === 'marquee') {
        setMarquee(null);
        if (!d.moved) {
          if (!d.additive) props.onSelect(EMPTY_SELECTION);
          return;
        }
        const items = marqueeItems(d.start, toPlan(e));
        props.onSelect(addToSelection(d.additive ? selection : EMPTY_SELECTION, items));
        return;
      }
      const current = draftRef.current;
      setGuides((g) => (g.length ? [] : g));
      if (d.kind === 'group' || d.kind === 'room') {
        setPreview(null);
        props.onHint(tool === 'select' ? SELECT_HINT : null);
        if (!d.moved && d.kind === 'group') props.onSelect(selectOne(d.item));
      }
      endLive.current();
      if (d.moved && current) commit(current);
      setDraft(null);
      return;
    }
    if (tool === 'room' && dragStart) finishRoom(dragStart, drawSnap(toPlan(e), null, e.altKey).p);
    if (tool === 'stair' && stairStart.current) {
      const foot = stairStart.current;
      stairStart.current = null;
      const q = toPlan(e);
      const dx = q.x - foot.x;
      const dy = q.y - foot.y;
      // A short drag goes up the sheet; otherwise the nearest quarter turn (D-DS-131).
      const rotation: 0 | 90 | 180 | 270 =
        Math.hypot(dx, dy) < 200
          ? 0
          : Math.abs(dx) > Math.abs(dy)
            ? dx > 0
              ? 90
              : 270
            : dy > 0
              ? 180
              : 0;
      props.onHint(null);
      props.onStairAt?.(foot, rotation);
    }
  };

  const onDoubleClick = (e: React.MouseEvent) => {
    flushMoves();
    if (tool === 'wall') setChain(null);
    const t = e.target as Element;
    const id = t.getAttribute('data-id');
    if (tool === 'select' && t.getAttribute('data-kind') === 'annotation' && id)
      props.onEditNote?.(id);
  };

  // ---- Tablet touch (DS-030, D-DS-095). ----
  const fingers = useRef(new Map<number, Finger>());
  /** A pinch in progress: the view, the screen matrix and the plan point under the fingers when
   * the second finger landed, and the fingers' spread then. */
  const pinch = useRef<{ view: View; inv: DOMMatrix | null; anchor: Pt; spread: number } | null>(
    null,
  );
  /** True from a second finger landing until every finger has lifted: no tool action. */
  const gestured = useRef(false);
  const press = useRef<{ timer: ReturnType<typeof setTimeout>; fired: boolean } | null>(null);
  const pendingTap = useRef<DownEv | null>(null);
  const lastTap = useRef<{ t: number; x: number; y: number } | null>(null);
  const [pressAt, setPressAt] = useState<Pt | null>(null);
  useEffect(
    () => () => {
      if (press.current) clearTimeout(press.current.timer);
    },
    [],
  );

  /** Drops whatever one finger had started: no command is applied. */
  const abandonToolAction = () => {
    drag.current = null;
    pan.current = null;
    pendingTap.current = null;
    setDraft(null);
    setMarquee(null);
    setPreview(null);
    setGuides((g) => (g.length ? [] : g));
    setDragStart(null);
    endLive.current();
  };
  const cancelPress = () => {
    if (press.current && !press.current.fired) clearTimeout(press.current.timer);
    if (press.current && !press.current.fired) press.current = null;
  };

  const planAt = (inv: DOMMatrix | null, c: Pt): Pt => {
    const el = svg.current!;
    const q = el.createSVGPoint();
    q.x = c.x;
    q.y = c.y;
    const r = inv ? q.matrixTransform(inv) : q;
    return { x: r.x, y: r.y };
  };

  const startPinch = () => {
    const [a, b] = [...fingers.current.values()];
    if (!a || !b) return;
    const m = svg.current?.getScreenCTM() ?? null;
    const inv = m ? m.inverse() : null;
    pinch.current = { view, inv, anchor: planAt(inv, midpoint(a, b)), spread: spread(a, b) };
  };

  // ---- BF-062: touch in the simple workspace (D-BF-0620, D-BF-0622). ----
  /** One finger in Simple mode: the view and the element under it when it went down. */
  const simpleFinger = useRef<{
    view: View;
    k: number;
    target: Element | null;
    /** BF-150: the long-press timer, and whether it already selected the thing. */
    timer: ReturnType<typeof setTimeout> | null;
    pressed: boolean;
  } | null>(null);
  /** BF-150: drops a pending long press (the finger moved, a second finger came, or it lifted). */
  const dropSimplePress = () => {
    const one = simpleFinger.current;
    if (one?.timer) {
      clearTimeout(one.timer);
      one.timer = null;
    }
  };
  /** When a finger last touched the canvas: a long press's own context menu is ignored in Simple. */
  const lastTouchAt = useRef(-Infinity);

  const simpleDown = (e: RPointerEvent<SVGSVGElement>) => {
    lastTouchAt.current = e.timeStamp;
    fingers.current.set(e.pointerId, { x: e.clientX, y: e.clientY, sx: e.clientX, sy: e.clientY });
    try {
      (e.target as Element).setPointerCapture?.(e.pointerId);
    } catch {
      // Not an active pointer (a synthetic event): the gesture still works without capture.
    }
    if (simpleGestureFor(fingers.current.size, undefined) === 'pinch') {
      // A second finger: pinch to zoom and pan; the first finger's tap or pan is dropped.
      dropSimplePress();
      simpleFinger.current = null;
      gestured.current = true;
      startPinch();
      return;
    }
    if (gestured.current) return;
    svg.current?.focus();
    const target = e.target as Element;
    const one: NonNullable<typeof simpleFinger.current> = {
      view,
      k: view.w / Math.max(1, svg.current?.clientWidth ?? 1),
      target,
      timer: null,
      pressed: false,
    };
    // BF-150 (D-BF-1502): a long press on a room, door or window selects it while the finger is
    // still down, so its card opens in the sheet; lifting the finger then does nothing more. On
    // empty space a long press does nothing (the browser's own menu stays off, D-BF-0622).
    const hit = simpleTapTarget(target.getAttribute('data-kind'), target.getAttribute('data-id'));
    if (hit)
      one.timer = setTimeout(() => {
        one.timer = null;
        if (simpleFinger.current !== one || gestured.current) return;
        const f = fingers.current.get(e.pointerId);
        if (!f || movedPast(f)) return;
        one.pressed = true;
        props.onSelect(selectOne(hit));
      }, LONG_PRESS_MS);
    simpleFinger.current = one;
  };

  const simpleMove = (e: RPointerEvent<SVGSVGElement>) => {
    lastTouchAt.current = e.timeStamp;
    const f = fingers.current.get(e.pointerId);
    if (f) {
      f.x = e.clientX;
      f.y = e.clientY;
    }
    if (gestured.current) {
      const p = pinch.current;
      const [a, b] = [...fingers.current.values()];
      if (p && a && b) {
        setView(
          pinchView(p.view, p.anchor, planAt(p.inv, midpoint(a, b)), p.spread / spread(a, b)),
        );
      }
      return;
    }
    const one = simpleFinger.current;
    if (!one || !f) return;
    // One finger pans the plan; it never draws a wall or drags a room.
    if (simpleGestureFor(fingers.current.size, f) === 'pan') {
      dropSimplePress();
      setView(panView(one.view, f.x - f.sx, f.y - f.sy, one.k));
    }
  };

  const simpleUp = (e: RPointerEvent<SVGSVGElement>) => {
    lastTouchAt.current = e.timeStamp;
    const f = fingers.current.get(e.pointerId);
    fingers.current.delete(e.pointerId);
    if (gestured.current) {
      pinch.current = null;
      if (fingers.current.size === 0) gestured.current = false;
      return;
    }
    dropSimplePress();
    const one = simpleFinger.current;
    simpleFinger.current = null;
    if (!one || !f || !isSimpleTap(f, false)) return;
    // A long press already selected the thing; the lift is not a tap too.
    if (one.pressed) {
      lastTap.current = null;
      return;
    }
    const now = e.timeStamp;
    const at = { x: e.clientX, y: e.clientY };
    if (isDoubleTap(lastTap.current, now, at)) {
      // A double tap zooms in one step about the tap point (the first tap already selected).
      lastTap.current = null;
      const p = toPlan({ clientX: at.x, clientY: at.y });
      setView((v) => zoomAboutPoint(v, SIMPLE_ZOOM_STEP, p));
      return;
    }
    lastTap.current = { t: now, ...at };
    const t = one.target;
    const hit = simpleTapTarget(
      t?.getAttribute('data-kind') ?? null,
      t?.getAttribute('data-id') ?? null,
    );
    props.onSelect(hit ? selectOne(hit) : EMPTY_SELECTION);
  };

  const simpleCancel = (e: RPointerEvent<SVGSVGElement>) => {
    lastTouchAt.current = e.timeStamp;
    fingers.current.delete(e.pointerId);
    dropSimplePress();
    simpleFinger.current = null;
    if (fingers.current.size === 0) {
      gestured.current = false;
      pinch.current = null;
    }
  };

  const onPointerDown = (e: RPointerEvent<SVGSVGElement>) => {
    if (e.pointerType !== 'touch') {
      pointerDownCore(e);
      return;
    }
    if (props.simpleTouch) {
      simpleDown(e);
      return;
    }
    fingers.current.set(e.pointerId, { x: e.clientX, y: e.clientY, sx: e.clientX, sy: e.clientY });
    (e.target as Element).setPointerCapture?.(e.pointerId);
    if (fingers.current.size >= 2) {
      // A second finger: a pinch and pan. Whatever the first finger started is dropped.
      cancelPress();
      abandonToolAction();
      gestured.current = true;
      startPinch();
      return;
    }
    if (gestured.current) return;
    svg.current?.focus();
    // A long press opens the context menu at the finger.
    const at = { clientX: e.clientX, clientY: e.clientY, target: e.target };
    press.current = {
      fired: false,
      timer: setTimeout(() => {
        if (!press.current) return;
        press.current.fired = true;
        abandonToolAction();
        openMenuAt(at.clientX, at.clientY, at.target as Element);
        setPressAt(toPlan(at));
      }, LONG_PRESS_MS),
    };
    if (TAP_TOOLS.has(tool)) {
      pendingTap.current = {
        clientX: e.clientX,
        clientY: e.clientY,
        button: 0,
        altKey: e.altKey,
        shiftKey: e.shiftKey,
        metaKey: e.metaKey,
        ctrlKey: e.ctrlKey,
        detail: 1,
        target: e.target,
        pointerId: e.pointerId,
      };
      return;
    }
    pointerDownCore(e);
  };

  const onPointerMove = (e: RPointerEvent<SVGSVGElement>) => {
    if (e.pointerType !== 'touch') {
      queueMove(e);
      return;
    }
    if (props.simpleTouch) {
      simpleMove(e);
      return;
    }
    const f = fingers.current.get(e.pointerId);
    if (f) {
      f.x = e.clientX;
      f.y = e.clientY;
      if (movedPast(f)) cancelPress();
    }
    if (gestured.current) {
      const p = pinch.current;
      const [a, b] = [...fingers.current.values()];
      if (p && a && b) {
        setView(
          pinchView(p.view, p.anchor, planAt(p.inv, midpoint(a, b)), p.spread / spread(a, b)),
        );
      }
      return;
    }
    if (press.current?.fired) return;
    // A finger aiming a tap tool moves the cursor preview; the tap lands where it lifts.
    if (pendingTap.current) {
      pendingTap.current = { ...pendingTap.current, clientX: e.clientX, clientY: e.clientY };
    }
    queueMove(e);
  };

  const onPointerUp = (e: RPointerEvent<SVGSVGElement>) => {
    if (e.pointerType !== 'touch') {
      pointerUpCore(e);
      return;
    }
    if (props.simpleTouch) {
      simpleUp(e);
      return;
    }
    fingers.current.delete(e.pointerId);
    cancelPress();
    if (gestured.current) {
      // One of two fingers lifted: the view change is kept and no tool action starts.
      pinch.current = null;
      if (fingers.current.size === 0) gestured.current = false;
      return;
    }
    if (press.current?.fired) {
      press.current = null;
      setPressAt(null);
      return;
    }
    press.current = null;
    const tap = pendingTap.current;
    pendingTap.current = null;
    if (tap) {
      // The event's own time, so a slow render between taps does not split a double tap.
      const now = e.timeStamp;
      const at = { x: e.clientX, y: e.clientY };
      // A double tap with the Wall tool ends the chain, as a double-click does.
      if (tool === 'wall' && isDoubleTap(lastTap.current, now, at)) {
        lastTap.current = null;
        setChain(null);
        props.onHint('Wall chain finished. Tap to start a new wall.');
        return;
      }
      lastTap.current = { t: now, ...at };
      pointerDownCore({ ...tap, clientX: e.clientX, clientY: e.clientY });
      return;
    }
    pointerUpCore(e);
  };

  /** The browser took the touch away (a system gesture): drop everything, change nothing. */
  const onPointerCancel = (e: RPointerEvent<SVGSVGElement>) => {
    if (e.pointerType !== 'touch') return;
    if (props.simpleTouch) {
      simpleCancel(e);
      return;
    }
    fingers.current.delete(e.pointerId);
    cancelPress();
    press.current = null;
    setPressAt(null);
    abandonToolAction();
    if (fingers.current.size === 0) {
      gestured.current = false;
      pinch.current = null;
    }
  };

  // BF-120 "Show on plan": the found elements' outlines, and their box panned into view.
  const highlightShapes = useMemo(
    () => highlightShapesOf(analysis, props.highlight?.ids ?? []),
    [props.highlight, analysis],
  );
  const lastHighlight = useRef(props.highlight?.key);
  useEffect(() => {
    const h = props.highlight;
    if (!h || h.key === lastHighlight.current) return;
    lastHighlight.current = h.key;
    setView((v) => panToShapes(v, highlightShapesOf(analysis, h.ids)));
  }, [props.highlight, analysis]);

  // The zoom buttons (single-pointer alternative to pinch, SC 2.5.1).
  const lastZoom = useRef(props.zoomRequest?.n);
  useEffect(() => {
    const z = props.zoomRequest;
    if (!z || z.n === lastZoom.current) return;
    lastZoom.current = z.n;
    setView((v) => zoomAboutCentre(v, z.factor));
  }, [props.zoomRequest]);

  /** The item under a point joins (or becomes) the selection, then the menu opens there. */
  const openMenuAt = (clientX: number, clientY: number, t: Element) => {
    const kind = t.getAttribute('data-kind');
    const id = t.getAttribute('data-id');
    if (
      id &&
      (kind === 'room' ||
        kind === 'wall' ||
        kind === 'opening' ||
        kind === 'annotation' ||
        kind === 'dimension') &&
      !isSelected(selection, { kind, id })
    )
      props.onSelect(selectOne({ kind, id }));
    props.onContextMenu?.({ clientX, clientY, at: toPlan({ clientX, clientY }) });
  };

  /** Right-click: the item under the pointer joins (or becomes) the selection, then the menu. */
  const onContextMenu = (e: React.MouseEvent<SVGSVGElement>) => {
    e.preventDefault();
    // BF-062: in Simple a long press does nothing extra (the browser's own menu after a finger
    // press is ignored); the context menu stays an Advanced tool for fingers.
    if (
      props.simpleTouch &&
      (fingers.current.size > 0 || e.timeStamp - lastTouchAt.current < 1_000)
    )
      return;
    flushMoves();
    if (press.current) {
      // A long press: the menu opens once, whether the browser or the timer says so first.
      if (press.current.fired) return;
      clearTimeout(press.current.timer);
      press.current.fired = true;
      abandonToolAction();
    }
    openMenuAt(e.clientX, e.clientY, e.target as Element);
  };

  // Shift+F10 or the Menu key: the menu opens at the middle of the selection, or of the view.
  const lastMenuKey = useRef(props.menuKey);
  useEffect(() => {
    if (props.menuKey === lastMenuKey.current) return;
    lastMenuKey.current = props.menuKey;
    const el = svg.current;
    if (!el) return;
    const pts: Pt[] = [];
    for (const it of selection.items) {
      if (it.kind === 'wall') {
        const w = analysis.walls.get(it.id);
        if (w) pts.push(pointAt(w, w.length_mm / 2));
      } else if (it.kind === 'room') {
        const r = analysis.rooms.find((x) => x.room.id === it.id);
        if (r) pts.push({ x: r.room.anchor.x_mm, y: r.room.anchor.y_mm });
      } else if (it.kind === 'opening') {
        const o = analysis.openings.find((x) => x.opening.id === it.id);
        if (o?.wall) pts.push(pointAt(o.wall, o.opening.offset_mm));
      } else if (it.kind === 'annotation') {
        const n = plan.annotations.find((x) => x.id === it.id);
        if (n) pts.push({ x: n.at.x_mm, y: n.at.y_mm });
      } else if (it.kind === 'dimension') {
        const dm = plan.dimensions.find((x) => x.id === it.id);
        const g = dm && dimensionGeom(plan, dm);
        if (g) pts.push({ x: (g.la.x + g.lb.x) / 2, y: (g.la.y + g.lb.y) / 2 });
      }
    }
    const at = pts.length
      ? {
          x: pts.reduce((s, p) => s + p.x, 0) / pts.length,
          y: pts.reduce((s, p) => s + p.y, 0) / pts.length,
        }
      : { x: view.x + view.w / 2, y: view.y + view.h / 2 };
    const m = el.getScreenCTM();
    const q = el.createSVGPoint();
    q.x = at.x;
    q.y = at.y;
    const c = m ? q.matrixTransform(m) : q;
    props.onContextMenu?.({
      clientX: c.x,
      clientY: c.y,
      at: { x: Math.round(at.x), y: Math.round(at.y) },
    });
  }, [props.menuKey]); // eslint-disable-line react-hooks/exhaustive-deps

  // ---- Keyboard model (DS-030, D-DS-090). ----
  const order = useMemo(
    () => readingOrder(plan, analysis, furnitureOn),
    [plan, analysis, furnitureOn],
  );
  // Keyboard focus on something that has gone (deleted, hidden, locked) is dropped.
  const focusItem = kbFocus && order.some((x) => sameItem(x, kbFocus)) ? kbFocus : null;

  /** Moves the keyboard focus ring, says what is there and keeps it in view. */
  const focusOn = (it: SelectionItem | null) => {
    if (!it) return;
    setKbFocus(it);
    props.onKeyboardFocus?.();
    const i = order.findIndex((x) => sameItem(x, it));
    const name = props.describe?.(it) ?? it.kind;
    props.announce?.(`${name}. ${i + 1} of ${order.length}.`);
    const c = itemCentre(plan, analysis, it);
    if (c) {
      const m = view.w * 0.1;
      if (
        c.x < view.x + m ||
        c.x > view.x + view.w - m ||
        c.y < view.y + m ||
        c.y > view.y + view.h - m
      )
        setView({ ...view, x: c.x - view.w / 2, y: c.y - view.h / 2 });
    }
  };

  /** The words for an element; a furniture piece by its accessible name (BF-090). */
  const describeFocus = (it: SelectionItem): string => {
    if (it.kind === 'furniture') {
      const f = plan.furniture.find((x) => x.id === it.id);
      if (f)
        return furnitureName(
          f,
          roomAt(analysis, { x: f.x_mm, y: f.y_mm })?.room.name ?? null,
          units,
        );
    }
    return props.describe?.(it) ?? it.kind;
  };

  /** Selects the focused element; with Shift it joins or leaves the selection. */
  const selectFocused = (additive: boolean) => {
    if (!focusItem) {
      props.announce?.('Nothing focused. Press J or an arrow key to move to a room, wall or door.');
      return;
    }
    const next = additive ? toggleSelection(selection, focusItem) : selectOne(focusItem);
    props.onSelect(next);
    const name = describeFocus(focusItem);
    props.announce?.(
      !additive
        ? `Selected: ${name}.`
        : isSelected(next, focusItem)
          ? `Added to the selection: ${name}. ${next.items.length} selected.`
          : `Taken out of the selection: ${name}. ${next.items.length} selected.`,
    );
  };

  /** Where the keyboard cursor starts: the open chain's end, else the middle of the view. */
  const cursorStart = (): Pt =>
    kbCursor ??
    chain ??
    dragStart ?? {
      x: Math.round((view.x + view.w / 2) / gridMm) * gridMm,
      y: Math.round((view.y + view.h / 2) / gridMm) * gridMm,
    };

  const onKeyDown = (e: React.KeyboardEvent<SVGSVGElement>) => {
    const arrow = e.key.startsWith('Arrow');
    const dirOf: Record<string, Direction> = {
      ArrowLeft: 'left',
      ArrowRight: 'right',
      ArrowUp: 'up',
      ArrowDown: 'down',
    };
    // Wall and Room box: arrows move a keyboard cursor on the grid step, Enter places a point.
    if ((tool === 'wall' || tool === 'room') && (arrow || e.key === 'Enter')) {
      e.preventDefault();
      e.stopPropagation();
      const at = cursorStart();
      if (arrow) {
        const step = gridMm * (e.shiftKey ? 10 : 1);
        const d = dirOf[e.key]!;
        const next = {
          x: at.x + (d === 'left' ? -step : d === 'right' ? step : 0),
          y: at.y + (d === 'up' ? -step : d === 'down' ? step : 0),
        };
        setKbCursor(next);
        setCursor(next);
        const from = tool === 'wall' ? chain : dragStart;
        props.announce?.(
          from
            ? `${len(dist(from, next), units)} from the last point.`
            : `Cursor at ${len(next.x, units)} across, ${len(next.y, units)} down.`,
        );
        return;
      }
      if (blockedByLayers()) return;
      setKbCursor(at);
      if (tool === 'wall') {
        placeWallPoint(at);
        props.announce?.(
          chain
            ? 'Corner placed. Arrows move on, Enter places the next corner, Escape finishes.'
            : 'First corner placed. Arrows move, Enter places the next corner.',
        );
      } else if (dragStart) finishRoom(dragStart, at);
      else {
        setDragStart(at);
        props.announce?.(
          'First corner of the room placed. Move to the opposite corner and press Enter.',
        );
      }
      return;
    }
    // J and K, or arrows with nothing selected: next and previous in reading order.
    // Alt and an arrow: the nearest element that way. Enter: select.
    const k = e.key.toLowerCase();
    const i = focusItem ? order.findIndex((x) => sameItem(x, focusItem)) : -1;
    const step = (by: number) => {
      if (!order.length) {
        props.announce?.('Nothing on the plan to move to yet.');
        return;
      }
      focusOn(
        order[i < 0 ? (by > 0 ? 0 : order.length - 1) : (i + by + order.length) % order.length]!,
      );
    };
    if (arrow && e.altKey) {
      e.preventDefault();
      e.stopPropagation();
      const from = focusItem ? itemCentre(plan, analysis, focusItem) : null;
      if (!from) {
        step(1);
        return;
      }
      const next = nearestInDirection(plan, analysis, order, from, dirOf[e.key]!, focusItem);
      if (next) focusOn(next);
      else props.announce?.(`Nothing further ${dirOf[e.key]}.`);
      return;
    }
    const noMods = !e.metaKey && !e.ctrlKey && !e.altKey;
    if (noMods && (k === 'j' || k === 'k')) {
      e.preventDefault();
      e.stopPropagation();
      step(k === 'j' ? 1 : -1);
      return;
    }
    if (arrow && noMods && !e.shiftKey && selection.items.length === 0) {
      e.preventDefault();
      e.stopPropagation();
      step(e.key === 'ArrowDown' || e.key === 'ArrowRight' ? 1 : -1);
      return;
    }
    if (e.key === 'Enter' && !e.metaKey && !e.ctrlKey) {
      e.preventDefault();
      e.stopPropagation();
      selectFocused(e.shiftKey);
      return;
    }
    if (e.key === ' ' && !e.repeat) spaceSelect.current = !!focusItem;
  };

  /** Space selects on release, unless it was held to pan with a drag (D-DS-038). */
  const onKeyUp = (e: React.KeyboardEvent<SVGSVGElement>) => {
    if (e.key !== ' ' || !spaceSelect.current) return;
    spaceSelect.current = false;
    selectFocused(e.shiftKey);
  };

  const onPointerLeave = () => {
    flushMoves();
    setCursor(null);
  };

  const fontMm = Math.max(120, Math.min(400, view.w / 60));
  const sw = mmPerPx();

  return (
    <>
      <p id={helpId} className={styles.srOnly}>
        J or the down arrow moves to the next room, wall or door; K or the up arrow to the previous.
        Alt and an arrow moves to the nearest one that way. Enter or Space selects; Shift and Enter
        adds to the selection. With something selected, arrows move it. The Wall and Room box tools
        use the arrows to move a cursor and Enter to place a corner. Shift and F10 opens the menu.
        Plan as a list, in the top bar, lists every room.
      </p>
      <svg
        ref={svg}
        id={props.domId}
        className={styles.svg}
        viewBox={`${view.x} ${view.y} ${view.w} ${view.h}`}
        role="application"
        aria-label="Floor plan canvas"
        aria-describedby={helpId}
        aria-activedescendant={
          focusItem ? elementDomId(idPrefix, focusItem.kind, focusItem.id) : undefined
        }
        tabIndex={0}
        onKeyDown={onKeyDown}
        onKeyUp={onKeyUp}
        onWheel={onWheel}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerCancel}
        onDoubleClick={onDoubleClick}
        onPointerLeave={onPointerLeave}
        onContextMenu={onContextMenu}
      >
        <Backdrop view={view} gridMm={gridMm} sw={sw} id={patternId} />
        {plan.site && props.showSite !== false ? (
          <>
            <SiteShapes site={plan.site} units={units} fontMm={fontMm} />
            {/* BF-042: the open space the house leaves, on the Site layer only. */}
            <OpenSpaceShape plan={plan} units={units} fontMm={fontMm} />
          </>
        ) : null}
        <StaticLayer
          plan={plan}
          analysis={analysis}
          units={units}
          warnRooms={props.warnRooms}
          underlayUrl={props.underlayUrl}
          selectedRooms={selectedRooms}
          selectedWalls={selectedWalls}
          selectedOpenings={selectedOpenings}
          selectedColumns={selectedColumns}
          fontMm={fontMm}
          idPrefix={idPrefix}
          ghost={ghostEl}
          roomLabelSizes={props.roomLabelSizes}
          crowdedSizes={props.crowdedSizes}
        />
        {props.vastuZones ? (
          <VastuZoneLayer
            grid={props.vastuZones.grid}
            show={props.vastuZones.show}
            focus={props.vastuZones.focus}
            fontMm={fontMm}
          />
        ) : null}
        {props.cabinets?.length ? (
          <g data-testid="cabinet-modules">
            {props.cabinets.map((m) => {
              const cx = m.poly.reduce((s, q) => s + q.x, 0) / m.poly.length;
              const cy = m.poly.reduce((s, q) => s + q.y, 0) / m.poly.length;
              return (
                <g key={m.module_id} data-module={m.kind} data-tier={m.tier}>
                  <polygon
                    className={
                      m.kind === 'filler'
                        ? styles.kitchenFiller
                        : m.tier === 'wall'
                          ? styles.kitchenModule
                          : styles.kitchenRun
                    }
                    strokeDasharray={m.tier === 'wall' ? '4 3' : undefined}
                    points={m.poly.map((q) => `${q.x},${q.y}`).join(' ')}
                  />
                  {m.tier === 'base' && m.kind !== 'filler' ? (
                    <text
                      className={styles.kitchenPointLabel}
                      x={cx}
                      y={cy}
                      fontSize={fontMm * 0.8}
                      textAnchor="middle"
                    >
                      {m.width_mm}
                    </text>
                  ) : null}
                </g>
              );
            })}
          </g>
        ) : null}
        {props.wetDrawing ? (
          <g aria-hidden="true" data-testid="wet-overlay">
            {props.wetDrawing.rooms.map((r) => (
              <polygon
                key={r.id}
                className={styles.wetRoom}
                points={r.poly.map((q) => `${q.x},${q.y}`).join(' ')}
              />
            ))}
            {props.wetDrawing.walls.map((w) => (
              <line
                key={w.id}
                className={styles.wetWall}
                x1={w.a.x}
                y1={w.a.y}
                x2={w.b.x}
                y2={w.b.y}
              />
            ))}
            {props.wetDrawing.kitchen ? (
              <g data-testid="kitchen-preview">
                {props.wetDrawing.kitchen.runs.map((poly, i) => (
                  <polygon
                    key={i}
                    className={styles.kitchenRun}
                    points={poly.map((q) => `${q.x},${q.y}`).join(' ')}
                  />
                ))}
                {props.wetDrawing.kitchen.modules.map((m, i) => (
                  <polygon
                    key={`m${i}`}
                    data-module={m.kind}
                    className={m.kind === 'filler' ? styles.kitchenFiller : styles.kitchenModule}
                    points={m.poly.map((q) => `${q.x},${q.y}`).join(' ')}
                  />
                ))}
                {props.wetDrawing.kitchen.points.map((pt) => (
                  <g key={pt.kind}>
                    <circle
                      className={styles.kitchenPoint}
                      cx={pt.at.x}
                      cy={pt.at.y}
                      r={fontMm * 0.5}
                    />
                    <text
                      className={styles.kitchenPointLabel}
                      x={pt.at.x}
                      y={pt.at.y - fontMm * 0.8}
                      fontSize={fontMm}
                      textAnchor="middle"
                    >
                      {WORK_POINT_LABEL[pt.kind]}
                    </text>
                  </g>
                ))}
              </g>
            ) : null}
          </g>
        ) : null}
        {props.spatialOverlay ? (
          <g aria-hidden="true" data-testid="spatial-overlay">
            {props.spatialOverlay.rooms.map((r) => (
              <g key={r.id}>
                <polygon
                  className={styles.spatialRoom}
                  data-colour={r.colour}
                  data-focus={r.focus ? 'true' : undefined}
                  points={r.poly.map((q) => `${q.x},${q.y}`).join(' ')}
                />
                <text
                  className={styles.spatialMarker}
                  data-colour={r.colour}
                  x={r.at.x}
                  y={r.at.y}
                  fontSize={fontMm * 1.4}
                  textAnchor="middle"
                  dominantBaseline="central"
                >
                  {r.marker}
                </text>
              </g>
            ))}
          </g>
        ) : null}
        {props.spatialSimOverlay ? (
          <g
            aria-hidden="true"
            data-testid="spatial-sim-overlay"
            data-kind={props.spatialSimOverlay.kind}
          >
            {props.spatialSimOverlay.rooms.map((r) => (
              <g key={r.id}>
                <polygon
                  className={styles.spatialSimRoom}
                  data-kind={props.spatialSimOverlay!.kind}
                  data-level={r.level}
                  points={r.poly.map((q) => `${q.x},${q.y}`).join(' ')}
                />
                {r.label ? (
                  <text
                    className={styles.spatialSimLabel}
                    x={r.at.x}
                    y={r.at.y}
                    fontSize={fontMm}
                    textAnchor="middle"
                    dominantBaseline="central"
                  >
                    {r.label}
                  </text>
                ) : null}
              </g>
            ))}
          </g>
        ) : null}
        {highlightShapes ? (
          <g aria-hidden="true" data-testid="plan-highlight">
            {highlightShapes.rooms.map((poly, i) => (
              <polygon
                key={`r${i}`}
                className={styles.planHighlight}
                points={poly.map((q) => `${q.x},${q.y}`).join(' ')}
              />
            ))}
            {highlightShapes.segs.map(([a, b], i) => (
              <line
                key={`s${i}`}
                className={styles.planHighlight}
                x1={a.x}
                y1={a.y}
                x2={b.x}
                y2={b.y}
              />
            ))}
          </g>
        ) : null}
        {props.proposalOutline?.length ? (
          <g aria-hidden="true" data-testid="proposal-outline">
            {props.proposalOutline.map((poly, i) => (
              <polygon
                key={i}
                className={styles.proposalGhost}
                points={poly.map((q) => `${q.x},${q.y}`).join(' ')}
              />
            ))}
          </g>
        ) : null}
        {props.levelDrawing && isLayerVisible(plan, 'stairs') ? (
          <StairLayer
            drawing={props.levelDrawing}
            selected={props.selectedPart ?? null}
            hit={hitLayers(plan).stairs && tool === 'select'}
          />
        ) : null}
        {furnitureOn ? (
          <FurnitureLayer
            plan={plan}
            analysis={analysis}
            units={units}
            fontMm={fontMm}
            idPrefix={idPrefix}
            // AHS-P05.2: a selected part shows as its piece (2D draws pieces, not parts).
            selectedId={pieceOf(single)}
            hit={hitLayers(plan).furniture && tool === 'select'}
          />
        ) : null}
        <AnnotationLayer
          plan={plan}
          analysis={analysis}
          units={units}
          fontMm={fontMm}
          selectedDims={selectedDims}
          selectedNotes={selectedNotes}
          roomSizes={props.roomSizes ?? NO_ROOM_SIZES}
          runningDims={props.runningDims === true}
        />
        <g aria-hidden="true">
          <ActiveLayer
            plan={plan}
            analysis={analysis}
            tool={tool}
            units={units}
            selectedWall={single?.kind === 'wall' ? single.id : null}
            draft={draft}
            marquee={marquee}
            preview={preview}
            guides={guides}
            live={live}
            chain={chain}
            cursor={cursor}
            dragStart={dragStart}
            measure={measure}
            dimPts={dimPts}
            chainOffset={chainOffset}
            pendingNote={props.pendingNote ?? null}
            detected={props.detected}
            fontMm={fontMm}
            sw={sw}
          />
          <FocusRing analysis={analysis} item={focusItem} />
          {pressAt ? (
            <circle
              className={styles.pressCue}
              cx={pressAt.x}
              cy={pressAt.y}
              r={18 * sw}
              data-testid="press-cue"
            />
          ) : null}
        </g>
      </svg>
    </>
  );
}

/** The keyboard focus ring on the plan (DS-030): an outline in the focus colour with a halo. */
function FocusRing({ analysis, item }: { analysis: PlanAnalysis; item: SelectionItem | null }) {
  if (!item) return null;
  let d: string | null = null;
  if (item.kind === 'room') {
    const g = analysis.rooms.find((r) => r.room.id === item.id);
    if (g?.polygon) d = `M ${g.polygon.map((p) => `${p.x} ${p.y}`).join(' L ')} Z`;
  } else if (item.kind === 'wall') {
    const w = analysis.walls.get(item.id);
    if (w) d = `M ${w.a.x} ${w.a.y} L ${w.b.x} ${w.b.y}`;
  } else if (item.kind === 'opening') {
    const o = analysis.openings.find((x) => x.opening.id === item.id);
    if (o?.wall) {
      const a = pointAt(o.wall, o.opening.offset_mm - o.opening.width_mm / 2);
      const b = pointAt(o.wall, o.opening.offset_mm + o.opening.width_mm / 2);
      d = `M ${a.x} ${a.y} L ${b.x} ${b.y}`;
    }
  }
  if (!d) return null;
  return (
    <g data-focus-ring={`${item.kind}:${item.id}`}>
      <path className={styles.kbFocusHalo} d={d} />
      <path className={styles.kbFocus} d={d} />
    </g>
  );
}
