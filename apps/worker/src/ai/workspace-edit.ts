import { randomUUID, createHash } from 'node:crypto';
import {
  MaskSelection,
  type AiFileRef,
  type AiProvider,
  type EditChecks,
  type EditKind,
  type EditScope,
  type ImageEditRequest,
  type ImageRole,
  type MaskBounds,
  type SegmentRequest,
  type SegmentResult,
} from '@tatva/contracts';
import { cleanKeepList, compileEdit, editFragmentsFrom, editVersionFrom } from '@tatva/ai';
import sharp from 'sharp';
import { storeAiOutput } from '../media/ai-output';
import { CompositeError, aspectMatches, compositeEdit } from '../media/composite';
import {
  MaskError,
  bitsBounds,
  canonicalFromPng,
  hitGridOf,
  maskBits,
  rasterSelection,
  toPortMask,
  type CanonicalMask,
} from '../media/mask-raster';
import { FitRefusal, fitImageRequest } from './fit-request';
import { resolveMemberReferences, type ReferenceRunContext } from './reference-analysis';
import { moderateStored, RunFailure, toResolved } from './run';
import { jsonValue } from './settings';

/**
 * ARD 09 (prompt 09 E.AI): the `room_edit` and `room_segment` paths of J-30.
 *
 * `room_edit` stages (one `ai_run_events` row each, and `progress.stage`): `preparing_mask` (the
 * canonical mask from vectors, an upload or segments; a vector mask is stored as an `ai_mask` file
 * and linked to the edit), `calling_provider` (per adapter: `exact` or `guidance` get the port mask
 * at the master's size, `none` gets the region in words and never a mask), `compositing` (J-44,
 * `media/composite.ts`), `checking` (`checks.outside_mask`), `saving` (lossless master and tagged
 * display, an `ai_edit` version whose parent is the base, the current pointer moved only if it
 * still points at the base). Any failure ends the run with its code, the edit `failed` with that
 * code, the use returned (nothing stored), no version and the base untouched.
 */

export type EditRunContext = Omit<ReferenceRunContext, 'prompt' | 'schema'> & {
  prompt: { system: string; template: string; schema: unknown } | null;
  allowTestHooks: boolean;
};

const MAX_READ = 40 * 1024 * 1024;

interface BaseImage {
  versionId: string;
  projectId: string;
  fileId: string;
  originalFileId: string;
  key: string;
  mime: AiFileRef['mime'];
  width: number;
  height: number;
  sha256: string;
  displayWidth: number;
  displayHeight: number;
  displayKey: string;
}

/**
 * The base of an edit (prompt 09 H.7): an AI version's untagged master, or for a photo version the
 * stored original variant. Never the display (JPEG, and for AI versions it carries the mark).
 */
