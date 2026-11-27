import { randomUUID } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { cleanKeepList } from '@tatva/ai';
import {
  AiRunStatus,
  AiStage,
  EditChecks,
  withoutQuality,
  EditRegionRequest,
  MaskSelection,
  RoomReadingV3,
  SegmentHitGrid,
  StartSegmentsRequest,
  WorkspaceSegment,
  coverageEstimate,
  editStage,
  hitTest,
  selectionParts,
  validateSelection,
  type EditKind,
  type EditScope,
  type HitGrid,
  type MaskBounds,
  type WorkspaceEdit,
  type WorkspaceProject,
  type WorkspaceSegments,
  type WorkspaceUses,
} from '@tatva/contracts';
import { type DbHandle } from '@tatva/db';
import type { UserActor } from '../../common/access/current-user.decorator';
import { ApiError } from '../../common/errors/api-error';
import { ZodPipe } from '../../common/validation/zod.pipe';
import { DB } from '../../infra/infra.module';
import { AiGatewayService } from '../ai/gateway.service';
import { iso } from '../ai/sql-values';
import { FeatureFlagsService } from '../settings/feature-flags.service';
import { SETTING } from '../settings/keys';
import { SettingsService } from '../settings/settings.service';

/** A mask at or above this share of the picture is the whole picture (prompt 09 H.4). */
export const FULL_FRAME_COVERAGE = 0.98;
/** How long a done segment run for the same version and labels is reused. */
const SEGMENT_CACHE_DAYS = 30;
const EDITS_IN_PAYLOAD = 20;

function json<T>(v: unknown): T | null {
  if (v === null || v === undefined) return null;
  if (typeof v === 'string') {
    try {
      return JSON.parse(v) as T;
    } catch {
      return null;
    }
  }
  return v as T;
}

const invalid = (rule: string, extra: Record<string, unknown> = {}) =>
  new ApiError('VALIDATION_FAILED', { issues: [{ path: '$.selection', rule, ...extra }] });

interface StoredSegment {
  label: string;
  file_id: string;
  score: number;
  bounds: MaskBounds;
  hit_grid: HitGrid;
}

/** The labels tap-to-select asks for: the architecture, then the reading's furniture (deduplicated). */
export function segmentLabels(reading: unknown): string[] {
  const out = ['wall', 'floor', 'ceiling'];
  const v3 = RoomReadingV3.safeParse(reading);
  if (!v3.success) return [...out, 'window', 'door'];
  if (v3.data.windows.length) out.push('window');
  if (v3.data.doors.length) out.push('door');
  for (const f of v3.data.furniture) out.push(f.category.replace(/-/g, ' '));
  return [...new Set(out)].slice(0, 32);
}

/**
 * ARD 09: region edits (`POST /workspace/projects/:id/edits`) and tap-to-select segments
 * (`POST .../segments`), and their part of the project payload. Order of refusals for an edit:
 * flag (404), body (400), the gateway's refusals for `room_edit` (503, 403), the base version
 * (404), the reference (404), the selection or mask (400 `selection_required`, `mask_empty`,
 * `mask_too_large_for_local`, `mask_size_mismatch`), the quota (429), then the edit row and the run;
 * a refused run marks the edit `refused` with the code and leaves the base untouched.
 */
@Injectable()
export class WorkspaceEditsService {
  private readonly logger = new Logger(WorkspaceEditsService.name);

  constructor(
    @Inject(DB) private readonly db: DbHandle,
    private readonly features: FeatureFlagsService,
    private readonly settings: SettingsService,
    private readonly gateway: AiGatewayService,
  ) {}

  private async version(projectId: string, versionId: string) {
    const [v] = await this.db.sql<
      {
        id: string;
        file_id: string;
        width: number | null;
        height: number | null;
        variants_meta: unknown;
      }[]
    >`
      SELECT v.id, v.file_id, f.width, f.height, f.variants_meta
        FROM redesign_versions v JOIN files f ON f.id = v.file_id AND f.deleted_at IS NULL
       WHERE v.id = ${versionId} AND v.project_id = ${projectId}`;
    if (!v) throw new ApiError('NOT_FOUND');
    const meta = json<Record<string, { w?: number; h?: number }>>(v.variants_meta) ?? {};
    const width = Number(meta.display?.w ?? v.width ?? 0);
    const height = Number(meta.display?.h ?? v.height ?? 0);
    return { id: v.id, fileId: v.file_id, width, height };
  }

