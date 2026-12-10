import { Inject, Injectable } from '@nestjs/common';
import type {
  AdminAiSpend,
  AdminAuditPage,
  AdminAuditQuery,
  AdminJobFailure,
  AdminJobFailureList,
  AdminJobFailureQuery,
  AdminProviderHealth,
  AdminQueues,
  AdminWeeklyKpi,
  AiCapability,
} from '@tatva/contracts';
import { ApiError } from '../../common/errors/api-error';
import { fxBasis, type AiRegistry } from '@tatva/ai';
import { AI_REGISTRY } from '../ai/registry.token';
import type { DbHandle } from '@tatva/db';
import type { Queue } from 'bullmq';
import { sql } from 'drizzle-orm';
import type { StaffActor } from '../../common/access/current-user.decorator';
import { AuditService } from '../../common/audit/audit.service';
import {
  AI_JOBS,
  CANVAS_EXPORT_JOBS,
  DB,
  EXPORT_JOBS,
  MAINTENANCE_JOBS,
  MEDIA_JOBS,
} from '../../infra/infra.module';
import { SETTING } from '../settings/keys';
import { SettingsService } from '../settings/settings.service';

const iso = (d: Date | string) => (d instanceof Date ? d.toISOString() : new Date(d).toISOString());

/** Ids only from a job's data: string values whose key ends in `id` (never text, links or bodies). */
export function jobIds(data: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (!data || typeof data !== 'object') return out;
  for (const [k, v] of Object.entries(data as Record<string, unknown>)) {
    if (/(^id|_id|Id)$/.test(k) && typeof v === 'string' && /^[\w-]{1,64}$/.test(v)) out[k] = v;
  }
  return out;
}

/** The error's class only: the first word before a colon, letters and digits (no message text). */
export function errorClass(reason: string | undefined): string {
  const m = /^([A-Za-z][\w]{0,60})(?=[:\s]|$)/.exec(reason ?? '');
  return m?.[1] ?? 'Error';
}

/**
 * G-25: read-only console views. AI spend for the month (from `ai_runs.cost_paise`, the adapters'
 * own estimates at the settings rate; no key value), the queue counts (BullMQ `getJobCounts` and the
 * latest failed jobs, ids only; retry and discard are G-26), and the audit log (super admin; the
 * read is itself audited `audit.query`, as the CLI does).
 */
@Injectable()
export class AdminConsoleService {
  constructor(
    @Inject(DB) private readonly db: DbHandle,
    private readonly settings: SettingsService,
    private readonly audit: AuditService,
    @Inject(MEDIA_JOBS) private readonly media: Queue,
    @Inject(MAINTENANCE_JOBS) private readonly maintenance: Queue,
    @Inject(AI_JOBS) private readonly ai: Queue,
    @Inject(EXPORT_JOBS) private readonly exports: Queue,
    @Inject(CANVAS_EXPORT_JOBS) private readonly canvasExports: Queue,
    @Inject(AI_REGISTRY) private readonly registry: AiRegistry,
  ) {}

  /** G-25 gap: the last provider check per name, reused for a minute so repeat clicks cost nothing. */
  private readonly lastHealth = new Map<string, AdminProviderHealth & { at: number }>();

  async providerHealth(
    staff: StaffActor,
    name: string,
    reason: string,
  ): Promise<AdminProviderHealth> {
    const prev = this.lastHealth.get(name);
    if (prev && Date.now() - prev.at < 60_000) {
      const { at: _at, ...rest } = prev;
      return { ...rest, cached: true };
    }
    const r = await this.registry.health(name);
    if (!r) throw new ApiError('NOT_FOUND');
    const out: AdminProviderHealth = {
      provider: name,
      ok: r.ok,
      latency_ms: Math.max(0, Math.round(r.latency_ms)),
      checked_at: new Date().toISOString(),
      cached: false,
    };
    this.lastHealth.set(name, { ...out, at: Date.now() });
    await this.db.db.transaction((tx) =>
      this.audit.write(tx, {
        actor: { actorType: 'staff', actorId: staff.staffId, reason },
        action: 'ai.provider_health',
        entityType: 'ai_provider',
        entityId: null,
        after: { provider: name, ok: out.ok, latency_ms: out.latency_ms },
      }),
    );
    return out;
  }

