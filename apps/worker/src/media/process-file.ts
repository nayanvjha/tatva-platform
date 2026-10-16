import { createHash } from 'node:crypto';
import {
  cropVersion,
  keys,
  sniffImage,
  type CropRect,
  type Storage,
  type Variant,
} from '@tatva/storage';
import type { Logger } from 'pino';
import type { Sql } from 'postgres';
import sharp from 'sharp';
import { renderCrop } from './crop-render';
import { ModerationSetting, type ImageModerator } from './moderation';
import { lockProjectsOfFile, runPortfolioHook, type PortfolioHookOutcome } from './portfolio-hook';

/** 07 §3.6.1 `files_size_ck`. */
const MAX_BYTES = 15_728_640;
/** Decompression-bomb guard: 50 megapixels is far above any phone camera. */
const MAX_PIXELS = 50_000_000;
/** NFR-10: stored display images are at most 1.5 MB. */
const DISPLAY_MAX_BYTES = 1_572_864;
const MODERATED = new Set(['cover', 'portfolio']);

export type ProcessOutcome =
  | { result: 'skipped' }
  | { result: 'blocked'; reason: BlockReason }
  | { result: 'processed'; moderation: Moderation; portfolio?: PortfolioHookOutcome };

type Moderation = 'approved' | 'flagged' | 'pending' | 'not_applicable';

export type BlockReason =
  | 'size_mismatch'
  | 'checksum_mismatch'
  | 'type_not_allowed'
  | 'type_mismatch'
  | 'undecodable'
  | 'too_many_pixels';

interface FileRow {
  id: string;
  purpose: string;
  storage_key: string;
  mime: string;
  size_bytes: number;
  sha256: string | null;
  scan_status: string;
}

export interface MediaDeps {
  sql: Sql;
  storage: Storage;
  moderator: ImageModerator;
  log: Pick<Logger, 'info' | 'warn'>;
}

/**
 * J-12 (08 §2.7, 10 §6.2 steps 4 to 8, T-4 MVP-D-096). Checks size, checksum and magic bytes,
 * fully decodes and re-encodes the image (destroying embedded payloads and every metadata block,
 * including EXIF GPS), writes the derivatives, asks moderation about images that can become
 * public, then deletes the quarantine object. Re-running on a processed file does nothing.
 */