  /** A done `room_segment` run of this member, with its stored segments (404 for anyone else's). */
  private async segmentRun(userId: string, runId: string): Promise<StoredSegment[]> {
    const [r] = await this.db.sql<{ output: unknown }[]>`
      SELECT output FROM ai_runs
       WHERE id = ${runId} AND user_id = ${userId} AND capability = 'room_segment' AND status = 'done'
         AND deleted_at IS NULL`;
    if (!r) throw new ApiError('NOT_FOUND');
    return this.parseSegments(r.output);
  }

  private parseSegments(output: unknown): StoredSegment[] {
    const segs = json<{ segments?: unknown[] }>(output)?.segments ?? [];
    return segs.flatMap((s) => {
      const p = WorkspaceSegment.safeParse(s);
      return p.success ? [p.data] : [];
    });
  }

  private async feather(): Promise<number> {
    const w = await this.settings.getOptional(SETTING.aiWorkspace.key, SETTING.aiWorkspace.schema);
    return w?.edit_feather_px ?? 8;
  }

  async start(
    actor: UserActor,
    projectId: string,
    rawBody: unknown,
    /** RR-5 (chat only, server side): what the member asked to keep unchanged (compiler e3). */
    opts: { keepList?: string[] } = {},
  ): Promise<{ edit_id: string; run_id: string; replayed: boolean }> {
    await this.features.assertOn('ai_workspace_edits');
    const keepList = cleanKeepList(opts.keepList);
    const body = new ZodPipe(EditRegionRequest).transform(rawBody ?? {});
    // A double press with the same nonce answers the same edit.
    const [prior] = await this.db.sql<{ edit_id: string; run_id: string }[]>`
      SELECT e.id AS edit_id, e.run_id FROM workspace_edits e JOIN ai_runs r ON r.id = e.run_id
       WHERE e.project_id = ${projectId} AND e.user_id = ${actor.userId} AND r.nonce = ${body.nonce}
         AND r.capability = 'room_edit'
       LIMIT 1`;
    if (prior) return { ...prior, replayed: true };

    await this.gateway.preflight(actor, 'room_edit');
    const base = await this.version(projectId, body.base_version_id);
    const aspect = base.width && base.height ? base.width / base.height : 4 / 3;

    let reference: { file_id: string; role: string } | null = null;
    if (body.reference_ids?.length) {
      const [ref] = await this.db.sql<{ file_id: string; role: string }[]>`
        SELECT file_id, role FROM workspace_references
         WHERE id = ${body.reference_ids[0]!} AND project_id = ${projectId} AND user_id = ${actor.userId}
           AND deleted_at IS NULL AND analysis_status = 'ready'`;
      if (!ref) throw new ApiError('NOT_FOUND');
      reference = ref;
    }

    // ---- scope (prompt 09 H.4) ----------------------------------------------------------------
    let selection: MaskSelection | undefined = body.selection;
    let scope: EditScope = 'local';
    let label: string | null = null;
    let wholeFrame = false;
    if (body.mask_file_id) {
      const [m] = await this.db.sql<
        { width: number | null; height: number | null; mime: string }[]
      >`
        SELECT width, height, mime FROM files
         WHERE id = ${body.mask_file_id} AND owner_user_id = ${actor.userId} AND purpose = 'ai_mask'
           AND scan_status = 'clean' AND deleted_at IS NULL`;
      if (!m) throw new ApiError('NOT_FOUND');
      // Uploaded as PNG (files service); J-12 keeps a JPEG original, which the worker thresholds.
      if (Number(m.width) !== base.width || Number(m.height) !== base.height) {
        throw invalid('mask_size_mismatch', { width: base.width, height: base.height });
      }
    } else if (selection) {
      const segs = new Map<string, StoredSegment[]>();
      for (const p of selectionParts(selection)) {
        if (p.kind !== 'segment' || segs.has(p.segment_run_id)) continue;
        const found = await this.segmentRun(actor.userId, p.segment_run_id);
        if (p.label !== null && !found.some((s) => s.label === p.label))
          throw new ApiError('NOT_FOUND');
        segs.set(p.segment_run_id, found);
      }
      const find = (p: { segment_run_id: string; label: string | null }) =>
        (segs.get(p.segment_run_id) ?? []).find((s) => p.label === null || s.label === p.label);
      const lookup = {
        bounds: (p: { segment_run_id: string; label: string | null }) => find(p)?.bounds ?? null,
        hit: (p: { segment_run_id: string; label: string | null }, x: number, y: number) => {
          const s = find(p);
          return s ? hitTest(s.hit_grid, x, y) : false;
        },
      };
      const issues = validateSelection(selection, { aspect, lookup });
      if (issues.length)
        throw invalid(issues[0]!.rule === 'out_of_range' ? 'mask_empty' : issues[0]!.rule);
      const parts = selectionParts(selection);
      const seg = parts.length === 1 && parts[0]!.kind === 'segment' ? parts[0] : null;
      label = seg && seg.kind === 'segment' ? seg.label : null;
      if (coverageEstimate(selection, { aspect, lookup }) >= FULL_FRAME_COVERAGE) wholeFrame = true;
    } else if (body.kind === 'lighting') {
      scope = 'whole';
    } else {
      // The instruction names an object found in the current segment run: that object (local).
      const named = await this.namedSegment(actor.userId, base.id, body.instruction);
      if (!named) throw invalid('selection_required');
      selection = { kind: 'segment', segment_run_id: named.runId, label: named.label };
      label = named.label;
    }
    if (wholeFrame) {
      // Remove and Add need a place; a full-frame mask for them is refused, any other kind is whole.
      if (body.kind === 'remove' || body.kind === 'add') throw invalid('mask_too_large_for_local');
      scope = 'whole';
      selection = undefined;
    }

    // Quota answers before any write (429 with reset_at).
    await this.gateway.assertWithinLimits(actor.userId, 'room_edit');
    const [edit] = await this.db.sql<{ id: string }[]>`
      INSERT INTO workspace_edits (project_id, user_id, base_version_id, mask_file_id, selection, kind, scope, instruction)
      VALUES (${projectId}, ${actor.userId}, ${base.id}, ${body.mask_file_id ?? null},
              ${JSON.stringify(selection ?? {})}::jsonb, ${body.kind}, ${scope}, ${body.instruction})
      RETURNING id`;
    const editId = edit!.id;
    let runId: string;
    try {
      const started = await this.gateway.createRun(actor, {
        capability: 'room_edit',
        inputFileIds: [base.fileId],
        ...(reference
          ? { memberReferences: [reference], memberReferencesProjectId: projectId }
          : {}),
        params: {
          workspace_edit: true,
          edit_id: editId,
          project_id: projectId,
          base_version_id: base.id,
          kind: body.kind,
          scope,
          instruction: body.instruction,
          ...(selection && scope === 'local' ? { selection } : {}),
          ...(body.mask_file_id ? { mask_file_id: body.mask_file_id } : {}),
          ...(label ? { label } : {}),
          ...(wholeFrame ? { whole_frame: true } : {}),
          ...(reference
            ? { reference_file_id: reference.file_id, reference_role: reference.role }
            : {}),
          feather_px: await this.feather(),
          ...(keepList.length ? { keep_list: keepList } : {}),
        },
        nonce: body.nonce,
        baseVersionId: base.id,
        priority: 'interactive',
      });
      runId = started.runId;
    } catch (err) {
      // RR-9: a double press with the same nonce that lost the race answers the first press's edit
      // (its run holds the edit id) and leaves no second edit row.
      if (err instanceof ApiError && err.code === 'AI_RUN_IN_PROGRESS') {
        const [first] = await this.db.sql<{ edit_id: string; run_id: string }[]>`
          SELECT params->>'edit_id' AS edit_id, id AS run_id FROM ai_runs
           WHERE user_id = ${actor.userId} AND capability = 'room_edit' AND nonce = ${body.nonce}
             AND params->>'project_id' = ${projectId} AND params->>'edit_id' <> ${editId}
             AND deleted_at IS NULL
           ORDER BY created_at DESC LIMIT 1`;
        if (first?.edit_id) {
          await this.db
            .sql`DELETE FROM workspace_edits WHERE id = ${editId} AND run_id IS NULL`.catch(
            () =>
              this.db
                .sql`UPDATE workspace_edits SET status = 'refused', failure_code = 'AI_RUN_IN_PROGRESS'
                           WHERE id = ${editId}`,
          );
          return { edit_id: first.edit_id, run_id: first.run_id, replayed: true };
        }
      }
      const code = err instanceof ApiError ? err.code : 'INTERNAL';
      await this.db.sql`
        UPDATE workspace_edits SET status = 'refused', failure_code = ${String(code).slice(0, 64)}
         WHERE id = ${editId}`;
      throw err;
    }
    await this.db.sql`UPDATE workspace_edits SET run_id = ${runId} WHERE id = ${editId}`;
    this.logger.log(
      JSON.stringify({
        event: 'workspace.edit',
        project_id: projectId,
        edit_id: editId,
        run_id: runId,
        kind: body.kind,
        scope,
      }),
    );
    return { edit_id: editId, run_id: runId, replayed: false };
  }