  /**
   * MVP-T34: the funnel by India week (Monday start), oldest first, the week in progress last.
   * One count per stage: members with a new app sign-in, accounts created, home projects and
   * plans created (deleted ones left out), enquiries sent, estimate versions sent and accepted.
   * Each week's bounds are India midnights turned back into instants, so the columns are compared
   * as stored. Counts only; no name or id leaves this query.
   */
  async weeklyKpi(weeks = 8): Promise<AdminWeeklyKpi> {
    const rows = await this.db.sql<
      {
        week_start: string;
        signed_in: number;
        new_members: number;
        home_projects: number;
        plans: number;
        enquiries: number;
        estimates_sent: number;
        estimates_accepted: number;
      }[]
    >`
      WITH w AS (
        SELECT ws::date AS week_start,
               ws AT TIME ZONE 'Asia/Kolkata' AS lo,
               (ws + interval '1 week') AT TIME ZONE 'Asia/Kolkata' AS hi
          FROM generate_series(
                 date_trunc('week', now() AT TIME ZONE 'Asia/Kolkata') - make_interval(weeks => ${weeks - 1}::int),
                 date_trunc('week', now() AT TIME ZONE 'Asia/Kolkata'),
                 interval '1 week') AS ws
      )
      SELECT to_char(w.week_start, 'YYYY-MM-DD') AS week_start,
             (SELECT count(DISTINCT s.user_id) FROM sessions s
               WHERE s.created_at >= w.lo AND s.created_at < w.hi)::int AS signed_in,
             (SELECT count(*) FROM users u
               WHERE u.created_at >= w.lo AND u.created_at < w.hi)::int AS new_members,
             (SELECT count(*) FROM home_projects p
               WHERE p.deleted_at IS NULL AND p.created_at >= w.lo AND p.created_at < w.hi)::int AS home_projects,
             (SELECT count(*) FROM home_plans p
               WHERE p.deleted_at IS NULL AND p.created_at >= w.lo AND p.created_at < w.hi)::int AS plans,
             (SELECT count(*) FROM conversations c
               WHERE c.origin = 'enquiry' AND c.created_at >= w.lo AND c.created_at < w.hi)::int AS enquiries,
             (SELECT count(*) FROM project_estimates e
               WHERE e.sent_at >= w.lo AND e.sent_at < w.hi)::int AS estimates_sent,
             (SELECT count(*) FROM project_estimates e
               WHERE e.status = 'accepted' AND e.decided_at >= w.lo AND e.decided_at < w.hi)::int AS estimates_accepted
        FROM w
       ORDER BY w.week_start`;
    return {
      weeks: rows.map((r) => ({ ...r })),
      timezone: 'Asia/Kolkata',
      generated_at: new Date().toISOString(),
    };
  }

