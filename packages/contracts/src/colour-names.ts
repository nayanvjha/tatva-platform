/**
 * ARD 07: a fixed map of plain colour names, used for swatch accessible names ("Ivory, teak brown,
 * brass") and by the explanation grounding check (a colour word in a "why" line must belong to a
 * cited colour). Tatva's own list; the nearest name is found by CIE76 delta E in Lab (D65).
 */
export const COLOUR_NAMES: readonly { name: string; hex: string }[] = [
  { name: 'white', hex: '#ffffff' },
  { name: 'ivory', hex: '#f4efe4' },
  { name: 'cream', hex: '#efe2c4' },
  { name: 'sand', hex: '#d9c7ab' },
  { name: 'beige', hex: '#cdb999' },
  { name: 'greige', hex: '#a49b8f' },
  { name: 'taupe', hex: '#8a7b6c' },
  { name: 'light grey', hex: '#d6d6d3' },
  { name: 'grey', hex: '#9a9a98' },
  { name: 'slate grey', hex: '#5d6266' },
  { name: 'charcoal', hex: '#34353a' },
  { name: 'black', hex: '#111111' },
  { name: 'teak brown', hex: '#a7774f' },
  { name: 'walnut brown', hex: '#5c4130' },
  { name: 'dark brown', hex: '#352519' },
  { name: 'terracotta', hex: '#c0663d' },
  { name: 'rust', hex: '#8d4a2c' },
  { name: 'burnt orange', hex: '#c65f28' },
  { name: 'saffron', hex: '#e08a1e' },
  { name: 'ochre', hex: '#c99a3a' },
  { name: 'mustard', hex: '#d4a52f' },
  { name: 'brass', hex: '#b89549' },
  { name: 'gold', hex: '#cfa64a' },
  { name: 'blush', hex: '#e6c3b4' },
  { name: 'rose', hex: '#c58a8a' },
  { name: 'maroon', hex: '#7d1f24' },
  { name: 'ruby', hex: '#8c1d3f' },
  { name: 'wine', hex: '#5e2233' },
  { name: 'plum', hex: '#5b3456' },
  { name: 'sage', hex: '#a9b591' },
  { name: 'olive', hex: '#6b7140' },
  { name: 'moss green', hex: '#5a6446' },
  { name: 'leaf green', hex: '#4f7d48' },
  { name: 'forest green', hex: '#2e4a35' },
  { name: 'emerald', hex: '#1e5a46' },
  { name: 'teal', hex: '#24605d' },
  { name: 'dusty blue', hex: '#8aa0b0' },
  { name: 'sky blue', hex: '#a9c8de' },
  { name: 'cobalt', hex: '#2f5ea8' },
  { name: 'navy', hex: '#1d2a44' },
];

/** sRGB hex to CIELAB (D65), the standard formulas. */
export function hexToLab(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16);
  const lin = (c: number) => {
    const v = c / 255;
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  };
  const r = lin((n >> 16) & 255);
  const g = lin((n >> 8) & 255);
  const b = lin(n & 255);
  const x = (r * 0.4124 + g * 0.3576 + b * 0.1805) / 0.95047;
  const y = r * 0.2126 + g * 0.7152 + b * 0.0722;
  const z = (r * 0.0193 + g * 0.1192 + b * 0.9505) / 1.08883;
  const f = (t: number) => (t > 216 / 24389 ? Math.cbrt(t) : ((24389 / 27) * t + 16) / 116);
  const fx = f(x);
  const fy = f(y);
  const fz = f(z);
  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
}

/** CIE76 colour difference between two hex colours. */
export function deltaE76(a: string, b: string): number {
  const p = hexToLab(a);
  const q = hexToLab(b);
  return Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
}

/** The nearest plain colour name for a hex. */
export function colourName(hex: string): string {
  let best = COLOUR_NAMES[0]!;
  let bestD = Infinity;
  for (const c of COLOUR_NAMES) {
    const d = deltaE76(hex, c.hex);
    if (d < bestD) {
      bestD = d;
      best = c;
    }
  }
  return best.name;
}

/** The accessible name of a swatch row: "Ivory, teak brown, brass". */
export function swatchLabel(hexes: readonly string[]): string {
  const text = hexes.map(colourName).join(', ');
  return text ? text[0]!.toUpperCase() + text.slice(1) : text;
}
