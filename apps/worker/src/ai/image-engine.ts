import type {
  AiCapability,
  AiFileRef,
  AiImageInput,
  AiProvider,
  AiRunErrorCode,
  AiRunStatus,
  ImageConcept,
  ImageEditRequest,
  ImageGenerateRequest,
  ImageResult,
} from '@tatva/contracts';
import { AiEditSetting, AiProviderError, AiWorkspaceSettings } from '@tatva/contracts';
import type { Storage } from '@tatva/storage';
import sharp from 'sharp';
import type { Sql } from 'postgres';
import { storeAiOutput } from '../media/ai-output';
import { CompositeError, compositeOutput } from './composite';
import { fitImageRequest } from './fit-request';
import {
  decodeMask,
  fitMask,
  MaskError,
  maskProblem,
  padForOutpaint,
  portMaskPng,
  rawRgb,
  type RawMask,
} from './mask';
import { copiedReference, DEFAULT_REFERENCE_COPY_HAMMING, perceptualHash } from './output-checks';
import { jsonValue, pgArray, readSetting } from './settings';

/**
 * G-11: the image engine on the existing port (10_IMAGE_ENGINE). J-30 hands these capabilities here:
 *
 * - `room_edit`: a masked edit of a version. The stored mask becomes the port's RGBA mask; the
 *   provider's picture is composited into the base inside the mask only (`outside_changed_px` 0,
 *   D-ARD-10); a new `ai_edit` version is written and the edit row follows the run. A `whole` edit
 *   has no mask and no composite.
 * - `image_outpaint`: pad to the asked shape, a mask for the new area only, the edit call, the composite.
 * - `image_enhance`: tier `ai` is an edit call with the "improve, change nothing" template; tier
 *   `basic` is fixed (no provider): "Adjusted, no Tatva AI".
 * - `image_upscale`: fixed Lanczos only ("Enlarged, no detail added") until an adapter is chosen.
 * - `image_generate`: text to image through `generateImage` where the adapter has it (AI3-07: Gemini,
 *   with the OpenAI image adapter as fallback; a concept run's words come compiled from the API).
 *
 * Port masks and padded bases are short-lived private objects signed for longer than the capability
 * timeout (TD-24) and deleted when the run ends. No URL is logged.
 */
export const IMAGE_ENGINE_CAPS: ReadonlySet<AiCapability> = new Set<AiCapability>([
  'room_edit',
  'image_generate',
  'image_outpaint',
  'image_enhance',
  'image_upscale',
]);

/** Fixed tiers that never call a provider. */
export function isDeterministic(cap: AiCapability, params: Record<string, unknown>): boolean {
  return cap === 'image_upscale' || (cap === 'image_enhance' && params.tier === 'basic');
}

export const ENHANCE_TEMPLATE =
  'Improve the light, clarity and white balance of this photo. Change nothing else: keep every object, colour, shape and position exactly as it is.';
export const OUTPAINT_TEMPLATE =
  'Extend the picture into the transparent area so it continues the room naturally. Keep everything already in the picture exactly as it is.';
export const MAX_LONG_EDGE = 4096;

const ASPECTS: Record<string, number> = {
  '1:1': 1,
  '4:3': 4 / 3,
  '3:4': 3 / 4,
  '3:2': 3 / 2,
  '2:3': 2 / 3,
  '16:9': 16 / 9,
  '9:16': 9 / 16,
};

export interface EngineRun {
  id: string;
  user_id: string;
  prompt_version: string;
  mask_file_id: string | null;
  negative_prompt: string | null;
  project_id: string | null;
  data_left_india: boolean | null;
}

export interface EngineFinish {
  status: AiRunStatus;
  error_code?: AiRunErrorCode | null;
  output?: unknown;
  provider?: string;
  model?: string;
  region?: string;
  tokensIn?: number;
  imagesOut?: number;
  cost?: number;
}

