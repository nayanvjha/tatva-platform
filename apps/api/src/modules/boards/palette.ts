import type { Swatch } from '@tatva/contracts';

/**
 * The B-02 palette strip (prompt 04 MB-3-T08; prompt 61 B-02): colours stored by J-12 in
 * `file_features.dominant_colours` for the board's available ideas, plus the owner's swatches.
 * Computed in the request path from stored data; no image processing. Swatches the owner chose
 * come first, then image colours by total weight. Two colours closer than `mergeDistance`
 * (CIELAB delta E 1976) merge into the heavier one. Image colours are named after the nearest
 * colour family of the MB-2 vocabulary; the strip is never labelled AI.
 */

export interface WeightedColour {
  hex: string;
  weight: number;
}

export interface ColourFamily {
  name: string;
  lab: [number, number, number];
}

type Lab = [number, number, number];

const HEX = /^#[0-9a-f]{6}$/;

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

/** The nearest family name, or "Colour" when the vocabulary is empty. */
export function familyName(lab: Lab, families: readonly ColourFamily[]): string {
  let best: ColourFamily | null = null;
  let bestD = Infinity;
  for (const f of families) {
    const d = deltaE(lab, f.lab);
    if (d < bestD) {
      bestD = d;
      best = f;
    }
  }
  return best?.name ?? 'Colour';
}

export function buildPalette(input: {
  swatches: readonly Swatch[];
  imageColours: readonly (readonly WeightedColour[])[];
  families: readonly ColourFamily[];
  max: number;
  mergeDistance: number;
}): Swatch[] {
  const picked: { hex: string; name: string; lab: Lab }[] = [];
  const near = (lab: Lab) => picked.some((p) => deltaE(p.lab, lab) < input.mergeDistance);

  for (const s of input.swatches) {
    if (picked.length >= input.max) break;
    if (!HEX.test(s.hex)) continue;
    const lab = hexToLab(s.hex);
    if (near(lab)) continue;
    picked.push({ hex: s.hex, name: s.name, lab });
  }

  // Image colours: merge near colours across all images, summing weights.
  const groups: { hex: string; lab: Lab; weight: number; top: number }[] = [];
  for (const colours of input.imageColours) {
    for (const c of colours) {
      const hex = c.hex.toLowerCase();
      if (!HEX.test(hex) || !(c.weight > 0)) continue;
      const lab = hexToLab(hex);
      const g = groups.find((x) => deltaE(x.lab, lab) < input.mergeDistance);
      if (g) {
        g.weight += c.weight;
        if (c.weight > g.top) {
          g.top = c.weight;
          g.hex = hex;
          g.lab = lab;
        }
      } else {
        groups.push({ hex, lab, weight: c.weight, top: c.weight });
      }
    }
  }
  groups.sort((a, b) => b.weight - a.weight || (a.hex < b.hex ? -1 : 1));
  for (const g of groups) {
    if (picked.length >= input.max) break;
    if (near(g.lab)) continue;
    picked.push({ hex: g.hex, name: familyName(g.lab, input.families), lab: g.lab });
  }
  return picked.map(({ hex, name }) => ({ hex, name }));
}
