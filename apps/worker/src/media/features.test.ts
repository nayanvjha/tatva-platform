import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { resaved, scene } from '../../test/fixtures/scenes';
import { DERIVATIVES, encodeDerivative } from './derivatives';
import { bitsToSigned64, computeFeatures, hamming } from './features';

async function rungs(jpeg: Buffer) {
  const { data, info } = await sharp(jpeg)
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const raw = () => sharp(data, { raw: { width: info.width, height: info.height, channels: 3 } });
  return {
    display: (await encodeDerivative(raw, DERIVATIVES.display)).bytes,
    w400: (await encodeDerivative(raw, DERIVATIVES.w400)).bytes,
  };
}

describe('computeFeatures (MB-2)', () => {
  it('gives a thumbhash, a signed 64-bit pHash and one to six valid colours', async () => {
    const f = await computeFeatures(await rungs(await scene('living')));
    expect(f.placeholderHash).toMatch(/^[A-Za-z0-9+/]+=*$/);
    expect(Buffer.from(f.placeholderHash, 'base64').length).toBeGreaterThan(5);
    expect(f.phash).toBeGreaterThanOrEqual(-(1n << 63n));
    expect(f.phash).toBeLessThan(1n << 63n);
    expect(f.colours.length).toBeGreaterThanOrEqual(1);
    expect(f.colours.length).toBeLessThanOrEqual(6);
    expect(f.colours[0]!.role).toBe('dominant');
    for (const c of f.colours) {
      expect(c.hex).toMatch(/^#[0-9a-f]{6}$/);
      expect(c.weight).toBeGreaterThan(0);
      expect(c.weight).toBeLessThanOrEqual(1);
    }
    expect(new Set(f.colours.map((c) => c.hex)).size).toBe(f.colours.length);
  });

  it('keeps the pHash stable between the JPEG display and a WebP re-encode (0 to 2 bits)', async () => {
    const r = await rungs(await scene('living'));
    const webpDisplay = await sharp(r.display).webp({ quality: 78 }).toBuffer();
    const a = await computeFeatures(r);
    const b = await computeFeatures({ display: webpDisplay, w400: r.w400 });
    expect(hamming(a.phash, b.phash)).toBeLessThanOrEqual(2);
  });

  it('puts a re-saved copy within 8 bits and a different room above 8', async () => {
    const living = await scene('living');
    const a = await computeFeatures(await rungs(living));
    const copy = await computeFeatures(await rungs(await resaved(living)));
    const other = await computeFeatures(await rungs(await scene('kitchen')));
    expect(hamming(a.phash, copy.phash)).toBeLessThanOrEqual(8);
    expect(hamming(a.phash, other.phash)).toBeGreaterThan(8);
  });
});

describe('64-bit helpers', () => {
  it('maps 64 bits to a signed integer and back to a distance', () => {
    expect(bitsToSigned64('0'.repeat(64))).toBe(0n);
    expect(bitsToSigned64('1'.repeat(64))).toBe(-1n);
    expect(bitsToSigned64(`1${'0'.repeat(63)}`)).toBe(-(1n << 63n));
    expect(hamming(0n, -1n)).toBe(64);
    expect(hamming(5n, 3n)).toBe(2);
    expect(() => bitsToSigned64('012')).toThrow();
  });
});
