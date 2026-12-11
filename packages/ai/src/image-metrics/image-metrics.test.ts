import { describe, expect, it } from 'vitest';
import { decodePng } from '../png';
import {
  aspectDiff,
  boxMask,
  centreCrop,
  compareSegments,
  compositeOutside,
  drawSyntheticRoom,
  edgeDrift,
  factFailures,
  methodVersions,
  orientationDrift,
  outsideMaskChange,
  parseSyntheticRef,
  phashDistance,
  qualityMetrics,
  rgbToGrey,
  syntheticPng,
  type GreyRaster,
} from './index';

/** ARD 12 (prompt 12 I.1): every metric's direction on synthetic rooms drawn at test time. */

const grey = (opts: Parameters<typeof drawSyntheticRoom>[2] = {}, seed = 3): GreyRaster =>
  rgbToGrey(drawSyntheticRoom('living_box', seed, opts).raster);

describe('synthetic rooms', () => {
  it('are deterministic and encode as PNG', () => {
    const a = drawSyntheticRoom('living_box', 7);
    const b = drawSyntheticRoom('living_box', 7);
    expect(Buffer.from(a.raster.data).equals(Buffer.from(b.raster.data))).toBe(true);
    const png = decodePng(syntheticPng(a));
    expect([png.width, png.height]).toEqual([800, 600]);
    expect(parseSyntheticRef('synthetic:bedroom_box:12')).toEqual({
      scene: 'bedroom_box',
      seed: 12,
    });
    expect(parseSyntheticRef('synthetic:castle:1')).toBeNull();
  });
});

describe('edge_v1', () => {
  it('identical images drift 0', () => {
    expect(edgeDrift(grey(), grey())).toEqual({ value: 0, method_version: 'edge_v1' });
  });

  it('a moved window drifts above 0, more for a larger move (monotonic)', () => {
    const base = grey();
    const small = edgeDrift(base, grey({ windowShiftPx: 6 })).value;
    const large = edgeDrift(base, grey({ windowShiftPx: 40 })).value;
    expect(small).toBeGreaterThan(0);
    expect(large).toBeGreaterThan(small);
  });

  it('inside a protected region, a change elsewhere does not count', () => {
    const base = drawSyntheticRoom('living_box', 3);
    const moved = grey({ windowShiftPx: 40 });
    const sofaOnly = boxMask(800, 600, base.parts.sofa);
    expect(edgeDrift(rgbToGrey(base.raster), moved, sofaOnly).value).toBe(0);
  });
});

describe('orient_v1 (a proxy)', () => {
  /** Lines at 30 degrees; mirroring turns them to 150 degrees. */
  const stripes = (mirror: boolean): GreyRaster => {
    const w = 256;
    const h = 192;
    const data = new Uint8Array(w * h);
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const xx = mirror ? w - 1 - x : x;
        data[y * w + x] =
          Math.floor((xx * Math.sin(Math.PI / 6) + y * Math.cos(Math.PI / 6)) / 8) % 2 ? 230 : 30;
      }
    return { width: w, height: h, data };
  };

  it('identical gives 0, a mirrored picture a large drift', () => {
    expect(orientationDrift(grey(), grey()).value).toBe(0);
    expect(orientationDrift(stripes(false), stripes(true)).value).toBeGreaterThan(0.5);
    // The synthetic room is nearly symmetric, so its mirror drifts little but not zero.
    expect(orientationDrift(grey(), grey({ mirror: true })).value).toBeGreaterThan(0);
  });
});

describe('frame_v1', () => {
  it('flags a 1:1 crop of a 4:3 photo and passes the same shape', () => {
    expect(aspectDiff({ width: 800, height: 600 }, { width: 600, height: 600 }).value).toBe(0.25);
    expect(aspectDiff({ width: 800, height: 600 }, { width: 1024, height: 768 }).value).toBe(0);
  });

  it('the centre crop keeps the middle of the frame', () => {
    const c = centreCrop(grey());
    expect([c.width, c.height]).toEqual([480, 360]);
  });
});

describe('phash_v1', () => {
  it('is the Hamming distance', () => {
    expect(phashDistance(5n, 5n)).toEqual({ value: 0, method_version: 'phash_v1' });
    expect(phashDistance(0n, -1n).value).toBe(64);
  });
});

describe('seg_v1', () => {
  it('IoU per class; a missing window and a missing door are candidates only', () => {
    const room = drawSyntheticRoom('living_box', 3);
    const win = boxMask(800, 600, room.parts.window);
    const door = boxMask(800, 600, room.parts.door);
    const same = compareSegments({ window: win, door }, { window: win, door });
    expect(same.iou.window).toEqual({ value: 1, method_version: 'seg_v1' });
    expect(same.candidates).toEqual([]);
    const lost = compareSegments({ window: win, door }, {});
    expect(lost.candidates.sort()).toEqual(['changed_door', 'missing_window']);
  });
});

describe('outside-mask change (09 definitions)', () => {
  it('a leak shows as provider change; the composite leaves 0 changed pixels', () => {
    const room = drawSyntheticRoom('living_box', 3);
    const region = boxMask(800, 600, room.parts.sofa);
    const output = { ...room.raster, data: room.raster.data.map((v) => 255 - v) };
    const leak = outsideMaskChange(room.raster, output, region);
    expect(leak.provider_changed_ratio).toBeGreaterThan(0.9);
    const final = compositeOutside(room.raster, output, region);
    expect(outsideMaskChange(room.raster, output, region, final).final_changed_pixels).toBe(0);
    expect(outsideMaskChange(room.raster, room.raster, region)).toEqual({
      provider_mad: 0,
      provider_changed_ratio: 0,
      final_changed_pixels: 0,
    });
  });
});

describe('qualityMetrics', () => {
  // Pure CPU work over synthetic images; under the full parallel check it ran past the 5 s
  // default twice (AHS-P02.4 check, 11 Dec 2026), so it gets the same 30 s as the slow suites.
  it('assembles every metric with its method version and only fact failures', () => {
    const a = grey();
    const m = qualityMetrics({
      input: a,
      output: grey({ windowShiftPx: 20 }),
      inputSize: { width: 800, height: 600 },
      outputSize: { width: 800, height: 600 },
      inputPhash: 1n,
      outputPhash: 3n,
      outsideMask: { provider_mad: 2, provider_changed_ratio: 0.1, final_changed_pixels: 0 },
    });
    expect(m.edge_drift.value).toBeGreaterThan(0);
    expect(m.phash_distance.value).toBe(1);
    expect(methodVersions(m)).toEqual(['edge_v1', 'frame_v1', 'orient_v1', 'phash_v1']);
    expect(factFailures(m)).toEqual(['mask_leak']);
    const noHash = qualityMetrics({
      input: a,
      output: a,
      inputSize: { width: 1, height: 1 },
      outputSize: { width: 1, height: 1 },
      inputPhash: null,
      outputPhash: null,
    });
    expect(noHash.phash_distance.value).toBe(-1);
    expect(factFailures(noHash)).toEqual([]);
  }, 30_000);
});
