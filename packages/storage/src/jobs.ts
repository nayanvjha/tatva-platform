import { createHash } from 'node:crypto';

/** Queue and job names shared by the API (producer) and the worker (consumer). */
export const MEDIA_QUEUE = 'media';
/** J-12 (08 §2.7): sniff, re-encode and strip metadata, derivatives, moderation. */
export const PROCESS_FILE_JOB = 'j12-process-file';
export interface ProcessFileData {
  fileId: string;
}

/**
 * Crop render (P6-PLAN-ADDENDUM A3, D-P6-20): the API enqueues it after commit whenever a
 * portfolio image's crop changes; the worker (phase 1.3) renders private derivatives from the
 * `original` variant, or clears them when the crop was removed. A job whose `version` no longer
 * matches the image's current crop does nothing.
 */
export const CROP_RENDER_JOB = 'crop-render';
export interface CropRenderData {
  imageId: string;
  /** `cropVersion()` of the crop the API saved, or null when the crop was cleared. */
  version: string | null;
}

/** The crop shape stored in `portfolio_images.crop` (contracts `ImageCrop`). */
export interface CropRect {
  x: number;
  y: number;
  w: number;
  h: number;
  aspect: string;
}

/**
 * First 8 hex characters of SHA-256 of the crop as canonical JSON (keys sorted), so the API and
 * the worker derive the same version from the same rectangle whatever the key order.
 */
export function cropVersion(crop: CropRect): string {
  const canonical = JSON.stringify(
    Object.fromEntries(Object.entries(crop).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))),
  );
  return createHash('sha256').update(canonical).digest('hex').slice(0, 8);
}

/** BullMQ job id `crop-{image_id}-{v}` (`none` for a cleared crop; ids may not contain ":"). */
export function cropRenderJobId(imageId: string, version: string | null): string {
  return `crop-${imageId}-${version ?? 'none'}`;
}
