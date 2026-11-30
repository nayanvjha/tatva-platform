import { Inject, Injectable } from '@nestjs/common';
import {
  CONSTRUCTION_STATUSES,
  revisionLetter,
  type CreateDrawingIssue,
  type DrawingIssue,
  type DrawingIssueApprovalState,
  type DrawingIssueList,
  type PlanStatusStep,
} from '@tatva/contracts';
import type { DbHandle } from '@tatva/db';
import { DRAWING_ISSUE_JOB, type DrawingIssueData, type Storage } from '@tatva/storage';
import type { Queue } from 'bullmq';
import { sql } from 'drizzle-orm';
import { AuditService } from '../../common/audit/audit.service';
import type { UserActor } from '../../common/access/current-user.decorator';
import { ApiError } from '../../common/errors/api-error';
import { DB, EXPORT_JOBS, STORAGE } from '../../infra/infra.module';
import type { Runner } from '../conversations/conversation-views';
import { planAccess } from './plan-access';

/**
 * Scenario 2 W1.09: formal drawing issues. The plan owner issues one saved version as the next
 * revision letter (assigned here under the plan row lock); anyone who can read the plan reads its
 * issues. The worker renders the issued file, and a stamped copy once the homeowner approves through
 * the approvals record (W0.04). Rows are insert-only for the API; a retry re-renders the same letter.
 */
interface IssueRow {
  id: string;
  plan_id: string;
  version: number;
  revision: string;
  sequence: number;
  purpose: DrawingIssue['purpose'];
  note: string | null;
  paper: 'A4' | 'A3';
  lint_summary: unknown;
  status_at_issue: string;
  issued_by: string | null;
  issued_by_name_snapshot: string | null;
  render_status: DrawingIssue['render_status'];
  created_at: string | Date;
  approval: string | null;
  next_revision: string | null;
}

const json = (v: unknown) => (typeof v === 'string' ? (JSON.parse(v) as unknown) : v);
const iso = (v: string | Date) => new Date(v).toISOString();
const LINK_TTL_S = 300;

@Injectable()
export class DrawingIssuesService {
  constructor(
    @Inject(DB) private readonly handle: DbHandle,
    @Inject(STORAGE) private readonly storage: Storage,
    @Inject(EXPORT_JOBS) private readonly jobs: Queue,
    private readonly audit: AuditService,
  ) {}

  private get db() {
    return this.handle.db;
  }

  /** Issues with their latest approval decision and the revision that replaced each. */
  private rows(tx: Runner, planId: string, issueId?: string) {
    return tx.execute(sql`
      SELECT i.*,
             (SELECT a.decision FROM approvals a
               WHERE a.subject_kind = 'drawing_issue' AND a.subject_id = i.id
                 AND NOT EXISTS (SELECT 1 FROM approvals b WHERE b.supersedes_id = a.id)
               ORDER BY a.decided_at DESC LIMIT 1) AS approval,
             (SELECT n.revision FROM drawing_issues n
               WHERE n.plan_id = i.plan_id AND n.sequence = i.sequence + 1) AS next_revision
        FROM drawing_issues i
       WHERE i.plan_id = ${planId} ${issueId ? sql`AND i.id = ${issueId}` : sql``}
       ORDER BY i.sequence DESC`) as unknown as Promise<IssueRow[]>;
  }

  private view(r: IssueRow, me: string): DrawingIssue {
    const lint = json(r.lint_summary) as { errors?: number; warnings?: number };
    const approval: DrawingIssueApprovalState =
      r.approval === 'approved' || r.approval === 'rejected' || r.approval === 'withdrawn'
        ? r.approval
        : 'none';
    return {
      id: r.id,
      plan_id: r.plan_id,
      version: Number(r.version),
      revision: r.revision,
      purpose: r.purpose,
      note: r.note,
      paper: r.paper,
      lint_summary: { errors: Number(lint.errors ?? 0), warnings: Number(lint.warnings ?? 0) },
      status_at_issue: r.status_at_issue,
      issued_by:
        r.issued_by === me
          ? 'You'
          : r.issued_by === null
            ? 'Former member'
            : (r.issued_by_name_snapshot?.trim().split(/\s+/)[0] ?? 'Another person'),
      render_status: r.render_status,
      approval,
      superseded_by: r.next_revision,
      created_at: iso(r.created_at),
    };
  }

