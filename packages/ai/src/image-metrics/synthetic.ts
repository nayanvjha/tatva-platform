import { encodePng } from '../png';
import type { RegionMask, RgbRaster } from './raster';

/**
 * ARD 12: synthetic eval rooms, drawn at test time from a seed (no image file in the repo). A room
 * on a one-point perspective grid: back wall, floor, ceiling and side walls joined by corner lines,
 * a window on the back wall, a door on the left wall, a sofa and a table block on the floor.
 * Deterministic: the same scene and seed always give the same bytes.
 */

export const SYNTHETIC_SCENES = ['living_box', 'bedroom_box', 'kitchen_box'] as const;
export type SyntheticScene = (typeof SYNTHETIC_SCENES)[number];
export const SYNTHETIC_REGIONS = ['window', 'door', 'sofa', 'floor', 'back_wall'] as const;
export type SyntheticRegion = (typeof SYNTHETIC_REGIONS)[number];

export interface Box {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export interface SyntheticRoom {
  raster: RgbRaster;
  /** Pixel boxes of the named parts (for masks and tests). */
  parts: Record<SyntheticRegion, Box>;
}

export interface SyntheticOptions {
  width?: number;
  height?: number;
  /** Moves the window by this many pixels to the right (tests of metric direction). */
  windowShiftPx?: number;
  /** Mirrors the picture left to right. */
  mirror?: boolean;
}

function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type Rgb = [number, number, number];

const PALETTE: Record<SyntheticScene, { wall: Rgb; floor: Rgb; ceiling: Rgb; side: Rgb }> = {
  living_box: {
    wall: [222, 210, 190],
    floor: [150, 112, 80],
    ceiling: [240, 238, 232],
    side: [200, 188, 168],
  },
  bedroom_box: {
    wall: [205, 214, 222],
    floor: [168, 140, 110],
    ceiling: [242, 242, 240],
    side: [184, 192, 200],
  },
  kitchen_box: {
    wall: [236, 232, 222],
    floor: [120, 120, 118],
    ceiling: [246, 246, 244],
    side: [214, 210, 200],
  },
};

export function parseSyntheticRef(ref: string): { scene: SyntheticScene; seed: number } | null {
  const m = /^synthetic:([a-z_]+):(\d{1,9})$/.exec(ref);
  if (!m || !(SYNTHETIC_SCENES as readonly string[]).includes(m[1]!)) return null;
  return { scene: m[1] as SyntheticScene, seed: Number(m[2]) };
}

export function drawSyntheticRoom(
  scene: SyntheticScene,
  seed: number,
  opts: SyntheticOptions = {},
): SyntheticRoom {
  const width = opts.width ?? 800;
  const height = opts.height ?? 600;
  const rand = mulberry32(seed * 7919 + scene.length);
  const pal = PALETTE[scene];
  const data = new Uint8Array(width * height * 3);
  const put = (x: number, y: number, c: Rgb) => {
    if (x < 0 || y < 0 || x >= width || y >= height) return;
    data.set(c, (y * width + x) * 3);
  };
  const jitter = (c: Rgb, k: number): Rgb => c.map((v) => Math.max(0, Math.min(255, v + k))) as Rgb;

  // Back wall box (one-point perspective: the vanishing point sits inside it).
  const bx0 = Math.round(width * (0.28 + rand() * 0.06));
  const bx1 = Math.round(width * (0.68 + rand() * 0.06));
  const by0 = Math.round(height * (0.22 + rand() * 0.05));
  const by1 = Math.round(height * (0.66 + rand() * 0.05));

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let c: Rgb;
      if (x >= bx0 && x < bx1 && y >= by0 && y < by1) c = pal.wall;
      else if (
        y >= by1 &&
        y >= by1 + ((height - by1) * (bx0 - x)) / bx0 &&
        y >= by1 + ((height - by1) * (x - bx1)) / (width - bx1)
      )
        c = pal.floor;
      else if (
        y < by0 &&
        y <= by0 - (by0 * (bx0 - x)) / bx0 &&
        y <= by0 - (by0 * (x - bx1)) / (width - bx1)
      )
        c = pal.ceiling;
      else c = x < bx0 ? pal.side : jitter(pal.side, -12);
      put(x, y, c);
    }
  }
  // Corner lines from the frame corners to the back wall corners (dark, two pixels).
  const line = (x0: number, y0: number, x1: number, y1: number, c: Rgb) => {
    const steps = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0));
    for (let i = 0; i <= steps; i++) {
      const x = Math.round(x0 + ((x1 - x0) * i) / steps);
      const y = Math.round(y0 + ((y1 - y0) * i) / steps);
      put(x, y, c);
      put(x + 1, y, c);
    }
  };
  const dark: Rgb = [70, 64, 58];
  line(0, 0, bx0, by0, dark);
  line(width - 1, 0, bx1, by0, dark);
  line(0, height - 1, bx0, by1, dark);
  line(width - 1, height - 1, bx1, by1, dark);
  line(bx0, by0, bx1, by0, dark);
  line(bx0, by1, bx1, by1, dark);
  line(bx0, by0, bx0, by1, dark);
  line(bx1, by0, bx1, by1, dark);

  const fill = (b: Box, c: Rgb, frame?: Rgb) => {
    for (let y = b.y0; y < b.y1; y++)
      for (let x = b.x0; x < b.x1; x++) {
        const edge = frame && (y < b.y0 + 3 || y >= b.y1 - 3 || x < b.x0 + 3 || x >= b.x1 - 3);
        put(x, y, edge ? frame! : c);
      }
  };
  // Window on the back wall, with a frame and a mullion.
  const ww = Math.round((bx1 - bx0) * (0.25 + rand() * 0.1));
  const wx0 = Math.round(bx0 + (bx1 - bx0 - ww) * (0.2 + rand() * 0.6)) + (opts.windowShiftPx ?? 0);
  const wy0 = Math.round(by0 + (by1 - by0) * 0.15);
  const window: Box = { x0: wx0, y0: wy0, x1: wx0 + ww, y1: Math.round(by0 + (by1 - by0) * 0.6) };
  fill(window, [176, 206, 232], [90, 80, 70]);
  line(
    Math.round((window.x0 + window.x1) / 2),
    window.y0,
    Math.round((window.x0 + window.x1) / 2),
    window.y1,
    [90, 80, 70],
  );
  // Door on the left wall (an upright block between the frame edge and the back wall).
  const door: Box = {
    x0: Math.round(bx0 * 0.35),
    y0: Math.round(height * 0.3),
    x1: Math.round(bx0 * 0.65),
    y1: Math.round(height * 0.82),
  };
  fill(door, [120, 86, 60], [60, 44, 32]);
  // Sofa and table blocks on the floor.
  const sofa: Box = {
    x0: Math.round(width * (0.36 + rand() * 0.05)),
    y0: Math.round(height * 0.7),
    x1: Math.round(width * (0.62 + rand() * 0.05)),
    y1: Math.round(height * 0.86),
  };
  fill(sofa, scene === 'kitchen_box' ? [180, 180, 176] : [96, 110, 128], [50, 56, 66]);
  const table: Box = {
    x0: Math.round(width * 0.44),
    y0: Math.round(height * 0.88),
    x1: Math.round(width * 0.56),
    y1: Math.round(height * 0.96),
  };
  fill(table, [140, 100, 64], [80, 56, 36]);

  let raster: RgbRaster = { width, height, data };
  const parts: Record<SyntheticRegion, Box> = {
    window,
    door,
    sofa,
    floor: { x0: 0, y0: by1, x1: width, y1: height },
    back_wall: { x0: bx0, y0: by0, x1: bx1, y1: by1 },
  };
  if (opts.mirror) {
    const flipped = new Uint8Array(data.length);
    for (let y = 0; y < height; y++)
      for (let x = 0; x < width; x++)
        flipped.set(
          data.subarray((y * width + x) * 3, (y * width + x) * 3 + 3),
          (y * width + (width - 1 - x)) * 3,
        );
    raster = { width, height, data: flipped };
  }
  return { raster, parts };
}

/** A region mask (1 inside the box) at the room's size. */
export function boxMask(width: number, height: number, b: Box): RegionMask {
  const data = new Uint8Array(width * height);
  for (let y = Math.max(0, b.y0); y < Math.min(height, b.y1); y++)
    data.fill(1, y * width + Math.max(0, b.x0), y * width + Math.min(width, b.x1));
  return { width, height, data };
}

export function syntheticPng(room: SyntheticRoom): Uint8Array {
  return encodePng(room.raster.width, room.raster.height, 3, room.raster.data);
}
