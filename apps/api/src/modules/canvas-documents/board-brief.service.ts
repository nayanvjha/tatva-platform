import { Inject, Injectable, Logger } from '@nestjs/common';
import {
  INJECTION_RE,
  stripPii,
  validateOutput,
  type AiRegistry,
  type JsonSchema,
} from '@tatva/ai';
import {
  AiProviderError,
  BOARD_BRIEF_MAX_IMAGES,
  BOARD_BRIEF_PROMPT_VERSION,
  BoardBriefField,
  BoardBriefModelOutput,
  BoardRequirement,
  cutSizes,
  sanitiseBoardBrief,
  type AiFileRef,
  type AiRunErrorCode,
  type BoardBrief,
  type BoardBriefList,
  type BoardBriefPatch,
  type BoardBriefStarted,
  type BoardBriefState,
  type InterpretBoard,
  type StructuredRequest,
} from '@tatva/contracts';
import type { DbHandle } from '@tatva/db';
import type { Storage } from '@tatva/storage';
import type { Sql } from 'postgres';
import { z } from 'zod';
import type { UserActor } from '../../common/access/current-user.decorator';
import { ApiError } from '../../common/errors/api-error';
import { DB, STORAGE } from '../../infra/infra.module';
import { CapabilityOutputInvalid, CapabilityRun, estimateCall } from '../ai/call-capability';
import { AiGatewayService } from '../ai/gateway.service';
import { AI_REGISTRY } from '../ai/registry.token';
import { pgArray } from '../ai/sql-values';
import { projectRoleCan } from '../projects/project-access';
import { FeatureFlagsService } from '../settings/feature-flags.service';
import { SETTING } from '../settings/keys';
import { SettingsService } from '../settings/settings.service';
import { CanvasDocumentsService } from './canvas-documents.service';
import { dominantHex } from './palette';

/** One model call never waits longer than this (ESTIMATE, as the other inline Tatva AI steps). */
export const BOARD_BRIEF_TIMEOUT_MS = 30_000;
/** Output cap (ESTIMATE): 30 short fields. */
export const BOARD_BRIEF_MAX_TOKENS = 2000;
/** Board items read per request (ESTIMATE); the rest are left out and counted. */
export const BOARD_BRIEF_MAX_ITEMS = 60;
/** Bytes read for one palette picture (the thumb variant; ESTIMATE). */
const PALETTE_MAX_BYTES = 4 * 1024 * 1024;

const json = <T>(v: unknown): T => (typeof v === 'string' ? (JSON.parse(v) as T) : (v as T));

/** What `ai_runs.output` holds for a board brief: every version, the last is current. */
const Stored = z
  .object({
    kind: z.literal('board_brief'),
    document_id: z.uuid(),
    project_id: z.uuid(),
    versions: z
      .array(
        z.object({
          state: z.enum(['draft', 'edited', 'approved']),
          fields: z.array(BoardBriefField),
        }),
      )
      .min(1)
      .max(50),
    words_only_ids: z.array(z.uuid()),
    used: z.boolean(),
  })
  .passthrough();
type Stored = z.infer<typeof Stored>;

interface BoardEl {
  id: string;
  type: string;
  parent_id: string | null;
  hidden: boolean;
  file_id: string | null;
  props: unknown;
}

interface FileRow {
  id: string;
  mime: string;
  width: number | null;
  height: number | null;
  sha256: string | null;
  storage_key: string;
  variants: Record<string, string> | null;
  scan_status: string;
  exif_stripped: boolean;
  purpose: string;
}

/**
 * Scenario 2 W2.02: Make a brief from a project canvas. Tatva AI reads the visible board items once
 * (pictures only where their rights allow, the rest as words) and proposes styles, colours, materials,
 * furniture and room wishes, each citing the items it came from. Code decides everything else: fields
 * citing an item not on the board are removed, sizes are cut, colours are measured from the cited
 * pictures, and styles are matched to Tatva's style list (an unmatched style is dropped). The run is a
 * `design_brief` run with prompt `board-1` and `params.kind = 'board_brief'` (D-S2-2201), kept off the
 * phone's run list. The person keeps, edits or removes each field, approves, then uses it: the kept
 * fields become Open requirement rows marked From your board. Tatva AI never marks one met.
 */
@Injectable()
export class BoardBriefService {
  private readonly log = new Logger('BoardBrief');

