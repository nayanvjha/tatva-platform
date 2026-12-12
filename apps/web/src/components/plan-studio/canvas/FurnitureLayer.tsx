'use client';

import type { PlanScene } from '@tatva/contracts';
import {
  clearanceZones,
  furnitureFootprint,
  isLayerVisible,
  type PlanAnalysis,
  roomAt,
  zonePolygon,
} from '@tatva/design';
import { memo } from 'react';
import { elementDomId } from '../a11y/names';
import type { Units } from '../format';
import { furnitureName } from '../furniture-copy';
import styles from '../studio.module.css';

const pts = (poly: readonly { x: number; y: number }[]) =>
  poly.map((p) => `${p.x},${p.y}`).join(' ');

/**
 * BF-090: the furniture layer of the 2D plan. Each piece is an outline with its label; the
 * selected piece shows the spaces it needs from the rule table as a light hatch. Drawn only while
 * `PLAN_STUDIO_FURNITURE` is on (the caller decides) and the furniture layer is shown; picked only
 * when the layer is not locked (`hit`). Labels are plain text, rendered escaped by React.
 */
export const FurnitureLayer = memo(function FurnitureLayer({
  plan,
  analysis,
  units,
  fontMm,
  idPrefix,
  selectedId,
  hit,
}: {
  plan: PlanScene;
  analysis: PlanAnalysis;
  units: Units;
  fontMm: number;
  idPrefix: string;
  selectedId: string | null;
  hit: boolean;
}) {
  if (!isLayerVisible(plan, 'furniture')) return null;
  // The canvas plan is one floor's view (`focusLevel`), so every piece in it is on this floor.
  const pieces = plan.furniture;
  if (!pieces.length) return null;
  const selected = pieces.find((f) => f.id === selectedId);
  const hatchId = `${idPrefix}-furn-hatch`;
  return (
    <g data-testid="furniture-layer">
      <defs>
        <pattern
          id={hatchId}
          patternUnits="userSpaceOnUse"
          width={fontMm}
          height={fontMm}
          patternTransform="rotate(45)"
        >
          <line className={styles.furnHatchLine} x1={0} y1={0} x2={0} y2={fontMm} />
        </pattern>
      </defs>
      {selected
        ? clearanceZones(selected).map((z, i) => (
            <polygon
              key={`z${i}`}
              className={styles.furnZone}
              fill={`url(#${hatchId})`}
              points={pts(zonePolygon(selected, z))}
              aria-hidden="true"
              data-testid="furniture-zone"
            />
          ))
        : null}
      {pieces.map((f) => {
        const poly = furnitureFootprint(f);
        const room = roomAt(analysis, { x: f.x_mm, y: f.y_mm });
        const name = furnitureName(f, room?.room.name ?? null, units);
        return (
          <g key={f.id}>
            <polygon
              id={elementDomId(idPrefix, 'furniture', f.id)}
              role="graphics-symbol"
              aria-label={name}
              {...(hit ? { 'data-kind': 'furniture', 'data-id': f.id } : {})}
              // AHS-P05.2: the selected piece is marked, so 2D and 3D can be checked to agree.
              data-selected={f.id === selectedId ? 'true' : undefined}
              className={`${styles.furnShape} ${f.id === selectedId ? styles.furnShapeSelected : ''} ${hit ? '' : styles.noHit}`}
              points={pts(poly)}
            >
              <title>{name}</title>
            </polygon>
            <text
              className={styles.furnText}
              x={f.x_mm}
              y={f.y_mm}
              fontSize={fontMm}
              textAnchor="middle"
              dominantBaseline="middle"
              aria-hidden="true"
            >
              {f.item.label}
            </text>
          </g>
        );
      })}
    </g>
  );
});