export interface EngineContext {
  sql: Sql;
  storage: Storage;
  run: EngineRun;
  cap: AiCapability;
  params: Record<string, unknown>;
  inputIds: string[];
  finish: (f: EngineFinish) => Promise<{ status: AiRunStatus; error_code?: AiRunErrorCode }>;
  event: (
    step: string,
    at: number,
    outcome: string,
    extra?: { provider?: string; detail?: Record<string, unknown> },
  ) => Promise<void>;
  progress: (p: Record<string, unknown>) => Promise<unknown>;
  log: { warn: (o: object, m: string) => void };
}

export interface ProviderContext extends EngineContext {
  route: { primary: AiProvider; region: string; modelId: string };
  modelFor: (p: AiProvider) => string;
  attempt: <T>(
    step: string,
    call: (p: AiProvider) => Promise<T>,
    detail?: () => Record<string, unknown> | undefined,
  ) => Promise<{ result: T; provider: AiProvider }>;
  callTimeoutMs: number;
  test?: ImageEditRequest['test'];
  promptTemplate: string;
  /** How run.ts names an error; a text-to-image run that stored some pictures ends with it (W2.03 AC-08). */
  mapError?: (err: unknown) => { code: AiRunErrorCode };
}

class EngineFailure extends Error {
  constructor(readonly code: AiRunErrorCode) {
    super(code);
  }
}

/** The base picture a run reads: an output's untagged master when it has one, else the display. */
export async function loadBase(sql: Sql, storage: Storage, userId: string, fileId: string) {
  const [row] = await sql<
    { id: string; storage_key: string; variants: unknown; master_key: string | null }[]
  >`
    SELECT f.id, f.storage_key, f.variants,
           (SELECT mf.storage_key FROM ai_run_outputs o JOIN files mf ON mf.id = o.master_file_id
             WHERE f.purpose = 'ai_output' AND o.file_id = f.id AND mf.deleted_at IS NULL AND mf.purpose = 'ai_master'
             ORDER BY o.created_at DESC LIMIT 1) AS master_key
      FROM files f
     WHERE f.id = ${fileId} AND f.owner_user_id = ${userId} AND f.deleted_at IS NULL AND f.scan_status = 'clean'`;
  if (!row) throw new EngineFailure('INPUT_UNAVAILABLE');
  const variants = (
    typeof row.variants === 'string' ? JSON.parse(row.variants) : row.variants
  ) as Record<string, string> | null;
  const key = row.master_key ?? variants?.display ?? row.storage_key;
  try {
    const bytes = await storage.read(key, 60 * 1024 * 1024);
    return { fileId: row.id, bytes, rgb: await rawRgb(bytes) };
  } catch {
    throw new EngineFailure('INPUT_UNAVAILABLE');
  }
}

async function loadMask(
  sql: Sql,
  storage: Storage,
  userId: string,
  maskId: string,
): Promise<RawMask> {
  const [row] = await sql<{ storage_key: string }[]>`
    SELECT storage_key FROM files
     WHERE id = ${maskId} AND owner_user_id = ${userId} AND purpose = 'ai_mask' AND deleted_at IS NULL
       AND scan_status = 'clean'`;
  if (!row) throw new EngineFailure('INPUT_UNAVAILABLE');
  try {
    return await decodeMask(await storage.read(row.storage_key, 30 * 1024 * 1024));
  } catch {
    throw new EngineFailure('INPUT_UNAVAILABLE');
  }
}

const editSetting = (sql: Sql) =>
  readSetting(sql, 'ai.edit', AiEditSetting).then(
    (v) => v ?? { feather_px: 4, aspect_tolerance: 0.02 },
  );

/** The labels a result carries (10_IMAGE_ENGINE section 6). */
export function labelsFor(cap: AiCapability, params: Record<string, unknown>): string[] {
  if (cap === 'image_upscale') return ['enlarged_no_detail'];
  if (cap === 'image_enhance' && params.tier === 'basic') return ['adjusted_no_ai'];
  return ['made_with_ai'];
}

