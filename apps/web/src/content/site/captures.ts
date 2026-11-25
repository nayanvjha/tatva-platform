import { z } from 'zod';
import manifest from './captures.json';

/**
 * G-04 task 8: real captures of the app, made by `scripts/site/capture.mjs` against staging and
 * stored as Tatva-owned content library files (channel `tatva_editorial`, licence
 * `tatva-assignment`). Each entry records its source line "Product capture, {date}". A module with
 * no stored capture shows no picture (no mock screens).
 */
export const CaptureModule = z.enum([
  'ideas',
  'products',
  'studio',
  'plan',
  'canvas',
  'video',
  'professionals',
  'share',
]);
export type CaptureModule = z.infer<typeof CaptureModule>;

export const SiteCapture = z
  .object({
    module: CaptureModule,
    file_id: z.uuid(),
    alt: z.string().min(3).max(200),
    /** "Product capture, 24 November 2026". */
    source: z.string().regex(/^Product capture, \d{1,2} [A-Z][a-z]+ \d{4}$/),
    width: z.number().int().min(1),
    height: z.number().int().min(1),
  })
  .strict();
export type SiteCapture = z.infer<typeof SiteCapture>;

export const CaptureManifest = z.object({ captures: z.array(SiteCapture) }).strict();

/** The stored capture for a module, or null. An entry that fails the shape is ignored. */
export function captureFor(
  module: CaptureModule,
  m: unknown = manifest,
): SiteCapture | null {
  const parsed = CaptureManifest.safeParse(m);
  if (!parsed.success) return null;
  return parsed.data.captures.find((c) => c.module === module) ?? null;
}
