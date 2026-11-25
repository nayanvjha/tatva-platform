import type { JSX } from 'react';
import { BRAND, type BrandKind, type BrandTone } from '../brand';

/**
 * The Tatva wordmark or symbol as SVG (G-02, TD-52). Give `width` or `height`; the other follows
 * the mark's ratio. It is an image named "Tatva" unless `decorative`.
 */
export function BrandMark({
  kind,
  tone = 'ink',
  width,
  height,
  label = 'Tatva',
  decorative = false,
  className,
}: {
  kind: BrandKind;
  tone?: BrandTone;
  width?: number;
  height?: number;
  label?: string;
  decorative?: boolean;
  className?: string;
}): JSX.Element {
  const m = BRAND[kind];
  const w = width ?? (height ? (height * m.width) / m.height : m.width);
  const h = height ?? (w * m.height) / m.width;
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox={`0 0 ${m.width} ${m.height}`}
      width={Math.round(w * 100) / 100}
      height={Math.round(h * 100) / 100}
      className={className}
      data-brand={`${kind}-${tone}`}
      {...(decorative ? { 'aria-hidden': true } : { role: 'img', 'aria-label': label })}
    >
      <path fill={m[tone]} fillRule="evenodd" d={m.d} />
    </svg>
  );
}
