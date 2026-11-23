'use client';

import { useId, useRef, useState, type PointerEvent } from 'react';
import { RESULT } from './copy';
import styles from './wall.module.css';

/**
 * Before and after: the design over the photo, cut at a divider the person drags. The control is a
 * real range input, so the arrow keys move it and a screen reader announces the position. The cut
 * is a clip-path on a style attribute (allowed by the CSP's `style-src-attr`).
 */
export function CompareSlider({
  before,
  after,
  afterAlt,
  onImageError,
  labels = { before: RESULT.before, after: RESULT.after, slider: RESULT.compare },
  help = RESULT.compareHelp,
}: {
  before: string;
  after: string;
  afterAlt: string;
  onImageError?: () => void;
  /** ARD 04A: the workspace passes its own words ("Before", "After"); Wall Studio keeps its own. */
  labels?: { before: string; after: string; slider: string; beforeAlt?: string };
  help?: string | null;
}) {
  const id = useId();
  const frame = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState(50);
  const [dragging, setDragging] = useState(false);

  const fromPointer = (e: PointerEvent<HTMLDivElement>) => {
    const box = frame.current?.getBoundingClientRect();
    if (!box || box.width === 0) return;
    const next = ((e.clientX - box.left) / box.width) * 100;
    setPos(Math.round(Math.min(100, Math.max(0, next))));
  };

  return (
    <div className={styles.compare}>
      <div
        ref={frame}
        className={styles.compareFrame}
        onPointerDown={(e) => {
          setDragging(true);
          e.currentTarget.setPointerCapture?.(e.pointerId);
          fromPointer(e);
        }}
        onPointerMove={(e) => dragging && fromPointer(e)}
        onPointerUp={() => setDragging(false)}
        onPointerCancel={() => setDragging(false)}
      >
        {/* Signed image links from the API; next/image cannot proxy them. */}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={before}
          alt={labels.beforeAlt ?? labels.before}
          className={styles.compareImage}
          onError={onImageError}
        />
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={after}
          alt={afterAlt}
          className={`${styles.compareImage} ${styles.compareAfter}`}
          style={{ clipPath: `inset(0 0 0 ${pos}%)` }}
          onError={onImageError}
          data-compare="after"
        />
        <span className={styles.compareDivider} style={{ left: `${pos}%` }} aria-hidden="true" />
        <span className={`${styles.compareTag} ${styles.compareTagLeft}`} aria-hidden="true">
          {labels.before}
        </span>
        <span className={`${styles.compareTag} ${styles.compareTagRight}`} aria-hidden="true">
          {labels.after}
        </span>
      </div>
      <label htmlFor={id} className="visually-hidden">
        {labels.slider}
      </label>
      <input
        id={id}
        type="range"
        min={0}
        max={100}
        step={1}
        value={pos}
        aria-valuetext={`${labels.before} ${pos}%, ${labels.after} ${100 - pos}%`}
        className={styles.range}
        onChange={(e) => setPos(Number(e.target.value))}
      />
      {help ? <p className={styles.meta}>{help}</p> : null}
    </div>
  );
}
