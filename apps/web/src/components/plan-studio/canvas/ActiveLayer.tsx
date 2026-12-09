'use client';

import type { PlanScene } from '@tatva/contracts';
import {
  angleFromHorizontal,
  type DetectedWall,
  dimensionGeom,
  furnitureFootprint,
  offsetFor,
  type GuideLine,
  levelUnderlay,
  type PlanAnalysis,
  type PlanCommand,
  pointAt,
  confidenceBand,
  type WallGeom,
} from '@tatva/design';
import { memo } from 'react';
import { len, lenBoth, type Units } from '../format';
import styles from '../studio.module.css';
import type { Pt } from './hit';

/**
 * The active layer of the plan canvas (DS-027, D-DS-031): selection handles, live previews,
 * recognised lines and the snap marker. It re-renders on every pointer frame; the static layer
 * underneath does not.
 */

function dist(a: Pt, b: Pt) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

/** Wall lines found on the uploaded plan; they change only when the list or scale changes. */
const DetectedLines = memo(function DetectedLines({
  detected,
  mmPerPx,
}: {
  detected: DetectedWall[];
  mmPerPx: number;
}) {
  return (
    <>
      {detected.map((d, i) => (
        <line
          key={`d${i}`}
          // G-21: the band shows as colour and dash (and in words in the review list), never a number.
          className={`${styles.ghost} ${styles[`band_${confidenceBand(d.confidence)}`] ?? ''}`}
          data-band={confidenceBand(d.confidence)}
          x1={d.x1 * mmPerPx}
          y1={d.y1 * mmPerPx}
          x2={d.x2 * mmPerPx}
          y2={d.y2 * mmPerPx}
        />
      ))}
    </>
  );
});

/** A group move or room drag in progress (DS-028): nodes in `x` move by dx, nodes in `y` by dy
 * (the same set for a group move); `walls` are the walls touching them, worked out once. */
export interface MovePreview {
  x: ReadonlySet<string>;
  y: ReadonlySet<string>;
  walls: WallGeom[];
  dx: number;
  dy: number;
}

/** A finding the move being dragged would add, placed at the room it is about when known. */
export interface LiveWarning {
  text: string;
  at: Pt | null;
  cutOff: string | null;
}

const GUIDE_OVERHANG_MM = 600;

export interface ActiveLayerProps {
  plan: PlanScene;
  analysis: PlanAnalysis;
  tool: string;
  units: Units;
  selectedWall: string | null;
  draft: PlanCommand | null;
  marquee?: { a: Pt; b: Pt } | null;
  preview?: MovePreview | null;
  guides?: GuideLine[];
  live?: LiveWarning[];
  chain: Pt | null;
  cursor: Pt | null;
  dragStart: Pt | null;
  measure: Pt[];
  /** DS-029 dimension tool: points picked, and the offset a chain carries on at. */
  dimPts?: Pt[];
  chainOffset?: number | null;
  /** Where a note is being written (DS-029). */
  pendingNote?: Pt | null;
  detected: DetectedWall[] | null;
  fontMm: number;
  sw: number;
}

/** "3,600 mm (11 ft 10 in) at 0°" for one measured segment. */
export function measureText(a: Pt, b: Pt): string {
  return `${lenBoth(dist(a, b))} at ${angleFromHorizontal(a, b)}°`;
}

/** The running total of a measured path. */
export function measureTotal(points: readonly Pt[]): number {
  let t = 0;
  for (let i = 1; i < points.length; i++) t += dist(points[i - 1]!, points[i]!);
  return t;
}

