import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import type { MaskSelection } from '@tatva/contracts';
import {
  MaskError,
  bitsBounds,
  canonicalFromPng,
  hitGridOf,
  maskBits,
  rasterSelection,
  toPortMask,
} from './mask-raster';
import { hitTest } from '@tatva/contracts';

/** ARD 09 test I.2: vectors to the canonical mask (single channel, 0 or 255, display size). */

const W = 400;
const H = 300;

async function values(png: Buffer) {
  const meta = await sharp(png).metadata();
  const { data } = await sharp(png)
    .toColourspace('b-w')
    .raw()
    .toBuffer({ resolveWithObject: true });
  return { data, info: { width: meta.width, height: meta.height, channels: meta.channels } };
}
const at = (data: Buffer, x: number, y: number) => data[y * W + x];

describe('rasterSelection', () => {
  it('writes a single channel of 0 or 255 at the display size', async () => {
    const m = await rasterSelection(
      { kind: 'box', x: 0.25, y: 0.25, w: 0.5, h: 0.5, mode: 'paint' },
      W,
      H,
    );
    const { data, info } = await values(m.png);
    expect(info).toMatchObject({ width: W, height: H, channels: 1 });
    expect(new Set(data)).toEqual(new Set([0, 255]));
    expect(at(data, 200, 150)).toBe(255);
    expect(at(data, 10, 10)).toBe(0);
    expect(m.coverage).toBeCloseTo(0.25, 2);
  });

  it('paints a brush stroke then erases a hole in it', async () => {
    const sel: MaskSelection = {
      kind: 'brush',
      strokes: [
        {
          mode: 'paint',
          width: 0.2,
          points: [
            [0.1, 0.5],
            [0.9, 0.5],
          ],
        },
        {
          mode: 'erase',
          width: 0.05,
          points: [
            [0.5, 0.5],
            [0.5, 0.5001],
          ],
        },
      ],
    };
    const { data } = await values((await rasterSelection(sel, W, H)).png);
    expect(at(data, 100, 150)).toBe(255);
    expect(at(data, 200, 150)).toBe(0);
  });

  it('fills a lasso and keeps the composite order', async () => {
    const lasso: MaskSelection = {
      kind: 'lasso',
      points: [
        [0.1, 0.1],
        [0.6, 0.1],
        [0.6, 0.6],
        [0.1, 0.6],
      ],
      mode: 'paint',
    };
    expect(at((await values((await rasterSelection(lasso, W, H)).png)).data, 100, 100)).toBe(255);
    const paintThenErase: MaskSelection = {
      kind: 'composite',
      parts: [lasso, { kind: 'box', x: 0, y: 0, w: 1, h: 1, mode: 'erase' }],
    };
    const eraseThenPaint: MaskSelection = {
      kind: 'composite',
      parts: [{ kind: 'box', x: 0, y: 0, w: 1, h: 1, mode: 'erase' }, lasso],
    };
    expect((await rasterSelection(paintThenErase, W, H)).coverage).toBe(0);
    expect((await rasterSelection(eraseThenPaint, W, H)).coverage).toBeGreaterThan(0.2);
  });

  it('refuses coordinates outside 0 to 1', async () => {
    const bad = { kind: 'box', x: 0.9, y: 0, w: 0.5, h: 0.5, mode: 'paint' } as MaskSelection;
    await expect(rasterSelection(bad, W, H)).rejects.toBeInstanceOf(MaskError);
  });

  it('draws a segment part from its stored mask', async () => {
    const seg = await rasterSelection(
      { kind: 'box', x: 0, y: 0, w: 0.5, h: 1, mode: 'paint' },
      W,
      H,
    );
    const href = `data:image/png;base64,${seg.png.toString('base64')}`;
    const m = await rasterSelection(
      { kind: 'segment', segment_run_id: '7d0c4c56-63a4-4a2e-9a39-5e4b6b8d1f10', label: 'sofa' },
      W,
      H,
      { href: () => href },
    );
    expect(m.coverage).toBeCloseTo(0.5, 2);
  });
});

describe('uploads, port mask, bounds and hit grid', () => {
  it('converts an RGB upload of the right size and refuses another size', async () => {
    const rgb = await sharp({ create: { width: W, height: H, channels: 3, background: '#ffffff' } })
      .png()
      .toBuffer();
    expect((await canonicalFromPng(rgb, W, H)).coverage).toBe(1);
    await expect(canonicalFromPng(rgb, W + 1, H)).rejects.toMatchObject({
      rule: 'mask_size_mismatch',
    });
    // J-12 makes a JPEG original of an upload: still read, thresholded back to 0 or 255.
    const jpeg = await sharp(rgb).jpeg().toBuffer();
    expect((await canonicalFromPng(jpeg, W, H)).coverage).toBe(1);
    const gif = Buffer.from('GIF89a');
    await expect(canonicalFromPng(gif, W, H)).rejects.toMatchObject({ rule: 'mask_size_mismatch' });
  });

  it('makes the RGBA port mask at the master size, alpha 0 = edit', async () => {
    const m = await rasterSelection({ kind: 'box', x: 0, y: 0, w: 0.5, h: 1, mode: 'paint' }, W, H);
    const port = await toPortMask(m.png, 800, 600);
    const { data, info } = await sharp(port).raw().toBuffer({ resolveWithObject: true });
    expect(info).toMatchObject({ width: 800, height: 600, channels: 4 });
    expect(data[(300 * 800 + 100) * 4 + 3]).toBe(0);
    expect(data[(300 * 800 + 700) * 4 + 3]).toBe(255);
  });

  it('bounds and hit-tests a mask', async () => {
    const m = await rasterSelection(
      { kind: 'box', x: 0.5, y: 0.5, w: 0.25, h: 0.25, mode: 'paint' },
      W,
      H,
    );
    const bits = await maskBits(m.png, W, H);
    const b = bitsBounds(bits, W, H)!;
    expect(b.x0).toBeCloseTo(0.5, 2);
    expect(b.y1).toBeCloseTo(0.75, 2);
    const grid = await hitGridOf(m.png, W, H);
    expect(grid.cols).toBe(96);
    expect(hitTest(grid, 0.6, 0.6)).toBe(true);
    expect(hitTest(grid, 0.2, 0.2)).toBe(false);
  });
});
