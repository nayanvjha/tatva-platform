import { createHash, randomUUID } from 'node:crypto';
import type { ImageConcept } from '@tatva/contracts';
import { keys, type Storage } from '@tatva/storage';
import type { Sql } from 'postgres';
import { aiXmp, burnAiTag } from './ai-tag';
import { DERIVATIVES, encodeDerivative } from './derivatives';

export interface StoreAiOutputInput {
  runId: string;
  ownerUserId: string;
  variantIndex: number;
  concept: ImageConcept;
  /** The input photo this concept was made from (`files.source_file_id`, traceability). */
  sourceFileId: string;
  provider: string;
  model: string;
}

export interface StoredAiOutput {
  outputId: string;
  fileId: string;
  bytes: number;
  width: number;
  height: number;
}

/**
 * Hands one AI concept to the media pipeline (MB-8 T11). The adapter's bytes are decoded and
 * re-encoded through sharp (payload stripping), the corner tag is burned in, the XMP manifest is
 * written, the `ai_output` derivative uses the single ladder in `derivatives.ts`, and the `files` row
 * (private, `source_kind = derivation = ai_output`, `source_file_id`) and the `ai_run_outputs` row
 * are written in one transaction. The worker never writes image bytes anywhere else.
 */
export async function storeAiOutput(
  deps: { sql: Sql; storage: Storage },
  input: StoreAiOutputInput,
): Promise<StoredAiOutput> {
  const fileId = randomUUID();
  const tagged = await burnAiTag(Buffer.from(input.concept.bytes));
  const xmp = aiXmp({ runId: input.runId, model: input.model, provider: input.provider });
  const display = await encodeDerivative(
    () => tagged.image.clone().withXmp(xmp),
    DERIVATIVES.ai_output,
  );
  const thumb = await encodeDerivative(() => tagged.image.clone().withXmp(xmp), DERIVATIVES.thumb);
  const original = display;
  const variants = {
    original: keys.variant(fileId, 'original'),
    display: keys.variant(fileId, 'display'),
    thumb: keys.variant(fileId, 'thumb'),
  };
  await deps.storage.write(variants.original, original.bytes, 'image/jpeg');
  await deps.storage.write(variants.display, display.bytes, 'image/jpeg');
  await deps.storage.write(variants.thumb, thumb.bytes, 'image/jpeg');
  const sha = createHash('sha256').update(original.bytes).digest('hex');
  const meta = {
    original: { w: original.width, h: original.height, bytes: original.bytes.length },
    display: { w: display.width, h: display.height, bytes: display.bytes.length },
    thumb: { w: thumb.width, h: thumb.height, bytes: thumb.bytes.length },
  };
  const outputId = await deps.sql.begin(async (tx) => {
    await tx`
      INSERT INTO files (id, owner_user_id, purpose, visibility, storage_key, mime, sniffed_mime, size_bytes,
                         width, height, sha256, variants, variants_meta, scan_status, moderation_status,
                         exif_stripped, upload_completed_at, source_kind, source_file_id, derivation)
      VALUES (${fileId}, ${input.ownerUserId}, 'ai_output', 'private', ${variants.original}, 'image/jpeg',
              'image/jpeg', ${original.bytes.length}, ${original.width}, ${original.height}, ${sha},
              ${JSON.stringify(variants)}::jsonb, ${JSON.stringify(meta)}::jsonb, 'clean', 'pending', true, now(),
              'ai_output', ${input.sourceFileId}, 'ai_output')`;
    const [row] = await tx<{ id: string }[]>`
      INSERT INTO ai_run_outputs (run_id, variant_index, file_id)
      VALUES (${input.runId}, ${input.variantIndex}, ${fileId})
      ON CONFLICT (run_id, variant_index) DO UPDATE SET file_id = EXCLUDED.file_id
      RETURNING id`;
    return row!.id;
  });
  return {
    outputId,
    fileId,
    bytes: original.bytes.length,
    width: original.width,
    height: original.height,
  };
}
