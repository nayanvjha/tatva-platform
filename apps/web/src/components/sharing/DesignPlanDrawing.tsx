import type { DesignScene } from '@tatva/contracts';
import styles from './design-share.module.css';

/**
 * G-03: a shared room design seen from above, drawn from the scene itself (plan coordinates in mm,
 * y grows south). The room outline, doors and windows on their walls, and each object's footprint
 * rotated about its centre. A drawing of the saved scene, not a measured drawing.
 */
export function DesignPlanDrawing({ scene }: { scene: DesignScene }) {
  const w = scene.room.width.value_mm;
  const d = scene.room.depth.value_mm;
  const pad = Math.max(w, d) * 0.04;
  const opening = (o: DesignScene['room']['openings'][number]) => {
    const len = o.width.value_mm;
    const at = o.offset_mm;
    const [x1, y1, x2, y2] =
      o.wall === 'north'
        ? [at, 0, at + len, 0]
        : o.wall === 'south'
          ? [at, d, at + len, d]
          : o.wall === 'west'
            ? [0, at, 0, at + len]
            : [w, at, w, at + len];
    return (
      <line
        key={o.id}
        x1={x1}
        y1={y1}
        x2={x2}
        y2={y2}
        className={o.kind === 'door' ? styles.door : styles.window}
        vectorEffect="non-scaling-stroke"
      />
    );
  };
  return (
    <svg
      className={styles.drawing}
      viewBox={`${-pad} ${-pad} ${w + pad * 2} ${d + pad * 2}`}
      role="img"
      aria-label={`Top view of ${scene.room.name}, ${(w / 1000).toFixed(1)} by ${(d / 1000).toFixed(1)} metres`}
      data-testid="design-plan"
    >
      <rect
        x={0}
        y={0}
        width={w}
        height={d}
        className={styles.room}
        vectorEffect="non-scaling-stroke"
      />
      {scene.objects.map((o) => (
        <g key={o.id} transform={`translate(${o.x_mm} ${o.y_mm}) rotate(${o.rotation_deg})`}>
          <rect
            x={-o.width_mm / 2}
            y={-o.depth_mm / 2}
            width={o.width_mm}
            height={o.depth_mm}
            className={o.floor_layer ? styles.rug : styles.object}
            vectorEffect="non-scaling-stroke"
          />
        </g>
      ))}
      {scene.room.openings.map(opening)}
    </svg>
  );
}
