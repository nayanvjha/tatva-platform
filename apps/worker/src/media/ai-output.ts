import { createHash, randomUUID } from 'node:crypto';
import type { ImageConcept } from '@tatva/contracts';
import { keys, type Storage } from '@tatva/storage';
import type { Sql } from 'postgres';
import sharp from 'sharp';
import { aiXmp, burnAiTag } from './ai-tag';
import { DERIVATIVES, encodeDerivative } from './derivatives';

export interface StoreAiOutputInput {
  runId: string;
  ownerUserId: string;
  variantIndex: number;
  concept: ImageConcept;
  /** The input photo this concept was made from (`files.source_file_id`, traceability); null for text to image. */
  sourceFileId: string | null;
  provider: string;
  model: string;
  /**
   * G-11: false for the fixed (no AI) enhance and upscale tiers ("Adjusted, no Tatva AI", "Enlarged, no
   * detail added"): no "Made with AI" mark and no AI manifest. Default true.
   */
  aiMade?: boolean;
  /**
   * ARD 09: an edit master must stay lossless (the composite guarantee is checked on decoded
   * pixels): the JPEG last resort is refused with `master_not_lossless` instead.
   */
  losslessOnly?: boolean;
}

export interface StoredAiOutput {
  outputId: string;
  fileId: string;
  masterFileId: string;
  bytes: number;
  width: number;
  height: number;
  /** ARD 13: the tagged display derivative, the image output moderation checks (as J-12 does). */
  display: Buffer;
}

/** `files.size_bytes` is at most 15 MiB (0006 `files_size_ck`). */
export const MAX_FILE_BYTES = 15 * 1024 * 1024;

/** The private master's object key (D-ARD-07): `files/{masterId}/original.<ext>`. */
export const masterKey = (masterId: string, ext: 'png' | 'webp' | 'jpg') =>
  `files/${masterId}/original.${ext}`;

/**
 * The untagged master (ARD 03A, D-ARD-07): the provider's pixels re-encoded with sharp, metadata
 * stripped (sharp drops it unless asked to keep it). Lossless PNG; lossless WebP when the PNG is
 * over the 15 MiB file limit; JPEG quality 95 as the last resort.
 */
export async function encodeMaster(
  bytes: Uint8Array,
): Promise<{
  bytes: Buffer;
  mime: string;
  ext: 'png' | 'webp' | 'jpg';
  width: number;
  height: number;
}> {
  const src = Buffer.from(bytes);
  const attempts = [
    {
      ext: 'png' as const,
      mime: 'image/png',
      encode: () => sharp(src).png({ compressionLevel: 9 }),
    },
    { ext: 'webp' as const, mime: 'image/webp', encode: () => sharp(src).webp({ lossless: true }) },
    { ext: 'jpg' as const, mime: 'image/jpeg', encode: () => sharp(src).jpeg({ quality: 95 }) },
  ];
  let last: { data: Buffer; info: sharp.OutputInfo } | undefined;
  for (const a of attempts) {
    last = await a.encode().toBuffer({ resolveWithObject: true });
    if (last.data.length <= MAX_FILE_BYTES || a.ext === 'jpg') {
      return {
        bytes: last.data,
        mime: a.mime,
        ext: a.ext,
        width: last.info.width,
        height: last.info.height,
      };
    }
  }
  throw new Error('master encoding failed');
}

/**
 * Hands one AI concept to the media pipeline (MB-8 T11). The adapter's bytes are decoded and
 * re-encoded through sharp (payload stripping), the corner tag is burned in, the XMP manifest is
 * written, the `ai_output` derivative uses the single ladder in `derivatives.ts`, and the `files` row
 * (private, `source_kind = derivation = ai_output`, `source_file_id`) and the `ai_run_outputs` row
 * are written in one transaction. The worker never writes image bytes anywhere else.
 *
 * ARD 03A (D-ARD-07): before tagging, the provider's pixels are also kept as a private untagged
 * master (`purpose = 'ai_master'`, never served by `GET /files/{id}`), written in the same
 * transaction and linked by `ai_run_outputs.master_file_id`. Re-edits send the master to the
 * provider so the "Made with Tatva AI" mark never compounds; display, thumbnail and exports stay tagged.
 * If the transaction fails, the objects written for this output are removed (database audit 4.4).
 */