/** Links a stored result into the run's spine project (G-10), with provenance. Never fails the run. */
async function linkToProject(
  ctx: EngineContext,
  kind: 'ai_output' | 'redesign_version',
  id: string,
  title: string,
  model: string,
  aiMade: boolean,
  extra: Record<string, unknown> = {},
) {
  if (!ctx.run.project_id) return;
  const provenance = {
    origin: 'studio',
    linked_by: 'member',
    ai_run_id: ctx.run.id,
    model: model.slice(0, 120),
    ...(ctx.run.data_left_india === null ? {} : { data_left_india: ctx.run.data_left_india }),
    ...extra,
  };
  try {
    await ctx.sql`
      INSERT INTO project_assets (project_id, kind, ${ctx.sql(kind === 'ai_output' ? 'ai_run_output_id' : 'redesign_version_id')},
                                  title, source_kind, made_with_ai, provenance, added_by)
      SELECT ${ctx.run.project_id}, ${kind}, ${id}, ${title.slice(0, 120)}, 'studio', ${aiMade}, ${JSON.stringify(provenance)}::jsonb, ${ctx.run.user_id}
       WHERE EXISTS (SELECT 1 FROM home_projects WHERE id = ${ctx.run.project_id} AND deleted_at IS NULL)
      ON CONFLICT DO NOTHING`;
    await ctx.sql`UPDATE home_projects SET last_activity_at = now() WHERE id = ${ctx.run.project_id}`;
  } catch (err) {
    ctx.log.warn({ run_id: ctx.run.id, error: (err as Error).name }, 'project asset not linked');
  }
}

/** Keeps the workspace edit row in step with its run (G-11 task 8). */
export async function syncEdit(
  sql: Sql,
  params: Record<string, unknown>,
  status: string,
  code?: AiRunErrorCode | null,
) {
  const editId = typeof params.edit_id === 'string' ? params.edit_id : null;
  if (!editId) return;
  const editStatus =
    status === 'done'
      ? 'done'
      : status === 'cancelled'
        ? 'cancelled'
        : status === 'blocked_policy'
          ? 'refused'
          : status === 'running' || status === 'partial'
            ? 'running'
            : 'failed';
  await sql`
    UPDATE workspace_edits SET status = ${editStatus},
           failure_code = ${editStatus === 'failed' || editStatus === 'refused' ? (code ?? 'INTERNAL') : null}
     WHERE id = ${editId} AND status NOT IN ('done')`;
}

/**
 * Fixed tiers (no provider, no route): enhance `basic` and upscale. Counted as a use like the others
 * (the gateway counted it at start); labelled so the member knows no AI was used.
 */
export async function runDeterministic(ctx: EngineContext) {
  const at = Date.now();
  try {
    const first = ctx.inputIds[0];
    if (!first) throw new EngineFailure('INPUT_UNAVAILABLE');
    const base = await loadBase(ctx.sql, ctx.storage, ctx.run.user_id, first);
    await ctx.progress({ stage: 'generating' });
    const notes: string[] = ['no_ai'];
    let bytes: Buffer;
    if (ctx.cap === 'image_upscale') {
      const asked = Number(ctx.params.factor ?? 2);
      const allowed = Math.max(
        1,
        Math.floor(MAX_LONG_EDGE / Math.max(base.rgb.width, base.rgb.height)),
      );
      const factor = Math.min(asked, allowed);
      if (factor < asked) notes.push(`factor_clamped:${factor}`);
      if (factor < 2) throw new EngineFailure('INPUT_REJECTED');
      bytes = await sharp(base.bytes)
        .rotate()
        .resize(base.rgb.width * factor, base.rgb.height * factor, { kernel: 'lanczos3' })
        .png()
        .toBuffer();
    } else {
      bytes = await sharp(base.bytes)
        .rotate()
        .normalise()
        .sharpen({ sigma: 0.8 })
        .modulate({ saturation: 1.05 })
        .png()
        .toBuffer();
    }
    const meta = await sharp(bytes).metadata();
    const concept: ImageConcept = {
      bytes,
      mime: 'image/png',
      width: meta.width ?? 0,
      height: meta.height ?? 0,
    };
    const stored = await storeAiOutput(
      { sql: ctx.sql, storage: ctx.storage },
      {
        runId: ctx.run.id,
        ownerUserId: ctx.run.user_id,
        variantIndex: 0,
        concept,
        sourceFileId: base.fileId,
        provider: 'fixed',
        model: 'sharp',
        aiMade: false,
      },
    );
    await ctx.sql`UPDATE ai_run_outputs SET checks = ${JSON.stringify({ notes })}::jsonb WHERE id = ${stored.outputId}`;
    await ctx.event('fixed_step', at, 'ok', { detail: { notes } });
    await linkToProject(
      ctx,
      'ai_output',
      stored.outputId,
      ctx.cap === 'image_upscale' ? 'Enlarged picture' : 'Adjusted picture',
      'sharp',
      false,
    );
    return await ctx.finish({
      status: 'done',
      output: { notes, labels: labelsFor(ctx.cap, ctx.params) },
      provider: 'fixed',
      model: 'sharp',
      region: 'local',
      imagesOut: 1,
      cost: 0,
    });
  } catch (err) {
    const code = err instanceof EngineFailure ? err.code : 'INTERNAL';
    await ctx.event('fixed_step', at, code);
    return await ctx.finish({ status: 'failed', error_code: code });
  }
}

