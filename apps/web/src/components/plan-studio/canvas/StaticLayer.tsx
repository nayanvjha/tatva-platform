'use client';

import type { PlanScene, PlanWall } from '@tatva/contracts';
import { interiorPoint, type PlanAnalysis, pointAt, wallBands } from '@tatva/design';
import { memo, useEffect, useMemo } from 'react';
import { area, len, type Units } from '../format';
import styles from '../studio.module.css';

/**
 * The static layer of the plan canvas (DS-027, D-DS-031): what only changes when the plan, the
 * selection, the units or the zoom changes. Hover, drafts and snapping live in the active layer,
 * so moving the pointer never re-renders these elements.
 */

export interface View {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Commits of the static layer, for the development render check (DS-027 acceptance). */
export const canvasRenderCounts = { shapes: 0, labels: 0 };

/** Paper and grid lines in view. */
export const Backdrop = memo(function Backdrop({
  view,
  gridMm,
}: {
  view: View;
  gridMm: number;
  sw: number;
  id: string;
}) {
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
  return (
    <>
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
    </>
  );
});

export interface StaticLayerProps {
  plan: PlanScene;
  analysis: PlanAnalysis;
  units: Units;
  warnRooms: Set<string>;
  underlayUrl: string | null;
  selectedRoom: string | null;
  selectedWall: string | null;
  selectedOpening: string | null;
  fontMm: number;
}

/** Underlay, plot, rooms, walls and openings: independent of the view. */
const PlanShapes = memo(function PlanShapes({
  plan,
  analysis,
  units,
  warnRooms,
  underlayUrl,
  selectedRoom,
  selectedWall,
  selectedOpening,
}: Omit<StaticLayerProps, 'fontMm'>) {
  useEffect(() => {
    canvasRenderCounts.shapes++;
  });
  const bands = useMemo(() => wallBands(plan, analysis), [plan, analysis]);
  // One look-up table instead of a search per wall (was quadratic in the wall count).
  const wallById = useMemo(() => new Map(plan.walls.map((w) => [w.id, w])), [plan.walls]);
  return (
    <>
      {underlayUrl && plan.underlay ? (
        <image
          className={styles.underlay}
          href={underlayUrl}
          x={0}
          y={0}
          width={plan.underlay.width_px * plan.underlay.mm_per_px}
          height={plan.underlay.height_px * plan.underlay.mm_per_px}
          opacity={plan.underlay.opacity}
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
            className={`${styles.room} ${selectedRoom === r.room.id ? styles.roomSelected : warnRooms.has(r.room.id) ? styles.roomWarn : ''}`}
            points={r.polygon.map((p) => `${p.x},${p.y}`).join(' ')}
          />
        ) : null,
      )}
      {bands.map((b) => {
        const w = wallById.get(b.wall_id) as PlanWall;
        const cls =
          selectedWall === w.id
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
        const sel = selectedOpening === o.opening.id;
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
    </>
  );
});

/** Room names and areas; positions and widths are worked out once per analysis. */
const RoomLabels = memo(function RoomLabels({
  analysis,
  units,
  fontMm,
}: {
  analysis: PlanAnalysis;
  units: Units;
  fontMm: number;
}) {
  useEffect(() => {
    canvasRenderCounts.labels++;
  });
  const spots = useMemo(
    () =>
      analysis.rooms.flatMap((r) => {
        if (!r.polygon) return [];
        const xs = r.polygon.map((q) => q.x);
        return [{ r, p: interiorPoint(r.polygon), roomW: Math.max(...xs) - Math.min(...xs) }];
      }),
    [analysis],
  );
  return (
    <>
      {spots.map(({ r, p, roomW }) => {
        // Labels shrink to fit narrow rooms (about 0.55 of the font size per character).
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
    </>
  );
});

export function StaticLayer({ fontMm, ...shapes }: StaticLayerProps) {
  return (
    <>
      <PlanShapes {...shapes} />
      <RoomLabels analysis={shapes.analysis} units={shapes.units} fontMm={fontMm} />
    </>
  );
}
