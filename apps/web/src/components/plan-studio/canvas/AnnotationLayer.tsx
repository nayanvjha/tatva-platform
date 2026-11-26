'use client';

import type { PlanAnnotation, PlanScene } from '@tatva/contracts';
import {
  dimensionGeom,
  hitLayers,
  isLayerVisible,
  noteLeaderEnd,
  type PlanAnalysis,
  roomSizeLines,
  runningDimensions,
} from '@tatva/design';
import { memo, useMemo } from 'react';
import { len, type Units } from '../format';
import styles from '../studio.module.css';
import type { Pt } from './hit';

/**
 * Dimension lines, notes and automatic room sizes (DS-029), drawn above the plan shapes in the
 * static layer: they re-render when the plan, the selection, the units or the zoom changes, never
 * on a pointer move. Hidden layers are not drawn; locked layers are drawn without hit targets.
 * Note text is a React text child, so markup in a note shows as the characters typed.
 */

/** Text size tiers as ratios of the body type size (D-DS-086): caption 13, body 15 and
 * large body 17 px in `packages/tokens`. */
export const NOTE_SCALE: Record<PlanAnnotation['size'], number> = {
  small: 13 / 15,
  medium: 1,
  large: 17 / 15,
};
/** Dimension values use the caption size. */
export const DIM_TEXT_SCALE = 13 / 15;

export interface RoomSizes {
  /** Show room sizes on every room. */
  all: boolean;
  /** Per-room choices that differ from `all`. */
  rooms: Record<string, boolean>;
}

export function roomSizesOn(sizes: RoomSizes, roomId: string): boolean {
  return sizes.rooms[roomId] ?? sizes.all;
}

