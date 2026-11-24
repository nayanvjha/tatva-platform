import { randomBytes } from 'node:crypto';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { CompositeError, compositeEdit, erode, boxBlur, rgbOf } from './composite';
import { maskBits } from './mask-raster';

/**
 * ARD 09 test I.1: synthetic pictures made by sharp at test time (no binary fixtures). A random
 * noise base 1200 x 900, a solid provider output, six masks. Every pixel outside the mask must be
 * byte-identical to the base after compositing.
 */

const W = 1200;
const H = 900;
const DW = 600; // display width (the mask is at display size 600 x 450)
const DH = 450;
const SOLID: [number, number, number] = [255, 0, 255];

async function noiseBase(): Promise<Buffer> {
  return sharp(randomBytes(W * H * 3), { raw: { width: W, height: H, channels: 3 } })
    .png()
    .toBuffer();
}
async function solid(w: number, h: number): Promise<Buffer> {
  return sharp({
    create: {
      width: w,
      height: h,
      channels: 3,
      background: { r: SOLID[0], g: SOLID[1], b: SOLID[2] },
    },
  })
    .png()
    .toBuffer();
}
async function maskFrom(svgBody: string): Promise<Buffer> {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${DW}" height="${DH}"><rect width="${DW}" height="${DH}" fill="#000"/>${svgBody}</svg>`;
  return sharp(Buffer.from(svg)).toColourspace('b-w').threshold(128).png().toBuffer();
}

const masks: Record<string, string> = {
  rectangle: '<rect x="100" y="80" width="200" height="150" fill="#fff"/>',
  circle: '<circle cx="300" cy="220" r="90" fill="#fff"/>',
  two_blobs:
    '<circle cx="120" cy="120" r="50" fill="#fff"/><rect x="400" y="300" width="120" height="100" fill="#fff"/>',
  one_pixel_line: '<rect x="50" y="200" width="500" height="1" fill="#fff"/>',
  empty: '',
  full_frame: `<rect width="${DW}" height="${DH}" fill="#fff"/>`,
};

describe('compositeEdit', () => {
  for (const [name, body] of Object.entries(masks)) {
    it(`keeps every outside pixel for a ${name} mask`, async () => {
      const base = await noiseBase();
      const mask = await maskFrom(body);
      const r = await compositeEdit({
        base,
        output: await solid(W, H),
        mask,
        featherPx: 8,
        displayWidth: DW,
        adapterMaskMode: 'guidance',
      });
      expect(r.checks.final_changed_pixels).toBe(0);
      const b = await rgbOf(base);
      const o = await rgbOf(r.png);
      const m = await maskBits(mask, W, H);
      const f = r.checks.feather_px;
      expect(f).toBe(16);
      // The eroded core (radius 2f) is exactly G; outside is exactly B; blend values only inside M.
      const core = erode(m, W, H, 2 * f);
      let outsideChecked = 0;
      for (let p = 0; p < W * H; p++) {
        const k = p * 3;
        const px = [o.data[k], o.data[k + 1], o.data[k + 2]];
        if (!m[p]) {
          expect(px[0] === b.data[k] && px[1] === b.data[k + 1] && px[2] === b.data[k + 2]).toBe(
            true,
          );
          outsideChecked++;
        } else if (core[p]) {
          expect(px).toEqual(SOLID);
        }
      }
      expect(outsideChecked).toBe(W * H - m.reduce((s, v) => s + v, 0));
      if (name === 'empty') expect(r.checks.mask_coverage).toBe(0);
      if (name === 'full_frame') expect(r.checks.mask_coverage).toBe(1);
      // The provider changed the outside everywhere (a solid output over noise).
      if (name !== 'full_frame') {
        expect(r.checks.provider_changed_ratio).toBeGreaterThan(0.99);
        expect(r.checks.provider_mad).toBeGreaterThan(0);
      }
    }, 30_000);
  }

  it('resizes a 1536 x 1152 output and still passes', async () => {
    const r = await compositeEdit({
      base: await noiseBase(),
      output: await solid(1536, 1152),
      mask: await maskFrom(masks.rectangle!),
      featherPx: 8,
      displayWidth: DW,
      adapterMaskMode: 'exact',
    });
    expect(r.width).toBe(W);
    expect(r.height).toBe(H);
    expect(r.checks.final_changed_pixels).toBe(0);
  }, 30_000);

  it('refuses a 1:1 output for a 4:3 base', async () => {
    await expect(
      compositeEdit({
        base: await noiseBase(),
        output: await solid(1024, 1024),
        mask: await maskFrom(masks.rectangle!),
        featherPx: 8,
        displayWidth: DW,
        adapterMaskMode: 'none',
      }),
    ).rejects.toBeInstanceOf(CompositeError);
  }, 30_000);
});

describe('feather maths', () => {
  it('erodes and blurs inward only', () => {
    const w = 20;
    const h = 20;
    const bits = new Uint8Array(w * h);
    for (let y = 5; y < 15; y++) bits.fill(1, y * w + 5, y * w + 15);
    const e = erode(bits, w, h, 2);
    expect(e[10 * w + 10]).toBe(1);
    expect(e[5 * w + 5]).toBe(0);
    const a = boxBlur(e, w, h, 2);
    // Masked by M: zero outside.
    for (let p = 0; p < w * h; p++) if (!bits[p]) expect(a[p]! * bits[p]!).toBe(0);
    expect(a[10 * w + 10]).toBe(1);
  });
});
