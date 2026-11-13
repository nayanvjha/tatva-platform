'use client';

import type { PlanScene } from '@tatva/contracts';
import {
  allowedFootprint,
  type OpenSpace,
  openSpaceOf,
  SCREENING_NOTE,
  siteScreening,
} from '@tatva/design';
import { useId, useMemo } from 'react';
import { area, type Units } from '../format';
import styles from '../studio.module.css';

/**
 * BF-042 (D-BF-0423): the open space a plan leaves on its plot (the plot less the largest floor
 * footprint, measured by the engine's `openSpaceOf`), drawn quietly on the Site layer and in the
 * layout thumbnails. It is open space the house leaves, for a garden or parking: Tatva does not
 * design it, so it is never called a garden Tatva made. Every figure comes from the engine.
 */

export const OPEN_SPACE_LABEL = 'Open space (garden or parking)';

/** The words for the open space: the label, its area in the person's units, screen-reader text. */
export function openSpaceWords(o: Pick<OpenSpace, 'area_mm2'>, units: Units) {
  const a = area(o.area_mm2, units);
  return { label: OPEN_SPACE_LABEL, area: a, sr: `Open space, about ${a}` };
}

type Pt = { x: number; y: number };
const ring = (pts: readonly Pt[]) =>
  pts.length ? `M${pts.map((p) => `${p.x},${p.y}`).join('L')}Z` : '';

/** A point in the widest strip of open space between the footprint and the plot (for the label). */
function labelPoint(o: OpenSpace): Pt {
  const box = (pts: readonly Pt[]) => ({
    x0: Math.min(...pts.map((p) => p.x)),
    x1: Math.max(...pts.map((p) => p.x)),
    y0: Math.min(...pts.map((p) => p.y)),
    y1: Math.max(...pts.map((p) => p.y)),
  });
  const P = box(o.plot);
  const F = box(o.footprints.flat());
  const gaps = [
    { d: F.y0 - P.y0, p: { x: (P.x0 + P.x1) / 2, y: (P.y0 + F.y0) / 2 } },
    { d: P.y1 - F.y1, p: { x: (P.x0 + P.x1) / 2, y: (F.y1 + P.y1) / 2 } },
    { d: F.x0 - P.x0, p: { x: (P.x0 + F.x0) / 2, y: (P.y0 + P.y1) / 2 } },
    { d: P.x1 - F.x1, p: { x: (F.x1 + P.x1) / 2, y: (P.y0 + P.y1) / 2 } },
  ];
  return gaps.reduce((a, b) => (b.d > a.d ? b : a)).p;
}

/** The hatched open space with its label and area. Nothing when the plan has no plot or a floor's
 * outer walls are not closed. */
export function OpenSpaceShape({
  plan,
  units,
  fontMm,
  showLabel = true,
}: {
  plan: PlanScene;
  units: Units;
  fontMm: number;
  showLabel?: boolean;
}) {
  const id = `open-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const o = useMemo(() => openSpaceOf(plan), [plan]);
  if (!o || o.area_mm2 <= 0) return null;
  const w = openSpaceWords(o, units);
  const at = labelPoint(o);
  const step = Math.max(150, fontMm * 1.2);
  return (
    <g aria-label={w.sr} role="img">
      <defs>
        <pattern
          id={id}
          width={step}
          height={step}
          patternUnits="userSpaceOnUse"
          patternTransform="rotate(45)"
        >
          <line className={styles.openSpaceHatch} x1={0} y1={0} x2={0} y2={step} />
        </pattern>
      </defs>
      <path
        className={styles.openSpace}
        fill={`url(#${id})`}
        fillRule="evenodd"
        d={[ring(o.plot), ...o.footprints.map(ring)].join(' ')}
      />
      {showLabel ? (
        <text
          className={styles.openSpaceLabel}
          x={at.x}
          y={at.y}
          fontSize={fontMm}
          textAnchor="middle"
          aria-hidden="true"
        >
          <tspan x={at.x} dy={0}>
            {w.label}
          </tspan>
          <tspan x={at.x} dy={fontMm * 1.2}>
            {`about ${w.area}`}
          </tspan>
        </text>
      ) : null}
    </g>
  );
}

const basisWords = (basis: 'regulation' | 'guideline' | 'assumption') =>
  basis === 'guideline'
    ? 'national guidance'
    : basis === 'assumption'
      ? 'your number'
      : 'the local rule';

/**
 * BF-042 item 13: the line under a v2 layout card. X is the share of the plot the layout covers
 * (`siteScreening`); Y is the coverage limit used (`allowedFootprint`). Null without a plot.
 */
export function coverageLine(scene: PlanScene): string | null {
  if (!scene.site) return null;
  const s = siteScreening(scene);
  if (!s || s.footprint_mm2 === null || s.plot_area_mm2 <= 0) return null;
  const pct = (v: number) => v.toLocaleString('en-IN', { maximumFractionDigits: 0 });
  const x = pct((s.footprint_mm2 / s.plot_area_mm2) * 100);
  const fp = allowedFootprint(scene.site, s.rules, Math.max(1, s.floors));
  const note = SCREENING_NOTE;
  if (!fp.coverage)
    return `Covers about ${x}% of the plot. How much of the plot the house may cover: not checked for this plot. ${note}`;
  return `Covers about ${x}% of the plot. The limit used is ${pct(fp.coverage.value)}% (${basisWords(fp.coverage.basis)}). ${note}`;
}
