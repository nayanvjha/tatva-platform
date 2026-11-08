import type { GreyImage } from '../detect';

/**
 * Small dependency-free drawing helpers for the DS-022 Tatva-drawn benchmark. The canvas holds
 * ink coverage (0 paper, 255 full ink) so shapes combine with `max`; `toPaper` maps it to a grey
 * image (0 black, 255 white) with a chosen ink and paper tone. Everything is deterministic: the
 * only randomness is the seeded generator below.
 */

/** Mulberry32: a tiny seeded generator (public-domain algorithm), 0 inclusive to 1 exclusive. */
export function seededRandom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

export class InkCanvas {
  readonly data: Uint8Array;
  constructor(
    readonly width: number,
    readonly height: number,
  ) {
    this.data = new Uint8Array(width * height);
  }

  /** Fills a polygon (even-odd rule, pixel centres), optionally only where `pattern` is true. */
  fillPolygon(
    pts: [number, number][],
    ink = 255,
    pattern?: (x: number, y: number) => boolean,
  ): void {
    if (pts.length < 3) return;
    const ys = pts.map((p) => p[1]);
    const y0 = Math.max(0, Math.floor(Math.min(...ys)));
    const y1 = Math.min(this.height - 1, Math.ceil(Math.max(...ys)));
    const xs: number[] = [];
    for (let y = y0; y <= y1; y++) {
      const cy = y + 0.5;
      xs.length = 0;
      for (let i = 0; i < pts.length; i++) {
        const [ax, ay] = pts[i]!;
        const [bx, by] = pts[(i + 1) % pts.length]!;
        if (ay <= cy === by <= cy) continue;
        xs.push(ax + ((cy - ay) / (by - ay)) * (bx - ax));
      }
      xs.sort((a, b) => a - b);
      for (let k = 0; k + 1 < xs.length; k += 2) {
        const from = Math.max(0, Math.ceil(xs[k]! - 0.5));
        const to = Math.min(this.width - 1, Math.floor(xs[k + 1]! - 0.5));
        for (let x = from; x <= to; x++) {
          if (pattern && !pattern(x, y)) continue;
          const i = y * this.width + x;
          if (this.data[i]! < ink) this.data[i] = ink;
        }
      }
    }
  }

  /** A straight stroke of `thickness` pixels; `cap` extends each end by half the thickness. */
  line(
    x1: number,
    y1: number,
    x2: number,
    y2: number,
    thickness: number,
    ink = 255,
    cap = false,
  ): void {
    const len = Math.hypot(x2 - x1, y2 - y1);
    if (len === 0) return;
    const ux = (x2 - x1) / len;
    const uy = (y2 - y1) / len;
    const r = Math.max(0.5, thickness / 2);
    const e = cap ? r : 0;
    const ax = x1 - ux * e;
    const ay = y1 - uy * e;
    const bx = x2 + ux * e;
    const by = y2 + uy * e;
    const nx = -uy * r;
    const ny = ux * r;
    this.fillPolygon(
      [
        [ax + nx, ay + ny],
        [bx + nx, by + ny],
        [bx - nx, by - ny],
        [ax - nx, ay - ny],
      ],
      ink,
    );
  }

  /** An arc from angle a0 to a1 (radians), drawn as short strokes. */
  arc(cx: number, cy: number, r: number, a0: number, a1: number, thickness: number, ink = 255) {
    const steps = Math.max(8, Math.ceil((Math.abs(a1 - a0) * r) / 3));
    let px = cx + r * Math.cos(a0);
    let py = cy + r * Math.sin(a0);
    for (let s = 1; s <= steps; s++) {
      const a = a0 + ((a1 - a0) * s) / steps;
      const x = cx + r * Math.cos(a);
      const y = cy + r * Math.sin(a);
      this.line(px, py, x, y, thickness, ink, true);
      px = x;
      py = y;
    }
  }

  /** Bitmap text (5 by 7 glyphs); returns the axis-aligned box it covers. */
  text(
    s: string,
    x: number,
    y: number,
    scale: number,
    ink = 255,
  ): [number, number, number, number] {
    let cx = Math.round(x);
    const top = Math.round(y);
    for (const ch of s) {
      const g = GLYPHS[ch] ?? GLYPHS[' ']!;
      for (let row = 0; row < 7; row++)
        for (let col = 0; col < 5; col++)
          if (g[row]![col] === '#')
            for (let dy = 0; dy < scale; dy++)
              for (let dx = 0; dx < scale; dx++) {
                const px = cx + col * scale + dx;
                const py = top + row * scale + dy;
                if (px < 0 || py < 0 || px >= this.width || py >= this.height) continue;
                const i = py * this.width + px;
                if (this.data[i]! < ink) this.data[i] = ink;
              }
      cx += 6 * scale;
    }
    return [Math.round(x), top, cx - Math.round(x) - scale, 7 * scale];
  }
}

