'use client';

import type { PlanScene } from '@tatva/contracts';
import {
  type DetectedWall,
  interiorPoint,
  levelUnderlay,
  type PlanAnalysis,
  type PlanCommand,
  pointAt,
  projectOnWall,
  tracedSource,
  wallBands,
} from '@tatva/design';
import {
  type PointerEvent as RPointerEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { area, len, type Units } from './format';
import styles from './studio.module.css';

export type Tool = 'select' | 'wall' | 'room' | 'door' | 'window' | 'measure' | 'pan' | 'calibrate';
export type Selection =
  | { kind: 'room'; id: string }
  | { kind: 'wall'; id: string }
  | { kind: 'opening'; id: string }
  | null;

interface Pt {
  x: number;
  y: number;
}

interface View {
  x: number;
  y: number;
  w: number;
  h: number;
}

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

export function Canvas2D(props: CanvasProps) {
  const { plan, analysis, selection, tool, units, snapOn, gridMm } = props;
  // DS-006: the plan image lives on a level; the editor shows the lowest level.
  const underlay = levelUnderlay(plan);
  const svg = useRef<SVGSVGElement>(null);
  const [view, setView] = useState<View>({ x: -2_000, y: -2_000, w: 16_000, h: 12_000 });
  const [cursor, setCursor] = useState<Pt | null>(null);
  const [chain, setChain] = useState<Pt | null>(null);
  const [dragStart, setDragStart] = useState<Pt | null>(null);
  const [measure, setMeasure] = useState<Pt[]>([]);
  const [draft, setDraft] = useState<PlanCommand | null>(null);
  const [pxW, setPxW] = useState(1_000);
  const [prevTool, setPrevTool] = useState(tool);
  if (prevTool !== tool) {
    setPrevTool(tool);
    setChain(null);
    setDragStart(null);
    setMeasure([]);
  }
  const pan = useRef<{ sx: number; sy: number; view: View } | null>(null);
  useEffect(() => {
    const el = svg.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setPxW(Math.max(1, el.clientWidth)));
    ro.observe(el);
    return () => ro.disconnect();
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
    const m = el.getScreenCTM();
    const p = m ? pt.matrixTransform(m.inverse()) : pt;
    return { x: p.x, y: p.y };
  }, []);

  /** Snaps a point: existing nodes, then wall lines, then 0/45/90 degrees from `from`, then grid. */
  const snapPoint = useCallback(
    (p: Pt, from: Pt | null, alt: boolean): { p: Pt; label: string | null } => {
      if (!snapOn || alt) return { p: { x: Math.round(p.x), y: Math.round(p.y) }, label: null };
      const tol = SNAP_PX * mmPerPx();
      let best: Pt | null = null;
      let bestD = tol;
      for (const n of plan.nodes) {
        const d = dist(p, { x: n.x_mm, y: n.y_mm });
        if (d < bestD) {
          bestD = d;
          best = { x: n.x_mm, y: n.y_mm };
        }
      }
      if (best) return { p: best, label: 'corner' };
      let q = { ...p };
      if (from) {
        const dx = p.x - from.x;
        const dy = p.y - from.y;
        const ang = Math.atan2(dy, dx);
        const step = Math.PI / 4;
        const snapped = Math.round(ang / step) * step;
        if (Math.abs(snapped - ang) < (7 * Math.PI) / 180) {
          const L = Math.round(Math.hypot(dx, dy) / gridMm) * gridMm;
          q = { x: from.x + Math.cos(snapped) * L, y: from.y + Math.sin(snapped) * L };
          // Pure axes stay exact.
          if (Math.abs(Math.sin(snapped)) < 1e-9) q.y = from.y;
          if (Math.abs(Math.cos(snapped)) < 1e-9) q.x = from.x;
        }
      } else {
        q = { x: Math.round(p.x / gridMm) * gridMm, y: Math.round(p.y / gridMm) * gridMm };
      }
      // A point on an existing wall line (T-junction).
      for (const w of analysis.walls.values()) {
        const { t, off } = projectOnWall(w, q);
        if (t > 0 && t < w.length_mm && Math.abs(off) < tol) {
          const on = pointAt(w, t);
          if (!from || Math.abs(on.x - from.x) < 1 || Math.abs(on.y - from.y) < 1 || !snapOn)
            return { p: { x: Math.round(on.x), y: Math.round(on.y) }, label: 'on wall' };
        }
      }
      return { p: { x: Math.round(q.x), y: Math.round(q.y) }, label: null };
    },
    [snapOn, mmPerPx, plan.nodes, gridMm, analysis.walls],
  );

  /** The wall under a point and where along it, for doors and windows. */
  const wallAt = useCallback(
    (p: Pt) => {
      let best: { id: string; t: number; off: number } | null = null;
      for (const w of analysis.walls.values()) {
        const { t, off } = projectOnWall(w, p);
        const reach = w.wall.thickness_mm / 2 + 8 * mmPerPx();
        if (
          t >= 0 &&
          t <= w.length_mm &&
          Math.abs(off) <= reach &&
          (!best || Math.abs(off) < Math.abs(best.off))
        )
          best = { id: w.wall.id, t, off };
      }
      return best;
    },
    [analysis.walls, mmPerPx],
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
  }, []);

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

  const onWheel = (e: React.WheelEvent) => {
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

  const onPointerMove = (e: RPointerEvent<SVGSVGElement>) => {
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

  const onPointerUp = (e: RPointerEvent<SVGSVGElement>) => {
    if (pan.current) {
      pan.current = null;
      return;
    }
    if (drag.current) {
      const d = drag.current;
      drag.current = null;
      if (d.moved && draft) props.onCommand(draft);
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
    if (tool === 'wall') setChain(null);
  };

  const bands = useMemo(() => wallBands(plan, analysis), [plan, analysis]);
  const fontMm = Math.max(120, Math.min(400, view.w / 60));
  const sw = mmPerPx();

  // Grid lines in view.
  const grid = useMemo(() => {
    const minor = view.w / gridMm > 160 ? gridMm * 10 : gridMm;
    const major = minor * 10;
    const lines: { k: string; major: boolean; x1: number; y1: number; x2: number; y2: number }[] =
      [];
    const x0 = Math.floor(view.x / minor) * minor;
    const y0 = Math.floor(view.y / minor) * minor;
    for (let x = x0; x <= view.x + view.w; x += minor)
      lines.push({
        k: `x${x}`,
        major: x % major === 0,
        x1: x,
        y1: view.y,
        x2: x,
        y2: view.y + view.h,
      });
    for (let y = y0; y <= view.y + view.h; y += minor)
      lines.push({
        k: `y${y}`,
        major: y % major === 0,
        x1: view.x,
        y1: y,
        x2: view.x + view.w,
        y2: y,
      });
    return lines.slice(0, 600);
  }, [view, gridMm]);

  const selectedWall =
    selection?.kind === 'wall' ? plan.walls.find((w) => w.id === selection.id) : null;
  const draftNodes = draft?.type === 'move_node' ? draft : null;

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
      onPointerLeave={() => setCursor(null)}
    >
      <rect className={styles.paper} x={view.x} y={view.y} width={view.w} height={view.h} />
      {grid.map((l) => (
        <line
          key={l.k}
          className={l.major ? styles.gridMajor : styles.gridMinor}
          x1={l.x1}
          y1={l.y1}
          x2={l.x2}
          y2={l.y2}
        />
      ))}
      {props.underlayUrl && underlay ? (
        <image
          className={styles.underlay}
          href={props.underlayUrl}
          x={0}
          y={0}
          width={underlay.width_px * underlay.mm_per_px}
          height={underlay.height_px * underlay.mm_per_px}
          opacity={underlay.opacity}
          preserveAspectRatio="none"
        />
      ) : null}
      {plan.plot ? (
        <rect
          className={styles.plot}
          x={0}
          y={0}
          width={plan.plot.width.value_mm}
          height={plan.plot.depth.value_mm}
        />
      ) : null}
      {analysis.rooms.map((r) =>
        r.polygon ? (
          <polygon
            key={r.room.id}
            data-kind="room"
            data-id={r.room.id}
            className={`${styles.room} ${selection?.kind === 'room' && selection.id === r.room.id ? styles.roomSelected : props.warnRooms.has(r.room.id) ? styles.roomWarn : ''}`}
            points={r.polygon.map((p) => `${p.x},${p.y}`).join(' ')}
          />
        ) : null,
      )}
      {bands.map((b) => {
        const w = plan.walls.find((x) => x.id === b.wall_id)!;
        const cls =
          selection?.kind === 'wall' && selection.id === w.id
            ? styles.wallSelected
            : w.length.source === 'extracted'
              ? styles.wallExtracted
              : w.length.source === 'ai_estimate'
                ? styles.wallEstimated
                : styles.wall;
        return b.pieces.map((piece, i) => (
          <polygon
            key={`${w.id}-${i}`}
            data-kind="wall"
            data-id={w.id}
            className={`${styles.wall} ${cls}`}
            points={piece.map((p) => `${p.x},${p.y}`).join(' ')}
          >
            <title>{`Wall ${len(analysis.walls.get(w.id)?.length_mm ?? 0, units)}`}</title>
          </polygon>
        ));
      })}
      {analysis.openings.map((o) => {
        if (!o.wall) return null;
        const g = o.wall;
        const a = pointAt(g, o.opening.offset_mm - o.opening.width_mm / 2);
        const c = pointAt(g, o.opening.offset_mm + o.opening.width_mm / 2);
        const sel = selection?.kind === 'opening' && selection.id === o.opening.id;
        const common = { 'data-kind': 'opening', 'data-id': o.opening.id } as const;
        let shape = null;
        if (o.opening.kind === 'window') {
          shape = (
            <line
              className={`${styles.windowLine} ${sel ? styles.openingSelected : ''}`}
              x1={a.x}
              y1={a.y}
              x2={c.x}
              y2={c.y}
              {...common}
            />
          );
        } else if (
          o.opening.kind === 'door' &&
          (o.opening.swing === 'left' || o.opening.swing === 'right')
        ) {
          const s = o.opening.side;
          const hinge = o.opening.swing === 'left' ? a : c;
          const free = o.opening.swing === 'left' ? c : a;
          const tip = {
            x: hinge.x - g.dir.y * s * o.opening.width_mm,
            y: hinge.y + g.dir.x * s * o.opening.width_mm,
          };
          const sweep = (o.opening.swing === 'left') === (s === 1) ? 1 : 0;
          shape = (
            <g {...common}>
              <line
                className={`${styles.doorLeaf} ${sel ? styles.openingSelected : ''}`}
                x1={hinge.x}
                y1={hinge.y}
                x2={tip.x}
                y2={tip.y}
                {...common}
              />
              <path
                className={styles.doorArc}
                d={`M ${tip.x} ${tip.y} A ${o.opening.width_mm} ${o.opening.width_mm} 0 0 ${sweep} ${free.x} ${free.y}`}
              />
            </g>
          );
        } else {
          shape = (
            <line
              className={`${styles.openingLine} ${sel ? styles.openingSelected : ''}`}
              x1={a.x}
              y1={a.y}
              x2={c.x}
              y2={c.y}
              {...common}
            />
          );
        }
        return (
          <g key={o.opening.id}>
            {shape}
            <line className={styles.openingHit} x1={a.x} y1={a.y} x2={c.x} y2={c.y} {...common}>
              <title>{`${o.opening.kind} ${len(o.opening.width_mm, units)}`}</title>
            </line>
          </g>
        );
      })}
      {analysis.rooms.map((r) => {
        if (!r.polygon) return null;
        const p = interiorPoint(r.polygon);
        // Labels shrink to fit narrow rooms (about 0.55 of the font size per character).
        const xs = r.polygon.map((q) => q.x);
        const roomW = Math.max(...xs) - Math.min(...xs);
        const f = Math.max(
          60,
          Math.min(fontMm, (roomW * 0.9) / Math.max(4, r.room.name.length * 0.55)),
        );
        return (
          <g key={`l-${r.room.id}`}>
            <text
              className={styles.label}
              x={p.x}
              y={p.y - f * 0.2}
              fontSize={f}
              textAnchor="middle"
            >
              {r.room.name}
            </text>
            <text
              className={styles.labelMuted}
              x={p.x}
              y={p.y + f}
              fontSize={f * 0.8}
              textAnchor="middle"
            >
              {area(r.net_area_mm2, units)}
            </text>
          </g>
        );
      })}
      {/* Wall length labels for the selected wall, and its end handles. */}
      {selectedWall
        ? (() => {
            const g = analysis.walls.get(selectedWall.id);
            if (!g) return null;
            const mid = pointAt(g, g.length_mm / 2);
            const nodes = [selectedWall.a, selectedWall.b].map((id) =>
              plan.nodes.find((n) => n.id === id)!,
            );
            return (
              <g>
                <text
                  className={styles.dimText}
                  x={mid.x - g.dir.y * fontMm * 1.6}
                  y={mid.y + g.dir.x * fontMm * 1.6}
                  fontSize={fontMm}
                  textAnchor="middle"
                >
                  {len(g.length_mm, units)}
                </text>
                {nodes.map((n) => {
                  const live =
                    draftNodes && draftNodes.id === n.id
                      ? { x: draftNodes.x_mm, y: draftNodes.y_mm }
                      : { x: n.x_mm, y: n.y_mm };
                  return (
                    <circle
                      key={n.id}
                      data-kind="node"
                      data-id={n.id}
                      className={styles.node}
                      cx={live.x}
                      cy={live.y}
                      r={7 * sw}
                    />
                  );
                })}
              </g>
            );
          })()
        : null}
      {/* Live previews. */}
      {draft && draft.type === 'move_wall'
        ? (() => {
            const w = analysis.walls.get(draft.id);
            if (!w) return null;
            return (
              <line
                className={styles.ghost}
                x1={w.a.x + draft.dx_mm}
                y1={w.a.y + draft.dy_mm}
                x2={w.b.x + draft.dx_mm}
                y2={w.b.y + draft.dy_mm}
              />
            );
          })()
        : null}
      {draft && draft.type === 'update_opening'
        ? (() => {
            const o = plan.openings.find((x) => x.id === draft.id);
            const w = o && analysis.walls.get(o.wall_id);
            if (!o || !w || draft.patch.offset_mm === undefined) return null;
            const a = pointAt(w, draft.patch.offset_mm - o.width_mm / 2);
            const c = pointAt(w, draft.patch.offset_mm + o.width_mm / 2);
            return <line className={styles.ghost} x1={a.x} y1={a.y} x2={c.x} y2={c.y} />;
          })()
        : null}
      {tool === 'wall' && chain && cursor ? (
        <g>
          <line className={styles.ghost} x1={chain.x} y1={chain.y} x2={cursor.x} y2={cursor.y} />
          <text
            className={styles.dimText}
            x={(chain.x + cursor.x) / 2}
            y={(chain.y + cursor.y) / 2 - fontMm * 0.6}
            fontSize={fontMm}
            textAnchor="middle"
          >
            {len(dist(chain, cursor), units)}
          </text>
        </g>
      ) : null}
      {tool === 'room' && dragStart && cursor ? (
        <g>
          <rect
            className={styles.ghost}
            x={Math.min(dragStart.x, cursor.x)}
            y={Math.min(dragStart.y, cursor.y)}
            width={Math.abs(cursor.x - dragStart.x)}
            height={Math.abs(cursor.y - dragStart.y)}
          />
          <text
            className={styles.dimText}
            x={(dragStart.x + cursor.x) / 2}
            y={(dragStart.y + cursor.y) / 2}
            fontSize={fontMm}
            textAnchor="middle"
          >
            {`${len(Math.abs(cursor.x - dragStart.x), units)} × ${len(Math.abs(cursor.y - dragStart.y), units)}`}
          </text>
        </g>
      ) : null}
      {(tool === 'measure' || tool === 'calibrate') && measure.length ? (
        <g>
          {measure.map((m, i) => (
            <circle key={i} className={styles.calPoint} cx={m.x} cy={m.y} r={5 * sw} />
          ))}
          {measure.length === 2 || cursor
            ? (() => {
                const b = measure[1] ?? cursor!;
                const a = measure[0]!;
                return (
                  <g>
                    <line className={styles.ghost} x1={a.x} y1={a.y} x2={b.x} y2={b.y} />
                    {tool === 'measure' ? (
                      <text
                        className={styles.dimText}
                        x={(a.x + b.x) / 2}
                        y={(a.y + b.y) / 2 - fontMm * 0.6}
                        fontSize={fontMm}
                        textAnchor="middle"
                      >
                        {len(dist(a, b), units)}
                      </text>
                    ) : null}
                  </g>
                );
              })()
            : null}
        </g>
      ) : null}
      {props.detected
        ? props.detected.map((d, i) => (
            <line
              key={`d${i}`}
              className={styles.ghost}
              x1={d.x1 * (underlay?.mm_per_px ?? 1)}
              y1={d.y1 * (underlay?.mm_per_px ?? 1)}
              x2={d.x2 * (underlay?.mm_per_px ?? 1)}
              y2={d.y2 * (underlay?.mm_per_px ?? 1)}
            />
          ))
        : null}
      {cursor && (tool === 'wall' || tool === 'room') ? (
        <circle className={styles.snap} cx={cursor.x} cy={cursor.y} r={4 * sw} />
      ) : null}
    </svg>
  );
}