  async spend(): Promise<AdminAiSpend> {
    const rows = await this.db.sql<
      {
        capability: AiCapability;
        runs: number;
        done: number;
        failed: number;
        spent: number;
        credits: number;
        left: number;
      }[]
    >`
      SELECT capability::text AS capability, count(*)::int AS runs,
             count(*) FILTER (WHERE status = 'done')::int AS done,
             count(*) FILTER (WHERE status IN ('failed', 'blocked_policy', 'unclear_photo'))::int AS failed,
             coalesce(sum(cost_paise), 0)::int AS spent, coalesce(sum(credits_charged), 0)::int AS credits,
             count(*) FILTER (WHERE data_left_india)::int AS left
        FROM ai_runs
       WHERE created_at >= date_trunc('month', now() AT TIME ZONE 'Asia/Kolkata') AT TIME ZONE 'Asia/Kolkata'
       GROUP BY 1 ORDER BY 1`;
    const [res] = await this.db.sql<{ reserved: number; month: Date | string }[]>`
      SELECT coalesce(sum(reserved_paise), 0)::int AS reserved,
             date_trunc('month', now() AT TIME ZONE 'Asia/Kolkata') AS month
        FROM ai_runs WHERE status IN ('queued', 'running', 'partial')`;
    const envelope = await this.settings.getOptional(
      SETTING.aiEnvelope.key,
      SETTING.aiEnvelope.schema,
    );
    return {
      month_start: iso(res!.month).slice(0, 10),
      envelope_paise: envelope ?? null,
      reserved_paise: res?.reserved ?? 0,
      spent_paise: rows.reduce((n, r) => n + r.spent, 0),
      by_capability: rows.map((r) => ({
        capability: r.capability,
        runs: r.runs,
        done: r.done,
        failed: r.failed,
        spent_paise: r.spent,
        credits_charged: r.credits,
        data_left_india: r.left,
      })),
      basis: `Estimates from each adapter's price lines at ${fxBasis()}, not invoices.`,
    };
  }

  async queues(): Promise<AdminQueues> {
    const all: [string, Queue][] = [
      ['media', this.media],
      ['maintenance', this.maintenance],
      ['ai', this.ai],
      ['exports', this.exports],
      ['canvas-export', this.canvasExports],
    ];
    try {
      const rows = await Promise.all(
        all.map(async ([name, q]) => {
          const c = await q.getJobCounts('waiting', 'active', 'delayed', 'failed');
          const [oldest] = await q.getJobs(['waiting'], 0, 0, true);
          const failed = await q.getFailed(0, 9);
          return {
            name,
            waiting: c.waiting ?? 0,
            active: c.active ?? 0,
            delayed: c.delayed ?? 0,
            failed: c.failed ?? 0,
            oldest_waiting_s: oldest
              ? Math.max(0, Math.round((Date.now() - oldest.timestamp) / 1000))
              : null,
            failed_recent: failed.map((j) => ({
              job: j.name,
              attempts: j.attemptsMade,
              error_class: errorClass(j.failedReason),
              ids: jobIds(j.data),
              failed_at: j.finishedOn ? new Date(j.finishedOn).toISOString() : null,
            })),
          };
        }),
      );
      return { available: true, queues: rows, checked_at: new Date().toISOString() };
    } catch {
      // Valkey down: the page says the counts are unavailable rather than showing zeros.
      return { available: false, queues: [], checked_at: new Date().toISOString() };
    }
  }

  async auditLog(staff: StaffActor, q: AdminAuditQuery, reason: string): Promise<AdminAuditPage> {
    return this.db.db.transaction(async (tx) => {
      const rows = (await tx.execute(sql`
        SELECT id::text AS id, created_at, actor_type::text AS actor_type, actor_id, action, entity_type, entity_id, reason
          FROM audit_log
         WHERE (${q.actor_id ?? null}::uuid IS NULL OR actor_id = ${q.actor_id ?? null}::uuid)
           AND (${q.action ?? null}::text IS NULL OR action = ${q.action ?? null}::text)
           AND (${q.entity_id ?? null}::uuid IS NULL OR entity_id = ${q.entity_id ?? null}::uuid)
           AND (${q.from ?? null}::date IS NULL OR created_at >= ${q.from ?? null}::date)
           AND (${q.to ?? null}::date IS NULL OR created_at < (${q.to ?? null}::date + 1))
           AND (${q.cursor ?? null}::bigint IS NULL OR id < ${q.cursor ?? null}::bigint)
         ORDER BY id DESC
         LIMIT ${q.limit + 1}`)) as unknown as {
        id: string;
        created_at: Date | string;
        actor_type: string;
        actor_id: string | null;
        action: string;
        entity_type: string;
        entity_id: string | null;
        reason: string | null;
      }[];
      await this.audit.write(tx, {
        actor: { actorType: 'staff', actorId: staff.staffId, reason },
        action: 'audit.query',
        entityType: 'audit_log',
        after: {
          actor: q.actor_id ?? null,
          action: q.action ?? null,
          entity_id: q.entity_id ?? null,
          from: q.from ?? null,
          to: q.to ?? null,
          limit: q.limit,
        },
      });
      const page = rows.slice(0, q.limit);
      return {
        data: page.map((r) => ({ ...r, created_at: iso(r.created_at) })),
        next_cursor: rows.length > q.limit ? (page[page.length - 1]?.id ?? null) : null,
      };
    });
  }