/** The mask's bounding box as shares of the picture, for adapters that cannot take a mask. */
function describeRegion(mask: RawMask): string {
  let x0 = mask.width;
  let y0 = mask.height;
  let x1 = 0;
  let y1 = 0;
  for (let y = 0; y < mask.height; y++)
    for (let x = 0; x < mask.width; x++)
      if (mask.data[y * mask.width + x]! >= 128) {
        x0 = Math.min(x0, x);
        y0 = Math.min(y0, y);
        x1 = Math.max(x1, x);
        y1 = Math.max(y1, y);
      }
  const pct = (v: number, d: number) => Math.round((v / d) * 100);
  return `Change only the area from ${pct(x0, mask.width)}% to ${pct(x1, mask.width)}% across and ${pct(y0, mask.height)}% to ${pct(y1, mask.height)}% down; keep everything else exactly as it is.`;
}

/** The provider capabilities: room_edit, outpaint, enhance (ai) and text to image. */
export async function runProviderImage(ctx: ProviderContext) {
  const written: string[] = [];
  let used: AiProvider = ctx.route.primary;
  // AI3-07: text to image adds each call's estimate in paise (the adapter's price lines); the other
  // provider capabilities here still record 0 and rely on the gateway's reservation.
  let cost = 0;
  let tokensIn = 0;
  let stored = 0;
  const runNotes: string[] = [];
  const output = () => ({ notes: [...new Set(runNotes)], labels: labelsFor(ctx.cap, ctx.params) });
  const end = (f: EngineFinish) =>
    ctx.finish({
      provider: used.name,
      model: ctx.modelFor(used),
      region: ctx.route.region,
      tokensIn,
      imagesOut: stored,
      cost,
      output: output(),
      ...f,
    });
  try {
    const setting = await editSetting(ctx.sql);
    const ttl = Math.ceil(ctx.callTimeoutMs / 1000) + 120;
    const sign = async (key: string, mime: string) =>
      (await ctx.storage.signedRead(key, mime, ttl)).url;
    const put = async (name: string, bytes: Buffer) => {
      const key = `ai-port/${ctx.run.id}/${name}.png`;
      written.push(key);
      await ctx.storage.write(key, bytes, 'image/png');
      return key;
    };
    const negative = ctx.run.negative_prompt?.trim() || '';
    const fold = (instruction: string) => {
      if (!negative) return instruction;
      runNotes.push('negative_folded');
      return `${instruction} Do not show: ${negative}.`.slice(0, 4000);
    };
    const userInstruction =
      typeof ctx.params.instruction === 'string' ? ctx.params.instruction : '';

    if (ctx.cap === 'image_generate') {
      const n = Math.min(4, Math.max(1, Number(ctx.params.concepts ?? 1) || 1));
      // Scenario 2 W2.03: a board room picture carries its brief's provenance and may send up to
      // three board pictures whose rights allow Tatva AI use, re-checked here before the call.
      const board = ctx.params.kind === 'board_room_image';
      const refs = board
        ? await boardPictures(ctx, sign)
        : { inputs: [], hashes: [], hamming: 0, dropped: 0 };
      const extra = board
        ? {
            origin: 'board_room_image',
            document_id: ctx.params.document_id,
            brief_run_id: ctx.params.brief_run_id,
            brief_version: ctx.params.brief_version,
            element_ids: ctx.params.element_ids,
          }
        : {};
      if (board && refs.dropped > 0) runNotes.push('words_only');
      // AI3-07: a "Start from an idea" run already carries its own category prompt (compiled by the
      // API), so the generic `image_generate` template is not put in front of it. AI3-11: nor in
      // front of a planned-room concept (`spatial_plan`, compiled with its layout words).
      const precompiled = (v: unknown) => v !== null && typeof v === 'object';
      const generateWords =
        precompiled(ctx.params.concept) || precompiled(ctx.params.spatial_plan)
          ? userInstruction
          : `${ctx.promptTemplate} ${userInstruction}`.trim();
      try {
        for (let i = 0; i < n; i++) {
          const [c] = await ctx.sql<
            { cancel_requested_at: unknown }[]
          >`SELECT cancel_requested_at FROM ai_runs WHERE id = ${ctx.run.id}`;
          if (c?.cancel_requested_at)
            return await end({ status: 'cancelled', error_code: 'CANCELLED' });
          await ctx.progress({ stage: 'concept', concept: i + 1, of: n });
          const { result, provider } = await ctx.attempt(`provider_concept_${i + 1}`, async (p) => {
            if (!p.generateImage || !p.features.ops.includes('generateImage'))
              throw new AiProviderError('refused', 'unsupported_operation');
            // A reference goes as a picture only when the adapter takes references and never
            // trains on inputs; otherwise the brief's words carry it (ARD 08 rule).
            const pictures =
              refs.inputs.length > 0 && p.features.max_refs > 0 && !p.features.trains_on_inputs
                ? refs.inputs.slice(0, Math.min(3, p.features.max_refs))
                : [];
            if (refs.inputs.length > pictures.length) runNotes.push('words_only');
            const req: ImageGenerateRequest = {
              capability: ctx.cap,
              model_id: ctx.modelFor(p),
              prompt_version: ctx.run.prompt_version,
              instruction: fold(generateWords),
              concepts: 1,
              ...(pictures.length ? { references: pictures } : {}),
              ...(typeof ctx.params.aspect === 'string' && ctx.params.aspect in ASPECTS
                ? { output: { aspect: ctx.params.aspect as never } }
                : {}),
              ...(ctx.test ? { test: ctx.test } : {}),
            };
            const made = await p.generateImage(req);
            cost += Math.max(0, p.estimate('generateImage', req).paise);
            return made;
          });
          used = provider;
          tokensIn += result.usage.tokens_in;
          runNotes.push(...result.notes);
          const concept = result.concepts[0];
          if (!concept) throw new EngineFailure('EMPTY_OUTPUT');
          const s = await storeAiOutput(
            { sql: ctx.sql, storage: ctx.storage },
            {
              runId: ctx.run.id,
              ownerUserId: ctx.run.user_id,
              variantIndex: i,
              concept,
              sourceFileId: null,
              provider: provider.name,
              model: result.model_id,
            },
          );
          stored += 1;
          if (refs.hashes.length > 0) {
            // ARD 08 copy check: an output too close to a reference is kept and flagged, never hidden.
            const copied = copiedReference(
              await perceptualHash(concept.bytes).catch(() => null),
              refs.hashes,
              refs.hamming,
            );
            await ctx.sql`UPDATE ai_run_outputs SET checks = coalesce(checks, '{}'::jsonb) || ${JSON.stringify({ copied_reference: copied })}::jsonb WHERE id = ${s.outputId}`;
            if (copied) {
              runNotes.push('copied_reference');
              await ctx.event(`check:${i + 1}`, Date.now(), 'copied_reference');
            }
          }
          await linkToProject(
            ctx,
            'ai_output',
            s.outputId,
            board ? 'Tatva AI concept' : userInstruction || 'New picture',
            result.model_id,
            true,
            extra,
          );
          if (stored < n)
            await ctx.sql`UPDATE ai_runs SET status = 'partial' WHERE id = ${ctx.run.id}`;
        }
      } catch (err) {
        // W2.03 AC-08: a provider failure after some pictures were stored keeps them; the run ends
        // failed and is charged for the pictures it produced only.
        if (stored > 0 && !(err instanceof EngineFailure) && ctx.mapError)
          return await end({ status: 'failed', error_code: ctx.mapError(err).code });
        throw err;
      }
      return await end({ status: 'done' });
    }

    // room_edit, image_outpaint, image_enhance (ai): one concept on a base picture.
    const first = ctx.inputIds[0];
    if (!first) throw new EngineFailure('INPUT_UNAVAILABLE');
    const base = await loadBase(ctx.sql, ctx.storage, ctx.run.user_id, first);
    let baseRgb = base.rgb;
    let mask: RawMask | null = null;
    let instruction = userInstruction;
    if (ctx.cap === 'room_edit' && ctx.params.scope !== 'whole') {
      if (!ctx.run.mask_file_id) throw new EngineFailure('INPUT_UNAVAILABLE');
      try {
        const fitted = await fitMask(
          await loadMask(ctx.sql, ctx.storage, ctx.run.user_id, ctx.run.mask_file_id),
          baseRgb.width,
          baseRgb.height,
        );
        runNotes.push(...fitted.notes);
        mask = fitted.mask;
      } catch (err) {
        if (err instanceof MaskError) throw new EngineFailure('INPUT_REJECTED');
        throw err;
      }
      if (maskProblem(mask)) throw new EngineFailure('INPUT_REJECTED');
    } else if (ctx.cap === 'image_outpaint') {
      const aspect = ASPECTS[String(ctx.params.target_aspect)];
      if (!aspect) throw new EngineFailure('INPUT_REJECTED');
      const padded = padForOutpaint(baseRgb, aspect);
      baseRgb = padded.padded;
      mask = padded.mask;
      if (maskProblem(mask)) throw new EngineFailure('INPUT_REJECTED');
      instruction = `${OUTPAINT_TEMPLATE} ${instruction}`.trim();
    } else if (ctx.cap === 'image_enhance') {
      instruction = ENHANCE_TEMPLATE;
    }

    // The picture the provider receives: the base master as stored, or the padded base (outpaint).
    const baseKey =
      ctx.cap === 'image_outpaint'
        ? await put(
            'base',
            await sharp(Buffer.from(baseRgb.data), {
              raw: { width: baseRgb.width, height: baseRgb.height, channels: 3 },
            })
              .png()
              .toBuffer(),
          )
        : await put('base', await sharp(base.bytes).rotate().png().toBuffer());
    const maskKey = mask ? await put('mask', await portMaskPng(baseRgb.data, mask)) : null;
    const ref = async (key: string): Promise<AiFileRef> => ({
      file_id: base.fileId,
      url: await sign(key, 'image/png'),
      mime: 'image/png',
      width: baseRgb.width,
      height: baseRgb.height,
      sha256: '0'.repeat(64),
    });

    await ctx.progress({ stage: 'concept', concept: 1, of: 1 });
    let callNotes: string[] = [];
    const { result, provider } = await ctx.attempt(
      'provider_concept_1',
      async (p) => {
        const notes: string[] = [];
        let text = fold(`${ctx.promptTemplate} ${instruction}`.trim());
        const sendMask = mask && p.features.mask !== 'none';
        if (mask && !sendMask) {
          notes.push('mask_described');
          text = `${text} ${describeRegion(mask)}`.slice(0, 4000);
        }
        const raw: ImageEditRequest = {
          capability: ctx.cap,
          model_id: ctx.modelFor(p),
          prompt_version: ctx.run.prompt_version,
          instruction: text,
          images: [{ ...(await ref(baseKey)), role: 'base' }],
          concepts: 1,
          ...(sendMask && maskKey ? { mask: await ref(maskKey) } : {}),
          ...(ctx.test ? { test: ctx.test } : {}),
        };
        const fitted = fitImageRequest(raw, p.features);
        const out: ImageResult = await p.editImage(fitted.req);
        callNotes = [...notes, ...fitted.notes, ...out.notes];
        return out;
      },
      () => ({ notes: callNotes }),
    );
    used = provider;
    tokensIn += result.usage.tokens_in;
    runNotes.push(...callNotes);
    const concept = result.concepts[0];
    if (!concept) throw new EngineFailure('EMPTY_OUTPUT');
    await ctx.progress({ stage: 'storing', concept: 1, of: 1 });
    const storeAt = Date.now();
    let finalConcept: ImageConcept = concept;
    let checks: Record<string, unknown> = {};
    if (mask) {
      try {
        const c = await compositeOutput({
          base: baseRgb,
          output: concept.bytes,
          mask,
          featherPx: setting.feather_px,
          aspectTolerance: setting.aspect_tolerance,
        });
        runNotes.push(...c.notes);
        finalConcept = { bytes: c.png, mime: 'image/png', width: c.width, height: c.height };
        checks = {
          outside_changed_px: c.outside_changed_px,
          structure_overlap: c.structure_overlap,
          notes: c.notes,
        };
      } catch (err) {
        if (err instanceof CompositeError) {
          await ctx.event(
            'composite',
            storeAt,
            err.reason === 'aspect' ? 'CHECK_FAILED' : 'INTERNAL',
          );
          throw new EngineFailure(err.reason === 'aspect' ? 'CHECK_FAILED' : 'INTERNAL');
        }
        throw err;
      }
      await ctx.event('composite', storeAt, 'ok', { detail: checks });
    } else if (concept.width !== baseRgb.width || concept.height !== baseRgb.height) {
      // No mask: the result is brought to the base size so versions line up.
      const resized = await sharp(concept.bytes)
        .resize(baseRgb.width, baseRgb.height, { fit: 'fill', kernel: 'lanczos3' })
        .png()
        .toBuffer();
      runNotes.push(`output_resized:${baseRgb.width}x${baseRgb.height}`);
      finalConcept = {
        bytes: resized,
        mime: 'image/png',
        width: baseRgb.width,
        height: baseRgb.height,
      };
    }
    const s = await storeAiOutput(
      { sql: ctx.sql, storage: ctx.storage },
      {
        runId: ctx.run.id,
        ownerUserId: ctx.run.user_id,
        variantIndex: 0,
        concept: finalConcept,
        sourceFileId: base.fileId,
        provider: provider.name,
        model: result.model_id,
      },
    );
    stored = 1;
    await ctx.sql`UPDATE ai_run_outputs SET checks = ${JSON.stringify(checks)}::jsonb WHERE id = ${s.outputId}`;
    if (result.seed_used !== null)
      await ctx.sql`UPDATE ai_run_outputs SET seed_used = ${result.seed_used} WHERE id = ${s.outputId}`;

    if (
      ctx.cap === 'room_edit' &&
      typeof ctx.params.edit_id === 'string' &&
      typeof ctx.params.base_version_id === 'string'
    ) {
      // A new `ai_edit` version beside the base; the original's bytes are never touched.
      const [v] = await ctx.sql<{ id: string }[]>`
        INSERT INTO redesign_versions (project_id, user_id, number, kind, file_id, original_file_id, made_with_ai, run_id, source_version_id)
        SELECT b.project_id, ${ctx.run.user_id},
               (SELECT coalesce(max(number), 0) + 1 FROM redesign_versions WHERE project_id = b.project_id),
               'ai_edit', ${s.fileId}, b.original_file_id, true, ${ctx.run.id}, b.id
          FROM redesign_versions b WHERE b.id = ${ctx.params.base_version_id}
        RETURNING id`;
      if (v) {
        await ctx.sql`UPDATE workspace_edits SET status = 'done', result_version_id = ${v.id}, failure_code = NULL WHERE id = ${ctx.params.edit_id}`;
        await linkToProject(ctx, 'redesign_version', v.id, 'Edited version', result.model_id, true);
      }
    } else {
      await linkToProject(
        ctx,
        'ai_output',
        s.outputId,
        ctx.cap === 'image_outpaint' ? 'Extended picture' : 'Improved picture',
        result.model_id,
        true,
      );
    }
    await ctx.event('store_concept_1', storeAt, 'ok');
    return await end({ status: 'done' });
  } catch (err) {
    if (err instanceof EngineFailure) return await end({ status: 'failed', error_code: err.code });
    throw err;
  } finally {
    for (const key of written) await ctx.storage.remove(key).catch(() => undefined);
  }
}

