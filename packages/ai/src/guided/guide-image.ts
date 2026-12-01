import { createHash } from 'node:crypto';
import type { ImageAspect, ProviderFeatures } from '@tatva/contracts';
import { rasteriseLines, type ReferenceLine } from '../image-metrics/line-alignment';
import { METRIC_WORK_WIDTH, type GreyRaster } from '../image-metrics/raster';
import { encodePng } from '../png';

/**
 * IE-M5 step 2 (code only): the guide image for geometry-guided generation. The plan's visible-line
 * drawing from a saved camera (`sceneLineImage(plan, camera, { mode: 'visible' })` in
 * `@tatva/design`) drawn dark on white with the line rasteriser `lineAlignment` already uses, and
 * written as a single-channel PNG with the package's own encoder. No new dependency, no I/O.
 *
 * This package does not depend on `@tatva/design`, so the plan and camera come in as a `draw`
 * function that returns the drawing at the size asked for. Pure and deterministic: the same drawing
 * gives the same bytes and the same sha256.
 */

/** A line drawing at a pixel size (the shape of `LineImage` in `@tatva/design`). */
export interface LineDrawing {
  width_px: number;
  height_px: number;
  lines: readonly ReferenceLine[];
}

export interface GuideImage {
  png: Uint8Array;
  sha256: string;
  aspect: Exclude<ImageAspect, 'auto'>;
  width: number;
  height: number;
  /** The drawing the PNG was made from: also the reference `lineAlignment` scores against. */
  drawing: LineDrawing;
}

/** Long edge of the guide drawing: the 1K size line, the cheapest on both image adapters. */
export const GUIDE_LONG_EDGE = 1024;
/**
 * The aspect asked for when the adapter takes it. 3:2 is the one landscape aspect both image
 * adapters document (Gemini's list and OpenAI's 1536x1024), so every arm and both providers draw the
 * same picture shape.
 */
export const GUIDE_PREFERRED_ASPECT = '3:2' as const;

const RATIO: Readonly<Record<string, number>> = {
  '1:1': 1,
  '4:3': 4 / 3,
  '3:4': 3 / 4,
  '3:2': 3 / 2,
  '2:3': 2 / 3,
  '16:9': 16 / 9,
  '9:16': 9 / 16,
};

export function aspectRatio(aspect: string): number {
  const r = RATIO[aspect];
  if (!r) throw new Error(`aspect_unknown:${aspect}`);
  return r;
}

/**
 * The aspect for a guide on an adapter: the preferred one when the adapter lists it, else the listed
 * aspect nearest to it (by log ratio, ties by name), never `auto`.
 */
export function guideAspect(
  features: Pick<ProviderFeatures, 'aspects'>,
  preferred: Exclude<ImageAspect, 'auto'> = GUIDE_PREFERRED_ASPECT,
): Exclude<ImageAspect, 'auto'> {
  if (features.aspects.includes(preferred)) return preferred;
  const want = Math.log(aspectRatio(preferred));
  const listed = features.aspects
    .filter((a) => a !== 'auto' && a in RATIO)
    .sort((a, b) => {
      const d = Math.abs(Math.log(RATIO[a]!) - want) - Math.abs(Math.log(RATIO[b]!) - want);
      return d !== 0 ? d : a < b ? -1 : 1;
    });
  const pick = listed[0];
  if (!pick) throw new Error('no_guide_aspect');
  return pick as Exclude<ImageAspect, 'auto'>;
}

/** Pixel size of a drawing at an aspect and long edge (integers; the aspect within 0.2 percent). */
export function guideSize(
  aspect: string,
  longEdge = GUIDE_LONG_EDGE,
): { width_px: number; height_px: number } {
  const r = aspectRatio(aspect);
  return r >= 1
    ? { width_px: longEdge, height_px: Math.round(longEdge / r) }
    : { width_px: Math.round(longEdge * r), height_px: longEdge };
}

/** The drawing as a grey PNG, dark lines (2 px) on white, at the drawing's own size. */
export function drawingPng(drawing: LineDrawing): Uint8Array {
  const r = rasteriseLines(drawing.lines, drawing.width_px, drawing.height_px);
  return encodePng(r.width, r.height, 1, r.data);
}

/**
 * The guide image for a plan and a saved camera on an adapter: picks the adapter's aspect, asks
 * `draw` for the visible-line drawing at that size, and encodes it. `draw` is normally
 * `(size) => sceneLineImage(plan, camera, { ...size, mode: 'visible' })`.
 */
export function guideImage(
  draw: (size: { width_px: number; height_px: number }) => LineDrawing,
  features: Pick<ProviderFeatures, 'aspects'>,
  opts: { longEdge?: number; preferred?: Exclude<ImageAspect, 'auto'> } = {},
): GuideImage {
  const aspect = guideAspect(features, opts.preferred);
  const size = guideSize(aspect, opts.longEdge);
  const drawing = draw(size);
  if (drawing.width_px !== size.width_px || drawing.height_px !== size.height_px)
    throw new Error('guide_size_mismatch');
  const png = drawingPng(drawing);
  return {
    png,
    sha256: createHash('sha256').update(png).digest('hex'),
    aspect,
    width: size.width_px,
    height: size.height_px,
    drawing,
  };
}

/** Area-average resize of a grey raster (downscaling; upscaling falls back to the nearest pixel). */
export function resizeGrey(r: GreyRaster, width: number, height: number): GreyRaster {
  const data = new Uint8Array(width * height);
  const fx = r.width / width;
  const fy = r.height / height;
  for (let y = 0; y < height; y++) {
    const y0 = Math.floor(y * fy);
    const y1 = Math.max(y0 + 1, Math.min(r.height, Math.floor((y + 1) * fy)));
    for (let x = 0; x < width; x++) {
      const x0 = Math.floor(x * fx);
      const x1 = Math.max(x0 + 1, Math.min(r.width, Math.floor((x + 1) * fx)));
      let s = 0;
      for (let yy = y0; yy < y1; yy++)
        for (let xx = x0; xx < x1; xx++) s += r.data[yy * r.width + xx]!;
      data[y * width + x] = Math.round(s / ((y1 - y0) * (x1 - x0)));
    }
  }
  return { width, height, data };
}

/** A picture at the metric work width (256 px), keeping its own aspect. */
export function toWorkWidth(r: GreyRaster): GreyRaster {
  if (r.width === METRIC_WORK_WIDTH) return r;
  const h = Math.max(1, Math.round((r.height * METRIC_WORK_WIDTH) / r.width));
  return resizeGrey(r, METRIC_WORK_WIDTH, h);
}
