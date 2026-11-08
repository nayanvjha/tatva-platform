'use client';

import type { PlanScene } from '@tatva/contracts';
import {
  analysePlan,
  levelBelow,
  levelVoids,
  stairGeometry,
  type StairGeometry,
  type WallBand,
  wallBands,
} from '@tatva/design';
import { memo } from 'react';
import type { Pt } from './hit';
import styles from '../studio.module.css';

/**
 * DS-015: what the canvas draws from the whole plan for the active level (the canvas itself sees
 * only the active level, `focusLevel`). The ghost of the level below is faint and never picked;
 * stairs and floor openings on this level are picked with `data-kind` `stair` and `void`.
 */
export interface LevelDrawing {
  /** The wall shapes of the level below, or null (ground floor, or the ghost switched off). */
  ghost: WallBand[] | null;
  stairs: { id: string; up: boolean; geometry: StairGeometry }[];
  voids: { id: string; polygon: Pt[]; stair: boolean }[];
}

/** Builds the drawing for `levelId` from the whole plan. */
export function levelDrawing(doc: PlanScene, levelId: string, showGhost: boolean): LevelDrawing {
  const below = showGhost ? levelBelow(doc, levelId) : null;
  return {
    ghost: below ? wallBands(doc, analysePlan(doc, below.id), below.id) : null,
    stairs: doc.stairs
      .filter(
        (s) => s.kind !== 'spiral' && (s.from_level_id === levelId || s.to_level_id === levelId),
      )
      .map((s) => ({
        id: s.id,
        up: s.from_level_id === levelId,
        geometry: stairGeometry(s, doc.levels),
      })),
    voids: levelVoids(doc, levelId).map((v) => ({
      id: v.id,
      polygon: v.outline.map((p) => ({ x: p.x_mm, y: p.y_mm })),
      stair: v.stair_id !== null,
    })),
  };
}

const pts = (poly: readonly Pt[]) => poly.map((p) => `${p.x},${p.y}`).join(' ');

/** The faint walls of the level below, under the active level's rooms and walls. */
export const GhostLayer = memo(function GhostLayer({ ghost }: { ghost: WallBand[] | null }) {
  if (!ghost?.length) return null;
  return (
    <g className={styles.ghost} aria-hidden="true" data-testid="ghost-below">
      {ghost.flatMap((b) =>
        b.pieces.map((piece, i) => (
          <polygon key={`${b.wall_id}-${i}`} className={styles.ghostWall} points={pts(piece)} />
        )),
      )}
    </g>
  );
});

/** Floor openings and stair symbols on the active level. */
export const StairLayer = memo(function StairLayer({
  drawing,
  selected,
  hit,
}: {
  drawing: LevelDrawing;
  selected: string | null;
  /** False while the stairs layer is locked or hidden. */
  hit: boolean;
}) {
  if (!drawing.stairs.length && !drawing.voids.length) return null;
  return (
    <g data-testid="level-parts">
      {drawing.voids.map((v) => (
        <polygon
          key={v.id}
          className={`${styles.voidShape} ${selected === v.id ? styles.levelPartSelected : ''} ${hit ? '' : styles.noHit}`}
          points={pts(v.polygon)}
          role="graphics-symbol"
          aria-label={v.stair ? 'Stair opening in this floor' : 'Floor opening'}
          {...(hit && !v.stair ? { 'data-kind': 'void', 'data-id': v.id } : {})}
        />
      ))}
      {drawing.stairs.map(({ id, up, geometry: g }) => (
        <g key={id} className={hit ? undefined : styles.noHit}>
          <polygon
            className={`${styles.stair} ${up ? '' : styles.stairArriving} ${selected === id ? styles.levelPartSelected : ''}`}
            points={pts(g.footprint)}
            role="graphics-symbol"
            aria-label={
              up ? 'Stair going up from this floor' : 'Stair arriving from the floor below'
            }
            {...(hit ? { 'data-kind': 'stair', 'data-id': id } : {})}
          />
          <g aria-hidden="true" className={styles.noHit}>
            {g.flights.flatMap((f, i) =>
              f.riser_lines.map(([a, b], k) => (
                <line
                  key={`${i}-${k}`}
                  className={`${styles.stairRiser} ${up ? '' : styles.stairArriving}`}
                  x1={a.x}
                  y1={a.y}
                  x2={b.x}
                  y2={b.y}
                />
              )),
            )}
            {up ? (
              <>
                <polyline className={styles.stairWalk} points={pts(g.walking_line)} />
                <polygon
                  className={styles.stairArrow}
                  points={pts([g.arrow.tip, g.arrow.left, g.arrow.right])}
                />
                <line
                  className={styles.stairCut}
                  x1={g.cut[0].x}
                  y1={g.cut[0].y}
                  x2={g.cut[1].x}
                  y2={g.cut[1].y}
                />
              </>
            ) : null}
            <text
              className={styles.stairLabel}
              x={g.walking_line[0]!.x}
              y={g.walking_line[0]!.y}
              fontSize={180}
              textAnchor="middle"
            >
              {up ? 'UP' : 'DN'}
            </text>
          </g>
        </g>
      ))}
    </g>
  );
});
