'use client';

import type { PlanScene } from '@tatva/contracts';
import {
  type DetectedWall,
  levelUnderlay,
  type PlanAnalysis,
  type PlanCommand,
  pointAt,
} from '@tatva/design';
import { memo } from 'react';
import { len, type Units } from '../format';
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
          className={styles.ghost}
          x1={d.x1 * mmPerPx}
          y1={d.y1 * mmPerPx}
          x2={d.x2 * mmPerPx}
          y2={d.y2 * mmPerPx}
        />
      ))}
    </>
  );
});

export interface ActiveLayerProps {
  plan: PlanScene;
  analysis: PlanAnalysis;
  tool: string;
  units: Units;
  selectedWall: string | null;
  draft: PlanCommand | null;
  chain: Pt | null;
  cursor: Pt | null;
  dragStart: Pt | null;
  measure: Pt[];
  detected: DetectedWall[] | null;
  fontMm: number;
  sw: number;
}

export function ActiveLayer({
  plan,
  analysis,
  tool,
  units,
  selectedWall: selectedWallId,
  draft,
  chain,
  cursor,
  dragStart,
  measure,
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
      {detected ? (
        <DetectedLines detected={detected} mmPerPx={levelUnderlay(plan)?.mm_per_px ?? 1} />
      ) : null}
      {cursor && (tool === 'wall' || tool === 'room') ? (
        <circle className={styles.snap} cx={cursor.x} cy={cursor.y} r={4 * sw} />
      ) : null}
    </>
  );
}
