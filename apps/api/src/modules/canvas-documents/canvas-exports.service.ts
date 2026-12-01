import { Inject, Injectable } from '@nestjs/common';
import type { CanvasExport, CanvasExportCreate } from '@tatva/contracts';
import type { DbHandle } from '@tatva/db';
import { CANVAS_EXPORT_JOB, type CanvasExportData, type Storage } from '@tatva/storage';
import type { Queue } from 'bullmq';
import { sql } from 'drizzle-orm';
import type { UserActor } from '../../common/access/current-user.decorator';
import { ApiError } from '../../common/errors/api-error';
import { CANVAS_EXPORT_JOBS, DB, STORAGE } from '../../infra/infra.module';
import { FeatureFlagsService } from '../settings/feature-flags.service';
import { SETTING } from '../settings/keys';
import { SettingsService } from '../settings/settings.service';
import { CanvasDocumentsService } from './canvas-documents.service';

const iso = (v: string | Date) => new Date(v).toISOString().replace(/\.\d{3}Z$/, '.000Z');
const MIME = { png: 'image/png', jpg: 'image/jpeg', pdf: 'application/pdf' } as const;

interface ExportRow {
  id: string;
  document_id: string;
  format: 'png' | 'jpg' | 'pdf';
  status: CanvasExport['status'];
  stage: string | null;
  progress: number;
  page_count: number | null;
  error_code: string | null;
  created_at: string | Date;
  storage_key: string | null;
  title: string;
}

/**
 * G-15 (09_CANVAS section 12): canvas exports. An editor asks for a PNG, JPG or PDF of a selection,
 * frames or the whole canvas; the `canvas-export` job renders it from the document as it is when the
 * job starts (pinned by `doc_version` in the row for the record), keeping "Made with Tatva AI" marks, match
 * labels and credits. One active export per canvas (409 CANVAS_EXPORT_ACTIVE). Only the person who
 * asked sees the export; the link is private, short-lived and a download.
 */
@Injectable()
export class CanvasExportsService {
  constructor(
    @Inject(DB) private readonly handle: DbHandle,
    @Inject(STORAGE) private readonly storage: Storage,
    @Inject(CANVAS_EXPORT_JOBS) private readonly jobs: Queue,
    private readonly docs: CanvasDocumentsService,
    private readonly features: FeatureFlagsService,
    private readonly settings: SettingsService,
  ) {}

  private get db() {
    return this.handle.db;
  }

  private async on(): Promise<void> {
    await this.docs.assertOn();
    if (!(await this.features.isOn('canvas_export'))) throw new ApiError('FEATURE_OFF');
  }

  async create(actor: UserActor, id: string, body: CanvasExportCreate): Promise<CanvasExport> {
    await this.on();
    const created = await this.db.transaction(async (tx) => {
      const { doc } = await this.docs.access(tx, actor.userId, id, 'edit', true);
      const [active] = (await tx.execute(sql`
        SELECT id FROM canvas_exports WHERE document_id = ${id} AND status IN ('queued', 'preparing', 'rendering')`)) as unknown as {
        id: string;
      }[];
      if (active) throw new ApiError('CANVAS_EXPORT_ACTIVE', { export_id: active.id });
      if (body.scope.kind !== 'board') {
        const [{ n }] = (await tx.execute(sql`
          SELECT count(*)::int AS n FROM canvas_elements
           WHERE document_id = ${id} AND deleted_at IS NULL
             AND id IN (SELECT jsonb_array_elements_text(${JSON.stringify(body.scope.ids)}::jsonb)::uuid)
             ${body.scope.kind === 'frames' ? sql`AND type = 'frame'` : sql``}`)) as unknown as [
          { n: number },
        ];
        if (n === 0)
          throw new ApiError('VALIDATION_FAILED', {
            issues: [{ path: '$.scope.ids', rule: 'nothing_to_export' }],
          });
      }
      if (body.save_to_project && !doc.project_id)
        throw new ApiError('VALIDATION_FAILED', {
          issues: [{ path: '$.save_to_project', rule: 'no_project' }],
        });
      const [row] = (await tx.execute(sql`
        INSERT INTO canvas_exports (document_id, requested_by, format, scope, scale, doc_version, paper)
        VALUES (${id}, ${actor.userId}, ${body.format},
                ${JSON.stringify({ ...body.scope, save_to_project: body.save_to_project })}::jsonb, ${body.scale}, ${doc.version},
                ${body.format === 'pdf' ? (body.paper ?? null) : null})
        RETURNING id`)) as unknown as { id: string }[];
      return row!.id;
    });
    const data: CanvasExportData = { export_id: created };
    await this.jobs.add(CANVAS_EXPORT_JOB, data, { jobId: `ce-${created}` });
    return this.read(actor, created);
  }

  private async row(actor: UserActor, exportId: string): Promise<ExportRow> {
    const [r] = (await this.db.execute(sql`
      SELECT e.id, e.document_id, e.format, e.status, e.stage, e.progress, e.page_count, e.error_code, e.created_at,
             f.storage_key, d.title
        FROM canvas_exports e
        JOIN canvas_documents d ON d.id = e.document_id AND d.deleted_at IS NULL
        LEFT JOIN files f ON f.id = e.file_id AND f.deleted_at IS NULL
       WHERE e.id = ${exportId} AND e.requested_by = ${actor.userId}`)) as unknown as ExportRow[];
    if (!r) throw new ApiError('NOT_FOUND');
    // Still allowed on the canvas (a member removed from the project loses their exports' links).
    await this.docs.access(this.db, actor.userId, r.document_id, 'view');
    return r;
  }

  async read(actor: UserActor, exportId: string): Promise<CanvasExport> {
    await this.on();
    const r = await this.row(actor, exportId);
    let url: string | null = null;
    if (r.status === 'ready' && r.storage_key) {
      const { url_ttl_seconds } = await this.settings.get(
        SETTING.canvasExportFeatures.key,
        SETTING.canvasExportFeatures.schema,
      );
      const name = `${r.title.slice(0, 60) || 'canvas'}.${r.format}`;
      url = (
        await this.storage.signedRead(r.storage_key, MIME[r.format], url_ttl_seconds, {
          attachment: name,
        })
      ).url;
    }
    return {
      id: r.id,
      document_id: r.document_id,
      format: r.format,
      status: r.status,
      stage: r.stage,
      progress: Number(r.progress),
      page_count: r.page_count,
      download_url: url,
      error_code: r.error_code,
      created_at: iso(r.created_at),
    };
  }

  async cancel(actor: UserActor, exportId: string): Promise<CanvasExport> {
    await this.on();
    await this.row(actor, exportId);
    await this.db.execute(sql`
      UPDATE canvas_exports SET status = 'cancelled', finished_at = now()
       WHERE id = ${exportId} AND status IN ('queued', 'preparing', 'rendering')`);
    return this.read(actor, exportId);
  }
}
