import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import sharp from 'sharp';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  CropGeometryError,
  cropToPixels,
  DERIVATIVES,
  DISPLAY_MAX_BYTES,
  encodeDerivative,
} from './derivatives';

/**
 * The derivative code as it stood inline in process-file.ts and crop-render.ts at `7727b8a`,
 * kept verbatim as the regression oracle: the shared module must give the same bytes.
 */
async function legacy(source: () => sharp.Sharp) {
  const jpeg = (img: sharp.Sharp, quality: number) =>
    img.jpeg({ quality, progressive: true, mozjpeg: true }).toBuffer();
  const original = await jpeg(source(), 90);
  let display = await jpeg(
    source().resize(2048, 2048, { fit: 'inside', withoutEnlargement: true }),
    82,
  );
  for (const [edge, quality] of [
    [2048, 72],
    [1600, 70],
    [1280, 65],
  ] as const) {
    if (display.length <= 1_572_864) break;
    display = await jpeg(
      source().resize(edge, edge, { fit: 'inside', withoutEnlargement: true }),
      quality,
    );
  }
  const thumb = await jpeg(
    source().resize(640, 640, { fit: 'inside', withoutEnlargement: true }),
    75,
  );
  return { original, display, thumb };
}

function legacyCrop(crop: { x: number; y: number; w: number; h: number }, W: number, H: number) {
  const left = Math.min(W - 1, Math.max(0, Math.round(crop.x * W)));
  const top = Math.min(H - 1, Math.max(0, Math.round(crop.y * H)));
  const width = Math.max(1, Math.min(W - left, Math.round(crop.w * W)));
  const height = Math.max(1, Math.min(H - top, Math.round(crop.h * H)));
  return { left, top, width, height };
}

async function rawOf(bytes: Buffer) {
  const { data, info } = await sharp(bytes).rotate().removeAlpha().raw().toBuffer({
    resolveWithObject: true,
  });
  return () => sharp(data, { raw: { width: info.width, height: info.height, channels: 3 } });
}

const fixture = readFileSync(join(__dirname, '../../test/fixtures/marked.jpg'));
let noisy: Buffer;
beforeAll(async () => {
  // Gaussian noise at 12 MP is the worst case for JPEG size: it walks the whole ladder.
  noisy = await sharp({
    create: {
      width: 4000,
      height: 3000,
      channels: 3,
      background: '#808080',
      noise: { type: 'gaussian', mean: 128, sigma: 60 },
    },
  })
    .jpeg({ quality: 95 })
    .toBuffer();
}, 60_000);

describe('encodeDerivative', () => {
  it('gives the same bytes as the code it replaced, for a plain photo and a noisy 12 MP one', async () => {
    for (const bytes of [fixture, noisy]) {
      const source = await rawOf(bytes);
      const before = await legacy(source);
      for (const name of ['original', 'display', 'thumb'] as const) {
        const now = await encodeDerivative(source, DERIVATIVES[name]);
        expect(now.bytes.equals(before[name]), name).toBe(true);
      }
    }
    // About 26 s alone; the full `pnpm check` runs every package's tests at once on the laptop and
    // this pure-CPU encode of a 12 MP image passed 120 s there twice (P11 6.1 and 6.2).
  }, 360_000);

  it('is deterministic and reports the size it wrote', async () => {
    const source = await rawOf(fixture);
    const a = await encodeDerivative(source, DERIVATIVES.thumb);
    const b = await encodeDerivative(source, DERIVATIVES.thumb);
    expect(a.bytes.equals(b.bytes)).toBe(true);
    const meta = await sharp(a.bytes).metadata();
    expect([a.width, a.height]).toEqual([meta.width, meta.height]);
    expect(Math.max(a.width, a.height)).toBeLessThanOrEqual(640);
    expect(meta.exif).toBeUndefined();
    expect(meta.icc).toBeUndefined();
  });

  it('walks the ladder until the display fits the budget, never enlarging', async () => {
    const source = await rawOf(noisy);
    const display = await encodeDerivative(source, DERIVATIVES.display);
    expect(display.bytes.length).toBeLessThanOrEqual(DISPLAY_MAX_BYTES);
    expect(Math.max(display.width, display.height)).toBe(2048);
    // A budget one byte under the first rendition forces the next rung, and so on down.
    const tight = { ...DERIVATIVES.display, maxBytes: display.bytes.length - 1 };
    const stepped = await encodeDerivative(source, tight);
    expect(stepped.rendition).toEqual(DERIVATIVES.display.ladder[0]);
    const floor = await encodeDerivative(source, { ...DERIVATIVES.display, maxBytes: 1 });
    expect(floor.rendition).toEqual(DERIVATIVES.display.ladder.at(-1));
    expect(Math.max(floor.width, floor.height)).toBe(1280);

    const tiny = () =>
      sharp({ create: { width: 300, height: 200, channels: 3, background: '#336699' } });
    const small = await encodeDerivative(tiny, DERIVATIVES.display);
    expect([small.width, small.height]).toEqual([300, 200]);
    expect(small.rendition).toEqual(DERIVATIVES.display.first);
  }, 360_000); // CPU-bound encode ladder: slow when `pnpm check` runs every package at once
});

