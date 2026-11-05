/**
 * CIELAB colour maths (moved from the API boards module in Track C Part 4, D-TC-69, so the worker's
 * J-38 and the API share one rule). sRGB hex to CIELAB under D65, delta E 1976, and the nearest
 * colour family of the MB-2 vocabulary. No I/O.
 */

export type Lab = [number, number, number];

export interface ColourFamily {
  name: string;
  lab: Lab;
}

/** sRGB hex (lower case, `#rrggbb`) to CIELAB under D65. */
export function hexToLab(hex: string): Lab {
  const channel = (i: number) => {
    const c = parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  const [r, g, b] = [channel(0), channel(1), channel(2)];
  const x = (r * 0.4124 + g * 0.3576 + b * 0.1805) / 0.95047;
  const y = r * 0.2126 + g * 0.7152 + b * 0.0722;
  const z = (r * 0.0193 + g * 0.1192 + b * 0.9505) / 1.08883;
  const f = (t: number) => (t > 216 / 24389 ? Math.cbrt(t) : ((24389 / 27) * t + 16) / 116);
  const [fx, fy, fz] = [f(x), f(y), f(z)];
  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
}

export const deltaE = (a: Lab, b: Lab) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

/** The nearest family, or null when the vocabulary is empty. */
export function nearestFamily<F extends ColourFamily>(lab: Lab, families: readonly F[]): F | null {
  let best: F | null = null;
  let bestD = Infinity;
  for (const f of families) {
    const d = deltaE(lab, f.lab);
    if (d < bestD) {
      bestD = d;
      best = f;
    }
  }
  return best;
}

/** The nearest family name, or "Colour" when the vocabulary is empty. */
export function familyName(lab: Lab, families: readonly ColourFamily[]): string {
  return nearestFamily(lab, families)?.name ?? 'Colour';
}