  constructor(
    @Inject(DB) private readonly handle: DbHandle,
    @Inject(STORAGE) private readonly storage: Storage,
    @Inject(AI_REGISTRY) private readonly registry: AiRegistry,
    private readonly settings: SettingsService,
    private readonly features: FeatureFlagsService,
    private readonly gateway: AiGatewayService,
    private readonly docs: CanvasDocumentsService,
  ) {}

  /** The document for an editor (403 for a viewer or commenter), in a project (409 otherwise). */
  private async editable(actor: UserActor, id: string) {
    await this.docs.assertOn();
    const { doc, role } = await this.docs.access(this.handle.db, actor.userId, id, 'view');
    if (!projectRoleCan(role, 'edit')) throw new ApiError('FORBIDDEN');
    if (!doc.project_id) throw new ApiError('CANVAS_NOT_IN_PROJECT');
    return { doc, projectId: doc.project_id };
  }

  async interpret(
    actor: UserActor,
    documentId: string,
    body: InterpretBoard,
    now = new Date(),
  ): Promise<BoardBriefStarted> {
    const me = actor.userId;
    const { projectId } = await this.editable(actor, documentId);
    if (!(await this.features.isOn('board_brief')))
      throw new ApiError('AI_DISABLED', { reason: 'capability_off' });
    const { route, consentVersion } = await this.gateway.preflight(actor, 'design_brief');

    // Visible board items only: not hidden, not deleted, and not inside a hidden frame or group.
    const els = await this.handle.sql<BoardEl[]>`
      SELECT e.id, e.type, e.parent_id, e.hidden, e.file_id, e.props
        FROM canvas_elements e
       WHERE e.document_id = ${documentId} AND e.deleted_at IS NULL
       ORDER BY e.z, e.id`;
    const hiddenIds = new Set(els.filter((e) => e.hidden).map((e) => e.id));
    const visible = els.filter((e) => !e.hidden && !(e.parent_id && hiddenIds.has(e.parent_id)));
    const includeNotes = body.include_notes !== false;
    const read = visible
      .filter((e) => includeNotes || (e.type !== 'sticky' && e.type !== 'text'))
      .map((e) => ({ el: e, words: wordsFor(e) }))
      .filter((x) => x.words !== null || x.el.type === 'image')
      .slice(0, BOARD_BRIEF_MAX_ITEMS);
    if (read.length === 0) throw new ApiError('VALIDATION_FAILED', { fields: { board: 'empty' } });

    // Pictures: sent as pictures only when their rights allow Tatva AI use (asset_rights_v), or, for
    // a member's own upload, when D-RW-01 is recorded (`ai.photos_abroad_allowed`). The rest go as words.
    const abroad =
      (await this.settings.getOptional(SETTING.aiPhotosAbroad.key, SETTING.aiPhotosAbroad.schema))
        ?.enabled === true;
    const pictureEls = read.filter(
      (x) => x.el.file_id && (x.el.type === 'image' || x.el.type === 'product'),
    );
    const fileIds = pictureEls.map((x) => x.el.file_id!);
    const rights = fileIds.length
      ? await this.handle.sql<{ file_id: string; ai_ok: boolean }[]>`
          SELECT file_id, bool_or(ai_use AND current) AS ai_ok
            FROM asset_rights_v WHERE file_id = ANY (${pgArray(fileIds)}::uuid[]) GROUP BY file_id`
      : [];
    const rightsByFile = new Map(rights.map((r) => [r.file_id, r.ai_ok]));
    const files = fileIds.length
      ? await this.handle.sql<FileRow[]>`
          SELECT id, mime, width, height, sha256, storage_key, variants, scan_status::text AS scan_status,
                 exif_stripped, purpose::text AS purpose
            FROM files WHERE id = ANY (${pgArray(fileIds)}::uuid[]) AND deleted_at IS NULL`
      : [];
    const fileById = new Map(
      files.map((f) => [f.id, { ...f, variants: json<Record<string, string> | null>(f.variants) }]),
    );
    const images: AiFileRef[] = [];
    const wordsOnly: string[] = [];
    const wordsOnlyRights: string[] = [];
    for (const x of pictureEls) {
      const f = fileById.get(x.el.file_id!);
      const known = rightsByFile.has(x.el.file_id!);
      const allowed = known ? rightsByFile.get(x.el.file_id!) === true : abroad;
      const usable =
        f && f.scan_status === 'clean' && f.exif_stripped && f.sha256 && f.variants?.display;
      if (!allowed) wordsOnlyRights.push(x.el.id);
      if (!allowed || !usable || images.length >= BOARD_BRIEF_MAX_IMAGES) {
        wordsOnly.push(x.el.id);
        continue;
      }
      images.push({
        file_id: f.id,
        url: (await this.storage.signedRead(f.variants!.display!, 'image/jpeg')).url,
        mime: 'image/jpeg',
        width: Number(f.width ?? 1),
        height: Number(f.height ?? 1),
        sha256: f.sha256!,
      });
    }

    const lines = read.map(
      ({ el, words }) =>
        `item ${el.id} ${el.type}: ${words ?? (wordsOnly.includes(el.id) ? 'a picture (words only)' : 'a picture')}`,
    );
    const params = {
      kind: 'board_brief',
      document_id: documentId,
      project_id: projectId,
      include_notes: includeNotes,
      element_ids: read.map((x) => x.el.id),
      image_ids: images.map((i) => i.file_id),
      words_only_ids: wordsOnly,
      words_only_rights_ids: wordsOnlyRights,
      left_out: Math.max(0, visible.length - read.length),
    };
    const hash = AiGatewayService.inputHash(
      images.map((i) => i.sha256),
      { kind: 'board_brief', document_id: documentId },
      lines.join('\n'),
    );
    await this.gateway.assertWithinLimits(me, 'design_brief', now);
    const [routes, providers] = await Promise.all([
      this.settings.get(SETTING.aiRoutes.key, SETTING.aiRoutes.schema),
      this.settings.get(SETTING.aiProviders.key, SETTING.aiProviders.schema),
    ]);
    let resolved;
    try {
      resolved = this.registry.resolve('design_brief', routes, providers);
    } catch {
      throw new ApiError('AI_DISABLED', { reason: 'no_adapter' });
    }
    const [prompt] = await this.handle.sql<
      { system: string; template: string; schema: Record<string, unknown> | string }[]
    >`SELECT system, template, schema FROM ai_prompts
       WHERE capability = 'design_brief' AND version = ${BOARD_BRIEF_PROMPT_VERSION}`;
    if (!prompt) throw new ApiError('AI_DISABLED', { reason: 'not_set_up' });
    const schema = json<JsonSchema>(prompt.schema);
    const req: StructuredRequest = {
      capability: 'design_brief',
      model_id: resolved.modelId,
      prompt_version: BOARD_BRIEF_PROMPT_VERSION,
      system: prompt.system,
      user_text: [prompt.template, ...lines].join('\n').slice(0, 8000),
      images,
      schema,
      max_output_tokens: BOARD_BRIEF_MAX_TOKENS,
    };

    const started = Date.now();
    const run = await CapabilityRun.start(
      { sql: this.handle.sql, gateway: this.gateway, settings: this.settings },
      {
        userId: me,
        capability: 'design_brief',
        promptVersion: BOARD_BRIEF_PROMPT_VERSION,
        inputHash: hash,
        consentVersion,
        route,
        estimatePaise: estimateCall(resolved, images.length ? 'analyseImage' : 'generateText', req),
        params: { kind: 'board_brief' },
      },
    );
    let status: 'done' | 'failed' | 'blocked_policy' = 'done';
    let errorCode: AiRunErrorCode | null = null;
    let stored: Stored | null = null;
    let usage = { tokens_in: 0, tokens_out: 0 };
    let cost = 0;
    let answered = { provider: route.primary, model_id: route.model_id, region: route.region };
    let answeredModel: string | null = null;
    try {
      try {
        const res = await run.call({
          resolved,
          op: 'generateText',
          req,
          timeoutMs: BOARD_BRIEF_TIMEOUT_MS,
          timeoutMessage: 'board_brief_timeout',
          // Sizes are cut before the shared output checks (which refuse a measurement outright):
          // a board brief keeps the words and drops the size (AC-03).
          validate: (raw) => {
            const parsed = BoardBriefModelOutput.parse(raw);
            const cut = {
              items: parsed.items
                .map((i) => ({ ...i, text: cutSizes(i.text) }))
                .filter((i) => i.text.length > 0),
            };
            const verdict = validateOutput(cut, schema);
            if (!verdict.ok) throw new Error(verdict.error_code);
            return cut;
          },
        });
        cost += res.cost_paise;
        usage = res.usage;
        answered = { provider: res.provider, model_id: res.model_id, region: res.region };
        answeredModel = res.answered_model;
        const fields = await this.finishFields(
          res.output,
          new Set(read.map((x) => x.el.id)),
          visible,
        );
        if (fields.length === 0) {
          status = 'blocked_policy';
          errorCode = 'EMPTY_OUTPUT';
        } else {
          stored = {
            kind: 'board_brief',
            document_id: documentId,
            project_id: projectId,
            versions: [{ state: 'draft', fields }],
            words_only_ids: wordsOnly,
            used: false,
          };
        }
      } catch (err) {
        if (err instanceof CapabilityOutputInvalid) {
          status = 'blocked_policy';
          errorCode = 'POLICY_BLOCKED';
          usage = err.answer.usage;
          cost += err.answer.cost_paise;
        } else {
          status = 'failed';
          errorCode =
            err instanceof AiProviderError && err.kind === 'timeout'
              ? 'TIMED_OUT'
              : err instanceof AiProviderError && err.kind === 'malformed'
                ? 'EMPTY_OUTPUT'
                : 'PROVIDER_UNAVAILABLE';
        }
      }
      // D-S2-2202: a board brief counts as one design brief use (ai.limits.design_brief).
      const runId = await this.handle.sql.begin(async (tx) => {
        const id = await run.finish(tx as unknown as Sql, {
          status,
          ...answered,
          answered_model: answeredModel,
          params,
          output: stored,
          tokens_in: usage.tokens_in,
          tokens_out: usage.tokens_out,
          cost_paise: status === 'failed' && usage.tokens_in === 0 ? 0 : cost,
          error_code: errorCode,
          started,
        });
        if (status === 'done') {
          await tx`INSERT INTO ai_run_outputs (run_id, variant_index) VALUES (${id}, 0)`;
          await this.countUse(tx as unknown as Sql, me, now);
        }
        return id;
      });
      if (!stored) {
        if (status === 'blocked_policy')
          throw new ApiError('AI_POLICY_BLOCKED', { reason: 'content' });
        throw new ApiError('AI_DISABLED', { reason: 'provider_unavailable' });
      }
      return { run_id: runId, status: 'done', brief: view(runId, stored) };
    } finally {
      await run.settle();
    }
  }

