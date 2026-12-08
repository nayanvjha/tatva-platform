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
import type { Sql, TransactionSql } from 'postgres';
import sharp from 'sharp';
import { decodeMask, maskProblem } from '../ai/mask';
import { renderCrop } from './crop-render';
import {
  DERIVATIVES,
  encodeDerivative,
  MAX_INPUT_PIXELS,
  sizesOf,
  type EncodedDerivative,
} from './derivatives';
import { computeFeatures, type Features } from './features';
import { readMediaFeatures, readPhashThreshold } from './media-settings';
import type { RightsFields, RightsSourceKind } from '@tatva/core';
import {
  holdCheck,
  libraryDuplicates,
  libraryRemovedMatch,
  libraryTooSmall,
  type HoldCheck,
} from '../content/fingerprint-hold';
import { systemLibraryMove } from '../content/library-moves';
import { ModerationSetting, type ImageModerator } from './moderation';
import { lockProjectsOfFile, runPortfolioHook, type PortfolioHookOutcome } from './portfolio-hook';

/** 07 §3.6.1 `files_size_ck`. */
const MAX_BYTES = 15_728_640;
const MODERATED = new Set(['cover', 'portfolio']);
/**
 * MB-2 purposes with no moderation rule yet (own photos on boards, AI inputs and outputs): they stay
 * `pending` (private by constraint, never public) until MB-3 and MB-8 decide (D-MB2-11);
 * `files_not_moderated_ck` (0127) allows `not_applicable` only for the private, never-public
 * purposes and refuses it for these.
 */
// ARD 08: member inspiration pictures (`ai_reference`) are private like `ai_input`.
// ARD 09: uploaded region masks (`ai_mask`) are private and never shown to anyone.
// G-13: Creative Canvas pictures (`canvas_asset`) are private, moderated like member photos.
const UNDECIDED = new Set([
  'board_photo',
  'ai_input',
  'ai_output',
  'ai_reference',
  'ai_mask',
  'canvas_asset',
]);
/**
 * Track C Part 3 (TC3.4): a library file stays `pending` (private by constraint) until staff approve
 * the asset; the approve move sets `approved` (D-TC-42). Held reasons turn it `flagged`.
 */
const LIBRARY = 'library_asset';
const DESIGN_ASSET = 'design_asset';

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
  | 'too_many_pixels'
  // G-11: an `ai_mask` upload with nothing to change, or one that covers the whole picture.
  | 'mask_empty'
  | 'mask_full';

interface FileRow {
  id: string;
  purpose: string;
  storage_key: string;
  mime: string;
  size_bytes: number;
  sha256: string | null;
  scan_status: string;
  /** MB-2 source kind and MB-6 rights record, for the J-12 holds (`content/fingerprint-hold.ts`). */
  source_kind: RightsSourceKind;
  rights: RightsFields | null;
}

export interface MediaDeps {
  sql: Sql;
  storage: Storage;
  moderator: ImageModerator;
  log: Pick<Logger, 'info' | 'warn'>;
  /**
   * MB-8 T16: asks for tag suggestions on a portfolio photo once its features exist. Wired by the
   * worker to the `ai` queue; it enqueues only while `ai.tagging.enabled` is true (OD-05, off).
   */
  enqueueTagSuggest?: (fileId: string) => Promise<void>;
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
    SELECT id, purpose, storage_key, mime, size_bytes, sha256, scan_status, source_kind, rights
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

  // G-11 task 3: a member's region mask. PNG only; kept as a 0/255 single-channel PNG (white =
  // change) at its own size; the run scales it to the base (nearest neighbour, `mask_scaled`) or
  // refuses a different shape (`MASK_SIZE`). Never served, never moderated, no derivatives.
  if (file.purpose === 'ai_mask') {
    if (sniffed !== 'image/png') return block('type_not_allowed');
    let mask;
    try {
      mask = await decodeMask(bytes);
    } catch {
      return block('undecodable');
    }
    const problem = maskProblem(mask);
    if (problem) {
      // The reason is kept so the edit route can answer MASK_EMPTY or MASK_FULL, not a bare refusal.
      await sql`UPDATE files SET variants_meta = coalesce(variants_meta, '{}'::jsonb) || ${JSON.stringify({ mask_refused: problem })}::jsonb
                 WHERE id = ${file.id}`;
      return block(problem === 'MASK_EMPTY' ? 'mask_empty' : 'mask_full');
    }
    const png = await sharp(Buffer.from(mask.data), {
      raw: { width: mask.width, height: mask.height, channels: 1 },
    })
      .png()
      .toBuffer();
    const key = `files/${file.id}/mask.png`;
    await storage.write(key, png, 'image/png');
    await sql`
      UPDATE files SET scan_status = 'clean', sniffed_mime = 'image/png', exif_stripped = true,
             width = ${mask.width}, height = ${mask.height}, storage_key = ${key},
             variants = ${JSON.stringify({ original: key })}::jsonb
       WHERE id = ${file.id} AND scan_status = 'pending'`;
    await storage.remove(incoming);
    return { result: 'processed', moderation: 'not_applicable' };
  }

