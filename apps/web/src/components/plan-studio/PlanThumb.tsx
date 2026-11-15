'use client';

import type { PlanScene } from '@tatva/contracts';
import { analysePlan, interiorPoint, isCarPorchRoom, planBounds, pointAt } from '@tatva/design';
import { OpenSpaceShape } from './canvas/OpenSpace';
import styles from './studio.module.css';

/**
 * A small drawing of a plan: rooms, room names, the open space on the plot and the car porch's
 * open side. BF-050 moved it out of `BriefWizard.tsx` (still re-exported there) so the option
 * cards reuse it. `label` is the text alternative, for example "Design A: living room at the
 * front, three bedrooms at the back" (`optionAlt`).
 */
export function PlanThumb({ scene, label }: { scene: PlanScene; label: string }) {
  const an = analysePlan(scene);
  const b = planBounds(scene, 600);
  return (
    <svg
      className={styles.thumb}
      viewBox={`${b.minX} ${b.minY} ${b.maxX - b.minX} ${b.maxY - b.minY}`}
      role="img"
      aria-label={label}
    >
      {/* BF-042: the open space the house leaves on its plot (hatch only at this size). */}
      {scene.site ? (
        <OpenSpaceShape
          plan={scene}
          units="metric"
          fontMm={Math.max(220, (b.maxX - b.minX) / 40)}
          showLabel={false}
        />
      ) : null}
      {an.rooms.map((r) =>
        r.polygon ? (
          <polygon
            key={r.room.id}
            className={styles.thumbRoom}
            points={r.polygon.map((p) => `${p.x},${p.y}`).join(' ')}
          />
        ) : null,
      )}
      {/* BF-044: the car porch's open road side as a dashed line. */}
      {an.openings.map((o) => {
        if (!o.wall || o.opening.kind !== 'opening') return null;
        const porch = o.sides.find((id) => {
          const room = scene.rooms.find((x) => x.id === id);
          return room ? isCarPorchRoom(room) : false;
        });
        if (!porch || !o.sides.includes(null)) return null;
        const a = pointAt(o.wall, o.opening.offset_mm - o.opening.width_mm / 2);
        const c = pointAt(o.wall, o.opening.offset_mm + o.opening.width_mm / 2);
        return (
          <g key={`o${o.opening.id}`} data-porch-open-side="">
            <line className={styles.thumbOpenGap} x1={a.x} y1={a.y} x2={c.x} y2={c.y} />
            <line className={styles.thumbOpenSide} x1={a.x} y1={a.y} x2={c.x} y2={c.y} />
          </g>
        );
      })}
      {an.rooms.map((r) => {
        if (!r.polygon) return null;
        const p = interiorPoint(r.polygon);
        return (
          <text
            key={`t${r.room.id}`}
            className={styles.thumbText}
            x={p.x}
            y={p.y}
            fontSize={Math.max(220, (b.maxX - b.minX) / 40)}
            textAnchor="middle"
          >
            {r.room.name.replace(' bedroom', ' bed').replace('Bathroom', 'Bath')}
          </text>
        );
      })}
    </svg>
  );
}