export async function storeAiOutput(
  deps: { sql: Sql; storage: Storage },
  input: StoreAiOutputInput,
): Promise<StoredAiOutput> {
  const fileId = randomUUID();
  const masterId = randomUUID();
  const master = await encodeMaster(input.concept.bytes);
  if (input.losslessOnly && master.ext === 'jpg') throw new Error('master_not_lossless');
  const aiMade = input.aiMade !== false;
  const tagged = aiMade
    ? await burnAiTag(Buffer.from(input.concept.bytes))
    : { image: sharp(Buffer.from(input.concept.bytes)) };
  const xmp = aiXmp({ runId: input.runId, model: input.model, provider: input.provider });
  const withManifest = () => (aiMade ? tagged.image.clone().withXmp(xmp) : tagged.image.clone());
  const display = await encodeDerivative(withManifest, DERIVATIVES.ai_output);
  const thumb = await encodeDerivative(withManifest, DERIVATIVES.thumb);
  const original = display;
  const variants = {
    original: keys.variant(fileId, 'original'),
    display: keys.variant(fileId, 'display'),
    thumb: keys.variant(fileId, 'thumb'),
  };
  const mKey = masterKey(masterId, master.ext);
  const written: string[] = [];
  const write = async (key: string, body: Buffer, type: string) => {
    written.push(key);
    await deps.storage.write(key, body, type);
  };
  const sha = createHash('sha256').update(original.bytes).digest('hex');
  const masterSha = createHash('sha256').update(master.bytes).digest('hex');
  const meta = {
    original: { w: original.width, h: original.height, bytes: original.bytes.length },
    display: { w: display.width, h: display.height, bytes: display.bytes.length },
    thumb: { w: thumb.width, h: thumb.height, bytes: thumb.bytes.length },
  };
  try {
    await write(mKey, master.bytes, master.mime);
    await write(variants.original, original.bytes, 'image/jpeg');
    await write(variants.display, display.bytes, 'image/jpeg');
    await write(variants.thumb, thumb.bytes, 'image/jpeg');
    const outputId = await deps.sql.begin(async (tx) => {
      await tx`
        INSERT INTO files (id, owner_user_id, purpose, visibility, storage_key, mime, sniffed_mime, size_bytes,
                           width, height, sha256, variants, variants_meta, scan_status, moderation_status,
                           exif_stripped, upload_completed_at, source_kind, source_file_id, derivation)
        VALUES (${fileId}, ${input.ownerUserId}, 'ai_output', 'private', ${variants.original}, 'image/jpeg',
                'image/jpeg', ${original.bytes.length}, ${original.width}, ${original.height}, ${sha},
                ${JSON.stringify(variants)}::jsonb, ${JSON.stringify(meta)}::jsonb, 'clean', 'pending', true, now(),
                'ai_output', ${input.sourceFileId}, ${input.sourceFileId === null ? null : 'ai_output'})`;
      await tx`
        INSERT INTO files (id, owner_user_id, purpose, visibility, storage_key, mime, sniffed_mime, size_bytes,
                           width, height, sha256, variants, variants_meta, scan_status, moderation_status,
                           exif_stripped, upload_completed_at, source_kind, source_file_id, derivation)
        VALUES (${masterId}, ${input.ownerUserId}, 'ai_master', 'private', ${mKey}, ${master.mime},
                ${master.mime}, ${master.bytes.length}, ${master.width}, ${master.height}, ${masterSha},
                ${JSON.stringify({ original: mKey })}::jsonb,
                ${JSON.stringify({ original: { w: master.width, h: master.height, bytes: master.bytes.length } })}::jsonb,
                'clean', 'pending', true, now(), 'ai_output', ${input.sourceFileId}, ${input.sourceFileId === null ? null : 'ai_output'})`;
      const [row] = await tx<{ id: string }[]>`
        INSERT INTO ai_run_outputs (run_id, variant_index, file_id, master_file_id)
        VALUES (${input.runId}, ${input.variantIndex}, ${fileId}, ${masterId})
        ON CONFLICT (run_id, variant_index) DO UPDATE SET file_id = EXCLUDED.file_id,
               master_file_id = EXCLUDED.master_file_id
        RETURNING id`;
      return row!.id;
    });
    return {
      outputId,
      fileId,
      masterFileId: masterId,
      bytes: original.bytes.length,
      width: original.width,
      height: original.height,
      display: display.bytes,
    };
  } catch (err) {
    for (const key of written) await deps.storage.remove(key).catch(() => undefined);
    throw err;
  }
}
