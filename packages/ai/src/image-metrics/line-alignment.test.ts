import { describe, expect, it } from 'vitest';
import { lineAlignment, rasteriseLines, type ReferenceLine } from './line-alignment';
import { rgbToGrey, type GreyRaster } from './raster';
import { drawSyntheticRoom, SYNTHETIC_SCENES, type Box } from './synthetic';

/** IE-M5 step 3: a picture's walls and openings against the plan's line drawing. */

const W = 256;
const H = 192;
// A one-point room: the back wall, its corners to the picture corners, and a window well inside it.
const WALLS: ReferenceLine[] = [
  { kind: 'wall', x1: 60, y1: 50, x2: 196, y2: 50 },
  { kind: 'wall', x1: 196, y1: 50, x2: 196, y2: 140 },
  { kind: 'wall', x1: 196, y1: 140, x2: 60, y2: 140 },
  { kind: 'wall', x1: 60, y1: 140, x2: 60, y2: 50 },
  { kind: 'wall', x1: 60, y1: 50, x2: 5, y2: 5 },
  { kind: 'wall', x1: 196, y1: 50, x2: 251, y2: 5 },
  { kind: 'wall', x1: 196, y1: 140, x2: 251, y2: 187 },
  { kind: 'wall', x1: 60, y1: 140, x2: 5, y2: 187 },
];
const WINDOW: ReferenceLine[] = [
  { kind: 'opening', x1: 95, y1: 72, x2: 160, y2: 72 },
  { kind: 'opening', x1: 160, y1: 72, x2: 160, y2: 112 },
  { kind: 'opening', x1: 160, y1: 112, x2: 95, y2: 112 },
  { kind: 'opening', x1: 95, y1: 112, x2: 95, y2: 72 },
];
const LINES = [...WALLS, ...WINDOW];
const OPTS = { reference_width_px: W, reference_height_px: H };
const shift = (ls: ReferenceLine[], d: number) =>
  ls.map((l) => ({ ...l, x1: l.x1 + d, x2: l.x2 + d, y1: l.y1 + d, y2: l.y2 + d }));

function noise(seed: number): GreyRaster {
  let a = seed >>> 0;
  const data = new Uint8Array(W * H);
  for (let i = 0; i < data.length; i++) {
    a = (Math.imul(a, 1_664_525) + 1_013_904_223) >>> 0;
    data[i] = a >>> 24;
  }
  return { width: W, height: H, data };
}

describe('IE-M5 step 3: line alignment', () => {
  it('the drawing itself scores close to 1, far above the shifted baseline', () => {
    const r = lineAlignment(LINES, rasteriseLines(LINES, W, H), OPTS);
    for (const k of ['wall', 'opening']) {
      expect(r.kinds[k]!.recall).toBeGreaterThan(0.95);
      expect(r.kinds[k]!.recall - r.kinds[k]!.shifted_recall).toBeGreaterThan(0.6);
    }
    expect(r.method_version).toBe('line_align_v1');
  });

  it('a picture whose lines moved past the tolerance scores low', () => {
    const r = lineAlignment(LINES, rasteriseLines(shift(LINES, 10), W, H), OPTS);
    expect(r.kinds.wall!.recall).toBeLessThan(0.25);
    expect(r.kinds.opening!.recall).toBeLessThan(0.25);
  });

  it('a blank picture scores 0', () => {
    const blank = { width: W, height: H, data: new Uint8Array(W * H).fill(200) };
    const r = lineAlignment(LINES, blank, OPTS);
    expect(r.kinds.wall!.recall).toBe(0);
    expect(r.kinds.opening!.recall).toBe(0);
  });

  it('a busy picture can score high by chance, and the shifted baseline shows it', () => {
    const r = lineAlignment(LINES, noise(7), OPTS);
    for (const k of ['wall', 'opening'])
      expect(Math.abs(r.kinds[k]!.recall - r.kinds[k]!.shifted_recall)).toBeLessThan(0.1);
  });

  it('a picture that keeps the walls but loses the window scores each kind apart', () => {
    const r = lineAlignment(LINES, rasteriseLines(WALLS, W, H), OPTS);
    expect(r.kinds.wall!.recall).toBeGreaterThan(0.95);
    expect(r.kinds.opening!.recall).toBeLessThan(0.1);
  });

  it('scales a larger reference drawing to the picture', () => {
    const big = LINES.map((l) => ({
      ...l,
      x1: l.x1 * 4,
      y1: l.y1 * 4,
      x2: l.x2 * 4,
      y2: l.y2 * 4,
    }));
    const r = lineAlignment(big, rasteriseLines(LINES, W, H), {
      reference_width_px: W * 4,
      reference_height_px: H * 4,
    });
    expect(r.kinds.wall!.recall).toBeGreaterThan(0.95);
  });

  it('a kind with no line is null, and another aspect ratio is refused', () => {
    const r = lineAlignment(WALLS, rasteriseLines(WALLS, W, H), OPTS);
    expect(r.kinds.opening).toBeNull();
    expect(() =>
      lineAlignment(LINES, rasteriseLines(LINES, W, H), {
        reference_width_px: 1000,
        reference_height_px: 1000,
      }),
    ).toThrow('aspect_mismatch');
  });

  it('is deterministic', () => {
    const pic = rasteriseLines(shift(LINES, 2), W, H);
    expect(lineAlignment(LINES, pic, OPTS)).toEqual(lineAlignment(LINES, pic, OPTS));
  });

  it('on shaded synthetic rooms, keeps a correct window and catches a moved one', () => {
    const rect = (kind: string, b: Box): ReferenceLine[] => [
      { kind, x1: b.x0, y1: b.y0, x2: b.x1, y2: b.y0 },
      { kind, x1: b.x1, y1: b.y0, x2: b.x1, y2: b.y1 },
      { kind, x1: b.x1, y1: b.y1, x2: b.x0, y2: b.y1 },
      { kind, x1: b.x0, y1: b.y1, x2: b.x0, y2: b.y0 },
    ];
    for (const scene of SYNTHETIC_SCENES) {
      const room = drawSyntheticRoom(scene, 3, { width: W, height: H });
      const b = room.parts.back_wall;
      const ref = [
        ...rect('wall', b),
        { kind: 'wall', x1: 0, y1: 0, x2: b.x0, y2: b.y0 },
        { kind: 'wall', x1: W - 1, y1: 0, x2: b.x1, y2: b.y0 },
        { kind: 'wall', x1: 0, y1: H - 1, x2: b.x0, y2: b.y1 },
        { kind: 'wall', x1: W - 1, y1: H - 1, x2: b.x1, y2: b.y1 },
        ...rect('opening', room.parts.window),
      ];
      const ok = lineAlignment(ref, rgbToGrey(room.raster), OPTS).kinds;
      const movedRoom = drawSyntheticRoom(scene, 3, { width: W, height: H, windowShiftPx: 20 });
      const moved = lineAlignment(ref, rgbToGrey(movedRoom.raster), OPTS).kinds;
      expect(ok.wall!.recall).toBeGreaterThan(0.95);
      expect(ok.opening!.recall).toBeGreaterThan(0.95);
      expect(ok.wall!.recall - ok.wall!.shifted_recall).toBeGreaterThan(0.6);
      expect(moved.wall!.recall).toBeGreaterThan(0.95);
      expect(moved.opening!.recall).toBeLessThan(0.5);
    }
  });
});
