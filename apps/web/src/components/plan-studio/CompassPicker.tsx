'use client';

import { northAnnouncement, northBearingWords, parseBearing } from '@tatva/design';
import { type KeyboardEvent, type PointerEvent, useId, useRef, useState } from 'react';
import styles from './studio.module.css';

/** BF-193: the compass words (copy deck `compass.*`, BF-193). */
export const COMPASS_COPY = {
  'compass.title': 'Turn the needle to point north',
  'compass.help':
    'Drag the needle, or use the arrow keys (Shift turns faster). The top of the circle is the top of your drawing.',
  'compass.needle': 'North needle',
  'compass.degrees': 'Degrees from the top of your drawing',
  'compass.degrees_error': 'Type a number from 0 to 359.',
  'compass.use': 'Use this direction',
  'compass.cancel': 'Cancel',
} as const;

const SIZE = 240;
const C = SIZE / 2;
const R = SIZE / 2 - 8;

const norm = (d: number) => ((Math.round(d) % 360) + 360) % 360;

/** The angle of a point from the centre, clockwise from the top, in degrees. */
export function angleFrom(dx: number, dy: number): number {
  return norm((Math.atan2(dx, -dy) * 180) / Math.PI);
}

/**
 * BF-193 (D-BF-1934, REVIEW): the compass picker. A circle with the plan outline (as drawn, the
 * top of the circle is the top of the drawing) and a north needle the person turns by dragging,
 * by the arrow keys (1 degree, Shift for 15) or by typing degrees (0 to under 360, validated).
 * The bearing is said in words and announced as "North at 30 degrees". "Use this direction"
 * hands the bearing to the caller, which dispatches `set_north` with `source: 'user'` (or, in the
 * conversation before a plan exists, sets the requirement). Tatva never reads north from a
 * picture; only the person's turn of the needle sets it.
 */
export function CompassPicker({
  initial = 0,
  outline = null,
  onSet,
  onCancel,
  error = null,
}: {
  initial?: number;
  /** The plan outline in plan millimetres (x right, y down), or null for a plain square. */
  outline?: readonly { x: number; y: number }[] | null;
  onSet: (bearing_deg: number) => void;
  onCancel?: () => void;
  /** "North could not be set. Try again." from the caller. */
  error?: string | null;
}) {
  const [bearing, setBearing] = useState(() => norm(initial));
  const [typed, setTyped] = useState(String(norm(initial)));
  const [typedError, setTypedError] = useState(false);
  const svgRef = useRef<SVGSVGElement>(null);
  const dragging = useRef(false);
  const titleId = useId();
  const helpId = useId();
  const wordsId = useId();
  const fieldId = useId();

  const set = (d: number) => {
    const n = norm(d);
    setBearing(n);
    setTyped(String(n));
    setTypedError(false);
  };

  const fromPointer = (e: PointerEvent<SVGSVGElement>) => {
    const r = svgRef.current?.getBoundingClientRect();
    if (!r || !r.width) return;
    const x = ((e.clientX - r.left) / r.width) * SIZE - C;
    const y = ((e.clientY - r.top) / r.height) * SIZE - C;
    if (x === 0 && y === 0) return;
    set(angleFrom(x, y));
  };

  const onKey = (e: KeyboardEvent<SVGSVGElement>) => {
    const step = e.shiftKey ? 15 : 1;
    let next: number | null = null;
    if (e.key === 'ArrowRight' || e.key === 'ArrowUp') next = bearing + step;
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') next = bearing - step;
    else if (e.key === 'Home') next = 0;
    if (next === null) return;
    e.preventDefault();
    set(next);
  };

  // The outline, scaled into the inner square of the circle (never turned: the top is the top).
  let shape: string | null = null;
  const pts = outline && outline.length >= 3 ? outline : null;
  if (pts) {
    const xs = pts.map((p) => p.x);
    const ys = pts.map((p) => p.y);
    const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
    const span = Math.max(x1 - x0, y1 - y0) || 1;
    const k = (R * 1.1) / span;
    const ox = C - ((x1 - x0) * k) / 2;
    const oy = C - ((y1 - y0) * k) / 2;
    shape = pts.map((p) => `${ox + (p.x - x0) * k},${oy + (p.y - y0) * k}`).join(' ');
  }

  const words = northBearingWords(bearing);
  return (
    <div className={styles.compass} data-testid="compass-picker">
      <p id={titleId} className={styles.h3}>
        {COMPASS_COPY['compass.title']}
      </p>
      <p id={helpId} className={styles.caption}>
        {COMPASS_COPY['compass.help']}
      </p>
      <svg
        ref={svgRef}
        className={styles.compassDial}
        viewBox={`0 0 ${SIZE} ${SIZE}`}
        role="slider"
        tabIndex={0}
        aria-label={COMPASS_COPY['compass.needle']}
        aria-describedby={`${helpId} ${wordsId}`}
        aria-valuemin={0}
        aria-valuemax={359}
        aria-valuenow={bearing}
        aria-valuetext={northAnnouncement(bearing)}
        onKeyDown={onKey}
        onPointerDown={(e) => {
          dragging.current = true;
          e.currentTarget.setPointerCapture?.(e.pointerId);
          fromPointer(e);
        }}
        onPointerMove={(e) => {
          if (dragging.current) fromPointer(e);
        }}
        onPointerUp={() => {
          dragging.current = false;
        }}
        onPointerCancel={() => {
          dragging.current = false;
        }}
      >
        <circle className={styles.compassRing} cx={C} cy={C} r={R} />
        {shape ? (
          <polygon className={styles.compassOutline} points={shape} />
        ) : (
          <rect
            className={styles.compassOutline}
            x={C - R * 0.45}
            y={C - R * 0.45}
            width={R * 0.9}
            height={R * 0.9}
          />
        )}
        <g transform={`rotate(${bearing} ${C} ${C})`} data-testid="compass-needle">
          <polygon
            className={styles.compassNeedle}
            points={`${C},${C - R + 6} ${C - 7},${C} ${C + 7},${C}`}
          />
          <text
            className={styles.compassLetter}
            x={C}
            y={C - R + 26}
            textAnchor="middle"
            fontSize={14}
          >
            N
          </text>
        </g>
      </svg>
      <p id={wordsId} aria-live="polite">
        {words}
      </p>
      <form
        className={styles.row}
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          onSet(bearing);
        }}
      >
        <label className={styles.field} htmlFor={fieldId}>
          <span>{COMPASS_COPY['compass.degrees']}</span>
          <input
            id={fieldId}
            className={`${styles.input} ${styles.compassField}`}
            inputMode="decimal"
            value={typed}
            aria-invalid={typedError}
            onChange={(e) => {
              setTyped(e.target.value);
              const n = parseBearing(e.target.value);
              setTypedError(n === null);
              if (n !== null) setBearing(norm(n));
            }}
          />
        </label>
        <button type="submit" className={styles.btn} disabled={typedError}>
          {COMPASS_COPY['compass.use']}
        </button>
        {onCancel ? (
          <button type="button" className={styles.btnGhost} onClick={onCancel}>
            {COMPASS_COPY['compass.cancel']}
          </button>
        ) : null}
      </form>
      {typedError ? (
        <p className={styles.caption} role="alert">
          {COMPASS_COPY['compass.degrees_error']}
        </p>
      ) : null}
      {error ? (
        <p className={styles.caption} role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}