export function ActiveLayer({
  plan,
  analysis,
  tool,
  units,
  selectedWall: selectedWallId,
  draft,
  marquee = null,
  preview = null,
  guides = [],
  live = [],
  chain,
  cursor,
  dragStart,
  measure,
  dimPts = [],
  chainOffset = null,
  pendingNote = null,
  detected,
  fontMm,
  sw,
}: ActiveLayerProps) {
  const selectedWall = selectedWallId ? plan.walls.find((w) => w.id === selectedWallId) : null;
  const draftNodes = draft?.type === 'move_node' ? draft : null;
  return (
    <>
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
                  // Drawn 14 px across, with a 24 px invisible target (WCAG 2.2 SC 2.5.8).
                  return (
                    <g key={n.id}>
                      <circle
                        data-kind="node"
                        data-id={n.id}
                        className={styles.nodeHit}
                        cx={live.x}
                        cy={live.y}
                        r={12 * sw}
                      />
                      <circle
                        data-kind="node"
                        data-id={n.id}
                        className={styles.node}
                        cx={live.x}
                        cy={live.y}
                        r={7 * sw}
                      />
                    </g>
                  );
                })}
              </g>
            );
          })()
        : null}
      {/* Group move and room drag (DS-028). */}
      {preview
        ? preview.walls.map((w) => {
            const shift = (id: string) => ({
              x: preview.x.has(id) ? preview.dx : 0,
              y: preview.y.has(id) ? preview.dy : 0,
            });
            const sa = shift(w.wall.a);
            const sb = shift(w.wall.b);
            return (
              <line
                key={`mv-${w.wall.id}`}
                className={styles.ghost}
                x1={w.a.x + sa.x}
                y1={w.a.y + sa.y}
                x2={w.b.x + sb.x}
                y2={w.b.y + sb.y}
              />
            );
          })
        : null}
      {guides.map((g, i) => (
        <line
          key={`guide-${i}`}
          className={styles.guide}
          x1={g.axis === 'x' ? g.at : g.from - GUIDE_OVERHANG_MM}
          y1={g.axis === 'x' ? g.from - GUIDE_OVERHANG_MM : g.at}
          x2={g.axis === 'x' ? g.at : g.to + GUIDE_OVERHANG_MM}
          y2={g.axis === 'x' ? g.to + GUIDE_OVERHANG_MM : g.at}
        />
      ))}
      {marquee ? (
        <rect
          className={marquee.b.x < marquee.a.x ? styles.marqueeCrossing : styles.marquee}
          x={Math.min(marquee.a.x, marquee.b.x)}
          y={Math.min(marquee.a.y, marquee.b.y)}
          width={Math.abs(marquee.b.x - marquee.a.x)}
          height={Math.abs(marquee.b.y - marquee.a.y)}
        />
      ) : null}
      {live.map((w, i) =>
        w.at ? (
          <g key={`warn-${i}`} className={styles.liveWarn}>
            <path
              className={styles.liveWarnIcon}
              d={`M ${w.at.x} ${w.at.y - fontMm * 2.2} l ${fontMm * 0.6} ${fontMm} h ${-fontMm * 1.2} Z`}
            />
            <text
              className={styles.liveWarnText}
              x={w.at.x}
              y={w.at.y - fontMm * 0.6}
              fontSize={fontMm}
              textAnchor="middle"
            >
              {w.text}
            </text>
          </g>
        ) : null,
      )}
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
      {tool === 'calibrate' && measure.length ? (
        <g>
          {measure.map((m, i) => (
            <circle key={i} className={styles.calPoint} cx={m.x} cy={m.y} r={5 * sw} />
          ))}
          {measure.length === 2 || cursor
            ? (() => {
                const b = measure[1] ?? cursor!;
                const a = measure[0]!;
                return <line className={styles.ghost} x1={a.x} y1={a.y} x2={b.x} y2={b.y} />;
              })()
            : null}
        </g>
      ) : null}
      {tool === 'measure' && measure.length ? (
        <g>
          {measure.map((m, i) => (
            <circle key={i} className={styles.calPoint} cx={m.x} cy={m.y} r={5 * sw} />
          ))}
          {measure.slice(1).map((b, i) => {
            const a = measure[i]!;
            return (
              <line key={`m${i}`} className={styles.ghost} x1={a.x} y1={a.y} x2={b.x} y2={b.y} />
            );
          })}
          {(() => {
            // The live segment follows the pointer until two points are placed.
            const last = measure[measure.length - 1]!;
            const b = measure.length >= 2 ? last : cursor;
            const a = measure.length >= 2 ? measure[measure.length - 2]! : last;
            if (!b) return null;
            return (
              <g>
                {measure.length < 2 ? (
                  <line className={styles.ghost} x1={a.x} y1={a.y} x2={b.x} y2={b.y} />
                ) : null}
                <text
                  className={styles.dimText}
                  x={(a.x + b.x) / 2}
                  y={(a.y + b.y) / 2 - fontMm * 0.6}
                  fontSize={fontMm}
                  textAnchor="middle"
                >
                  {measureText(a, b)}
                </text>
                {measure.length > 2 ? (
                  <text
                    className={styles.dimText}
                    x={b.x}
                    y={b.y + fontMm * 1.4}
                    fontSize={fontMm}
                    textAnchor="middle"
                  >
                    {`Total ${lenBoth(measureTotal(measure))}`}
                  </text>
                ) : null}
              </g>
            );
          })()}
        </g>
      ) : null}
      {tool === 'dimension' && dimPts.length ? (
        <g>
          {dimPts.map((m, i) => (
            <circle key={i} className={styles.calPoint} cx={m.x} cy={m.y} r={5 * sw} />
          ))}
          {cursor
            ? (() => {
                const a = dimPts[0]!;
                // Two points: the line follows the pointer sideways; one point (or a chain):
                // the second end follows the pointer.
                const b = dimPts.length >= 2 ? dimPts[1]! : cursor;
                const offset = dimPts.length >= 2 ? offsetFor(a, b, cursor) : (chainOffset ?? 0);
                const g = dimensionGeom(
                  { nodes: [] },
                  {
                    id: 'preview',
                    level_id: 'preview',
                    kind: 'aligned',
                    a: { type: 'point', x_mm: a.x, y_mm: a.y },
                    b: { type: 'point', x_mm: b.x, y_mm: b.y },
                    offset_mm: offset,
                    layer_id: null,
                  },
                );
                if (!g) return null;
                return (
                  <g>
                    <line className={styles.ghost} x1={g.a.x} y1={g.a.y} x2={g.la.x} y2={g.la.y} />
                    <line className={styles.ghost} x1={g.b.x} y1={g.b.y} x2={g.lb.x} y2={g.lb.y} />
                    <line
                      className={styles.ghost}
                      x1={g.la.x}
                      y1={g.la.y}
                      x2={g.lb.x}
                      y2={g.lb.y}
                    />
                    <text
                      className={styles.dimText}
                      x={(g.la.x + g.lb.x) / 2}
                      y={(g.la.y + g.lb.y) / 2 - fontMm * 0.6}
                      fontSize={fontMm}
                      textAnchor="middle"
                    >
                      {len(g.value_mm, units)}
                    </text>
                  </g>
                );
              })()
            : null}
        </g>
      ) : null}
      {draft && draft.type === 'update_dimension' && draft.patch.offset_mm !== undefined
        ? (() => {
            const d = plan.dimensions.find((x) => x.id === draft.id);
            const g = d && dimensionGeom(plan, { ...d, offset_mm: draft.patch.offset_mm });
            if (!g) return null;
            return (
              <line className={styles.ghost} x1={g.la.x} y1={g.la.y} x2={g.lb.x} y2={g.lb.y} />
            );
          })()
        : null}
      {pendingNote ? (
        <circle className={styles.notePending} cx={pendingNote.x} cy={pendingNote.y} r={6 * sw} />
      ) : null}
      {draft && draft.type === 'update_annotation' && draft.patch.at
        ? (() => {
            const note = plan.annotations.find((x) => x.id === draft.id);
            if (!note) return null;
            return (
              <text
                className={styles.ghostText}
                x={draft.patch.at.x_mm}
                y={draft.patch.at.y_mm}
                fontSize={fontMm}
              >
                {note.text}
              </text>
            );
          })()
        : null}
      {draft && draft.type === 'move_furniture' && draft.to
        ? (() => {
            // MVP-T20: where a dragged piece will land, drawn as a ghost of its footprint.
            const f = plan.furniture.find((x) => x.id === draft.id);
            if (!f || !draft.to) return null;
            const poly = furnitureFootprint({ ...f, x_mm: draft.to.x_mm, y_mm: draft.to.y_mm });
            return (
              <polygon
                className={styles.ghost}
                data-testid="furniture-drag-ghost"
                points={poly.map((q) => `${q.x},${q.y}`).join(' ')}
              />
            );
          })()
        : null}
      {detected ? (
        <DetectedLines detected={detected} mmPerPx={levelUnderlay(plan)?.mm_per_px ?? 1} />
      ) : null}
      {cursor &&
      (tool === 'wall' || tool === 'room' || tool === 'measure' || tool === 'dimension') ? (
        <circle className={styles.snap} cx={cursor.x} cy={cursor.y} r={4 * sw} />
      ) : null}
    </>
  );
}
