import { Inject, Injectable } from '@nestjs/common';
import { measurementIssues } from '@tatva/ai';
import {
  RoomPhotoWarning,
  type AiRun,
  type CreateRoomAnalysis,
  type PatchRoomAnalysis,
  type RoomAnalysisEdits,
} from '@tatva/contracts';
import { type DbHandle } from '@tatva/db';
import { z } from 'zod';
import type { UserActor } from '../../../common/access/current-user.decorator';
import { ApiError } from '../../../common/errors/api-error';
import { DB } from '../../../infra/infra.module';
import { AiGatewayService } from '../gateway.service';
import { AiRunsService } from '../runs.service';
import { pgArray } from '../sql-values';

/** The intake row's output (`intake.ts`): only an accepted photo has one with `refusal` null. */
const IntakeOutput = z.object({
  refusal: z.null(),
  warnings: z.array(RoomPhotoWarning).default([]),
});

/**
 * Capability 02, room analysis (MB-9 T06, TB2.3). Input: one `ai_input` photo that passed the intake
 * check (`POST /ai/room-photos`). The run goes through the gateway (`createRun`, the refusal order of
 * MB-8) and J-30, which reads the active `room_analysis` prompt, calls `analyseImage` on the route's
 * adapter and checks the output against `RoomAnalysis`, the generic rules and the room-analysis hook
 * (D-TB-14). Corrections are the person's own and live in `output.user_edits` (D-TB-20).
 */
@Injectable()
export class RoomAnalysisService {
  constructor(
    @Inject(DB) private readonly db: DbHandle,
    private readonly gateway: AiGatewayService,
    private readonly runs: AiRunsService,
  ) {}

  /** 202 with the run. 422 `FILE_NOT_READY` before a passed check; `warnings_not_accepted` after a warning. */
  async create(
    actor: UserActor,
    body: CreateRoomAnalysis,
  ): Promise<{ run: AiRun; replayed: boolean }> {
    return this.createFor(actor, [body.file_id], body.accept_warnings === true);
  }

  /**
   * EC-008 (D-EC-0807): one reading of up to 5 photos, main view first. Every photo must be the
   * person's and must have passed its own intake check; the warnings of all of them need accepting.
   */
  async createFor(
    actor: UserActor,
    fileIds: readonly string[],
    acceptWarnings: boolean,
    opts: { nonce?: string } = {},
  ): Promise<{ run: AiRun; replayed: boolean }> {
    await this.gateway.preflight(actor, 'room_analysis');
    const files = await this.db.sql<{ id: string }[]>`
      SELECT id FROM files
       WHERE id = ANY (${pgArray(fileIds)}::uuid[]) AND owner_user_id = ${actor.userId}
         AND purpose = 'ai_input' AND deleted_at IS NULL`;
    if (files.length !== new Set(fileIds).size) throw new ApiError('NOT_FOUND');
    const warnings = new Set<RoomPhotoWarning>();
    for (const fileId of fileIds) {
      const [check] = await this.db.sql<{ output: unknown }[]>`
        SELECT output FROM ai_runs
         WHERE user_id = ${actor.userId} AND capability = 'room_analysis'
           AND params @> '{"stage":"intake"}'::jsonb AND status = 'done' AND deleted_at IS NULL
           AND input_file_ids = ${pgArray([fileId])}::uuid[]
         ORDER BY created_at DESC LIMIT 1`;
      const passed = IntakeOutput.safeParse(check?.output);
      if (!passed.success) throw new ApiError('FILE_NOT_READY');
      for (const w of passed.data.warnings) warnings.add(w);
    }
    if (warnings.size > 0 && !acceptWarnings) {
      throw new ApiError('AI_PHOTO_UNCLEAR', { reason: 'warnings_not_accepted' });
    }
    const { runId, replayed } = await this.gateway.createRun(actor, {
      capability: 'room_analysis',
      inputFileIds: [...fileIds],
      params: warnings.size > 0 ? { accepted_warnings: [...warnings] } : {},
      // ARD 05: the workspace "Read again" nonce joins the hashed params, so a retry is a new run
      // and a double press with the same nonce replays (backend audit 7.4).
      ...(opts.nonce ? { nonce: opts.nonce } : {}),
    });
    return { run: await this.runs.get(actor, runId), replayed };
  }

  /**
   * Stores the person's corrections in `output.user_edits` (merged with earlier ones, stamped
   * `edited_at`, shown as "Edited by you"). Furniture must be active vocabulary and styles must exist;
   * a slug that reads as a measurement is refused like the hook refuses model text.
   */
  async correct(actor: UserActor, runId: string, body: PatchRoomAnalysis): Promise<AiRun> {
    const [run] = await this.db.sql<
      { capability: string; status: string; output: Record<string, unknown> | null }[]
    >`
      SELECT capability, status, output FROM ai_runs
       WHERE id = ${runId} AND user_id = ${actor.userId} AND deleted_at IS NULL
         AND NOT (params @> '{"stage":"intake"}'::jsonb)`;
    if (!run || run.capability !== 'room_analysis') throw new ApiError('AI_RUN_NOT_FOUND');
    if (run.status !== 'done' || !run.output) throw new ApiError('INVALID_STATE');

    const measured = measurementIssues(body.furniture ?? [], '$.furniture');
    if (measured.length > 0) {
      throw new ApiError('VALIDATION_FAILED', {
        issues: measured.map((m) => ({ path: m.path, rule: m.rule })),
      });
    }
    if (body.furniture?.length) {
      const known = await this.db.sql<{ slug: string }[]>`
        SELECT slug::text AS slug FROM tags
         WHERE kind = 'furniture' AND status = 'active' AND slug = ANY (${pgArray(body.furniture)}::citext[])`;
      const have = new Set(known.map((k) => k.slug));
      const unknown = [...new Set(body.furniture)].filter((s) => !have.has(s));
      if (unknown.length > 0) {
        throw new ApiError('VALIDATION_FAILED', {
          issues: unknown.map((s) => ({ path: '$.furniture', rule: 'unknown_tag', value: s })),
        });
      }
    }
    if (body.style_ids?.length) {
      const found = await this.db.sql<{ id: string }[]>`
        SELECT id FROM styles WHERE id = ANY (${pgArray(body.style_ids)}::uuid[])`;
      if (found.length !== new Set(body.style_ids).size) {
        throw new ApiError('VALIDATION_FAILED', {
          issues: [{ path: '$.style_ids', rule: 'unknown_style' }],
        });
      }
    }

    const earlier = (run.output.user_edits ?? {}) as Partial<RoomAnalysisEdits>;
    const edits: RoomAnalysisEdits = {
      ...earlier,
      ...body,
      edited_at: new Date().toISOString(),
    };
    await this.db.sql`
      UPDATE ai_runs SET output = output || ${JSON.stringify({ user_edits: edits })}::jsonb
       WHERE id = ${runId}`;
    return this.runs.get(actor, runId);
  }
}