export async function loadBase(
  sql: EditRunContext['deps']['sql'],
  userId: string,
  versionId: string,
): Promise<BaseImage | null> {
  const [v] = await sql<
    {
      id: string;
      project_id: string;
      file_id: string;
      original_file_id: string;
      mime: string;
      width: number;
      height: number;
      sha256: string | null;
      storage_key: string;
      variants: unknown;
      variants_meta: unknown;
      master_key: string | null;
      master_mime: string | null;
      master_width: number | null;
      master_height: number | null;
      master_sha256: string | null;
    }[]
  >`
    SELECT v.id, v.project_id, v.file_id, v.original_file_id, f.mime, f.width, f.height, f.sha256,
           f.storage_key, f.variants, f.variants_meta,
           m.storage_key AS master_key, m.mime AS master_mime, m.width AS master_width,
           m.height AS master_height, m.sha256 AS master_sha256
      FROM redesign_versions v
      JOIN design_projects p ON p.id = v.project_id AND p.owner_user_id = ${userId} AND p.deleted_at IS NULL
      JOIN files f ON f.id = v.file_id AND f.deleted_at IS NULL AND f.scan_status = 'clean'
      LEFT JOIN LATERAL (
        SELECT mf.storage_key, mf.mime, mf.width, mf.height, mf.sha256
          FROM ai_run_outputs o JOIN files mf ON mf.id = o.master_file_id
         WHERE o.file_id = f.id AND mf.deleted_at IS NULL AND mf.purpose = 'ai_master'
         ORDER BY o.created_at DESC LIMIT 1) m ON true
     WHERE v.id = ${versionId}`;
  if (!v || !v.sha256) return null;
  const variants = jsonValue<Record<string, string>>(v.variants) ?? {};
  const meta = jsonValue<Record<string, { w?: number; h?: number }>>(v.variants_meta) ?? {};
  const display = meta.display;
  const displayWidth = Number(display?.w ?? v.width);
  const displayHeight = Number(display?.h ?? v.height);
  const displayKey = variants.display ?? v.storage_key;
  if (v.master_key) {
    return {
      versionId: v.id,
      projectId: v.project_id,
      fileId: v.file_id,
      originalFileId: v.original_file_id,
      key: v.master_key,
      mime: (v.master_mime ?? 'image/png') as AiFileRef['mime'],
      width: Number(v.master_width ?? v.width),
      height: Number(v.master_height ?? v.height),
      sha256: v.master_sha256 ?? v.sha256,
      displayWidth,
      displayHeight,
      displayKey,
    };
  }
  const orig = meta.original;
  return {
    versionId: v.id,
    projectId: v.project_id,
    fileId: v.file_id,
    originalFileId: v.original_file_id,
    key: variants.original ?? v.storage_key,
    mime: (variants.original ? 'image/jpeg' : v.mime) as AiFileRef['mime'],
    width: Number(orig?.w ?? v.width),
    height: Number(orig?.h ?? v.height),
    sha256: v.sha256,
    displayWidth,
    displayHeight,
    displayKey,
  };
}

/** Writes one private canonical `ai_mask` file owned by the member. */
async function storeMask(
  ctx: { deps: EditRunContext['deps']; userId: string },
  mask: Buffer,
  width: number,
  height: number,
  sourceFileId: string,
): Promise<string> {
  const id = randomUUID();
  const key = `files/${id}/original.png`;
  await ctx.deps.storage.write(key, mask, 'image/png');
  const sha = createHash('sha256').update(mask).digest('hex');
  try {
    await ctx.deps.sql`
      INSERT INTO files (id, owner_user_id, purpose, visibility, storage_key, mime, sniffed_mime, size_bytes,
                         width, height, sha256, variants, variants_meta, scan_status, moderation_status,
                         exif_stripped, upload_completed_at, source_kind, source_file_id, derivation)
      VALUES (${id}, ${ctx.userId}, 'ai_mask', 'private', ${key}, 'image/png', 'image/png', ${mask.length},
              ${width}, ${height}, ${sha}, ${JSON.stringify({ original: key })}::jsonb,
              ${JSON.stringify({ original: { w: width, h: height, bytes: mask.length } })}::jsonb,
              'clean', 'pending', true, now(), 'ai_output', ${sourceFileId}, 'ai_output')`;
  } catch (err) {
    await ctx.deps.storage.remove(key).catch(() => undefined);
    throw err;
  }
  return id;
}

interface SegmentOutput {
  label: string;
  file_id: string;
  score: number;
  bounds: MaskBounds;
}

/** The stored segments of a done `room_segment` run of this member. */
async function segmentsOf(
  sql: EditRunContext['deps']['sql'],
  userId: string,
  runId: string,
): Promise<SegmentOutput[]> {
  const [r] = await sql<{ output: unknown }[]>`
    SELECT output FROM ai_runs
     WHERE id = ${runId} AND user_id = ${userId} AND capability = 'room_segment' AND status = 'done'
       AND deleted_at IS NULL`;
  const out = jsonValue<{ segments?: SegmentOutput[] }>(r?.output);
  return Array.isArray(out?.segments) ? out.segments : [];
}

