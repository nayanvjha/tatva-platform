/* eslint-disable @next/next/no-img-element -- a fixed-size brand PNG needs no image optimiser */
const RATIO = 180 / 687; // tatva-wordmark-*.png, cleaned by scripts/clean-brand-png.py: 687 × 180

/** The official wordmark (TATVA-DESIGN/02-ASSETS/brand). `tone` follows the surface. */
export function Wordmark({ width, tone = 'ink' }: { width: number; tone?: 'ink' | 'ivory' }) {
  return (
    <img
      src={`/brand/tatva-wordmark-${tone}.png`}
      alt="Tatva"
      width={width}
      height={Math.round(width * RATIO)}
    />
  );
}