  async create(actor: UserActor, planId: string, body: CreateDrawingIssue): Promise<DrawingIssue> {
    const me = actor.userId;
    const id = await this.db.transaction(async (tx) => {
      const { plan } = await planAccess(tx, me, planId, 'owner', true);
      if (plan.project_archived) throw new ApiError('PROJECT_ARCHIVED');
      const version = body.version ?? plan.current_version;
      const [stored] = (await tx.execute(sql`
        SELECT status, errors, warnings FROM home_plan_versions
         WHERE plan_id = ${planId} AND version = ${version}`)) as unknown as {
        status: PlanStatusStep;
        errors: number;
        warnings: number;
      }[];
      if (!stored) throw new ApiError('PLAN_VERSION_NOT_FOUND');
      if (body.purpose === 'construction' && !CONSTRUCTION_STATUSES.includes(stored.status))
        throw new ApiError('ISSUE_PURPOSE_NOT_ALLOWED', { status: stored.status });
      const [last] = (await tx.execute(sql`
        SELECT coalesce(max(sequence), 0)::int AS n FROM drawing_issues WHERE plan_id = ${planId}`)) as unknown as {
        n: number;
      }[];
      const sequence = Number(last?.n ?? 0) + 1;
      const options = {
        ...(body.levels ? { levels: body.levels } : {}),
        schedules: body.schedules,
      };
      const [row] = (await tx.execute(sql`
        INSERT INTO drawing_issues (plan_id, version, home_project_id, sequence, revision, purpose, note,
                                    paper, options, lint_summary, status_at_issue, issued_by,
                                    issued_by_name_snapshot)
        VALUES (${planId}, ${version}, ${plan.project_id ?? null}, ${sequence}, ${revisionLetter(sequence)},
                ${body.purpose}, ${body.note ?? null}, ${body.paper}, ${JSON.stringify(options)}::jsonb,
                ${JSON.stringify({ errors: Number(stored.errors), warnings: Number(stored.warnings) })}::jsonb,
                ${stored.status}, ${me},
                (SELECT left(nullif(btrim(name), ''), 120) FROM users WHERE id = ${me}))
        RETURNING id`)) as unknown as { id: string }[];
      await this.audit.write(tx, {
        actor: { actorType: 'user', actorId: me },
        action: 'plan.drawing_issued',
        entityType: 'home_plan',
        entityId: planId,
        after: {
          issue_id: row!.id,
          revision: revisionLetter(sequence),
          version,
          purpose: body.purpose,
        },
      });
      return row!.id;
    });
    await this.enqueue({ issue_id: id });
    return this.get(actor, planId, id);
  }

  async enqueue(data: DrawingIssueData): Promise<void> {
    await this.jobs.add(DRAWING_ISSUE_JOB, data, {
      jobId: `drawing-issue-${data.issue_id}${data.approval_id ? `-${data.approval_id}` : ''}-${Date.now()}`,
    });
  }

  async list(actor: UserActor, planId: string): Promise<DrawingIssueList> {
    const me = actor.userId;
    return this.db.transaction(async (tx) => {
      await planAccess(tx, me, planId, 'read');
      return { items: (await this.rows(tx, planId)).map((r) => this.view(r, me)) };
    });
  }

  async get(actor: UserActor, planId: string, issueId: string): Promise<DrawingIssue> {
    const me = actor.userId;
    const { row, files } = await this.db.transaction(async (tx) => {
      await planAccess(tx, me, planId, 'read');
      const [r] = await this.rows(tx, planId, issueId);
      if (!r) throw new ApiError('NOT_FOUND');
      const f = (await tx.execute(sql`
        SELECT d.role, d.page_count, f.storage_key FROM drawing_issue_files d
          JOIN files f ON f.id = d.file_id AND f.deleted_at IS NULL
         WHERE d.issue_id = ${issueId} ORDER BY d.created_at, d.id`)) as unknown as {
        role: 'issued' | 'stamped';
        page_count: number;
        storage_key: string;
      }[];
      return { row: r, files: f };
    });
    const links = await Promise.all(
      files.map(async (f) => ({
        role: f.role,
        page_count: Number(f.page_count),
        url: (await this.storage.signedRead(f.storage_key, 'application/pdf', LINK_TTL_S)).url,
      })),
    );
    return { ...this.view(row, me), files: links };
  }

  /** A failed render is made again for the same revision; no new letter (AC-10). */
  async retry(actor: UserActor, planId: string, issueId: string): Promise<DrawingIssue> {
    const me = actor.userId;
    await this.db.transaction(async (tx) => {
      await planAccess(tx, me, planId, 'owner', true);
      const [r] = await this.rows(tx, planId, issueId);
      if (!r) throw new ApiError('NOT_FOUND');
      if (r.render_status !== 'failed') throw new ApiError('ISSUE_NOT_FAILED');
    });
    await this.enqueue({ issue_id: issueId });
    return this.get(actor, planId, issueId);
  }
}
