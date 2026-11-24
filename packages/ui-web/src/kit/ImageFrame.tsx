'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { ImageFrameProps, RatioName } from '../types';
import styles from './ImageFrame.module.css';

const cap = (r: RatioName) => `${r[0]!.toUpperCase()}${r.slice(1)}`;
const clamp01 = (n: number) => (Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : 0.5);

/** The CSS object-position for a focal point (x, y from 0 to 1, clamped). */
export function focalPosition(focal?: { x: number; y: number }): string {
  if (!focal) return '50% 50%';
  const pct = (n: number) => `${Math.round(clamp01(n) * 10000) / 100}%`;
  return `${pct(focal.x)} ${pct(focal.y)}`;
}

/**
 * ImageFrame (G-01, 04_DESIGN_SYSTEM.md section 10). The ratio token reserves the space, so a
 * frame with no known width or height never shifts the layout. Crop is display-time: cover plus
 * object-position from the focal point. While loading it shows the decoded thumbhash or the
 * `bg-sunken` tone, never a spinner. A missing or failed image shows `bg-sunken`, the icon slot
 * and the alt text as a caption. Square corners; caption and credit sit below the image.
 */
export function ImageFrame({
  src,
  alt,
  ratio,
  ratioMd,
  ratioLg,
  focal,
  placeholder,
  caption,
  credit,
  missingIcon,
  sizes,
  srcSet,
  priority = false,
  className,
}: ImageFrameProps & {
  /** The `image-missing` icon (G-02 supplies it); a ReactNode slot until then. */
  missingIcon?: ReactNode;
  sizes?: string;
  /** Candidate widths (G-03 `SiteImage`); with `sizes` the browser picks the rung it needs. */
  srcSet?: string;
  /** Above the fold: load eagerly, with `fetchpriority="high"`. */
  priority?: boolean;
  className?: string;
}) {
  const [failed, setFailed] = useState(false);
  const img = useRef<HTMLImageElement>(null);
  // A server-rendered image can fail before React attaches onError (hydration race): check once
  // on mount, so a broken link still shows the missing state.
  useEffect(() => {
    const el = img.current;
    if (el && el.complete && el.naturalWidth === 0) setFailed(true);
  }, [src]);
  const missing = !src || failed;
  const boxClass = [
    styles.box,
    styles[ratio],
    ratioMd ? styles[`md${cap(ratioMd)}`] : '',
    ratioLg ? styles[`lg${cap(ratioLg)}`] : '',
  ].join(' ');
  return (
    <figure className={`${styles.figure} ${className ?? ''}`} data-ratio={ratio}>
      <div
        className={boxClass}
        data-placeholder={placeholder ? 'thumbhash' : 'sunken'}
        ref={(el) => {
          if (el && placeholder && /^data:image\//.test(placeholder))
            el.style.setProperty('background-image', `url("${placeholder}")`);
        }}
      >
        {missing ? (
          <div className={styles.missing} data-state="missing">
            {missingIcon ? <span aria-hidden="true">{missingIcon}</span> : null}
            {alt ? <span>{alt}</span> : null}
          </div>
        ) : (
          // eslint-disable-next-line @next/next/no-img-element -- frames take any stored URL; sizing is the ratio box
          <img
            className={styles.img}
            src={src}
            srcSet={srcSet}
            alt={alt}
            sizes={sizes}
            loading={priority ? 'eager' : 'lazy'}
            fetchPriority={priority ? 'high' : undefined}
            decoding="async"
            ref={(el) => {
              img.current = el;
              if (el) el.style.setProperty('object-position', focalPosition(focal));
            }}
            onError={() => setFailed(true)}
          />
        )}
      </div>
      {caption || credit ? (
        <figcaption className={styles.caption}>
          {caption}
          {credit ? <span className={styles.credit}>{credit}</span> : null}
        </figcaption>
      ) : null}
    </figure>
  );
}
