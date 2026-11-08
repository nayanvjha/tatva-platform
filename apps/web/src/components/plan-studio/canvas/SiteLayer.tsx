'use client';

import type { PlanSite } from '@tatva/contracts';
import { buildableEnvelope, classifyEdges, type SiteEnvelope } from '@tatva/design';
import { useMemo } from 'react';
import { len, type Units } from '../format';
import styles from '../studio.module.css';

/**
 * The "Site" layer (DS-018 sub-task 13): the plot outline, road edges with their widths, the
 * buildable envelope (dashed) and each edge's setback. Drawn in plan millimetres, so the same
 * shapes serve the canvas and the setup screen's drawing. A collapsed envelope draws nothing
 * inside the plot (no partial envelope).
 */
interface SiteShapesProps {
  site: PlanSite;
  units: Units;
  fontMm: number;
  envelope?: SiteEnvelope;
  onEdge?: (edge: number) => void;
  activeEdge?: number | null;
}

export function SiteShapes({
  site,
  units,
  fontMm,
  envelope: given,
  onEdge,
  activeEdge = null,
}: {
  site: PlanSite;
  units: Units;
  fontMm: number;
  envelope?: SiteEnvelope;
  /** When given, each edge is a button (the setup screen's roads step). */
  onEdge?: (edge: number) => void;
  activeEdge?: number | null;
}) {
  const envelope = useMemo(() => given ?? buildableEnvelope(site), [given, site]);
  const classes = useMemo(() => classifyEdges(site), [site]);
  const n = site.plot.length;
  const xs = site.plot.map((p) => p.x_mm);
  const ys = site.plot.map((p) => p.y_mm);
  const cx = (Math.min(...xs) + Math.max(...xs)) / 2;
  const cy = (Math.min(...ys) + Math.max(...ys)) / 2;
  return (
    <g aria-label="Site layer">
      <polygon
        className={styles.sitePlot}
        points={site.plot.map((p) => `${p.x_mm},${p.y_mm}`).join(' ')}
      />
      {envelope.ok ? (
        <polygon
          className={styles.siteEnvelope}
          points={envelope.polygon.map((p) => `${p.x},${p.y}`).join(' ')}
        />
      ) : null}
      {site.plot.map((a, i) => {
        const b = site.plot[(i + 1) % n]!;
        const c = classes[i]!;
        const mx = (a.x_mm + b.x_mm) / 2;
        const my = (a.y_mm + b.y_mm) / 2;
        // Labels sit outside the plot for roads, inside for setbacks.
        const dx = mx - cx;
        const dy = my - cy;
        const d = Math.hypot(dx, dy) || 1;
        const out = { x: mx + (dx / d) * fontMm * 1.6, y: my + (dy / d) * fontMm * 1.6 };
        const inn = { x: mx - (dx / d) * fontMm * 1.6, y: my - (dy / d) * fontMm * 1.6 };
        const setback = envelope.edges[i]?.setback_mm ?? 0;
        const line = (
          <line
            className={`${c.road_width_mm !== null ? styles.siteRoad : styles.siteEdge} ${activeEdge === i ? styles.siteEdgeActive : ''}`}
            x1={a.x_mm}
            y1={a.y_mm}
            x2={b.x_mm}
            y2={b.y_mm}
          />
        );
        return (
          <g key={i}>
            {onEdge ? (
              <g
                role="button"
                tabIndex={-1}
                aria-label={`Edge ${i + 1}`}
                className={styles.siteEdgeHit}
                onClick={() => onEdge(i)}
              >
                {line}
              </g>
            ) : (
              line
            )}
            <text
              className={styles.siteLabel}
              x={out.x}
              y={out.y}
              fontSize={fontMm}
              textAnchor="middle"
            >
              {c.road_width_mm !== null
                ? `${i + 1}: road ${len(c.road_width_mm, units)}`
                : `${i + 1}: ${c.class}`}
            </text>
            {envelope.ok && setback > 0 ? (
              <text
                className={styles.siteSetback}
                x={inn.x}
                y={inn.y}
                fontSize={fontMm * 0.85}
                textAnchor="middle"
              >
                {`setback ${len(setback, units)}`}
              </text>
            ) : null}
          </g>
        );
      })}
    </g>
  );
}

/** The site drawn on its own, fitted into a box (the setup screen). */
export function SiteDrawing({
  label,
  ...props
}: Omit<SiteShapesProps, 'fontMm'> & { label: string }) {
  const { site } = props;
  const xs = site.plot.map((p) => p.x_mm);
  const ys = site.plot.map((p) => p.y_mm);
  const w = Math.max(...xs) - Math.min(...xs);
  const h = Math.max(...ys) - Math.min(...ys);
  const pad = Math.max(w, h) * 0.18;
  const fontMm = Math.max(w, h) / 28;
  return (
    <svg
      className={styles.siteDrawing}
      viewBox={`${Math.min(...xs) - pad} ${Math.min(...ys) - pad} ${w + 2 * pad} ${h + 2 * pad}`}
      role={props.onEdge ? 'group' : 'img'}
      aria-label={label}
    >
      <SiteShapes {...props} fontMm={fontMm} />
    </svg>
  );
}