  private async countUse(tx: Sql, me: string, now: Date) {
    const limits = await this.settings.getOptional(SETTING.aiLimits.key, SETTING.aiLimits.schema);
    const periodMs = (limits?.design_brief?.period_days ?? 30) * 86_400_000;
    const periodStart = new Date(Math.floor(now.getTime() / periodMs) * periodMs)
      .toISOString()
      .slice(0, 10);
    await tx`
      INSERT INTO ai_usage (user_id, capability, period_start, count)
      VALUES (${me}, 'design_brief', ${periodStart}::date, 1)
      ON CONFLICT (user_id, capability, period_start) DO UPDATE SET count = ai_usage.count + 1`;
  }

  /** Code's part: citations, sizes, style matching (unmatched styles dropped) and measured colours. */
  private async finishFields(
    output: BoardBriefModelOutput,
    readIds: ReadonlySet<string>,
    visible: readonly BoardEl[],
  ): Promise<BoardBriefField[]> {
    const { fields, dropped } = sanitiseBoardBrief(output, readIds);
    if (dropped > 0)
      this.log.log(`board brief: ${dropped} field(s) dropped (no visible source or only a size)`);
    const byId = new Map(visible.map((e) => [e.id, e]));
    const styles = await this.handle.sql<{ id: string; slug: string; name: string }[]>`
      SELECT id, slug::text AS slug, name FROM styles WHERE status <> 'inactive'`;
    const out: BoardBriefField[] = [];
    for (const raw of fields) {
      // The quote marks around a note are Tatva's, not the person's words.
      const f = { ...raw, text: raw.text.replace(/[«»]/g, '').trim() };
      if (!f.text) continue;
      let styleId: string | null = null;
      let hex: string | null = null;
      if (f.kind === 'style') {
        const text = f.text.toLowerCase();
        const hit = styles.find(
          (s) => text.includes(s.name.toLowerCase()) || text.includes(s.slug.replace(/-/g, ' ')),
        );
        if (!hit) {
          this.log.log('board brief: a style name matched no Tatva style and was dropped');
          continue;
        }
        styleId = hit.id;
      }
      if (f.kind === 'palette') hex = await this.measure(f.source_ids.map((id) => byId.get(id)!));
      out.push({ ...f, hex, style_id: styleId });
    }
    return out;
  }

