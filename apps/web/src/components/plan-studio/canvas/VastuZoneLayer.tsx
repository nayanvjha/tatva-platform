'use client';

import { VASTU_ZONES, type VastuGridZone, ZONE_WORDS, type ZoneGrid } from '@tatva/design';
import styles from '../studio.module.css';

const centre = (pts: readonly { x: number; y: number }[]) => ({
  x: pts.reduce((s, p) => s + p.x, 0) / pts.length,
  y: pts.reduce((s, p) => s + p.y, 0) / pts.length,
});

/**
 * BF-193 (D-BF-1936, REVIEW): BF-191's zone grid turned to north, drawn on the plan in plan
 * millimetres: nine cells with their names in words ("south-east") and a north arrow. Colours come
 * from the tokens (CSS classes). Off by default. With `show` false only the `focus` cell is drawn
 * (a Vastu card's "Show on plan"). Decorative for screen readers: the text equivalent is in "Plan
 * as a list" ("Kitchen, south-east").
 */
export function VastuZoneLayer({
  grid,
  show,
  focus = null,
  fontMm,
}: {
  grid: ZoneGrid;
  show: boolean;
  focus?: VastuGridZone | null;
  fontMm: number;
}) {
  const zones = show ? VASTU_ZONES : focus ? [focus] : [];
  if (!zones.length) return null;
  const mid = centre(grid.cells.centre);
  const arm = fontMm * 4;
  const tip = { x: mid.x + grid.n.x * arm, y: mid.y + grid.n.y * arm };
  return (
    <g aria-hidden="true" data-testid="vastu-zones" data-bearing={grid.bearing_deg}>
      {zones.map((z) => {
        const cell = grid.cells[z];
        const c = centre(cell);
        return (
          <g key={z} data-zone={z}>
            <polygon
              className={z === focus ? styles.vastuZoneFocus : styles.vastuZoneCell}
              points={cell.map((p) => `${p.x},${p.y}`).join(' ')}
            />
            <text
              className={styles.vastuZoneLabel}
              x={c.x}
              y={c.y}
              fontSize={fontMm}
              textAnchor="middle"
              dominantBaseline="middle"
            >
              {ZONE_WORDS[z]}
            </text>
          </g>
        );
      })}
      {show ? (
        <g className={styles.vastuNorthArrow} data-testid="vastu-north-arrow">
          <line x1={mid.x} y1={mid.y} x2={tip.x} y2={tip.y} strokeWidth={2} />
          <circle cx={tip.x} cy={tip.y} r={fontMm * 0.4} />
          <text
            x={tip.x + grid.n.x * fontMm * 1.2}
            y={tip.y + grid.n.y * fontMm * 1.2}
            fontSize={fontMm}
            textAnchor="middle"
            dominantBaseline="middle"
          >
            N
          </text>
        </g>
      ) : null}
    </g>
  );
}
