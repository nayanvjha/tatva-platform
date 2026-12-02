import { Inject, Injectable } from '@nestjs/common';
import {
  REDESIGN_EXPORT_URL_TTL_SECONDS,
  type CreateRedesignExport,
  type RedesignExport,
} from '@tatva/contracts';
import type { DbHandle } from '@tatva/db';
import { REDESIGN_EXPORT_JOB, type RedesignExportData, type Storage } from '@tatva/storage';
import type { Queue } from 'bullmq';
import type { UserActor } from '../../common/access/current-user.decorator';
import { ApiError } from '../../common/errors/api-error';
import { currentRequestId } from '../../common/request-context';
import { assertAiOutputReleasable } from './output-review';
import { DB, EXPORT_JOBS, STORAGE } from '../../infra/infra.module';
import { FeatureFlagsService } from '../settings/feature-flags.service';

interface ExportRow {
  id: string;
  version_id: string;
  project_id: string;
  kind: RedesignExport['kind'];
  status: RedesignExport['status'];
  stage: RedesignExport['stage'];
  width: number | null;
  height: number | null;
  byte_size: number | null;
  failure_reason: RedesignExport['failure_reason'];
  created_at: Date;
  storage_key: string | null;
  title: string;
  number: number;
}

/** "Living room, version 3, Made with Tatva AI.png", safe for a phone's or a laptop's file system. */
export function redesignExportFileName(
  title: string,
  number: number,
  kind: RedesignExport['kind'],
): string {
  const safe = [...title]
    .map((ch) => (ch.charCodeAt(0) < 32 || '\\/:*?"<>|'.includes(ch) ? ' ' : ch))
    .join('')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120);
  const what = kind === 'before_after' ? `version ${number} before and after` : `version ${number}`;
  return `${safe || 'Room design'}, ${what}, Made with Tatva AI.png`;
}

/**
 * EC-011a redesign exports (spec EC-R-11; D-EC-11A01 to D-EC-11A06), modelled on the plan drawing
 * sheets (`plans/plan-exports.service.ts`) and the board PDF. Homeowners only, the version's owner
 * only (not yours and not found are the same 404), while `ai_redesign` is on. Only a version made
 * with AI is exported (409 `REDESIGN_EXPORT_NOT_AI`). One active export of each kind per version:
 * a second request returns the active one with 200. J-41 draws the PNG; the ready file is handed
 * out as a short-lived signed URL; storage keys are never returned. `DELETE` stops a running
 * export or removes a ready file at once; the sweep removes anything left after 30 minutes.
 */
@Injectable()
export class RedesignExportsService {
  constructor(
    @Inject(DB) private readonly db: DbHandle,
    private readonly features: FeatureFlagsService,
    @Inject(STORAGE) private readonly storage: Storage,
    @Inject(EXPORT_JOBS) private readonly jobs: Queue,
  ) {}

  private async row(userId: string, exportId: string): Promise<ExportRow> {
    const [row] = await this.db.sql<ExportRow[]>`
      SELECT e.id, e.version_id, e.project_id, e.kind, e.status, e.stage, e.width, e.height,
             e.byte_size, e.failure_reason, e.created_at, f.storage_key, p.title, v.number
        FROM redesign_exports e
        JOIN redesign_versions v ON v.id = e.version_id
        JOIN design_projects p ON p.id = e.project_id AND p.deleted_at IS NULL
                              AND p.owner_user_id = ${userId}
        LEFT JOIN files f ON f.id = e.file_id AND f.deleted_at IS NULL
       WHERE e.id = ${exportId} AND e.requested_by_user_id = ${userId}
         AND e.kind IN ('image', 'before_after')`;
    // AI3-08: a spec PDF (`spec_pdf`) is read only through `/workspace/projects/:id/spec/exports`.
    if (!row) throw new ApiError('NOT_FOUND');
    return row;
  }

  private async view(row: ExportRow): Promise<RedesignExport> {
    let url: string | null = null;
    let expires: string | null = null;
    if (row.status === 'ready' && row.storage_key) {
      const signed = await this.storage.signedRead(
        row.storage_key,
        'image/png',
        REDESIGN_EXPORT_URL_TTL_SECONDS,
      );
      url = signed.url;
      expires = signed.expiresAt.toISOString();
    }
    return {
      id: row.id,
      version_id: row.version_id,
      project_id: row.project_id,
      kind: row.kind,
      status: row.status,
      stage: row.stage,
      width: row.width,
      height: row.height,
      byte_size: row.byte_size,
      file_name: redesignExportFileName(row.title, Number(row.number), row.kind),
      url,
      url_expires_at: expires,
      failure_reason: row.failure_reason,
      created_at: new Date(row.created_at).toISOString(),
    };
  }