/** Reads a stored file's bytes by id (owner checked). */
async function readOwnFile(
  ctx: { deps: EditRunContext['deps']; userId: string },
  fileId: string,
  purpose: string,
): Promise<Buffer | null> {
  const [f] = await ctx.deps.sql<{ storage_key: string; variants: unknown }[]>`
    SELECT storage_key, variants FROM files
     WHERE id = ${fileId} AND owner_user_id = ${ctx.userId} AND purpose = ${purpose}::file_purpose
       AND deleted_at IS NULL AND scan_status = 'clean'`;
  if (!f) return null;
  const v = jsonValue<Record<string, string>>(f.variants) ?? {};
  return ctx.deps.storage.read(v.original ?? f.storage_key, MAX_READ);
}

export async function runRoomEdit(ctx: EditRunContext) {
  const { deps, runId, userId, params } = ctx;
  const { sql } = deps;
  const editId = typeof params.edit_id === 'string' ? params.edit_id : '';
  const kind = params.kind as EditKind;
  const scope: EditScope = params.scope === 'whole' ? 'whole' : 'local';
  const instruction = typeof params.instruction === 'string' ? params.instruction : '';
  const label = typeof params.label === 'string' ? params.label : null;
  const featherPx = Math.max(0, Number(params.feather_px ?? 8) || 0);
  const tempKeys: string[] = [];
  const storedKeys: string[] = [];
  let used: AiProvider = ctx.route.primary;
  let tokensIn = 0;
  let cost = 0;
  let maskMode: 'exact' | 'guidance' | 'none' = ctx.route.primary.features.mask;

  const failEdit = async (code: string) => {
    await sql`
      UPDATE workspace_edits SET status = 'failed', failure_code = ${code}
       WHERE id = ${editId} AND status IN ('queued', 'running')`;
  };
  const end = async (
    status: 'failed' | 'blocked_policy' | 'cancelled',
    code: RunFailure['code'],
  ) => {
    await failEdit(code);
    for (const k of storedKeys) await deps.storage.remove(k).catch(() => undefined);
    return ctx.finish({
      status,
      error_code: code,
      output: { edit_id: editId },
      provider: used.name,
      model: ctx.modelFor(used),
      region: ctx.route.region,
      tokensIn,
      cost,
    });
  };

  try {
    const [edit] = await sql<
      { id: string; base_version_id: string; mask_file_id: string | null }[]
    >`
      UPDATE workspace_edits SET status = 'running'
       WHERE id = ${editId} AND user_id = ${userId} AND status IN ('queued', 'running')
       RETURNING id, base_version_id, mask_file_id`;
    if (!edit) return await end('failed', 'INPUT_UNAVAILABLE');

    // ---- preparing_mask ------------------------------------------------------------------------
    await ctx.progress({ stage: 'preparing_mask' });
    let at = Date.now();
    const base = await loadBase(sql, userId, edit.base_version_id);
    if (!base) {
      await ctx.event('preparing_mask', at, 'INPUT_UNAVAILABLE');
      return await end('failed', 'INPUT_UNAVAILABLE');
    }
    let baseBytes: Buffer;
    try {
      baseBytes = await deps.storage.read(base.key, MAX_READ);
    } catch {
      await ctx.event('preparing_mask', at, 'INPUT_UNAVAILABLE');
      return await end('failed', 'INPUT_UNAVAILABLE');
    }
    let mask: CanonicalMask | null = null;
    let maskFileId = edit.mask_file_id;
    let bounds: MaskBounds | null = null;
    if (scope === 'local') {
      try {
        if (maskFileId) {
          const bytes = await readOwnFile(ctx, maskFileId, 'ai_mask');
          if (!bytes) throw new MaskError('mask_size_mismatch');
          mask = await canonicalFromPng(bytes, base.displayWidth, base.displayHeight);
        } else {
          const selection = MaskSelection.parse(params.selection);
          const segParts = (selection.kind === 'composite' ? selection.parts : [selection]).filter(
            (p) => p.kind === 'segment',
          );
          const hrefs = new Map<string, string>();
          for (const p of segParts) {
            const segs = await segmentsOf(sql, userId, p.segment_run_id);
            const s =
              segs.find((x) => x.label === p.label) ?? (p.label === null ? segs[0] : undefined);
            const bytes = s ? await readOwnFile(ctx, s.file_id, 'ai_mask') : null;
            if (!bytes) throw new MaskError('mask_empty');
            const sized = await sharp(bytes)
              .resize(base.displayWidth, base.displayHeight, { fit: 'fill', kernel: 'nearest' })
              .png()
              .toBuffer();
            hrefs.set(
              `${p.segment_run_id}:${p.label}`,
              `data:image/png;base64,${sized.toString('base64')}`,
            );
          }
          mask = await rasterSelection(selection, base.displayWidth, base.displayHeight, {
            href: (p) => hrefs.get(`${p.segment_run_id}:${p.label}`) ?? null,
          });
          maskFileId = await storeMask(ctx, mask.png, mask.width, mask.height, base.fileId);
          await sql`UPDATE workspace_edits SET mask_file_id = ${maskFileId} WHERE id = ${editId}`;
        }
      } catch (err) {
        await ctx.event('preparing_mask', at, 'CHECK_FAILED', {
          detail: { reason: err instanceof MaskError ? err.rule : 'mask_invalid' },
        });
        return await end('failed', 'CHECK_FAILED');
      }
      if (mask.coverage === 0) {
        await ctx.event('preparing_mask', at, 'CHECK_FAILED', { detail: { reason: 'mask_empty' } });
        return await end('failed', 'CHECK_FAILED');
      }
      bounds = bitsBounds(
        await maskBits(mask.png, mask.width, mask.height),
        mask.width,
        mask.height,
      );
    }
    await ctx.event('preparing_mask', at, 'ok', {
      detail: { scope, mask_file_id: maskFileId, coverage: mask?.coverage ?? null },
    });

    // The port mask at the master's size (white = edit becomes alpha 0), kept for this run only.
    let portKey: string | null = null;
    if (mask) {
      portKey = `ai-runs/${runId}/port-mask.png`;
      await deps.storage.write(
        portKey,
        await toPortMask(mask.png, base.width, base.height),
        'image/png',
      );
      tempKeys.push(portKey);
    }

    // An inspiration picture (one, ARD 08 path): the member's own, live and read.
    const refFileId =
      typeof params.reference_file_id === 'string' ? params.reference_file_id : null;
    const refRole = typeof params.reference_role === 'string' ? params.reference_role : null;
    let reference: ReturnType<typeof toResolved> | null = null;
    if (refFileId) {
      const rows = await resolveMemberReferences(sql, userId, [refFileId]);
      if (!rows || !rows[0]) return await end('failed', 'INPUT_UNAVAILABLE');
      reference = toResolved(rows[0]);
    }

    // ---- calling_provider ----------------------------------------------------------------------
    const [c] = await sql<{ cancel_requested_at: unknown }[]>`
      SELECT cancel_requested_at FROM ai_runs WHERE id = ${runId}`;
    if (c?.cancel_requested_at) {
      await sql`UPDATE workspace_edits SET status = 'cancelled' WHERE id = ${editId}`;
      for (const k of tempKeys) await deps.storage.remove(k).catch(() => undefined);
      return await ctx.finish({
        status: 'cancelled',
        error_code: 'CANCELLED',
        output: { edit_id: editId },
      });
    }
    await ctx.progress({ stage: 'calling_provider' });
    const fragments = editFragmentsFrom(ctx.prompt?.schema);
    // LIVE-02: e2 (sacred object and camera rules) only when the active row says so.
    const editVersion = editVersionFrom(ctx.prompt?.schema);
    let compiledHash = '';
    let injection = false;
    let callDetail: Record<string, unknown> | undefined;
    const seed =
      typeof params.seed === 'number' && Number.isInteger(params.seed) ? params.seed : undefined;
    const sign = async (key: string, mime: AiFileRef['mime']) => {
      try {
        return (await deps.storage.signedRead(key, mime)).url;
      } catch {
        throw new RunFailure('INPUT_UNAVAILABLE');
      }
    };
    const { result, provider } = await ctx.attempt(
      'calling_provider',
      async (p) => {
        const mode = p.features.mask;
        const compiled = compileEdit(
          {
            kind,
            scope,
            instruction,
            maskMode: mode,
            label,
            bounds,
            referenceRole: reference ? refRole : null,
            version: editVersion,
            // RR-5: the chat keep list (e3 states it; e1 and e2 ignore it).
            keepList: cleanKeepList(Array.isArray(params.keep_list) ? params.keep_list : []),
          },
          fragments,
        );
        compiledHash = compiled.instruction_hash;
        injection = compiled.injection_suspected;
        const images: ImageEditRequest['images'] = [
          {
            file_id: base.fileId,
            url: await sign(base.key, base.mime),
            mime: base.mime,
            width: base.width,
            height: base.height,
            sha256: base.sha256,
            role: 'base',
          },
        ];
        if (reference) {
          images.push({
            file_id: reference.file_id,
            url: await sign(reference.key, reference.mime),
            mime: reference.mime,
            width: reference.width,
            height: reference.height,
            sha256: reference.sha256,
            role: `reference_${refRole ?? 'style'}` as ImageRole,
          });
        }
        // Never a mask to an adapter whose features say `none` (prompt 09 E.AI.3).
        const sendMask = mask !== null && portKey !== null && mode !== 'none';
        const raw: ImageEditRequest = {
          capability: 'room_edit',
          model_id: ctx.modelFor(p),
          prompt_version: ctx.promptVersion,
          instruction: compiled.instruction,
          images,
          concepts: 1,
          ...(sendMask
            ? {
                mask: {
                  file_id: maskFileId!,
                  url: await sign(portKey!, 'image/png'),
                  mime: 'image/png' as const,
                  width: base.width,
                  height: base.height,
                  sha256: createHash('sha256').update(portKey!).digest('hex'),
                },
              }
            : {}),
          output: { aspect: 'auto', format: 'png' },
          ...(seed !== undefined ? { seed } : {}),
          ...(ctx.test ? { test: ctx.test } : {}),
        };
        const fitted = fitImageRequest(raw, p.features);
        callDetail = {
          model: fitted.req.model_id,
          mask_sent: fitted.req.mask !== undefined,
          adapter_mask_mode: mode,
          notes: fitted.notes,
        };
        const out = await p.editImage(fitted.req);
        maskMode = mode;
        callDetail = { ...callDetail, seed_used: out.seed_used };
        return {
          ...out,
          notes: [...fitted.notes, ...out.notes],
          sentMask: fitted.req.mask !== undefined,
        };
      },
      () => callDetail,
    );
    used = provider;
    tokensIn += result.usage.tokens_in;
    cost += provider.estimate('editImage', {
      capability: 'room_edit',
      model_id: ctx.modelFor(provider),
      prompt_version: ctx.promptVersion,
      instruction: '',
      images: [
        {
          file_id: base.fileId,
          url: '',
          mime: base.mime,
          width: base.width,
          height: base.height,
          sha256: base.sha256,
          role: 'base',
        },
      ],
      concepts: 1,
    }).paise;
    const concept = result.concepts[0];
    if (!concept) return await end('failed', 'EMPTY_OUTPUT');

    // ---- compositing ---------------------------------------------------------------------------
    await ctx.progress({ stage: 'compositing' });
    at = Date.now();
    let finalPng: Buffer;
    let width: number;
    let height: number;
    let outsideMask: EditChecks['outside_mask'] = null;
    try {
      if (mask) {
        const r = await compositeEdit({
          base: baseBytes,
          output: Buffer.from(concept.bytes),
          mask: mask.png,
          featherPx,
          displayWidth: base.displayWidth,
          adapterMaskMode: maskMode,
        });
        finalPng = r.png;
        width = r.width;
        height = r.height;
        outsideMask = r.checks;
      } else {
        // A whole edit is stored as the provider made it (labelled whole), aspect still checked.
        const m = await sharp(Buffer.from(concept.bytes)).metadata();
        if (!m.width || !m.height || !aspectMatches(base.width, base.height, m.width, m.height)) {
          throw new CompositeError('aspect_mismatch');
        }
        finalPng = await sharp(Buffer.from(concept.bytes)).png().toBuffer();
        width = m.width;
        height = m.height;
      }
    } catch (err) {
      const reason = err instanceof CompositeError ? err.reason : 'composite_failed';
      await ctx.event('compositing', at, 'CHECK_FAILED', { detail: { reason } });
      return await end('failed', 'CHECK_FAILED');
    }
    await ctx.event('compositing', at, 'ok', { detail: { scope, adapter_mask_mode: maskMode } });

    // ---- checking ------------------------------------------------------------------------------
    await ctx.progress({ stage: 'checking' });
    at = Date.now();
    if (outsideMask && outsideMask.final_changed_pixels !== 0) {
      await ctx.event('checking', at, 'CHECK_FAILED', { detail: { outside_mask: outsideMask } });
      return await end('failed', 'CHECK_FAILED');
    }
    await ctx.event('checking', at, 'ok', { detail: { outside_mask: outsideMask } });

    // ---- saving --------------------------------------------------------------------------------
    await ctx.progress({ stage: 'saving' });
    at = Date.now();
    const stored = await storeAiOutput(deps, {
      runId,
      ownerUserId: userId,
      variantIndex: 0,
      concept: { bytes: finalPng, mime: 'image/png', width, height },
      sourceFileId: base.fileId,
      provider: provider.name,
      model: result.model_id,
      losslessOnly: true,
    });
    await moderateStored(deps, runId, stored, 'moderating', ctx.event);
    const saved = await sql.begin(async (tx) => {
      await tx`SELECT 1 FROM design_projects WHERE id = ${base.projectId} FOR UPDATE`;
      const [row] = await tx<{ id: string }[]>`
        INSERT INTO redesign_versions
          (project_id, user_id, number, kind, file_id, original_file_id, made_with_ai, run_id,
           source_version_id, edit_id)
        SELECT ${base.projectId}, ${userId}, COALESCE(max(number), 0) + 1, 'ai_edit', ${stored.fileId},
               ${base.originalFileId}, true, ${runId}, ${base.versionId}, ${editId}
          FROM redesign_versions WHERE project_id = ${base.projectId}
        RETURNING id`;
      const versionId = row!.id;
      const moved = await tx<{ id: string }[]>`
        UPDATE design_projects SET current_redesign_version_id = ${versionId}, updated_at = now()
         WHERE id = ${base.projectId} AND current_redesign_version_id IS NOT DISTINCT FROM ${base.versionId}
        RETURNING id`;
      const currentMoved = moved.length === 0;
      const checks: EditChecks = { scope, outside_mask: outsideMask, current_moved: currentMoved };
      await tx`
        UPDATE ai_run_outputs SET checks = ${JSON.stringify(checks)}::jsonb, kept = true, kept_at = now(),
               seed_used = ${result.seed_used}
         WHERE id = ${stored.outputId}`;
      await tx`
        UPDATE workspace_edits SET status = 'done', result_version_id = ${versionId}, failure_code = NULL
         WHERE id = ${editId}`;
      return { versionId, checks };
    });
    await ctx.event('saving', at, 'ok', {
      detail: { version_id: saved.versionId, current_moved: saved.checks.current_moved },
    });
    for (const k of tempKeys) await deps.storage.remove(k).catch(() => undefined);
    return await ctx.finish({
      status: 'done',
      output: {
        edit_id: editId,
        version_id: saved.versionId,
        checks: saved.checks,
        notes: [...new Set(result.notes)],
        seed_used: result.seed_used,
        provenance: {
          provider: provider.name,
          model_id: result.model_id,
          adapter_mask_mode: maskMode,
          instruction_hash: compiledHash,
          prompt_version: ctx.promptVersion,
          compiler_version: editVersion,
          base_version_id: base.versionId,
          edit_id: editId,
          mask_file_id: maskFileId,
          injection_suspected: injection,
        },
      },
      provider: provider.name,
      model: result.model_id,
      region: result.region,
      tokensIn,
      cost,
      imagesOut: 1,
    } as Parameters<EditRunContext['finish']>[0]);
  } catch (err) {
    for (const k of tempKeys) await deps.storage.remove(k).catch(() => undefined);
    const f = ctx.mapError(err);
    if (err instanceof FitRefusal) {
      // Recorded in the event detail by the ladder; the code says why.
    }
    await failEdit(f.code);
    return ctx.finish({
      status: f.status,
      error_code: f.code,
      output: { edit_id: editId },
      provider: used.name,
      model: ctx.modelFor(used),
      region: ctx.route.region,
      tokensIn,
      cost,
    });
  }
}