/** Text along a line, kept readable (never upside down). */
function along(a: Pt, b: Pt): number {
  let deg = (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI;
  if (deg > 90) deg -= 180;
  if (deg <= -90) deg += 180;
  return deg;
}

/** A dimension figure: the line, short ticks at its ends and the value above its middle. */
function DimFigure({
  a,
  b,
  text,
  fontMm,
  className,
  textClass,
}: {
  a: Pt;
  b: Pt;
  text: string;
  fontMm: number;
  className: string | undefined;
  textClass: string | undefined;
}) {
  const L = Math.hypot(b.x - a.x, b.y - a.y) || 1;
  const d = { x: (b.x - a.x) / L, y: (b.y - a.y) / L };
  const n = { x: -d.y, y: d.x };
  const t = fontMm * 0.35;
  // Ticks at 45 degrees, as architectural dimensions are drawn.
  const tick = (p: Pt) =>
    `M ${p.x - (d.x + n.x) * t} ${p.y - (d.y + n.y) * t} L ${p.x + (d.x + n.x) * t} ${p.y + (d.y + n.y) * t}`;
  const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  const deg = along(a, b);
  const f = fontMm * DIM_TEXT_SCALE;
  // The value sits just above the line as read once turned: the turned text's "up" direction.
  const rad = (deg * Math.PI) / 180;
  const tx = mid.x + Math.sin(rad) * f * 0.35;
  const ty = mid.y - Math.cos(rad) * f * 0.35;
  return (
    <>
      <line className={className} x1={a.x} y1={a.y} x2={b.x} y2={b.y} />
      <path className={className} d={`${tick(a)} ${tick(b)}`} />
      <text
        className={textClass}
        x={tx}
        y={ty}
        fontSize={f}
        textAnchor="middle"
        transform={`rotate(${deg} ${tx} ${ty})`}
      >
        {text}
      </text>
    </>
  );
}

export interface AnnotationLayerProps {
  plan: PlanScene;
  analysis: PlanAnalysis;
  units: Units;
  fontMm: number;
  selectedDims: ReadonlySet<string>;
  selectedNotes: ReadonlySet<string>;
  roomSizes: RoomSizes;
  /** G-22: running dimensions along every wall and the floor's overall width and depth. */
  runningDims?: boolean;
}

export const AnnotationLayer = memo(function AnnotationLayer({
  plan,
  analysis,
  units,
  fontMm,
  selectedDims,
  selectedNotes,
  roomSizes,
  runningDims = false,
}: AnnotationLayerProps) {
  const hit = hitLayers(plan);
  const showDims = isLayerVisible(plan, 'dimensions');
  const showNotes = isLayerVisible(plan, 'annotations');
  const showRooms = isLayerVisible(plan, 'rooms');
  const dims = useMemo(
    () =>
      showDims
        ? plan.dimensions.flatMap((d) => {
            const g = dimensionGeom(plan, d);
            return g ? [g] : [];
          })
        : [],
    [plan, showDims],
  );
  const sizes = useMemo(
    () =>
      showRooms
        ? analysis.rooms
            .filter((r) => roomSizesOn(roomSizes, r.room.id))
            .flatMap((r) => roomSizeLines(analysis, r.room.id))
        : [],
    [analysis, roomSizes, showRooms],
  );
  const running = useMemo(
    () =>
      runningDims && showDims
        ? runningDimensions(analysis).map((d) => {
            // The line sits `offset` to the left of a to b, away from the wall's centre line.
            const L = Math.hypot(d.b.x - d.a.x, d.b.y - d.a.y) || 1;
            const n = { x: -(d.b.y - d.a.y) / L, y: (d.b.x - d.a.x) / L };
            return {
              ...d,
              la: { x: d.a.x + n.x * d.offset, y: d.a.y + n.y * d.offset },
              lb: { x: d.b.x + n.x * d.offset, y: d.b.y + n.y * d.offset },
            };
          })
        : [],
    [analysis, runningDims, showDims],
  );
  return (
    <>
      {running.map((d, i) => (
        <g key={`run-${i}`} className={styles.noHit} data-testid={`running-${d.kind}`}>
          <DimFigure
            a={d.la}
            b={d.lb}
            text={`${d.kind === 'overall' ? 'overall ' : ''}${len(d.value_mm, units)}`}
            fontMm={fontMm}
            className={styles.roomSizeLine}
            textClass={styles.roomSizeText}
          />
        </g>
      ))}
      {sizes.map((s) => (
        <g key={`size-${s.room_id}-${s.axis}`} className={styles.roomSize}>
          <DimFigure
            a={s.a}
            b={s.b}
            text={`${s.overall ? 'overall ' : ''}${len(s.value_mm, units)}`}
            fontMm={fontMm}
            className={styles.roomSizeLine}
            textClass={styles.roomSizeText}
          />
        </g>
      ))}
      {dims.map((g) => {
        const d = g.dimension;
        const detached = !g.attached.a || !g.attached.b;
        const sel = selectedDims.has(d.id);
        const line = `${styles.dimLine} ${detached ? styles.dimDetached : ''} ${sel ? styles.dimSelected : ''}`;
        const common = hit.dimensions
          ? ({ 'data-kind': 'dimension', 'data-id': d.id } as const)
          : {};
        return (
          <g key={d.id} className={hit.dimensions ? undefined : styles.noHit}>
            <line className={styles.dimExt} x1={g.a.x} y1={g.a.y} x2={g.la.x} y2={g.la.y} />
            <line className={styles.dimExt} x1={g.b.x} y1={g.b.y} x2={g.lb.x} y2={g.lb.y} />
            <DimFigure
              a={g.la}
              b={g.lb}
              text={len(g.value_mm, units)}
              fontMm={fontMm}
              className={line}
              textClass={`${styles.dimValue} ${detached ? styles.dimValueDetached : ''}`}
            />
            <line
              className={styles.dimHit}
              x1={g.la.x}
              y1={g.la.y}
              x2={g.lb.x}
              y2={g.lb.y}
              {...common}
            >
              <title>
                {`Dimension ${len(g.value_mm, units)}${detached ? ', not attached at one end' : ''}`}
              </title>
            </line>
          </g>
        );
      })}
      {showNotes
        ? plan.annotations.map((note) => {
            const f = fontMm * NOTE_SCALE[note.size];
            const sel = selectedNotes.has(note.id);
            const end = noteLeaderEnd(plan, note);
            const { x_mm: x, y_mm: y } = note.at;
            const common = hit.annotations
              ? ({ 'data-kind': 'annotation', 'data-id': note.id } as const)
              : {};
            return (
              <g key={note.id} className={hit.annotations ? undefined : styles.noHit}>
                {end ? (
                  <line className={styles.noteLeader} x1={x} y1={y} x2={end.x} y2={end.y} />
                ) : null}
                <text
                  className={`${styles.note} ${sel ? styles.noteSelected : ''}`}
                  x={x}
                  y={y}
                  fontSize={f}
                  transform={
                    note.rotation_deg ? `rotate(${note.rotation_deg} ${x} ${y})` : undefined
                  }
                  {...common}
                >
                  {note.text}
                </text>
              </g>
            );
          })
        : null}
    </>
  );
});
