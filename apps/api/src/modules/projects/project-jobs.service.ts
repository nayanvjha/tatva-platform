import { Inject, Injectable } from '@nestjs/common';
import type { HomeProjectJobList, ProjectStatus } from '@tatva/contracts';
import type { DbHandle } from '@tatva/db';
import { sql } from 'drizzle-orm';
import type { UserActor } from '../../common/access/current-user.decorator';
import { ApiError } from '../../common/errors/api-error';
import { DB } from '../../infra/infra.module';
import { FeatureFlagsService } from '../settings/feature-flags.service';
import { projectAccess } from './project-access';

const iso = (v: string | Date) => new Date(v).toISOString().replace(/\.\d{3}Z$/, '.000Z');

/**
 * W0.03: the professional jobs (`projects`) linked to a home project, for its members. Read through
 * `projectAccess` with need `view` (a stranger gets 404 PROJECT_NOT_FOUND); behind
 * `features.project_spine` like the other spine routes. Each job shows its title, the professional's
 * business name snapshot, its status and the accepted estimate version. The job's thread and
 * estimates stay on the job's own routes, which keep their conversation-side access.
 */
@Injectable()
export class ProjectJobsService {
  constructor(
    @Inject(DB) private readonly handle: DbHandle,
    private readonly features: FeatureFlagsService,
  ) {}

  async list(actor: UserActor, projectId: string): Promise<HomeProjectJobList> {
    if (!(await this.features.isOn('project_spine'))) throw new ApiError('FEATURE_OFF');
    await projectAccess(this.handle.db, actor.userId, projectId, 'view');
    const rows = (await this.handle.db.execute(sql`
      SELECT p.id, p.title, p.status::text AS status, p.professional_name,
             p.accepted_estimate_version, p.updated_at
        FROM projects p
       WHERE p.home_project_id = ${projectId}
       ORDER BY p.updated_at DESC, p.id DESC
       LIMIT 100`)) as unknown as {
      id: string;
      title: string;
      status: ProjectStatus;
      professional_name: string | null;
      accepted_estimate_version: number | null;
      updated_at: string | Date;
    }[];
    return {
      data: rows.map((r) => ({
        id: r.id,
        title: r.title,
        status: r.status,
        professional_name: r.professional_name,
        accepted_estimate_version: r.accepted_estimate_version,
        updated_at: iso(r.updated_at),
      })),
    };
  }
}