  /** A label of the version's latest done segment run that the instruction names, if any. */
  private async namedSegment(
    userId: string,
    versionId: string,
    instruction: string,
  ): Promise<{ runId: string; label: string } | null> {
    const [r] = await this.db.sql<{ id: string; output: unknown }[]>`
      SELECT id, output FROM ai_runs
       WHERE user_id = ${userId} AND capability = 'room_segment' AND status = 'done' AND deleted_at IS NULL
         AND params->>'version_id' = ${versionId}
       ORDER BY created_at DESC LIMIT 1`;
    if (!r) return null;
    const words = ` ${instruction.toLowerCase().replace(/[^a-z0-9 ]/g, ' ')} `;
    const hit = this.parseSegments(r.output)
      .map((s) => s.label)
      .sort((a, b) => b.length - a.length)
      .find(
        (l) => words.includes(` ${l.toLowerCase()} `) || words.includes(` ${l.toLowerCase()}s `),
      );
    return hit ? { runId: r.id, label: hit } : null;
  }

  /** `POST .../segments`: cached per version and label set; not a use (rate limited by L-41). */
  async startSegments(
    actor: UserActor,
    projectId: string,
    rawBody: unknown,
    readingLabels: () => Promise<string[]>,
  ): Promise<{ run_id: string; replayed: boolean }> {
    await this.features.assertOn('ai_workspace_segmentation');
    const body = new ZodPipe(StartSegmentsRequest).transform(rawBody ?? {});
    await this.gateway.preflight(actor, 'room_segment');
    const version = await this.version(projectId, body.version_id);
    const labels = [
      ...new Set((body.labels ?? (await readingLabels())).map((l) => l.toLowerCase())),
    ]
      .sort()
      .slice(0, 32);
    const [cached] = await this.db.sql<{ id: string }[]>`
      SELECT id FROM ai_runs
       WHERE user_id = ${actor.userId} AND capability = 'room_segment' AND deleted_at IS NULL
         AND status IN ('queued', 'running', 'done')
         AND params->>'version_id' = ${version.id} AND params->'labels' = ${JSON.stringify(labels)}::jsonb
         AND created_at > now() - make_interval(days => ${SEGMENT_CACHE_DAYS})
       ORDER BY created_at DESC LIMIT 1`;
    if (cached) return { run_id: cached.id, replayed: true };
    const started = await this.gateway.createRun(actor, {
      capability: 'room_segment',
      inputFileIds: [version.fileId],
      params: { project_id: projectId, version_id: version.id, labels },
      nonce: randomUUID(),
      baseVersionId: version.id,
      priority: 'interactive',
    });
    return { run_id: started.runId, replayed: started.replayed };
  }

