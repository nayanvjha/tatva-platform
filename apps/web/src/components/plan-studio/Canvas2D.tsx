'use client';

import type { PlanScene } from '@tatva/contracts';
import {
  buildPlanSpatialIndex,
  levelUnderlay,
  type DetectedWall,
  type PlanAnalysis,
  type PlanCommand,
  projectOnWall,
  tracedSource,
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
import { ActiveLayer } from './canvas/ActiveLayer';
import { lookupsFor, type Pt, snapPoint as snapWith, wallAt as wallAtWith } from './canvas/hit';
import { Backdrop, StaticLayer, type View } from './canvas/StaticLayer';
import { len, type Units } from './format';
import styles from './studio.module.css';

export type Tool = 'select' | 'wall' | 'room' | 'door' | 'window' | 'measure' | 'pan' | 'calibrate';
export type Selection =
  | { kind: 'room'; id: string }
  | { kind: 'wall'; id: string }
  | { kind: 'opening'; id: string }
  | null;

export interface CanvasProps {
  plan: PlanScene;
  analysis: PlanAnalysis;
  selection: Selection;
  tool: Tool;
  units: Units;
  snapOn: boolean;
  gridMm: number;
  warnRooms: Set<string>;
  underlayUrl: string | null;
  detected: DetectedWall[] | null;
  fitKey: number;
  onSelect: (s: Selection) => void;
  onCommand: (c: PlanCommand | PlanCommand[]) => void;
  onCalibrate: (a: Pt, b: Pt) => void;
  onHint: (text: string | null) => void;
}

const SNAP_PX = 12;

function dist(a: Pt, b: Pt) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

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
  const [view, setView] = useState<View>({ x: -2_000, y: -2_000, w: 16_000, h: 12_000 });
  const [cursor, setCursor] = useState<Pt | null>(null);
  const [chain, setChain] = useState<Pt | null>(null);
  const [dragStart, setDragStart] = useState<Pt | null>(null);
  const [measure, setMeasure] = useState<Pt[]>([]);
  const [draft, setDraftState] = useState<PlanCommand | null>(null);
  // The latest draft, readable at pointer up even before React has rendered it.
  const draftRef = useRef<PlanCommand | null>(null);
  const setDraft = useCallback((c: PlanCommand | null) => {
    draftRef.current = c;
    setDraftState(c);
  }, []);
  const [pxW, setPxW] = useState(1_000);
  const [prevTool, setPrevTool] = useState(tool);
  if (prevTool !== tool) {
    setPrevTool(tool);
    setChain(null);
    setDragStart(null);
    setMeasure([]);
  }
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
    return () => {
      ro.disconnect();
      window.removeEventListener('scroll', forget, true);
      window.removeEventListener('resize', forget);
    };
  }, []);
  const drag = useRef<{
    kind: 'node' | 'opening' | 'wall';
    id: string;
    start: Pt;
    moved: boolean;
  } | null>(null);

  // Fit the plan into view when asked (load, new plan, "Fit").
  useEffect(() => {
    const xs = plan.nodes.map((n) => n.x_mm);
    const ys = plan.nodes.map((n) => n.y_mm);
    if (plan.plot) {
      xs.push(0, plan.plot.width.value_mm);
      ys.push(0, plan.plot.depth.value_mm);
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

  // Nodes, walls and rooms by place, rebuilt only when the plan changes.
  const index = useMemo(() => buildPlanSpatialIndex(plan.nodes, analysis), [plan.nodes, analysis]);

  /** Snaps a point: existing nodes, then wall lines, then 0/45/90 degrees from `from`, then grid. */
  const snapPoint = useCallback(
    (p: Pt, from: Pt | null, alt: boolean) =>
      snapWith(lookupsFor(index, plan.nodes, analysis), p, from, alt, {
        snapOn,
        tol: SNAP_PX * mmPerPx(),
        gridMm,
      }),
    [index, plan.nodes, analysis, snapOn, mmPerPx, gridMm],
  );

  /** The wall under a point and where along it, for doors and windows. */
  const wallAt = useCallback(
    (p: Pt) => wallAtWith(lookupsFor(index, plan.nodes, analysis), p, 8 * mmPerPx()),
    [index, plan.nodes, analysis, mmPerPx],
  );

  // Escape ends a wall chain or a drag.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setChain(null);
        setDragStart(null);
        setMeasure([]);
        setDraft(null);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [setDraft]);

  useEffect(() => {
    const hints: Record<Tool, string | null> = {
      select: null,
      wall: 'Click to start a wall, click again for each corner. Double-click or Esc to finish. Alt turns snapping off.',
      room: 'Drag a rectangle to add a room with four walls.',
      door: 'Click on a wall to add a 900 mm door. The side you click is the side it opens into.',
      window: 'Click on a wall to add a 1,200 mm window.',
      measure: 'Click two points to measure. Nothing in the plan changes.',
      pan: 'Drag to move around. Scroll to zoom.',
      calibrate: 'Click the two ends of a length printed on your plan, then type that length.',
    };
    props.onHint(hints[tool]);
  }, [tool]); // eslint-disable-line react-hooks/exhaustive-deps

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
      if (d.kind === 'node') {
        const { p } = snapPoint(raw, null, e.altKey);
        setDraft({ type: 'move_node', id: d.id, x_mm: p.x, y_mm: p.y });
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
        }
      }
      return;
    }
    const { p, label } = snapPoint(raw, tool === 'wall' ? chain : null, e.altKey);
    setCursor(p);
    if (tool === 'wall' && chain)
      props.onHint(
        `${len(dist(chain, p), units)}${label ? ` · snapped to ${label}` : ''}. Click to place, Esc to finish.`,
      );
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

  const onPointerMove = (e: RPointerEvent<SVGSVGElement>) => {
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

  const onPointerDown = (e: RPointerEvent<SVGSVGElement>) => {
    flushMoves();
    svg.current?.focus();
    const raw = toPlan(e);
    if (
      tool === 'pan' ||
      e.button === 1 ||
      (e.button === 0 &&
        e.shiftKey &&
        tool === 'select' &&
        !(e.target as Element).getAttribute('data-id'))
    ) {
      pan.current = { sx: e.clientX, sy: e.clientY, view };
      (e.target as Element).setPointerCapture?.(e.pointerId);
      return;
    }
    if (e.button !== 0) return;
    const { p } = snapPoint(raw, chain, e.altKey);
    if (tool === 'wall') {
      if (chain && dist(chain, p) >= 100) {
        props.onCommand({
          type: 'add_wall',
          a: chain,
          b: p,
          source: tracedSource(plan),
          snap_mm: 2,
        });
        // Closing on the chain's first corner ends the chain.
        setChain(plan.nodes.some((n) => n.x_mm === p.x && n.y_mm === p.y) && e.detail < 2 ? p : p);
      } else setChain(p);
      return;
    }
    if (tool === 'room') {
      setDragStart(snapPoint(raw, null, e.altKey).p);
      (e.target as Element).setPointerCapture?.(e.pointerId);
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
    if (tool === 'measure' || tool === 'calibrate') {
      const next = measure.length >= 2 ? [p] : [...measure, p];
      setMeasure(next);
      if (tool === 'calibrate' && next.length === 2) props.onCalibrate(next[0]!, next[1]!);
      return;
    }
    // Select: what was hit carries data attributes.
    const target = e.target as Element;
    const kind = target.getAttribute('data-kind');
    const id = target.getAttribute('data-id');
    if (kind === 'node' && id) {
      drag.current = { kind: 'node', id, start: raw, moved: false };
      (e.target as Element).setPointerCapture?.(e.pointerId);
      return;
    }
    if ((kind === 'opening' || kind === 'wall') && id) {
      props.onSelect({ kind, id });
      drag.current = { kind, id, start: raw, moved: false };
      (e.target as Element).setPointerCapture?.(e.pointerId);
      return;
    }
    if (kind === 'room' && id) {
      props.onSelect({ kind: 'room', id });
      return;
    }
    props.onSelect(null);
  };

  const onPointerUp = (e: RPointerEvent<SVGSVGElement>) => {
    flushMoves();
    if (pan.current) {
      pan.current = null;
      return;
    }
    if (drag.current) {
      const d = drag.current;
      drag.current = null;
      const current = draftRef.current;
      if (d.moved && current) props.onCommand(current);
      setDraft(null);
      return;
    }
    if (tool === 'room' && dragStart) {
      const q = snapPoint(toPlan(e), null, e.altKey).p;
      const x = Math.min(dragStart.x, q.x);
      const y = Math.min(dragStart.y, q.y);
      const w = Math.abs(q.x - dragStart.x);
      const h = Math.abs(q.y - dragStart.y);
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
    }
  };

  const onDoubleClick = () => {
    flushMoves();
    if (tool === 'wall') setChain(null);
  };

  const onPointerLeave = () => {
    flushMoves();
    setCursor(null);
  };

  const fontMm = Math.max(120, Math.min(400, view.w / 60));
  const sw = mmPerPx();

  return (
    <svg
      ref={svg}
      className={styles.svg}
      viewBox={`${view.x} ${view.y} ${view.w} ${view.h}`}
      role="application"
      aria-label="Floor plan canvas. Use the toolbar below to choose a tool."
      tabIndex={0}
      onWheel={onWheel}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onDoubleClick={onDoubleClick}
      onPointerLeave={onPointerLeave}
    >
      <Backdrop view={view} gridMm={gridMm} sw={sw} id={patternId} />
      <StaticLayer
        plan={plan}
        analysis={analysis}
        units={units}
        warnRooms={props.warnRooms}
        underlayUrl={props.underlayUrl}
        selectedRoom={selection?.kind === 'room' ? selection.id : null}
        selectedWall={selection?.kind === 'wall' ? selection.id : null}
        selectedOpening={selection?.kind === 'opening' ? selection.id : null}
        fontMm={fontMm}
      />
      <ActiveLayer
        plan={plan}
        analysis={analysis}
        tool={tool}
        units={units}
        selectedWall={selection?.kind === 'wall' ? selection.id : null}
        draft={draft}
        chain={chain}
        cursor={cursor}
        dragStart={dragStart}
        measure={measure}
        detected={props.detected}
        fontMm={fontMm}
        sw={sw}
      />
    </svg>
  );
}
