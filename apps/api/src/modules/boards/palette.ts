import type { Swatch } from '@tatva/contracts';
import { deltaE, familyName, hexToLab, type ColourFamily, type Lab } from '@tatva/core';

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

// The colour maths lives in core since Track C Part 4 (D-TC-69); re-exported for the boards module.
export { deltaE, familyName, hexToLab, type ColourFamily } from '@tatva/core';

const HEX = /^#[0-9a-f]{6}$/;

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