describe('cropToPixels', () => {
  it('matches the replaced arithmetic on a grid of valid crops and image sizes', () => {
    const sizes = [
      [1, 1],
      [3, 2],
      [640, 480],
      [4000, 3000],
      [3024, 4032],
      [7, 10_000],
    ] as const;
    const steps = [0, 0.001, 0.25, 1 / 3, 0.5, 0.75, 0.999, 1];
    let checked = 0;
    for (const [W, H] of sizes) {
      for (const x of steps) {
        for (const w of steps) {
          if (w === 0 || x + w > 1.0005) continue;
          const crop = { x, y: x / 2, w, h: w };
          expect(cropToPixels(crop, W, H)).toEqual(legacyCrop(crop, W, H));
          checked += 1;
        }
      }
    }
    expect(checked).toBeGreaterThan(100);
  });

  it('always lands inside the image with at least one pixel', () => {
    for (const [W, H] of [
      [1, 1],
      [2, 2],
      [1000, 1],
      [4032, 3024],
    ] as const) {
      for (const crop of [
        { x: 1, y: 1, w: 0.0001, h: 0.0001 },
        { x: 0.9999, y: 0, w: 0.0001, h: 1 },
        { x: 0, y: 0, w: 1.0005, h: 1.0005 },
        { x: 0.5, y: 0.5, w: 0.5005, h: 0.5005 },
      ]) {
        const r = cropToPixels(crop, W, H);
        expect(r.left).toBeGreaterThanOrEqual(0);
        expect(r.top).toBeGreaterThanOrEqual(0);
        expect(r.width).toBeGreaterThanOrEqual(1);
        expect(r.height).toBeGreaterThanOrEqual(1);
        expect(r.left + r.width).toBeLessThanOrEqual(W);
        expect(r.top + r.height).toBeLessThanOrEqual(H);
      }
    }
  });

  it('a 1:1 crop of a 4:3 photo is square in pixels', () => {
    expect(cropToPixels({ x: 0.125, y: 0, w: 0.75, h: 1 }, 4000, 3000)).toEqual({
      left: 500,
      top: 0,
      width: 3000,
      height: 3000,
    });
  });

  it('refuses non-finite numbers and empty or fractional image sizes', () => {
    const ok = { x: 0, y: 0, w: 1, h: 1 };
    for (const [crop, W, H] of [
      [{ ...ok, x: Number.NaN }, 10, 10],
      [{ ...ok, w: Number.POSITIVE_INFINITY }, 10, 10],
      [ok, 0, 10],
      [ok, 10, 0],
      [ok, 10.5, 10],
      [ok, -1, 10],
    ] as const) {
      expect(() => cropToPixels(crop, W, H)).toThrow(CropGeometryError);
    }
  });
});

describe('WebP tile rungs (MB-2)', () => {
  it('encodes w800 and w400 as WebP at 800 and 400 px on the long edge, never enlarging', async () => {
    const source = await rawOf(fixture);
    for (const [name, edge] of [
      ['w800', 800],
      ['w400', 400],
    ] as const) {
      const out = await encodeDerivative(source, DERIVATIVES[name]);
      const meta = await sharp(out.bytes).metadata();
      expect(meta.format).toBe('webp');
      expect(Math.max(out.width, out.height)).toBeLessThanOrEqual(edge);
      expect(out.bytes.length).toBeLessThan(DISPLAY_MAX_BYTES);
    }
    const tiny = () =>
      sharp({ create: { width: 300, height: 200, channels: 3, background: '#808080' } });
    const small = await encodeDerivative(tiny, DERIVATIVES.w800);
    expect([small.width, small.height]).toEqual([300, 200]);
  });
});