/**
 * `room_segment` (prompt 09 E.AI.8): masks for labels on the version's display; each is stored as
 * an `ai_mask` file at display size with its bounds and a 96-column hit grid.
 */
export async function runRoomSegment(ctx: EditRunContext) {
  const { deps, userId, params } = ctx;
  const versionId = typeof params.version_id === 'string' ? params.version_id : '';
  const labels = Array.isArray(params.labels)
    ? (params.labels as unknown[]).filter((l): l is string => typeof l === 'string').slice(0, 32)
    : [];
  const base = await loadBase(deps.sql, userId, versionId);
  if (!base || labels.length === 0) {
    return ctx.finish({ status: 'failed', error_code: 'INPUT_UNAVAILABLE' });
  }
  await ctx.progress({ stage: 'generating' });
  const segments: (SegmentOutput & { hit_grid: unknown })[] = [];
  let used: AiProvider = ctx.route.primary;
  try {
    // At most eight labels per call (the port's limit).
    for (let i = 0; i < labels.length; i += 8) {
      const chunk = labels.slice(i, i + 8);
      const { result, provider } = await ctx.attempt<SegmentResult>(
        `segment_${i / 8 + 1}`,
        async (p) => {
          if (!p.segment) throw new RunFailure('NO_ADAPTER');
          const { url } = await deps.storage.signedRead(base.displayKey, 'image/jpeg');
          const req: SegmentRequest = {
            capability: 'room_segment',
            model_id: ctx.modelFor(p),
            image: {
              file_id: base.fileId,
              url,
              mime: 'image/jpeg',
              width: base.displayWidth,
              height: base.displayHeight,
              sha256: base.sha256,
            },
            labels: chunk,
            points: [],
            boxes: [],
            max_masks: chunk.length,
            ...(ctx.test ? { test: ctx.test } : {}),
          };
          return p.segment(req);
        },
      );
      used = provider;
      for (const m of result.masks) {
        const sized = await sharp(Buffer.from(m.bytes))
          .resize(base.displayWidth, base.displayHeight, { fit: 'fill', kernel: 'nearest' })
          .png()
          .toBuffer();
        const canonical = await canonicalFromPng(sized, base.displayWidth, base.displayHeight);
        if (canonical.coverage === 0) continue;
        const bits = await maskBits(canonical.png, canonical.width, canonical.height);
        const bounds = bitsBounds(bits, canonical.width, canonical.height)!;
        const fileId = await storeMask(
          ctx,
          canonical.png,
          canonical.width,
          canonical.height,
          base.fileId,
        );
        segments.push({
          label: (m.label ?? chunk[segments.length % chunk.length] ?? 'object').slice(0, 60),
          file_id: fileId,
          score: Math.max(0, Math.min(1, m.score)),
          bounds,
          hit_grid: await hitGridOf(canonical.png, canonical.width, canonical.height),
        });
      }
    }
  } catch (err) {
    const f = ctx.mapError(err);
    return ctx.finish({ status: f.status, error_code: f.code, provider: used.name });
  }
  return ctx.finish({
    status: 'done',
    output: { version_id: versionId, labels, segments },
    provider: used.name,
    model: ctx.modelFor(used),
    region: ctx.route.region,
  });
}