/**
 * Scenario 2 W2.03: the board pictures a room picture run may send (`params.board_pictures`, three at
 * most). Each is checked again against `asset_rights_v` (Tatva AI use allowed and in force) and must
 * be clean; one that no longer qualifies goes as words only (counted, with an event), never sent.
 * Their perceptual hashes feed the copy check.
 */
async function boardPictures(
  ctx: ProviderContext,
  sign: (key: string, mime: string) => Promise<string>,
): Promise<{ inputs: AiImageInput[]; hashes: bigint[]; hamming: number; dropped: number }> {
  const asked = Array.isArray(ctx.params.board_pictures)
    ? (ctx.params.board_pictures as unknown[]).filter((x): x is string => typeof x === 'string')
    : [];
  const ids = [...new Set(asked)].slice(0, 3);
  const setting = await readSetting(ctx.sql, 'ai.workspace', AiWorkspaceSettings).catch(
    () => undefined,
  );
  const hamming = setting?.reference_copy_hamming ?? DEFAULT_REFERENCE_COPY_HAMMING;
  // Board pictures the API already sent as words (a member's own upload while D-RW-01 is not
  // recorded, or rights that do not allow Tatva AI use): recorded with the same event.
  const wordsFirst = Array.isArray(ctx.params.words_only_ids)
    ? ctx.params.words_only_ids.length
    : 0;
  if (ids.length === 0) {
    if (wordsFirst > 0)
      await ctx.event('references', Date.now(), 'words_only', {
        detail: { words_only: wordsFirst },
      });
    return { inputs: [], hashes: [], hamming, dropped: wordsFirst };
  }
  const rows = await ctx.sql<
    {
      id: string;
      mime: string;
      width: number | null;
      height: number | null;
      sha256: string | null;
      storage_key: string;
      variants: unknown;
    }[]
  >`
    SELECT f.id, f.mime, f.width, f.height, f.sha256, f.storage_key, f.variants
      FROM files f
     WHERE f.id = ANY (${pgArray(ids)}::uuid[]) AND f.deleted_at IS NULL AND f.scan_status = 'clean'
       AND EXISTS (SELECT 1 FROM asset_rights_v r WHERE r.file_id = f.id AND r.ai_use AND r.current)`;
  const inputs: AiImageInput[] = [];
  const hashes: bigint[] = [];
  for (const id of ids) {
    const f = rows.find((r) => r.id === id);
    if (!f || !f.sha256 || !f.width || !f.height) continue;
    const key = jsonValue<Record<string, string> | null>(f.variants)?.display ?? f.storage_key;
    try {
      const bytes = await ctx.storage.read(key, 30 * 1024 * 1024);
      hashes.push(await perceptualHash(bytes));
      inputs.push({
        file_id: f.id,
        url: await sign(key, f.mime),
        mime: f.mime as AiImageInput['mime'],
        width: f.width,
        height: f.height,
        sha256: f.sha256,
        role: 'reference_style',
      });
    } catch {
      ctx.log.warn({ run_id: ctx.run.id }, 'board picture not read');
    }
  }
  const dropped = asked.length - inputs.length + wordsFirst;
  if (dropped > 0)
    await ctx.event('references', Date.now(), 'words_only', {
      detail: { words_only: dropped },
    });
  return { inputs, hashes, hamming, dropped };
}