  // ---- payload ---------------------------------------------------------------------------------

  async state(actor: UserActor): Promise<WorkspaceProject['edits_state']> {
    if (!(await this.features.isOn('ai_workspace_edits'))) return 'off';
    const s = await this.gateway
      .capabilityStatus(actor, 'room_edit')
      .catch(() => ({ enabled: false }));
    return s.enabled ? 'on' : 'not_set_up';
  }

  async list(projectId: string): Promise<WorkspaceEdit[]> {
    const rows = await this.db.sql<
      {
        id: string;
        base_version_id: string;
        kind: string;
        scope: string;
        instruction: string;
        status: string;
        run_id: string | null;
        result_version_id: string | null;
        failure_code: string | null;
        created_at: Date | string;
        run_status: string | null;
        progress: unknown;
        error_code: string | null;
        checks: unknown;
      }[]
    >`
      SELECT e.id, e.base_version_id, e.kind, e.scope, e.instruction, e.status, e.run_id,
             e.result_version_id, e.failure_code, e.created_at, r.status::text AS run_status,
             r.progress, r.error_code,
             (SELECT o.checks FROM ai_run_outputs o WHERE o.run_id = e.run_id LIMIT 1) AS checks
        FROM workspace_edits e LEFT JOIN ai_runs r ON r.id = e.run_id
       WHERE e.project_id = ${projectId}
       ORDER BY e.created_at DESC
       LIMIT ${EDITS_IN_PAYLOAD}`;
    return rows.map((r) => {
      const progress = json<Record<string, unknown>>(r.progress) ?? {};
      const runStatus = AiRunStatus.safeParse(r.run_status);
      const stage = AiStage.safeParse(progress.stage);
      // A run the reaper ended keeps the edit row `running`; the run is the truth then.
      let status = r.status as WorkspaceEdit['status'];
      let failure = r.failure_code;
      if ((status === 'queued' || status === 'running') && runStatus.success) {
        const s = runStatus.data;
        if (s === 'done') status = 'done';
        else if (s === 'cancelled') status = 'cancelled';
        else if (s !== 'queued' && s !== 'running' && s !== 'partial') {
          status = 'failed';
          failure = failure ?? r.error_code;
        } else if (s === 'running') status = 'running';
      }
      const checks = EditChecks.safeParse(withoutQuality(json(r.checks)));
      return {
        id: r.id,
        base_version_id: r.base_version_id,
        kind: r.kind as EditKind,
        scope: r.scope as EditScope,
        instruction: r.instruction,
        status,
        stage:
          status === 'refused'
            ? 'failed'
            : editStage(
                status === 'done' ? 'done' : runStatus.success ? runStatus.data : null,
                stage.success ? stage.data : undefined,
              ),
        run_id: r.run_id,
        result_version_id: r.result_version_id,
        failure_code: failure ? failure.slice(0, 64) : null,
        use_returned: progress.use_returned === true,
        current_moved: checks.success ? checks.data.current_moved : false,
        created_at: iso(r.created_at),
      };
    });
  }