/** Width in pixels of `s` drawn by `InkCanvas.text` at `scale`. */
export const textWidth = (s: string, scale: number) => [...s].length * 6 * scale - scale;

export interface PaperOptions {
  /** Grey of full ink (0 black). */
  ink: number;
  /** Grey of bare paper (255 white). */
  paper: number;
}

/** Maps ink coverage to a grey image. */
export function toPaper(c: InkCanvas, o: PaperOptions): GreyImage {
  const data = new Uint8Array(c.width * c.height);
  for (let i = 0; i < data.length; i++)
    data[i] = Math.round(o.paper + ((o.ink - o.paper) * c.data[i]!) / 255);
  return { width: c.width, height: c.height, data };
}

/** Separable box blur of radius r (r = 0 does nothing); edges repeat the border pixel. */
export function boxBlur(img: GreyImage, r: number): GreyImage {
  if (r <= 0) return img;
  const { width: w, height: h } = img;
  const n = 2 * r + 1;
  const tmp = new Uint16Array(w * h);
  const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    const row = y * w;
    let s = 0;
    for (let k = -r; k <= r; k++) s += img.data[row + (k < 0 ? 0 : k >= w ? w - 1 : k)]!;
    for (let x = 0; x < w; x++) {
      tmp[row + x] = s;
      const add = x + r + 1;
      const sub = x - r;
      s += img.data[row + (add >= w ? w - 1 : add)]! - img.data[row + (sub < 0 ? 0 : sub)]!;
    }
  }
  const nn = n * n;
  for (let x = 0; x < w; x++) {
    let s = 0;
    for (let k = -r; k <= r; k++) s += tmp[(k < 0 ? 0 : k >= h ? h - 1 : k) * w + x]!;
    for (let y = 0; y < h; y++) {
      out[y * w + x] = Math.floor((s + (nn >> 1)) / nn);
      const add = y + r + 1;
      const sub = y - r;
      s += tmp[(add >= h ? h - 1 : add) * w + x]! - tmp[(sub < 0 ? 0 : sub) * w + x]!;
    }
  }
  return { width: w, height: h, data: out };
}

/** Scan noise: grain of +/- `grain` grey levels and a share `speckle` of black or white dots. */
export function addNoise(
  img: GreyImage,
  rnd: () => number,
  grain: number,
  speckle: number,
): GreyImage {
  const out = new Uint8Array(img.data.length);
  // One seeded xorshift32 stream (seeded from `rnd`), 32 bits a pixel: 16 for grain, 16 for dots.
  let x = Math.floor(rnd() * 4_294_967_295) >>> 0 || 1;
  const dots = Math.round(speckle * 65_536);
  const half = dots >> 1;
  const span = 2 * Math.round(grain) + 1;
  for (let i = 0; i < out.length; i++) {
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    x >>>= 0;
    let v = img.data[i]! + (((x & 0xffff) * span) >>> 16) - (span >> 1);
    const s = x >>> 16;
    if (s < half) v = 20;
    else if (s < dots) v = 255;
    out[i] = v < 0 ? 0 : v > 255 ? 255 : v;
  }
  return { width: img.width, height: img.height, data: out };
}

/** Uneven lighting, as in a phone photo: darkens towards one corner by up to `depth` levels. */
export function addShading(img: GreyImage, depth: number, fromLeft: boolean): GreyImage {
  const { width: w, height: h } = img;
  const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const t = ((fromLeft ? w - x : x) / w + y / h) / 2;
      out[y * w + x] = Math.max(0, Math.round(img.data[y * w + x]! - depth * t));
    }
  return { width: w, height: h, data: out };
}

/** Area-average downsizing so the longest side is at most `maxSide` (PS-1 uses 1,600). */
export function downsize(img: GreyImage, maxSide: number): { image: GreyImage; k: number } {
  const k = Math.min(1, maxSide / Math.max(img.width, img.height));
  if (k === 1) return { image: img, k };
  const w = Math.max(1, Math.round(img.width * k));
  const h = Math.max(1, Math.round(img.height * k));
  const sum = new Float64Array(w * h);
  const cnt = new Float64Array(w * h);
  for (let y = 0; y < img.height; y++) {
    const ty = Math.min(h - 1, Math.floor(y * k));
    for (let x = 0; x < img.width; x++) {
      const i = ty * w + Math.min(w - 1, Math.floor(x * k));
      sum[i]! += img.data[y * img.width + x]!;
      cnt[i]! += 1;
    }
  }
  const data = new Uint8Array(w * h);
  for (let i = 0; i < data.length; i++) data[i] = Math.round(sum[i]! / Math.max(1, cnt[i]!));
  return { image: { width: w, height: h, data }, k };
}

