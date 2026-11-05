import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import {
  LIBRARY_IMPORT_LICENCES,
  type LibraryImportRefusal,
  type LibraryImportRequest,
  type LibraryImportStarted,
} from '@tatva/contracts';
import type { DbHandle } from '@tatva/db';
import { LIBRARY_IMPORT_JOB, libraryImportJobId, type LibraryImportData } from '@tatva/storage';
import type { Queue } from 'bullmq';
import { sql } from 'drizzle-orm';
import type { StaffActor } from '../../common/access/current-user.decorator';
import { AuditService } from '../../common/audit/audit.service';
import { ApiError } from '../../common/errors/api-error';
import { ENV, type Env } from '../../config/env';
import { DB, MAINTENANCE_JOBS } from '../../infra/infra.module';
import { NEVER_LIST_NAME } from './library-shared';

/**
 * `POST /admin/studio/library/import` (TC3.4; D-TC-51, D-TC-55): super admin only. The route refuses
 * what it can see (production, `features.licensed_content` off, an unusable source or licence)
 * with 409 `LIBRARY_IMPORT_REFUSED` and `details.reason`; otherwise it queues one J-36 run and
 * answers 202 with its id. The worker checks every gate again, and also the adapter and the hourly
 * pace, before it asks any provider anything. Only a fixture adapter exists in this Part, so no
 * deployed run can fetch an image.
 */
@Injectable()
export class LibraryImportService {
  constructor(
    @Inject(DB) private readonly db: DbHandle,
    @Inject(ENV) private readonly env: Env,
    @Inject(MAINTENANCE_JOBS) private readonly maintenance: Queue,
    private readonly audit: AuditService,
  ) {}

  /** The first refusal the route can see, or null. */
  private async refusal(body: LibraryImportRequest): Promise<LibraryImportRefusal | null> {
    const names = [
      this.env.APP_ENV,
      process.env.RAILWAY_ENVIRONMENT_NAME,
      process.env.NODE_ENV === 'production' ? 'production' : '',
    ].map((v) => String(v ?? '').toLowerCase());
    if (names.includes('production')) return 'production';
    const [row] = (await this.db.db.execute(sql`
      SELECT (SELECT (value ->> 'enabled')::boolean FROM settings
               WHERE key = 'features.licensed_content') AS enabled,
             s.channel::text AS channel, s.status AS source_status, s.name AS source_name,
             l.id AS licence_id, l.source_id AS licence_source, l.licence_type, l.hotlink_only,
             l.allowed_display, l.allowed_commercial, l.starts_at <= now() AS started,
             (l.expires_at IS NOT NULL AND l.expires_at <= now()) AS expired
        FROM (SELECT 1) one
        LEFT JOIN content_sources s ON s.id = ${body.source_id}
        LEFT JOIN content_licences l ON l.id = ${body.licence_id}`)) as unknown as {
      enabled: boolean | null;
      channel: string | null;
      source_status: string | null;
      source_name: string | null;
      licence_id: string | null;
      licence_source: string | null;
      licence_type: string | null;
      hotlink_only: boolean | null;
      allowed_display: boolean | null;
      allowed_commercial: boolean | null;
      started: boolean | null;
      expired: boolean | null;
    }[];
    const r = row!;
    if (!r.enabled) return 'licensed_content_off';
    if (r.channel === null) return 'source_not_found';
    if (r.channel !== 'licensed_provider') return 'source_not_provider';
    if (r.source_status !== 'active') return 'source_not_active';
    if (NEVER_LIST_NAME.test(r.source_name ?? '')) return 'never_list';
    if (r.licence_id === null) return 'licence_not_found';
    if (r.licence_source !== body.source_id) return 'licence_source_mismatch';
    if (r.hotlink_only) return 'licence_hotlink_only';
    if (!r.allowed_display) return 'licence_display_not_allowed';
    if (!r.allowed_commercial) return 'licence_commercial_not_allowed';
    if (r.expired) return 'licence_expired';
    if (!r.started) return 'licence_not_started';
    if (!(LIBRARY_IMPORT_LICENCES as readonly string[]).includes(r.licence_type ?? '')) {
      return 'licence_type_not_allowed';
    }
    return null;
  }

  async start(
    staff: StaffActor,
    body: LibraryImportRequest,
    reason: string,
  ): Promise<LibraryImportStarted> {
    const refused = await this.refusal(body);
    if (refused) throw new ApiError('LIBRARY_IMPORT_REFUSED', { reason: refused });
    const runId = randomUUID();
    const data: LibraryImportData = {
      runId,
      sourceId: body.source_id,
      licenceId: body.licence_id,
      queries: body.queries,
      ...(body.cap !== undefined ? { cap: body.cap } : {}),
      staffId: staff.staffId,
    };
    await this.db.db.transaction(async (tx) => {
      await this.audit.write(tx, {
        actor: { actorType: 'staff', actorId: staff.staffId, reason },
        action: 'library.import_start',
        entityType: 'content_source',
        entityId: body.source_id,
        after: { run_id: runId, licence_id: body.licence_id, queries: body.queries.length },
      });
    });
    // One attempt: a failed run is looked at, never repeated on its own (D-TC-51).
    await this.maintenance.add(LIBRARY_IMPORT_JOB, data, {
      jobId: libraryImportJobId(runId),
      attempts: 1,
    });
    return { run_id: runId };
  }
}