export async function processFile(deps: MediaDeps, fileId: string): Promise<ProcessOutcome> {
  const { sql, storage, log } = deps;
  const [file] = await sql<FileRow[]>`
    SELECT id, purpose, storage_key, mime, size_bytes, sha256, scan_status
    FROM files
    WHERE id = ${fileId} AND deleted_at IS NULL AND upload_completed_at IS NOT NULL`;
  if (!file || file.scan_status !== 'pending') return { result: 'skipped' };

  const incoming = file.storage_key;
  const bytes = await storage.read(incoming, MAX_BYTES);
  const sniffed = sniffImage(bytes);
  const block = async (reason: BlockReason): Promise<ProcessOutcome> => {
    await sql`
      UPDATE files SET scan_status = 'blocked', sniffed_mime = ${sniffed}
      WHERE id = ${file.id} AND scan_status = 'pending'`;
    await storage.remove(incoming);
    log.warn({ fileId: file.id, purpose: file.purpose, reason }, 'file blocked');
    return { result: 'blocked', reason };
  };

  if (bytes.length !== file.size_bytes) return block('size_mismatch');
  const digest = createHash('sha256').update(bytes).digest('hex');
  if (file.sha256 && digest !== file.sha256) return block('checksum_mismatch');
  if (!sniffed) return block('type_not_allowed');
  if (sniffed !== file.mime) return block('type_mismatch');

  let decoded: { data: Buffer; width: number; height: number };
  try {
    const meta = await sharp(bytes, { failOn: 'error' }).metadata();
    if ((meta.width ?? 0) * (meta.height ?? 0) > MAX_PIXELS) return block('too_many_pixels');
    // Raw pixels only: nothing of the original container survives past this point.
    const { data, info } = await sharp(bytes, { failOn: 'error', limitInputPixels: MAX_PIXELS })
      .rotate() // apply the EXIF orientation before the metadata is dropped
      .removeAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });
    decoded = { data, width: info.width, height: info.height };
  } catch {
    return block('undecodable');
  }

  const fromRaw = () =>
    sharp(decoded.data, { raw: { width: decoded.width, height: decoded.height, channels: 3 } });
  const jpeg = (img: sharp.Sharp, quality: number) =>
    img.jpeg({ quality, progressive: true, mozjpeg: true }).toBuffer();

  const original = await jpeg(fromRaw(), 90);
  let display = await jpeg(
    fromRaw().resize(2048, 2048, { fit: 'inside', withoutEnlargement: true }),
    82,
  );
  for (const [edge, quality] of [
    [2048, 72],
    [1600, 70],
    [1280, 65],
  ] as const) {
    if (display.length <= DISPLAY_MAX_BYTES) break;
    display = await jpeg(
      fromRaw().resize(edge, edge, { fit: 'inside', withoutEnlargement: true }),
      quality,
    );
  }
  const thumb = await jpeg(
    fromRaw().resize(640, 640, { fit: 'inside', withoutEnlargement: true }),
    75,
  );

  const variants: Record<Variant, string> = {
    original: keys.variant(file.id, 'original'),
    display: keys.variant(file.id, 'display'),
    thumb: keys.variant(file.id, 'thumb'),
  };
  await storage.write(variants.original, original, 'image/jpeg');
  await storage.write(variants.display, display, 'image/jpeg');
  await storage.write(variants.thumb, thumb, 'image/jpeg');

  let moderation: Moderation = 'not_applicable';
  if (MODERATED.has(file.purpose)) {
    const [row] = await sql<{ value: unknown }[]>`
      SELECT value FROM settings WHERE key = 'moderation.image'`;
    const setting = ModerationSetting.parse(row?.value);
    const verdict = await deps.moderator.check(display, setting);
    moderation = verdict.needsReview ? 'pending' : verdict.flagged ? 'flagged' : 'approved';
    if (verdict.flagged) {
      log.info({ fileId: file.id, categories: verdict.categories }, 'image held for review');
    }
  }

  // The file update and the J-12 portfolio hook commit together; projects are locked first,
  // as the API locks them (project row, then file row).
  let portfolio: PortfolioHookOutcome | undefined;
  await sql.begin(async (tx) => {
    if (file.purpose === 'portfolio') await lockProjectsOfFile(tx, file.id);
    const updated = await tx`
      UPDATE files
      SET scan_status = 'clean',
          sniffed_mime = ${sniffed},
          exif_stripped = true,
          width = ${decoded.width},
          height = ${decoded.height},
          variants = ${JSON.stringify(variants)}::jsonb,
          storage_key = ${variants.original},
          moderation_status = CASE WHEN moderation_status = 'not_applicable'
                                   THEN moderation_status ELSE ${moderation}::moderation_status END
      WHERE id = ${file.id} AND scan_status = 'pending'
      RETURNING moderation_status`;
    const [row] = updated as unknown as { moderation_status: string }[];
    if (row && file.purpose === 'portfolio') {
      portfolio = await runPortfolioHook(tx, file.id, row.moderation_status);
    }
  });
  await storage.remove(incoming);
  // A crop saved while the photo was still being checked is rendered now (D-P6-20).
  if (file.purpose === 'portfolio') {
    const cropped = await sql<{ id: string; crop: CropRect }[]>`
      SELECT id, crop FROM portfolio_images WHERE file_id = ${file.id} AND crop IS NOT NULL`;
    for (const image of cropped) {
      await renderCrop({ sql, storage, log }, image.id, cropVersion(image.crop));
    }
  }
  if (portfolio && portfolio.images > 0) return { result: 'processed', moderation, portfolio };
  return { result: 'processed', moderation };
}