/** 5 by 7 bitmap glyphs drawn by Tatva for this benchmark (digits, capitals, feet and inches). */
const GLYPHS: Record<string, string[]> = {
  ' ': ['.....', '.....', '.....', '.....', '.....', '.....', '.....'],
  '0': ['.###.', '#...#', '#..##', '#.#.#', '##..#', '#...#', '.###.'],
  '1': ['..#..', '.##..', '..#..', '..#..', '..#..', '..#..', '.###.'],
  '2': ['.###.', '#...#', '....#', '...#.', '..#..', '.#...', '#####'],
  '3': ['####.', '....#', '....#', '.###.', '....#', '....#', '####.'],
  '4': ['...#.', '..##.', '.#.#.', '#..#.', '#####', '...#.', '...#.'],
  '5': ['#####', '#....', '####.', '....#', '....#', '#...#', '.###.'],
  '6': ['..##.', '.#...', '#....', '####.', '#...#', '#...#', '.###.'],
  '7': ['#####', '....#', '...#.', '..#..', '.#...', '.#...', '.#...'],
  '8': ['.###.', '#...#', '#...#', '.###.', '#...#', '#...#', '.###.'],
  '9': ['.###.', '#...#', '#...#', '.####', '....#', '...#.', '.##..'],
  "'": ['..#..', '..#..', '.#...', '.....', '.....', '.....', '.....'],
  '"': ['.#.#.', '.#.#.', '#.#..', '.....', '.....', '.....', '.....'],
  '-': ['.....', '.....', '.....', '#####', '.....', '.....', '.....'],
  '.': ['.....', '.....', '.....', '.....', '.....', '.##..', '.##..'],
  x: ['.....', '.....', '#...#', '.#.#.', '..#..', '.#.#.', '#...#'],
  A: ['.###.', '#...#', '#...#', '#####', '#...#', '#...#', '#...#'],
  B: ['####.', '#...#', '#...#', '####.', '#...#', '#...#', '####.'],
  C: ['.###.', '#...#', '#....', '#....', '#....', '#...#', '.###.'],
  D: ['####.', '#...#', '#...#', '#...#', '#...#', '#...#', '####.'],
  E: ['#####', '#....', '#....', '####.', '#....', '#....', '#####'],
  F: ['#####', '#....', '#....', '####.', '#....', '#....', '#....'],
  G: ['.###.', '#...#', '#....', '#.###', '#...#', '#...#', '.####'],
  H: ['#...#', '#...#', '#...#', '#####', '#...#', '#...#', '#...#'],
  I: ['.###.', '..#..', '..#..', '..#..', '..#..', '..#..', '.###.'],
  J: ['..###', '...#.', '...#.', '...#.', '...#.', '#..#.', '.##..'],
  K: ['#...#', '#..#.', '#.#..', '##...', '#.#..', '#..#.', '#...#'],
  L: ['#....', '#....', '#....', '#....', '#....', '#....', '#####'],
  M: ['#...#', '##.##', '#.#.#', '#.#.#', '#...#', '#...#', '#...#'],
  N: ['#...#', '##..#', '#.#.#', '#..##', '#...#', '#...#', '#...#'],
  O: ['.###.', '#...#', '#...#', '#...#', '#...#', '#...#', '.###.'],
  P: ['####.', '#...#', '#...#', '####.', '#....', '#....', '#....'],
  Q: ['.###.', '#...#', '#...#', '#...#', '#.#.#', '#..#.', '.##.#'],
  R: ['####.', '#...#', '#...#', '####.', '#.#..', '#..#.', '#...#'],
  S: ['.####', '#....', '#....', '.###.', '....#', '....#', '####.'],
  T: ['#####', '..#..', '..#..', '..#..', '..#..', '..#..', '..#..'],
  U: ['#...#', '#...#', '#...#', '#...#', '#...#', '#...#', '.###.'],
  V: ['#...#', '#...#', '#...#', '#...#', '#...#', '.#.#.', '..#..'],
  W: ['#...#', '#...#', '#...#', '#.#.#', '#.#.#', '#.#.#', '.#.#.'],
  X: ['#...#', '#...#', '.#.#.', '..#..', '.#.#.', '#...#', '#...#'],
  Y: ['#...#', '#...#', '.#.#.', '..#..', '..#..', '..#..', '..#..'],
  Z: ['#####', '....#', '...#.', '..#..', '.#...', '#....', '#####'],
};
