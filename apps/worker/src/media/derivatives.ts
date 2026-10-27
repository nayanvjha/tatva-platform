export {
  DERIVATIVES,
  DISPLAY_MAX_BYTES,
  encodeDerivative,
  MAX_INPUT_PIXELS,
  sizesOf,
  type DerivativeSpec,
  type EncodedDerivative,
  type Rendition,
} from '@tatva/storage';

export interface PixelRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

export class CropGeometryError extends Error {
  override name = 'CropGeometryError';
}

/**
 * Maps a normalised crop (0 to 1 per axis, validated by `ImageCrop` in the API) onto an image of
 * `width` by `height` pixels: rounded to whole pixels, clamped inside the image, at least 1 px.
 * Refuses non-finite numbers and empty images instead of passing NaN or negative offsets on to
 * the decoder.
 */
export function cropToPixels(
  crop: { x: number; y: number; w: number; h: number },
  width: number,
  height: number,
): PixelRect {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1) {
    throw new CropGeometryError(`image size ${width} x ${height} is not a positive whole size`);
  }
  for (const [key, value] of Object.entries({ x: crop.x, y: crop.y, w: crop.w, h: crop.h })) {
    if (!Number.isFinite(value)) throw new CropGeometryError(`crop ${key} is not a finite number`);
  }
  const left = Math.min(width - 1, Math.max(0, Math.round(crop.x * width)));
  const top = Math.min(height - 1, Math.max(0, Math.round(crop.y * height)));
  return {
    left,
    top,
    width: Math.max(1, Math.min(width - left, Math.round(crop.w * width))),
    height: Math.max(1, Math.min(height - top, Math.round(crop.h * height))),
  };
}