  let decoded: { data: Buffer; width: number; height: number };
  try {
    const meta = await sharp(bytes, { failOn: 'error' }).metadata();
    if ((meta.width ?? 0) * (meta.height ?? 0) > MAX_INPUT_PIXELS) return block('too_many_pixels');
    // Raw pixels only: nothing of the original container survives past this point.
    const { data, info } = await sharp(bytes, {
      failOn: 'error',
      limitInputPixels: MAX_INPUT_PIXELS,
    })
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
  const encoded = {
    original: await encodeDerivative(fromRaw, DERIVATIVES.original),
    display: await encodeDerivative(fromRaw, DERIVATIVES.display),
    thumb: await encodeDerivative(fromRaw, DERIVATIVES.thumb),
  };
  const original = encoded.original.bytes;
  const display = encoded.display.bytes;
  const thumb = encoded.thumb.bytes;

  const variants: Partial<Record<Variant, string>> = {
    original: keys.variant(file.id, 'original'),
    display: keys.variant(file.id, 'display'),
    thumb: keys.variant(file.id, 'thumb'),
  };
  await storage.write(variants.original!, original, 'image/jpeg');
  await storage.write(variants.display!, display, 'image/jpeg');
  await storage.write(variants.thumb!, thumb, 'image/jpeg');

  // MB-2: the WebP tile rungs and the image features, switchable without a deploy
  // (`media.features.enabled`). A failure here never fails the file: J-33 fills the gap later.
  const media = await readMediaFeatures(sql);
  const webp: Partial<Record<'w800' | 'w400', EncodedDerivative>> = {};
  let features: Features | null = null;
  if (media.enabled) {
    try {
      webp.w800 = await encodeDerivative(fromRaw, DERIVATIVES.w800);
      webp.w400 = await encodeDerivative(fromRaw, DERIVATIVES.w400);
      for (const name of ['w800', 'w400'] as const) {
        variants[name] = keys.variant(file.id, name);
        await storage.write(variants[name], webp[name]!.bytes, 'image/webp');
      }
      features = await computeFeatures({ display, w400: webp.w400.bytes });
    } catch (err) {
      log.warn(
        { fileId: file.id, error: err instanceof Error ? err.name : 'unknown' },
        'image features skipped',
      );
    }
  }
  // MB-8: `ai_output` files never come through J-12 (POST /files refuses the purpose, D-MB2-04);
  // J-30 writes them through media/ai-output.ts with the burned-in tag and the XMP manifest.
  if (file.purpose === 'portfolio' && features && deps.enqueueTagSuggest) {
    try {
      await deps.enqueueTagSuggest(file.id);
    } catch (err) {
      log.warn({ fileId: file.id, error: (err as Error).name }, 'tag suggestion not enqueued');
    }
  }
  // Pixel and byte size of each derivative (D-P8-23): public payloads and share previews state them.
  const all: Record<string, EncodedDerivative> = { ...encoded };
  if (webp.w800) all.w800 = webp.w800;
  if (webp.w400) all.w400 = webp.w400;
  const variantsMeta = sizesOf(all);

  // Scenario 2 W0.06: a design asset picture (texture, plan reference) waits for staff review, as a
  // library image; `files_not_moderated_ck` refuses `not_applicable` for it.
  let moderation: Moderation =
    UNDECIDED.has(file.purpose) || file.purpose === LIBRARY || file.purpose === DESIGN_ASSET
      ? 'pending'
      : 'not_applicable';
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

  // MB-6: a re-upload of removed content, or a licensed or Tatva-owned file with an incomplete
  // rights record, is held for staff whatever the moderator said (prompt 07 sections 5.4, 5.5).
  let held: HoldCheck | null = null;
  if (moderation !== 'not_applicable') {
    held = await holdCheck(sql, file, features?.phash ?? null);
    // TC3.4 (D-TC-54): a library file below the minimum long edge for its content kind is held.
    if (file.purpose === LIBRARY) {
      const size = await libraryTooSmall(sql, file.id, decoded.width, decoded.height);
      if (size.tooSmall) {
        held = { ...held, hold: true, reasons: [...held.reasons, 'too_small'] };
      }
    }
    if (held.hold) moderation = 'flagged';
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
          variants_meta = (variants_meta - 'original' - 'display' - 'thumb' - 'w400' - 'w800')
                          || ${JSON.stringify(variantsMeta)}::jsonb,
          placeholder_hash = ${features?.placeholderHash ?? null},
          phash = ${features ? features.phash.toString() : null}::bigint,
          storage_key = ${variants.original!},
          moderation_status = CASE WHEN moderation_status = 'not_applicable'
                                   THEN moderation_status ELSE ${moderation}::moderation_status END
      WHERE id = ${file.id} AND scan_status = 'pending'
      RETURNING moderation_status`;
    const [row] = updated as unknown as { moderation_status: string }[];
    if (row && features) await upsertFeatures(tx, file.id, features);
    if (row && file.purpose === 'portfolio') {
      portfolio = await runPortfolioHook(tx, file.id, row.moderation_status);
    }
  });
  if (features) await flagDuplicates(deps, file.id, features.phash);
  if (file.purpose === LIBRARY) {
    await libraryAfterProcess(
      deps,
      file.id,
      features?.phash ?? null,
      held?.reasons.includes('removed_fingerprint') ?? false,
    );
  }
  if (held?.hold) {
    await sql`
      INSERT INTO audit_log (actor_type, action, entity_type, entity_id, after)
      VALUES ('system', 'media.held_on_upload', 'file', ${file.id},
              ${JSON.stringify({ reasons: held.reasons, missing: held.missing })}::jsonb)`;
    log.info({ fileId: file.id, reasons: held.reasons }, 'file held for staff');
  }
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

/** One `file_features` row per file (MB-2); a re-run replaces the colours. */
export async function upsertFeatures(
  sql: Sql | TransactionSql,
  fileId: string,
  features: Features,
): Promise<void> {
  await sql`
    INSERT INTO file_features (file_id, dominant_colours, computed_at)
    VALUES (${fileId}, ${JSON.stringify(features.colours)}::jsonb, now())
    ON CONFLICT (file_id) DO UPDATE
      SET dominant_colours = EXCLUDED.dominant_colours, computed_at = now()`;
}

/**
 * Near-duplicate check (MB-2, D-MB2-06): another live file of the same owner within
 * `media.phash_hamming_max` bits writes one `media.duplicate_suspected` audit row with both ids.
 * Nothing user-visible; MB-6 adds the staff filter. `bit_count` needs the `bit(64)` cast on
 * PostgreSQL 16 (there is no `bit_count(bigint)`).
 */
export async function flagDuplicates(
  deps: Pick<MediaDeps, 'sql' | 'log'>,
  fileId: string,
  hash: bigint,
): Promise<string[]> {
  const { sql } = deps;
  const threshold = await readPhashThreshold(sql);
  const matches = await sql<{ id: string }[]>`
    SELECT o.id FROM files o JOIN files f ON f.id = ${fileId}
     WHERE o.owner_user_id = f.owner_user_id AND o.id <> f.id
       AND o.deleted_at IS NULL AND o.phash IS NOT NULL
       AND bit_count((o.phash # ${hash.toString()}::bigint)::bit(64)) <= ${threshold}
     ORDER BY o.created_at
     LIMIT 10`;
  if (matches.length === 0) return [];
  const ids = matches.map((m) => m.id);
  await sql`
    INSERT INTO audit_log (actor_type, action, entity_type, entity_id, after)
    VALUES ('system', 'media.duplicate_suspected', 'file', ${fileId},
            ${JSON.stringify({ matches: ids })}::jsonb)`;
  deps.log.info({ fileId, matches: ids.length }, 'possible duplicate photo');
  return ids;
}

/**
 * TC3.4 (D-TC-54, D-TC-42): after J-12 a library file joins the duplicate comparison, and its asset
 * moves `uploaded` to `metadata_pending` when the graph allows (clean and large enough). A refused
 * move leaves the asset in `uploaded`; the hold reason is already in the audit log.
 *
 * TC3.5 (D-TC-53): a re-upload of taken-down content is marked `quality.duplicate_of =
 * 'removed:{fingerprint id}'`, as the import marks it, so the approve move refuses it (`duplicate`)
 * until staff clear the mark with a reason. The file's `flagged` verdict alone would not hold it,
 * because staff approval approves the file.
 */
async function libraryAfterProcess(
  deps: Pick<MediaDeps, 'sql' | 'log'>,
  fileId: string,
  phash: bigint | null,
  removedFingerprint: boolean,
): Promise<void> {
  await libraryDuplicates(deps.sql, fileId, phash);
  if (removedFingerprint) await libraryRemovedMatch(deps.sql, fileId, phash);
  const [asset] = await deps.sql<{ id: string; status: string }[]>`
    SELECT id, status::text AS status FROM library_assets WHERE file_id = ${fileId}`;
  if (!asset || asset.status !== 'uploaded') return;
  const moved = await deps.sql.begin((tx) =>
    systemLibraryMove(tx, asset.id, 'metadata_pending', 'J-12 finished processing the file'),
  );
  if (!moved.ok) {
    deps.log.info({ fileId, missing: moved.missing }, 'library asset stays uploaded');
  }
}
