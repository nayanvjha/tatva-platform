import type { GreyImage } from '../detect';
import type {
  LabelDimensionText,
  LabelOpening,
  LabelWall,
  RecognitionLabel,
  RecognitionTag,
} from './labels';
import { type BenchLayout, type Pt, wallRuns } from './layouts';
import {
  InkCanvas,
  addNoise,
  addShading,
  boxBlur,
  seededRandom,
  textWidth,
  toPaper,
} from './raster';

/**
 * Draws one Tatva-drawn benchmark image from a frozen layout, a drawing profile and a seed, and
 * returns the image with its labels. The labels come from the same geometry as the drawing, so
 * they are exact. Deterministic: the same inputs give the same pixels.
 */

export const DRAW_PROFILES = [
  'clean',
  'clean_dims',
  'outline',
  'hatched',
  'scan',
  'scan_rotated',
  'low_contrast',
  'photo',
  'feet_inches',
] as const;
export type DrawProfile = (typeof DRAW_PROFILES)[number];

export interface DrawParams {
  mm_per_px: number;
  rotation_deg: number;
  ink: number;
  paper: number;
  wall_style: 'solid' | 'outline' | 'hatched';
  dimensions: 'none' | 'mm' | 'feet_inches';
  room_names: boolean;
  blur: number;
  grain: number;
  speckle: number;
  shading: number;
}

/** Resolves a profile and seed into concrete drawing parameters. */
export function drawParams(layout: BenchLayout, profile: DrawProfile, seed: number): DrawParams {
  const rnd = seededRandom(seed);
  const pick = (lo: number, hi: number) => lo + rnd() * (hi - lo);
  const xs = layout.walls.flatMap((w) => [w.a[0], w.b[0]]);
  const ys = layout.walls.flatMap((w) => [w.a[1], w.b[1]]);
  const extent = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
  // Longest side of the drawing between about 800 and 1,200 px before margins.
  const mm_per_px = Math.round((extent / pick(800, 1_200)) * 2) / 2;
  const base: DrawParams = {
    mm_per_px,
    rotation_deg: 0,
    ink: 0,
    paper: 255,
    wall_style: 'solid',
    dimensions: 'none',
    room_names: rnd() < 0.5,
    blur: 0,
    grain: 0,
    speckle: 0,
    shading: 0,
  };
  const sign = rnd() < 0.5 ? -1 : 1;
  const rot = () => Math.round(sign * pick(1, 3) * 10) / 10;
  switch (profile) {
    case 'clean':
      return { ...base, room_names: false };
    case 'clean_dims':
      return { ...base, dimensions: 'mm', room_names: true };
    case 'outline':
      return { ...base, wall_style: 'outline', dimensions: rnd() < 0.5 ? 'mm' : 'none' };
    case 'hatched':
      return { ...base, wall_style: 'hatched', dimensions: 'mm' };
    case 'scan':
      return {
        ...base,
        ink: Math.round(pick(20, 45)),
        paper: Math.round(pick(215, 240)),
        dimensions: 'mm',
        blur: 1,
        grain: 12,
        speckle: 0.002,
      };
    case 'scan_rotated':
      return {
        ...base,
        rotation_deg: rot(),
        ink: Math.round(pick(20, 45)),
        paper: Math.round(pick(215, 240)),
        dimensions: rnd() < 0.5 ? 'mm' : 'feet_inches',
        blur: 1,
        grain: 10,
        speckle: 0.002,
      };
    case 'low_contrast':
      return {
        ...base,
        ink: Math.round(pick(100, 135)),
        paper: Math.round(pick(200, 225)),
        dimensions: 'mm',
        grain: 4,
      };
    case 'photo':
      return {
        ...base,
        rotation_deg: rot(),
        ink: Math.round(pick(40, 60)),
        paper: Math.round(pick(195, 220)),
        dimensions: 'feet_inches',
        blur: rnd() < 0.5 ? 1 : 2,
        grain: 8,
        shading: Math.round(pick(40, 70)),
      };
    case 'feet_inches':
      return { ...base, dimensions: 'feet_inches', room_names: true };
  }
}