  private queueByName(name: string): Queue | null {
    const all: Record<string, Queue> = {
      media: this.media,
      maintenance: this.maintenance,
      ai: this.ai,
      exports: this.exports,
      'canvas-export': this.canvasExports,
    };
    return all[name] ?? null;
  }

  private async switchOn(): Promise<boolean> {
    const s = await this.settings.getOptional(
      SETTING.adminJobFailuresFeatures.key,
      SETTING.adminJobFailuresFeatures.schema,
    );
    return s?.enabled === true;
  }

  /** G-26: the dead-letter list (ids only). Readable with the switch off; acting needs it on. */
  async jobFailures(q: AdminJobFailureQuery): Promise<AdminJobFailureList> {
    const rows = await this.db.sql<
      (Omit<AdminJobFailure, 'created_at' | 'handled_at'> & {
        created_at: Date | string;
        handled_at: Date | string | null;
      })[]
    >`
      SELECT id, queue, job_name, job_id, attempts::int AS attempts, error_class, error_code, object_ref, status, created_at, handled_at
        FROM job_failures WHERE status = ${q.status} ORDER BY created_at DESC LIMIT ${q.limit}`;
    return {
      enabled: await this.switchOn(),
      data: rows.map((r) => ({
        ...r,
        object_ref: (typeof r.object_ref === 'string'
          ? JSON.parse(r.object_ref)
          : r.object_ref) as Record<string, string>,
        created_at: iso(r.created_at),
        handled_at: r.handled_at ? iso(r.handled_at) : null,
      })),
    };
  }

  /** G-26: put a failed job back on its queue (BullMQ retry), audited; or discard it, audited. */
  async handleFailure(
    staff: StaffActor,
    id: string,
    action: 'retry' | 'discard',
    reason: string,
  ): Promise<AdminJobFailure> {
    if (!(await this.switchOn())) throw new ApiError('FEATURE_OFF');
    const [row] = await this.db.sql<{ queue: string; job_id: string; status: string }[]>`
      SELECT queue, job_id, status FROM job_failures WHERE id = ${id}`;
    if (!row) throw new ApiError('NOT_FOUND');
    if (row.status !== 'open') throw new ApiError('JOB_NOT_RETRYABLE', { status: row.status });
    const q = this.queueByName(row.queue);
    const job = q ? await q.getJob(row.job_id) : undefined;
    if (action === 'retry') {
      if (!job || !(await job.isFailed()))
        throw new ApiError('JOB_NOT_RETRYABLE', { reason: 'not_in_failed_set' });
      await job.retry();
    } else if (job && (await job.isFailed())) {
      await job.remove();
    }
    await this.db.db.transaction(async (tx) => {
      await tx.execute(sql`
        UPDATE job_failures SET status = ${action === 'retry' ? 'retried' : 'discarded'},
               handled_by_staff_id = ${staff.staffId}, handled_at = now() WHERE id = ${id}`);
      await this.audit.write(tx, {
        actor: { actorType: 'staff', actorId: staff.staffId, reason },
        action: action === 'retry' ? 'job_failure.retry' : 'job_failure.discard',
        entityType: 'job_failure',
        entityId: id,
        after: { queue: row.queue },
      });
    });
    const list = await this.db.sql<
      { status: string }[]
    >`SELECT status FROM job_failures WHERE id = ${id}`;
    const page = await this.jobFailures({
      status: list[0]!.status as AdminJobFailure['status'],
      limit: 100,
    });
    return page.data.find((f) => f.id === id)!;
  }
}