  async create(
    actor: UserActor,
    versionId: string,
    body: CreateRedesignExport,
  ): Promise<{ status: number; body: RedesignExport }> {
    await this.features.assertOn('ai_redesign');
    const me = actor.userId;
    const created = await this.db.sql.begin(async (tx) => {
      const [v] = await tx<
        {
          id: string;
          project_id: string;
          made_with_ai: boolean;
          file_purpose: string;
          file_moderation: string;
        }[]
      >`
        SELECT v.id, v.project_id, v.made_with_ai, f.purpose::text AS file_purpose,
               f.moderation_status::text AS file_moderation
          FROM redesign_versions v
          JOIN design_projects p ON p.id = v.project_id AND p.deleted_at IS NULL
          JOIN files f ON f.id = v.file_id AND f.deleted_at IS NULL
         WHERE v.id = ${versionId} AND p.owner_user_id = ${me}
           FOR UPDATE OF v`;
      if (!v) throw new ApiError('NOT_FOUND');
      if (!v.made_with_ai) throw new ApiError('REDESIGN_EXPORT_NOT_AI');
      // ARD 13 (D-ARD-20): an AI image is exported only once moderation approved it.
      assertAiOutputReleasable(v.file_purpose, v.file_moderation);
      const [active] = await tx<{ id: string }[]>`
        SELECT id FROM redesign_exports
         WHERE version_id = ${v.id} AND kind = ${body.kind} AND status IN ('queued', 'preparing')`;
      if (active) return { id: active.id, fresh: false };
      const [row] = await tx<{ id: string }[]>`
        INSERT INTO redesign_exports (version_id, project_id, requested_by_user_id, kind)
        VALUES (${v.id}, ${v.project_id}, ${me}, ${body.kind})
        RETURNING id`;
      return { id: row!.id, fresh: true };
    });
    if (created.fresh) {
      // ARD 13 (D-ARD-20): J-41 logs carry the request id that asked for the export.
      const requestId = currentRequestId();
      const data: RedesignExportData = {
        export_id: created.id,
        ...(requestId ? { request_id: requestId } : {}),
      };
      await this.jobs.add(REDESIGN_EXPORT_JOB, data, { jobId: `j41-${created.id}` });
    }
    return {
      status: created.fresh ? 201 : 200,
      body: await this.view(await this.row(me, created.id)),
    };
  }

  /** The export with a fresh signed URL while the file exists; 404 after the sweep. */
  async get(actor: UserActor, exportId: string): Promise<RedesignExport> {
    await this.features.assertOn('ai_redesign');
    return this.view(await this.row(actor.userId, exportId));
  }

  /**
   * Stops a running export (kept as `cancelled` for the sweep, so the job keeps nothing), or
   * removes a ready, failed or cancelled one with its file at once.
   */
  async remove(actor: UserActor, exportId: string): Promise<void> {
    await this.features.assertOn('ai_redesign');
    const row = await this.row(actor.userId, exportId);
    let key: string | null = null;
    await this.db.sql.begin(async (tx) => {
      const [cancelled] = await tx<{ id: string }[]>`
        UPDATE redesign_exports SET status = 'cancelled', stage = 'cancelled',
                                    failure_reason = 'cancelled', updated_at = now()
         WHERE id = ${row.id} AND status IN ('queued', 'preparing')
        RETURNING id`;
      if (cancelled) return;
      // Read again under the transaction: the job may have finished since the first read.
      const [now] = await tx<{ file_id: string | null; storage_key: string | null }[]>`
        SELECT e.file_id, f.storage_key
          FROM redesign_exports e LEFT JOIN files f ON f.id = e.file_id
         WHERE e.id = ${row.id} FOR UPDATE OF e`;
      if (!now) return;
      await tx`DELETE FROM redesign_exports WHERE id = ${row.id}`;
      if (now.file_id) {
        await tx`UPDATE files SET deleted_at = coalesce(deleted_at, now()) WHERE id = ${now.file_id}`;
      }
      key = now.storage_key;
    });
    if (key) await this.storage.remove(key);
  }
}
