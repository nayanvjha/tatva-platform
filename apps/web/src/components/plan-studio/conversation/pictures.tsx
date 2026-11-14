import type { ReactNode } from 'react';
import styles from './conversation.module.css';

/**
 * BF-021 (D-BF-0214, REVIEW): the simple drawings on the question options, keyed by BF-031's
 * picture keys (`plot-30x40`, `plot-12x15-m`, `floors-2`, `bedrooms-3`, `parking-1`, `compass-e`).
 * Inline SVG line drawings in the text colour, not photos: they are small, need no download, read
 * in both themes and never suggest a real home. Every drawing is decorative (`aria-hidden`); the
 * option's text label is its name. An unknown key draws nothing.
 */
const VIEW = 64;

function Svg({ children }: { children: ReactNode }) {
  return (
    <svg
      className={styles.picture}
      viewBox={`0 0 ${VIEW} ${VIEW}`}
      aria-hidden="true"
      focusable="false"
      fill="none"
      stroke="currentColor"
      strokeWidth={2.5}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {children}
    </svg>
  );
}

/** A plot drawn to its proportions, the front (road side) as a thicker line at the bottom. */
function Plot({ w, d }: { w: number; d: number }) {
  const max = 48;
  const k = max / Math.max(w, d);
  const pw = Math.max(12, w * k);
  const pd = Math.max(12, d * k);
  const x = (VIEW - pw) / 2;
  const y = (VIEW - pd) / 2 - 2;
  return (
    <Svg>
      <rect x={x} y={y} width={pw} height={pd} rx={1} />
      <line x1={x} y1={y + pd} x2={x + pw} y2={y + pd} strokeWidth={5} />
    </Svg>
  );
}

/** Floors stacked on the ground line, with a roof. */
function Floors({ n }: { n: number }) {
  const h = 12;
  const base = 56;
  const boxes = Array.from({ length: n }, (_, i) => (
    <rect key={i} x={16} y={base - h * (i + 1)} width={32} height={h} />
  ));
  const top = base - h * n;
  return (
    <Svg>
      <line x1={6} y1={base} x2={58} y2={base} />
      {boxes}
      <polyline points={`12,${top} 32,${top - 10} 52,${top}`} />
    </Svg>
  );
}

/** One bed per bedroom, in a grid. */
function Beds({ n }: { n: number }) {
  const cells = [
    [8, 8],
    [36, 8],
    [8, 36],
    [36, 36],
  ].slice(0, n);
  return (
    <Svg>
      {cells.map(([x, y]) => (
        <g key={`${x}-${y}`}>
          <rect x={x} y={y} width={20} height={20} rx={2} />
          <rect x={x! + 4} y={y! + 3} width={12} height={5} rx={1} />
        </g>
      ))}
    </Svg>
  );
}

/** Cars seen from above; none is an empty bay crossed through. */
function Cars({ n }: { n: number }) {
  if (n === 0)
    return (
      <Svg>
        <rect x={14} y={10} width={36} height={44} rx={3} />
        <line x1={14} y1={54} x2={50} y2={10} />
      </Svg>
    );
  const xs = n === 1 ? [22] : [8, 36];
  return (
    <Svg>
      {xs.map((x) => (
        <g key={x}>
          <rect x={x} y={10} width={20} height={44} rx={6} />
          <line x1={x + 3} y1={22} x2={x + 17} y2={22} />
          <line x1={x + 3} y1={42} x2={x + 17} y2={42} />
        </g>
      ))}
    </Svg>
  );
}

/**
 * A house plan with an arrow out of its front, pointing the way the front faces. The small arrow
 * in the corner is north, always up.
 */
function Compass({ side }: { side: 'n' | 'e' | 's' | 'w' }) {
  const turn = { n: 180, e: 270, s: 0, w: 90 }[side];
  return (
    <Svg>
      <line x1={52} y1={14} x2={52} y2={4} />
      <polyline points="48,8 52,4 56,8" />
      <g transform={`rotate(${turn} 32 34)`}>
        <rect x={20} y={20} width={24} height={24} rx={1} />
        <line x1={32} y1={44} x2={32} y2={58} />
        <polyline points="27,53 32,58 37,53" />
      </g>
    </Svg>
  );
}

export function Picture({ id }: { id: string }) {
  let m: RegExpExecArray | null;
  if ((m = /^plot-(\d+)x(\d+)(?:-m)?$/.exec(id))) return <Plot w={Number(m[1])} d={Number(m[2])} />;
  if ((m = /^floors-([1-3])$/.exec(id))) return <Floors n={Number(m[1])} />;
  if ((m = /^bedrooms-([1-4])$/.exec(id))) return <Beds n={Number(m[1])} />;
  if ((m = /^parking-([0-2])$/.exec(id))) return <Cars n={Number(m[1])} />;
  if ((m = /^compass-([nesw])$/.exec(id))) return <Compass side={m[1] as 'n' | 'e' | 's' | 'w'} />;
  return null;
}

/** True when `Picture` draws something for the key. */
export const hasPicture = (id: string): boolean =>
  /^(plot-\d+x\d+(-m)?|floors-[1-3]|bedrooms-[1-4]|parking-[0-2]|compass-[nesw])$/.test(id);
