import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { dominantHex } from './palette';

const solid = (r: number, g: number, b: number) =>
  sharp({ create: { width: 200, height: 120, channels: 3, background: { r, g, b } } })
    .png()
    .toBuffer();

describe('board brief palette (W2.02): colours measured by code', () => {
  it('gives a stable colour for a fixed picture', async () => {
    const a = await dominantHex(await solid(200, 120, 40));
    const b = await dominantHex(await solid(200, 120, 40));
    expect(a).toMatch(/^#[0-9a-f]{6}$/);
    expect(a).toBe(b);
  });

  it('tells two different pictures apart', async () => {
    const warm = await dominantHex(await solid(200, 120, 40));
    const cool = await dominantHex(await solid(30, 90, 160));
    expect(warm).not.toBe(cool);
  });

  it('answers null for bytes that are not a picture', async () => {
    expect(await dominantHex(Buffer.from('not a picture'))).toBeNull();
  });
});
