import { describe, expect, it } from 'vitest';
import { boxGlb } from '../../test/glb-fixtures';
import { checkGlb } from './design-asset-validate';

/** Scenario 2 W0.06: the GLB check on small fixtures built in code (never a downloaded model). */
const LIMITS = {
  max_bytes: 15_728_640,
  max_triangles: 1_000,
  max_textures: 2,
  max_texture_px: 1024,
};

describe('checkGlb', () => {
  it('passes a small Y-up box and measures it in whole millimetres', async () => {
    const r = await checkGlb(
      await boxGlb({ width_mm: 1620, height_mm: 900, depth_mm: 2100 }),
      LIMITS,
    );
    expect(r).toMatchObject({
      ok: true,
      reasons: [],
      triangles: 12,
      textures: 0,
      bbox: { width_mm: 1620, height_mm: 900, depth_mm: 2100 },
    });
  });

  it('rejects a model over the triangle cap with the measured count and the cap (AC-05)', async () => {
    const r = await checkGlb(
      await boxGlb({ width_mm: 1000, height_mm: 800, depth_mm: 600, extraTriangles: 2_000 }),
      LIMITS,
    );
    expect(r.ok).toBe(false);
    expect(r.reasons).toEqual([
      {
        code: 'too_many_triangles',
        message: '2,012 triangles; the limit is 1,000.',
        measured: 2012,
        limit: 1000,
      },
    ]);
  });

  it('rejects a model exported Z up', async () => {
    const r = await checkGlb(
      await boxGlb({ width_mm: 1000, height_mm: 800, depth_mm: 600, zUp: true }),
      LIMITS,
    );
    expect(r.reasons.map((x) => x.code)).toEqual(['not_y_up']);
  });

  it('rejects too many or too large textures', async () => {
    const r = await checkGlb(
      await boxGlb({ width_mm: 1000, height_mm: 800, depth_mm: 600, textures: [512, 512, 2048] }),
      LIMITS,
    );
    expect(r.reasons.map((x) => [x.code, x.measured, x.limit])).toEqual([
      ['too_many_textures', 3, 2],
      ['texture_too_large', 2048, 1024],
    ]);
  });

  it('rejects a model exported in millimetres (a 1,000 m sofa)', async () => {
    const r = await checkGlb(
      await boxGlb({ width_mm: 1_000_000, height_mm: 800_000, depth_mm: 900_000 }),
      LIMITS,
    );
    expect(r.reasons.map((x) => x.code)).toEqual(['wrong_units']);
  });

  it('refuses an oversized file before parsing, and a file that is not GLB', async () => {
    const big = await checkGlb(new Uint8Array(2_000), { ...LIMITS, max_bytes: 1_000 });
    expect(big.reasons).toEqual([
      expect.objectContaining({ code: 'too_large', measured: 2000, limit: 1000 }),
    ]);
    const png = await checkGlb(
      new Uint8Array(Buffer.from('not a model at all, just text')),
      LIMITS,
    );
    expect(png.reasons.map((x) => x.code)).toEqual(['not_glb']);
  });
});