/** Printed feet-and-inches string for a length, and the value it states, in mm. */
export function feetInches(mm: number): { text: string; value_mm: number } {
  const totalIn = Math.round(mm / 25.4);
  const ft = Math.floor(totalIn / 12);
  const inch = totalIn % 12;
  return { text: `${ft}'-${inch}"`, value_mm: Math.round(ft * 304.8 + inch * 25.4) };
}

export interface RenderedBenchImage {
  image: GreyImage;
  params: DrawParams;
  /** The label without the image hash (the caller hashes the pixels). */
  label: Omit<RecognitionLabel, 'id' | 'image' | 'licence'> & { width: number; height: number };
}

const r2 = (v: number) => Math.round(v * 100) / 100;

export function renderBenchImage(
  layout: BenchLayout,
  profile: DrawProfile,
  seed: number,
): RenderedBenchImage {
  const p = drawParams(layout, profile, seed);
  const rnd = seededRandom(seed ^ 0x5bd1e995);
  const { runs, openings } = wallRuns(layout);
  const k = 1 / p.mm_per_px;
  const xs = runs.flatMap((r) => [r.a[0], r.b[0]]);
  const ys = runs.flatMap((r) => [r.a[1], r.b[1]]);
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  const minY = Math.min(...ys);
  const maxY = Math.max(...ys);
  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;
  const th = (p.rotation_deg * Math.PI) / 180;
  const cos = Math.cos(th);
  const sin = Math.sin(th);
  const hw = ((maxX - minX) / 2) * k;
  const hh = ((maxY - minY) / 2) * k;
  const rw = Math.abs(hw * cos) + Math.abs(hh * sin);
  const rh = Math.abs(hw * sin) + Math.abs(hh * cos);
  // Text about 250 mm tall on the ground (2.5 mm at 1:100): 7 glyph rows of about 36 mm.
  const scale = Math.max(2, Math.round(36 * k));
  // Margin for dimension lines (1,400 mm) and a sideways dimension string, at least 50 px.
  const margin =
    Math.max(50, Math.round(1_400 * k)) +
    (p.dimensions === 'none' ? 0 : textWidth(`00'-00"`, scale));
  const W = Math.ceil(2 * rw + 2 * margin);
  const H = Math.ceil(2 * rh + 2 * margin);
  const T = (pt: Pt): Pt => {
    const x = (pt[0] - cx) * k;
    const y = (pt[1] - cy) * k;
    return [W / 2 + x * cos - y * sin, H / 2 + x * sin + y * cos];
  };
  const thin = Math.max(1, Math.round(15 * k * 10) / 10);

  // 1. Wall bands with gaps at openings.
  const mask = new InkCanvas(W, H);
  const walls: LabelWall[] = [];
  runs.forEach((run, ri) => {
    const len = Math.hypot(run.b[0] - run.a[0], run.b[1] - run.a[1]);
    const u: Pt = [(run.b[0] - run.a[0]) / len, (run.b[1] - run.a[1]) / len];
    const at = (s: number): Pt => [run.a[0] + u[0] * s, run.a[1] + u[1] * s];
    const gaps = openings
      .filter((o) => o.run === ri)
      .map((o) => [o.along_mm - o.width_mm / 2, o.along_mm + o.width_mm / 2] as const)
      .sort((g, h) => g[0] - h[0]);
    const half = run.thickness_mm / 2;
    let s = -half;
    const pieces: [number, number][] = [];
    for (const [g0, g1] of gaps) {
      if (g0 > s) pieces.push([s, g0]);
      s = Math.max(s, g1);
    }
    if (len + half > s) pieces.push([s, len + half]);
    const n: Pt = [-u[1] * half, u[0] * half];
    for (const [s0, s1] of pieces) {
      const a = at(s0);
      const b = at(s1);
      mask.fillPolygon([
        T([a[0] + n[0], a[1] + n[1]]),
        T([b[0] + n[0], b[1] + n[1]]),
        T([b[0] - n[0], b[1] - n[1]]),
        T([a[0] - n[0], a[1] - n[1]]),
      ]);
    }
    const A = T(run.a);
    const B = T(run.b);
    walls.push({
      x1: r2(A[0]),
      y1: r2(A[1]),
      x2: r2(B[0]),
      y2: r2(B[1]),
      thickness_px: r2(run.thickness_mm * k),
    });
  });

  const ink = new InkCanvas(W, H);
  if (p.wall_style === 'solid') {
    ink.data.set(mask.data);
  } else {
    // Edges of the wall bands (a pixel on the band with a bare 4-neighbour), plus hatching.
    const spacing = Math.max(4, Math.round(100 * k));
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++) {
        const i = y * W + x;
        if (!mask.data[i]) continue;
        const edge =
          x === 0 ||
          y === 0 ||
          x === W - 1 ||
          y === H - 1 ||
          !mask.data[i - 1] ||
          !mask.data[i + 1] ||
          !mask.data[i - W] ||
          !mask.data[i + W];
        const hatch = p.wall_style === 'hatched' && (x + y) % spacing === 0;
        if (edge || hatch) ink.data[i] = 255;
      }
  }

  // 2. Openings: door leaves and swings, sliding panels, window lines.
  const labelOpenings: LabelOpening[] = [];
  for (const o of openings) {
    const run = runs[o.run]!;
    const len = Math.hypot(run.b[0] - run.a[0], run.b[1] - run.a[1]);
    const u: Pt = [(run.b[0] - run.a[0]) / len, (run.b[1] - run.a[1]) / len];
    const half = run.thickness_mm / 2;
    const s0: Pt = [o.centre[0] - (u[0] * o.width_mm) / 2, o.centre[1] - (u[1] * o.width_mm) / 2];
    const s1: Pt = [o.centre[0] + (u[0] * o.width_mm) / 2, o.centre[1] + (u[1] * o.width_mm) / 2];
    const off = (pt: Pt, d: number, nn: Pt = [-u[1], u[0]]): Pt => [
      pt[0] + nn[0] * d,
      pt[1] + nn[1] * d,
    ];
    if (o.kind === 'window') {
      for (const d of [-half, 0, half]) {
        const a = T(off(s0, d));
        const b = T(off(s1, d));
        ink.line(a[0], a[1], b[0], b[1], thin);
      }
    } else if (o.kind === 'door' && o.swing === 'sliding') {
      for (const [f0, f1, d] of [
        [0, 0.55, -half / 2],
        [0.45, 1, half / 2],
      ] as const) {
        const along = (f: number): Pt => [
          s0[0] + u[0] * o.width_mm * f,
          s0[1] + u[1] * o.width_mm * f,
        ];
        const a = T(off(along(f0), d));
        const b = T(off(along(f1), d));
        ink.line(a[0], a[1], b[0], b[1], thin);
      }
    } else if (o.kind === 'door') {
      const hinge = o.swing === 'right' ? s1 : s0;
      const other = o.swing === 'right' ? s0 : s1;
      const tip: Pt = [hinge[0] + o.normal[0] * o.width_mm, hinge[1] + o.normal[1] * o.width_mm];
      const H0 = T(hinge);
      const T0 = T(tip);
      const O0 = T(other);
      ink.line(H0[0], H0[1], T0[0], T0[1], Math.max(thin, 2));
      let a0 = Math.atan2(T0[1] - H0[1], T0[0] - H0[0]);
      let a1 = Math.atan2(O0[1] - H0[1], O0[0] - H0[0]);
      if (a1 - a0 > Math.PI) a1 -= 2 * Math.PI;
      if (a0 - a1 > Math.PI) a0 -= 2 * Math.PI;
      ink.arc(H0[0], H0[1], o.width_mm * k, a0, a1, thin);
    }
    const C = T(o.centre);
    labelOpenings.push({
      kind: o.kind,
      wall_index: o.run,
      centre_px: [r2(C[0]), r2(C[1])],
      width_px: r2(o.width_mm * k),
      swing: o.swing,
    });
  }

  // 3. Dimension strings on exterior runs, outside the plan.
  const dims: LabelDimensionText[] = [];
  if (p.dimensions !== 'none') {
    for (const run of runs) {
      const len = Math.hypot(run.b[0] - run.a[0], run.b[1] - run.a[1]);
      if (!run.exterior || len < 1_500) continue;
      const u: Pt = [(run.b[0] - run.a[0]) / len, (run.b[1] - run.a[1]) / len];
      let nn: Pt = [-u[1], u[0]];
      const mid: Pt = [(run.a[0] + run.b[0]) / 2, (run.a[1] + run.b[1]) / 2];
      if ((mid[0] - cx) * nn[0] + (mid[1] - cy) * nn[1] < 0) nn = [-nn[0], -nn[1]];
      const d = 600;
      const at = (pt: Pt, dd: number): Pt => T([pt[0] + nn[0] * dd, pt[1] + nn[1] * dd]);
      const a = at(run.a, d);
      const b = at(run.b, d);
      ink.line(a[0], a[1], b[0], b[1], 1);
      for (const end of [run.a, run.b]) {
        const e0 = at(end, run.thickness_mm / 2 + 100);
        const e1 = at(end, d + 150);
        ink.line(e0[0], e0[1], e1[0], e1[1], 1);
        const c = at(end, d);
        const tk = 90 * k;
        ink.line(c[0] - tk, c[1] + tk, c[0] + tk, c[1] - tk, Math.max(1, thin));
      }
      const printed =
        p.dimensions === 'mm'
          ? { text: String(Math.round(len / 10) * 10), value_mm: Math.round(len / 10) * 10 }
          : feetInches(len);
      const tw = textWidth(printed.text, scale);
      // Push the text out until its box clears the dimension line (box half-extent along nn).
      const dir: Pt = [nn[0] * cos - nn[1] * sin, nn[0] * sin + nn[1] * cos];
      const reach = (Math.abs(dir[0]) * tw) / 2 + Math.abs(dir[1]) * 3.5 * scale;
      const tc = at(mid, d + 80 + reach * p.mm_per_px);
      const box = ink.text(printed.text, tc[0] - tw / 2, tc[1] - 3.5 * scale, scale);
      dims.push({ text: printed.text, box, value_mm: printed.value_mm });
    }
  }

  // 4. Room names (clutter a wall finder must ignore).
  if (p.room_names) {
    const ts = Math.max(1, Math.round(scale * 0.8));
    for (const room of layout.rooms) {
      const name = room.name
        .toUpperCase()
        .replace(/[^A-Z ]/g, '')
        .slice(0, 14);
      const c = T(room.at);
      ink.text(name, c[0] - textWidth(name, ts) / 2, c[1] - 3.5 * ts, ts);
    }
  }

  let image = toPaper(ink, { ink: p.ink, paper: p.paper });
  if (p.shading) image = addShading(image, p.shading, rnd() < 0.5);
  image = boxBlur(image, p.blur);
  if (p.grain || p.speckle) image = addNoise(image, rnd, p.grain, p.speckle);

  const diagonal = runs.some((r) => {
    const a = Math.abs(Math.atan2(r.b[1] - r.a[1], r.b[0] - r.a[0])) % (Math.PI / 2);
    return a > 1e-3 && Math.PI / 2 - a > 1e-3;
  });
  const tags = new Set<RecognitionTag>(['synthetic']);
  if (diagonal) tags.add('diagonal');
  if (p.rotation_deg !== 0) tags.add('rotated');
  if (profile === 'clean' || profile === 'clean_dims' || profile === 'feet_inches')
    tags.add('clean_cad');
  if (profile === 'scan' || profile === 'scan_rotated') tags.add('scan');
  if (profile === 'photo') tags.add('photo');
  if (profile === 'low_contrast') tags.add('low_contrast');
  if (p.blur) tags.add('blur');
  if (p.grain || p.speckle) tags.add('noise');
  if (p.wall_style === 'outline') tags.add('outline_walls');
  if (p.wall_style === 'hatched') tags.add('hatched');
  if (p.dimensions !== 'none') tags.add('dimension_text');
  if (p.dimensions === 'feet_inches') tags.add('indian_feet_inches');
  if (p.room_names) tags.add('room_names');

  return {
    image,
    params: p,
    label: {
      version: 'recognition-label-1',
      width: W,
      height: H,
      scale: { mm_per_px: p.mm_per_px, how: 'drawn' },
      walls,
      openings: labelOpenings,
      dimension_texts: dims,
      tags: [...tags],
    },
  };
}
