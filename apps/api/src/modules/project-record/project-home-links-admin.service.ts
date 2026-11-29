import { Inject, Injectable } from '@nestjs/common';
import type { AdminJobHomeLinkList, SpineIntegrity } from '@tatva/contracts';
import { runSpineIntegrityReport, type DbHandle } from '@tatva/db';
import { sql } from 'drizzle-orm';
import type { StaffActor } from '../../common/access/current-user.decorator';
import { AuditService } from '../../common/audit/audit.service';
import { ApiError } from '../../common/errors/api-error';
import { DB } from '../../infra/infra.module';

const iso = (v: string | Date) => new Date(v).toISOString().replace(/\.\d{3}Z$/, '.000Z');

/**
 * W0.03 console: the jobs the backfill could not link (ambiguous: two or more of the homeowner's
 * projects hold something shared in the job's conversation; unlinked: none does), the staff link,
 * and the spine integrity counts. The candidate rule is the view `project_job_home_candidates`
 * (migration 0091), the same one the worker backfill reads. The link is the only admin write to a
 * job: it fills an empty `home_project_id` with a live project owned by the job's homeowner, never
 * moves a set one, and is audited with the staff member's reason.
 */
@Injectable()
export class ProjectHomeLinksAdminService {
  constructor(
    @Inject(DB) private readonly db: DbHandle,
    private readonly audit: AuditService,
  ) {}

  async waiting(staff: StaffActor, reason: string): Promise<AdminJobHomeLinkList> {
    return this.db.db.transaction(async (tx) => {
      const rows = (await tx.execute(sql`
        SELECT j.id AS job_id, j.title, j.conversation_id, j.created_at,
               coalesce((SELECT jsonb_agg(jsonb_build_object('id', hp.id, 'name', hp.name) ORDER BY hp.name, hp.id)
                           FROM project_job_home_candidates c JOIN home_projects hp ON hp.id = c.home_project_id
                          WHERE c.job_id = j.id), '[]'::jsonb) AS candidates,
               coalesce((SELECT jsonb_agg(jsonb_build_object('id', hp.id, 'name', hp.name) ORDER BY hp.name, hp.id)
                           FROM home_projects hp
                          WHERE hp.owner_user_id = j.homeowner_user_id AND hp.deleted_at IS NULL), '[]'::jsonb)
                 AS homeowner_projects
          FROM projects j
          JOIN users u ON u.id = j.homeowner_user_id AND u.deleted_at IS NULL
         WHERE j.home_project_id IS NULL
           AND (SELECT count(*) FROM project_job_home_candidates c WHERE c.job_id = j.id) <> 1
         ORDER BY j.created_at, j.id
         LIMIT 100`)) as unknown as {
        job_id: string;
        title: string;
        conversation_id: string;
        created_at: string | Date;
        candidates: { id: string; name: string }[];
        homeowner_projects: { id: string; name: string }[];
      }[];
      await this.audit.write(tx, {
        actor: { actorType: 'staff', actorId: staff.staffId, reason },
        action: 'project.home_links_view',
        entityType: 'project',
        entityId: null,
        after: { count: rows.length },
      });
      return {
        data: rows.map((r) => ({
          job_id: r.job_id,
          title: r.title,
          conversation_id: r.conversation_id,
          state: r.candidates.length > 1 ? 'ambiguous' : 'unlinked',
          candidates: r.candidates,
          homeowner_projects: r.homeowner_projects,
          created_at: iso(r.created_at),
        })),
      };
    });
  }

  async link(staff: StaffActor, jobId: string, homeProjectId: string, reason: string) {
    return this.db.db.transaction(async (tx) => {
      const [job] = (await tx.execute(sql`
        SELECT id, homeowner_user_id, home_project_id FROM projects WHERE id = ${jobId} FOR UPDATE`)) as unknown as {
        id: string;
        homeowner_user_id: string;
        home_project_id: string | null;
      }[];
      if (!job) throw new ApiError('NOT_FOUND');
      if (job.home_project_id !== null) {
        if (job.home_project_id === homeProjectId)
          return { job_id: jobId, home_project_id: homeProjectId };
        throw new ApiError('PROJECT_STATE', { reason: 'already_linked' });
      }
      const [hp] = (await tx.execute(sql`
        SELECT owner_user_id FROM home_projects WHERE id = ${homeProjectId} AND deleted_at IS NULL
        FOR SHARE`)) as unknown as { owner_user_id: string }[];
      if (!hp) throw new ApiError('PROJECT_NOT_FOUND');
      if (hp.owner_user_id !== job.homeowner_user_id) throw new ApiError('PROJECT_MISMATCH');
      await tx.execute(
        sql`UPDATE projects SET home_project_id = ${homeProjectId} WHERE id = ${jobId}`,
      );
      await this.audit.write(tx, {
        actor: { actorType: 'staff', actorId: staff.staffId, reason },
        action: 'project.home_project_link',
        entityType: 'project',
        entityId: jobId,
        after: { home_project_id: homeProjectId, linked_by: 'staff' },
      });
      return { job_id: jobId, home_project_id: homeProjectId };
    });
  }

  async integrity(since?: Date): Promise<SpineIntegrity> {
    return runSpineIntegrityReport(this.db.sql, since ? { since } : {});
  }
}
