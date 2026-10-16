import { cropVersion, keys, type CropRect, type Storage } from '@tatva/storage';
import type { Logger } from 'pino';
import type { Sql } from 'postgres';
import sharp from 'sharp';

/** NFR-10: stored display images are at most 1.5 MB (same ladder as J-12, D-P5-03). */
const DISPLAY_MAX_BYTES = 1_572_864;
/** The `original` derivative is at most 50 megapixels of JPEG; this bounds the read. */
const MAX_READ_BYTES = 80_000_000;

export interface CropDeps {
  sql: Sql;
  storage: Storage;
  log: Pick<Logger, 'info' | 'warn'>;
}

export type CropOutcome =
  | { result: 'skipped'; reason: 'image_gone' | 'stale' | 'not_processed' | 'current' }
  | { result: 'cleared' }
  | { result: 'rendered'; version: string; width: number; height: number };

interface ImageRow {
  crop: CropRect | null;
  file_id: string;
  variants: Record<string, string | undefined>;
  scan_status: string;
}

const CROP_KEYS = ['crop_display', 'crop_thumb'] as const;

/**
 * Crop render (addendum A3, D-P6-20): renders private cropped derivatives of one portfolio image
 * from its metadata-free `original`, writes `files/{file_id}/crop-{v}-display.jpg` and
 * `-thumb.jpg`, records them in `files.variants` (`crop_display`, `crop_thumb`, `crop_version`)
 * and then deletes the previous version's keys. A job whose version no longer matches the
 * image's crop, or whose image is gone, does nothing. A null version clears the three fields
 * and deletes the keys. A file still being checked is skipped: J-12 renders it when it finishes.
 * No re-moderation: the derivative is a subset of the same pixels.
 */
export async function renderCrop(
  deps: CropDeps,
  imageId: string,
  version: string | null,
): Promise<CropOutcome> {
  const { sql, storage } = deps;
  const [row] = await sql<ImageRow[]>`
    SELECT pi.crop, f.id AS file_id, f.variants, f.scan_status
    FROM portfolio_images pi JOIN files f ON f.id = pi.file_id
    WHERE pi.id = ${imageId} AND f.deleted_at IS NULL`;
  if (!row) return { result: 'skipped', reason: 'image_gone' };
  const current = row.crop ? cropVersion(row.crop) : null;
  if (current !== version) return { result: 'skipped', reason: 'stale' };

  const previous = CROP_KEYS.map((k) => row.variants[k]).filter((k): k is string => !!k);
  if (version === null || row.crop === null) {
    if (previous.length === 0 && !row.variants.crop_version) {
      return { result: 'skipped', reason: 'current' };
    }
    const cleared = await saveVariants(sql, imageId, row.file_id, null, {});
    if (cleared) for (const key of previous) await storage.remove(key);
    return cleared ? { result: 'cleared' } : { result: 'skipped', reason: 'stale' };
  }
  if (row.variants.crop_version === version) return { result: 'skipped', reason: 'current' };
  if (row.scan_status !== 'clean' || !row.variants.original) {
    return { result: 'skipped', reason: 'not_processed' };
  }

  const original = await storage.read(row.variants.original, MAX_READ_BYTES);
  const meta = await sharp(original).metadata();
  const W = meta.width ?? 0;
  const H = meta.height ?? 0;
  const left = Math.min(W - 1, Math.max(0, Math.round(row.crop.x * W)));
  const top = Math.min(H - 1, Math.max(0, Math.round(row.crop.y * H)));
  const width = Math.max(1, Math.min(W - left, Math.round(row.crop.w * W)));
  const height = Math.max(1, Math.min(H - top, Math.round(row.crop.h * H)));
  // sharp writes no metadata unless asked (withMetadata); the source has none anyway (D-P5-03).
  const cut = () => sharp(original).extract({ left, top, width, height });
  const jpeg = (img: sharp.Sharp, quality: number) =>
    img.jpeg({ quality, progressive: true, mozjpeg: true }).toBuffer();
  let display = await jpeg(
    cut().resize(2048, 2048, { fit: 'inside', withoutEnlargement: true }),
    82,
  );
  for (const [edge, quality] of [
    [2048, 72],
    [1600, 70],
    [1280, 65],
  ] as const) {
    if (display.length <= DISPLAY_MAX_BYTES) break;
    display = await jpeg(
      cut().resize(edge, edge, { fit: 'inside', withoutEnlargement: true }),
      quality,
    );
  }
  const thumb = await jpeg(cut().resize(640, 640, { fit: 'inside', withoutEnlargement: true }), 75);
  const next = {
    crop_display: keys.cropVariant(row.file_id, version, 'display'),
    crop_thumb: keys.cropVariant(row.file_id, version, 'thumb'),
  };
  await storage.write(next.crop_display, display, 'image/jpeg');
  await storage.write(next.crop_thumb, thumb, 'image/jpeg');
  const saved = await saveVariants(sql, imageId, row.file_id, version, next);
  if (!saved) {
    // The crop changed while rendering: the newer job renders its own version.
    for (const key of Object.values(next)) await storage.remove(key);
    return { result: 'skipped', reason: 'stale' };
  }
  for (const key of previous) {
    if (key !== next.crop_display && key !== next.crop_thumb) await storage.remove(key);
  }
  deps.log.info({ imageId, version }, 'crop rendered');
  return { result: 'rendered', version, width, height };
}

/**
 * Writes the crop fields only if the image still carries the crop of `version` (checked under a
 * share lock on the image row, so a concurrent crop change waits or wins cleanly).
 */
async function saveVariants(
  sql: Sql,
  imageId: string,
  fileId: string,
  version: string | null,
  next: Partial<Record<(typeof CROP_KEYS)[number], string>>,
): Promise<boolean> {
  return sql.begin(async (tx) => {
    const [image] = await tx<{ crop: CropRect | null }[]>`
      SELECT crop FROM portfolio_images WHERE id = ${imageId} FOR SHARE`;
    if (!image) return false;
    if ((image.crop ? cropVersion(image.crop) : null) !== version) return false;
    const patch = version === null ? {} : { ...next, crop_version: version };
    await tx`
      UPDATE files
      SET variants = (variants - 'crop_display' - 'crop_thumb' - 'crop_version')
                     || ${JSON.stringify(patch)}::jsonb
      WHERE id = ${fileId}`;
    return true;
  });
}