  /** A swatch's own colour, else the main colour of the first cited picture (downscaled read). */
  private async measure(els: readonly BoardEl[]): Promise<string | null> {
    for (const e of els) {
      const hex = json<Record<string, unknown> | null>(e.props)?.hex;
      if (e.type === 'swatch' && typeof hex === 'string' && /^#[0-9a-f]{6}$/i.test(hex))
        return hex.toLowerCase();
    }
    for (const e of els) {
      if (!e.file_id) continue;
      const [f] = await this.handle.sql<{ variants: unknown; scan_status: string }[]>`
        SELECT variants, scan_status::text AS scan_status FROM files WHERE id = ${e.file_id} AND deleted_at IS NULL`;
      const key = json<Record<string, string> | null>(f?.variants)?.thumb;
      if (!f || f.scan_status !== 'clean' || !key) continue;
      try {
        const hex = await dominantHex(await this.storage.read(key, PALETTE_MAX_BYTES));
        if (hex) return hex;
      } catch {
        // An unreadable picture leaves the colour unmeasured; the words stay.
      }
    }
    return null;
  }

  /** The board brief runs of a document (newest first); a viewer sees approved ones only. */
  async list(actor: UserActor, documentId: string): Promise<BoardBriefList> {
    await this.docs.assertOn();
    const { role } = await this.docs.access(this.handle.db, actor.userId, documentId, 'view');
    const rows = await this.handle.sql<{ id: string; output: unknown }[]>`
      SELECT id, output FROM ai_runs
       WHERE capability = 'design_brief' AND status = 'done' AND deleted_at IS NULL
         AND params @> ${JSON.stringify({ kind: 'board_brief', document_id: documentId })}::jsonb
       ORDER BY created_at DESC LIMIT 20`;
    const editor = projectRoleCan(role, 'edit');
    const items: BoardBrief[] = [];
    for (const r of rows) {
      const s = Stored.safeParse(json(r.output));
      if (!s.success) continue;
      const b = view(r.id, s.data);
      if (editor || b.state === 'approved') items.push(b);
    }
    return { items };
  }

  async get(actor: UserActor, documentId: string, runId: string): Promise<BoardBrief> {
    const found = (await this.list(actor, documentId)).items.find((b) => b.run_id === runId);
    if (!found) throw new ApiError('AI_RUN_NOT_FOUND');
    return found;
  }

  /**
   * Edit fields (a new version), approve (read only from then on), or use (the kept fields become
   * Open requirement rows with the board source; Use needs an approved brief). The person names the
   * version they saw; a stale one is 409 INVALID_STATE.
   */
  async patch(
    actor: UserActor,
    documentId: string,
    runId: string,
    body: BoardBriefPatch,
  ): Promise<BoardBrief> {
    const { projectId } = await this.editable(actor, documentId);
    if (!body.fields && !body.approve && !body.use)
      throw new ApiError('VALIDATION_FAILED', { fields: { body: 'nothing_to_do' } });
    return this.handle.sql.begin(async (txRaw) => {
      const tx = txRaw as unknown as Sql;
      const [row] = await tx<{ output: unknown }[]>`
        SELECT output FROM ai_runs
         WHERE id = ${runId} AND capability = 'design_brief' AND status = 'done' AND deleted_at IS NULL
           AND params @> ${JSON.stringify({ kind: 'board_brief', document_id: documentId })}::jsonb
         FOR UPDATE`;
      const parsed = Stored.safeParse(json(row?.output));
      if (!row || !parsed.success) throw new ApiError('AI_RUN_NOT_FOUND');
      const s = parsed.data;
      const current = s.versions[s.versions.length - 1]!;
      if (body.version !== s.versions.length)
        throw new ApiError('INVALID_STATE', { reason: 'stale', version: s.versions.length });
      if (current.state === 'approved' && (body.fields || body.approve))
        throw new ApiError('BRIEF_APPROVED');
      let fields = current.fields;
      let state: BoardBriefState = current.state;
      if (body.fields) {
        const edits = new Map(body.fields.map((f) => [f.id, f]));
        for (const id of edits.keys())
          if (!fields.some((f) => f.id === id))
            throw new ApiError('VALIDATION_FAILED', { fields: { [id]: 'not_a_field' } });
        fields = fields.map((f) => {
          const e = edits.get(f.id);
          if (!e) return f;
          let text = f.text;
          if (e.text !== undefined) {
            const clean = sanitiseBoardBrief(
              { items: [{ kind: f.kind, text: stripPii(e.text).text, source_ids: f.source_ids }] },
              new Set(f.source_ids),
            ).fields[0];
            if (!clean)
              throw new ApiError('VALIDATION_FAILED', { fields: { [f.id]: 'size_only' } });
            text = clean.text;
          }
          return { ...f, text, kept: e.kept ?? f.kept };
        });
        state = 'edited';
      }
      if (body.approve) {
        if (!fields.some((f) => f.kept))
          throw new ApiError('VALIDATION_FAILED', { fields: { fields: 'none_kept' } });
        state = 'approved';
      }
      let used = s.used;
      if (body.use) {
        if (state !== 'approved') throw new ApiError('INVALID_STATE', { reason: 'not_approved' });
        await this.useRows(tx, projectId, documentId, runId, fields, actor.userId);
        used = true;
      }
      const changed = body.fields !== undefined || body.approve === true;
      const next: Stored = {
        ...s,
        versions: changed ? [...s.versions, { state, fields }].slice(-50) : s.versions,
        used,
      };
      await tx`UPDATE ai_runs SET output = ${JSON.stringify(next)}::jsonb WHERE id = ${runId}`;
      if (body.approve) {
        // The approved brief belongs to the project: one project asset row (source canvas).
        await tx`
          INSERT INTO project_assets (project_id, kind, ai_run_output_id, title, source_kind, made_with_ai, provenance, added_by)
          SELECT ${projectId}, 'ai_output', o.id, 'Board brief', 'canvas', true,
                 ${JSON.stringify({ canvas_document_id: documentId, run_id: runId })}::jsonb, ${actor.userId}
            FROM ai_run_outputs o WHERE o.run_id = ${runId} AND o.variant_index = 0
          ON CONFLICT DO NOTHING`;
      }
      return view(runId, next);
    });
  }

  /** The kept fields as Open requirement rows; a later use of the same canvas replaces its rows. */
  private async useRows(
    tx: Sql,
    projectId: string,
    documentId: string,
    runId: string,
    fields: readonly BoardBriefField[],
    me: string,
  ) {
    const [p] = await tx<{ design: unknown }[]>`
      SELECT design FROM home_projects WHERE id = ${projectId} FOR UPDATE`;
    const existing = z
      .array(BoardRequirement)
      .catch([])
      .parse(json<{ board_rows?: unknown } | null>(p?.design)?.board_rows ?? []);
    const rows: BoardRequirement[] = fields
      .filter((f) => f.kept)
      .map((f) => ({
        key: `board:${runId}:${f.id}`.slice(0, 80),
        label: f.text,
        document_id: documentId,
        element_ids: f.source_ids,
      }));
    const merged = [...existing.filter((r) => r.document_id !== documentId), ...rows].slice(-30);
    await tx`
      UPDATE home_projects
         SET design = coalesce(design, '{}'::jsonb) || jsonb_build_object('board_rows', ${JSON.stringify(merged)}::jsonb)
       WHERE id = ${projectId}`;
    void me;
  }
}

/** The words Tatva AI reads for one item (notes quoted as data, instructions refused), or null. */
function wordsFor(e: BoardEl): string | null {
  const p = json<Record<string, unknown> | null>(e.props) ?? {};
  const str = (k: string) => (typeof p[k] === 'string' ? p[k].trim() : '');
  const clean = (t: string, max = 300) =>
    stripPii(t).text.replace(/\s+/g, ' ').trim().slice(0, max);
  switch (e.type) {
    case 'image':
      return str('alt') ? clean(str('alt')) : null;
    case 'product':
      return (
        [str('name'), str('maker')]
          .filter(Boolean)
          .map((t) => clean(t))
          .join(', ') || null
      );
    case 'swatch':
      return (
        [str('name'), str('family')]
          .filter(Boolean)
          .map((t) => clean(t))
          .join(', ') || null
      );
    case 'sticky':
    case 'text': {
      const t = clean(str('text'), 2000).replace(/[«»]/g, '');
      if (!t) return null;
      // A note is the person's words, passed as quoted data; words that try to instruct are withheld.
      return INJECTION_RE.test(t) ? '«(note withheld)»' : `«${t}»`;
    }
    case 'frame':
    case 'group':
      return str('name') || str('title') ? clean(str('name') || str('title')) : null;
    default:
      return null;
  }
}

function view(runId: string, s: Stored): BoardBrief {
  const current = s.versions[s.versions.length - 1]!;
  return {
    run_id: runId,
    document_id: s.document_id,
    state: current.state,
    fields: current.fields,
    words_only_ids: s.words_only_ids,
    used: s.used,
    version: s.versions.length,
  };
}
