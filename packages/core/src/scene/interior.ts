import type { SceneElement } from './index';

/**
 * G-14 (09_CANVAS sections 5, 6, 13): interior design helpers for the canvas, pure.
 *
 * Palette rule (recorded): colours sorted by weight, highest first; a colour within a distance of 24 in
 * RGB (Euclidean, 0 to 441) of one already kept is a near duplicate and is dropped; the palette keeps 3
 * to 7 chips; each chip carries a name (the role or family name the source gives, else a plain word for
 * its hue), never colour alone.
 */
export interface ColourInput {
  hex: string;
  weight?: number;
  name?: string | null;
}

export interface PaletteChip {
  hex: string;
  name: string;
}

export const PALETTE_MIN = 3;
export const PALETTE_MAX = 7;
export const NEAR_DISTANCE = 24;

const rgb = (hex: string): [number, number, number] => {
  const h = hex.replace('#', '');
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
};

export function colourDistance(a: string, b: string): number {
  const [r1, g1, b1] = rgb(a);
  const [r2, g2, b2] = rgb(b);
  return Math.hypot(r1 - r2, g1 - g2, b1 - b2);
}

/** A plain word for a colour's hue and lightness ("Light warm grey", "Deep green"). */
export function colourWord(hex: string): string {
  const [r, g, b] = rgb(hex).map((v) => v / 255) as [number, number, number];
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  const d = max - min;
  const light = l > 0.75 ? 'Light ' : l < 0.3 ? 'Deep ' : '';
  if (d < 0.08)
    return `${light}${l > 0.9 ? 'white' : l < 0.12 ? 'black' : 'grey'}`
      .replace(/^Light white$/, 'White')
      .replace(/^Deep black$/, 'Black');
  let hue = 0;
  if (max === r) hue = ((g - b) / d) % 6;
  else if (max === g) hue = (b - r) / d + 2;
  else hue = (r - g) / d + 4;
  hue = (hue * 60 + 360) % 360;
  const name =
    hue < 15 || hue >= 345
      ? 'red'
      : hue < 45
        ? 'orange'
        : hue < 70
          ? 'yellow'
          : hue < 160
            ? 'green'
            : hue < 200
              ? 'teal'
              : hue < 260
                ? 'blue'
                : hue < 300
                  ? 'purple'
                  : 'pink';
  return `${light}${name}`.replace(/^./, (c) => c.toUpperCase());
}

export function buildPalette(input: readonly ColourInput[]): PaletteChip[] | null {
  const sorted = [...input]
    .filter((c) => /^#?[0-9a-f]{6}$/i.test(c.hex))
    .sort((a, b) => (b.weight ?? 0) - (a.weight ?? 0));
  const kept: PaletteChip[] = [];
  for (const c of sorted) {
    const hex = `#${c.hex.replace('#', '').toLowerCase()}`;
    if (kept.some((k) => colourDistance(k.hex, hex) < NEAR_DISTANCE)) continue;
    kept.push({ hex, name: c.name?.trim() || colourWord(hex) });
    if (kept.length === PALETTE_MAX) break;
  }
  return kept.length >= PALETTE_MIN ? kept : null;
}

// ---- arrangement presets ------------------------------------------------------------------------

export type Preset = 'grid' | 'hero_four' | 'triptych';

/** Boxes (relative to a frame) for `n` items in a preset, inside a margin; pure layout. */
export function presetBoxes(
  preset: Preset,
  frame: { w: number; h: number },
  n: number,
  margin = 24,
): { x: number; y: number; w: number; h: number }[] {
  const W = frame.w - margin * 2;
  const H = frame.h - margin * 2;
  const gap = margin / 2;
  if (n <= 0) return [];
  if (preset === 'triptych') {
    const w = (W - gap * 2) / 3;
    return Array.from({ length: Math.min(n, 3) }, (_, i) => ({
      x: margin + i * (w + gap),
      y: margin,
      w,
      h: H,
    }));
  }
  if (preset === 'hero_four') {
    const heroW = W * 0.6;
    const sideW = W - heroW - gap;
    const sideH = (H - gap * 3) / 4;
    const boxes = [{ x: margin, y: margin, w: heroW, h: H }];
    for (let i = 0; i < Math.min(n - 1, 4); i++)
      boxes.push({ x: margin + heroW + gap, y: margin + i * (sideH + gap), w: sideW, h: sideH });
    return boxes;
  }
  const cols = Math.ceil(Math.sqrt(n));
  const rows = Math.ceil(n / cols);
  const w = (W - gap * (cols - 1)) / cols;
  const h = (H - gap * (rows - 1)) / rows;
  return Array.from({ length: n }, (_, i) => ({
    x: margin + (i % cols) * (w + gap),
    y: margin + Math.floor(i / cols) * (h + gap),
    w,
    h,
  }));
}

/** Update ops placing the frame's children (in z order) into the preset; one undoable batch. */
export function arrangeOps(frame: SceneElement, children: readonly SceneElement[], preset: Preset) {
  const boxes = presetBoxes(preset, frame, children.length);
  return children
    .slice(0, boxes.length)
    .map((c, i) => ({
      op: 'update' as const,
      id: c.id,
      fields: {
        x: Math.round(boxes[i]!.x),
        y: Math.round(boxes[i]!.y),
        w: Math.round(boxes[i]!.w),
        h: Math.round(boxes[i]!.h),
        rotation: 0,
      },
    }));
}

// ---- product cards -------------------------------------------------------------------------------

export type MatchLabel = 'exact' | 'similar' | 'ai_approximation' | 'custom_concept';

export const MATCH_WORDS: Record<MatchLabel, string> = {
  exact: 'Exact product',
  similar: 'Similar product',
  ai_approximation: 'Tatva AI approximation',
  custom_concept: 'Custom concept',
};

/**
 * The label line a product card shows: a card that came from a design carries its match label; a card
 * added straight from the catalogue carries none. Never a price.
 */
export function productLabel(card: {
  from: 'design' | 'catalogue';
  match?: MatchLabel | null;
}): string | null {
  if (card.from !== 'design' || !card.match) return null;
  return MATCH_WORDS[card.match];
}

/** The size line with its data state (002 spec 2.2): manufacturer sizes are confirmed, template sizes are estimates. */
export function sizeLine(v: {
  width_mm: number | null;
  depth_mm: number | null;
  height_mm: number | null;
  size_provenance: string | null;
}): string | null {
  if (!v.width_mm || !v.depth_mm) return null;
  const cm = (mm: number) => Math.round(mm / 10);
  const dims = `${cm(v.width_mm)} x ${cm(v.depth_mm)}${v.height_mm ? ` x ${cm(v.height_mm)}` : ''} cm`;
  return `${dims} · ${v.size_provenance === 'manufacturer_confirmed' ? 'From the maker' : 'Estimated'}`;
}