  async uses(actor: UserActor): Promise<WorkspaceUses> {
    const [status, limits] = await Promise.all([
      this.gateway
        .capabilityStatus(actor, 'room_edit')
        .catch((): { enabled: boolean; remaining?: number; reset_at?: string } => ({
          enabled: false,
        })),
      this.settings.getOptional(SETTING.aiLimits.key, SETTING.aiLimits.schema),
    ]);
    const limit = limits?.room_edit;
    if (!limit || status.remaining === undefined) return {};
    return {
      remaining: status.remaining,
      limit: limit.count,
      ...(status.reset_at ? { reset_at: status.reset_at } : {}),
      period_days: limit.period_days,
    };
  }

  async segments(actor: UserActor, currentVersionId: string | null): Promise<WorkspaceSegments> {
    const empty = (state: WorkspaceSegments['state']): WorkspaceSegments => ({
      state,
      run_id: null,
      version_id: currentVersionId,
      items: [],
    });
    if (!(await this.features.isOn('ai_workspace_segmentation'))) return empty('off');
    const s = await this.gateway
      .capabilityStatus(actor, 'room_segment')
      .catch(() => ({ enabled: false }));
    if (!s.enabled) return empty('not_set_up');
    if (!currentVersionId) return empty('none');
    const [r] = await this.db.sql<{ id: string; status: string; output: unknown }[]>`
      SELECT id, status::text AS status, output FROM ai_runs
       WHERE user_id = ${actor.userId} AND capability = 'room_segment' AND deleted_at IS NULL
         AND params->>'version_id' = ${currentVersionId}
       ORDER BY created_at DESC LIMIT 1`;
    if (!r) return empty('none');
    const state =
      r.status === 'done'
        ? 'ready'
        : r.status === 'queued' || r.status === 'running' || r.status === 'partial'
          ? 'loading'
          : 'failed';
    return {
      state,
      run_id: r.id,
      version_id: currentVersionId,
      items:
        state === 'ready'
          ? this.parseSegments(r.output)
              .filter((x) => SegmentHitGrid.safeParse(x.hit_grid).success)
              .slice(0, 32)
          : [],
    };
  }
}
