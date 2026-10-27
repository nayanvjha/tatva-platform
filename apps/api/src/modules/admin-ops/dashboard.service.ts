import { Inject, Injectable, Logger } from '@nestjs/common';
import type { AdminDashboard } from '@tatva/contracts';
import type { DbHandle } from '@tatva/db';
import type { StaffActor } from '../../common/access/current-user.decorator';
import { DB } from '../../infra/infra.module';
import { SETTING } from '../settings/keys';
import { SettingsService } from '../settings/settings.service';

type Section = AdminDashboard['failed_sections'][number];
type Queue = NonNullable<AdminDashboard['oldest']>['queue'];

const age = (seconds: number | null) =>
  seconds === null ? null : Math.max(0, Math.floor(seconds));

/**
 * ADM-02 Today (08 §4.3.1, ADMIN-008; P14-PLAN D-P14-10). Counts only: no names, no notes. Each
 * section is read on its own, so one failing query leaves the others standing and is named in
 * `failed_sections` (the "One section failed" frame). Support has no verification access
 * (D-P7-39) and no supply density (08 §5 row 3), so both answer null for Support.
 */
@Injectable()
export class DashboardService {
  private readonly log = new Logger(DashboardService.name);

  constructor(
    @Inject(DB) private readonly db: DbHandle,
    private readonly settings: SettingsService,
  ) {}

  async today(staff: StaffActor, now = new Date()): Promise<AdminDashboard> {
    const failed: Section[] = [];
    const guard = async <T>(section: Section, read: () => Promise<T>): Promise<T | null> => {
      try {
        return await read();
      } catch (err) {
        failed.push(section);
        this.log.warn(`dashboard section ${section} failed: ${(err as Error).message}`);
        return null;
      }
    };
    const support = staff.role === 'support';
    const slaHours = await this.settings.get(
      SETTING.moderationSlaHours.key,
      SETTING.moderationSlaHours.schema,
    );

    const [verifications, reports, held, data, density, maintenance] = await Promise.all([
      support ? null : guard('verifications', () => this.verifications(now)),
      guard('reports', () => this.reports(now, slaHours)),
      guard('held_images', () => this.heldImages(now)),
      guard('data_requests', () => this.dataRequests(now)),
      support ? null : guard('category_density', () => this.density()),
      this.settings.get(SETTING.maintenance.key, SETTING.maintenance.schema),
    ]);

    const waiting: { queue: Queue; count: number; age: number | null }[] = [];
    if (verifications) {
      waiting.push({
        queue: 'verifications',
        count: verifications.pending + verifications.re_review,
        age: verifications.oldest_age_s,
      });
    }
    if (reports) {
      waiting.push({
        queue: 'reports',
        count: reports.open + reports.in_review,
        age: reports.oldest_age_s,
      });
    }
    if (held) waiting.push({ queue: 'held_images', count: held.count, age: held.oldest_age_s });
    if (data) {
      waiting.push({
        queue: 'data_requests',
        count: data.deletion_exceptions + data.exports_failed,
        age: null,
      });
    }
    const oldest = waiting
      .filter((w) => w.count > 0 && w.age !== null)
      .sort((a, b) => b.age! - a.age!)[0];

    return {
      total_waiting: waiting.reduce((sum, w) => sum + w.count, 0),
      oldest: oldest ? { queue: oldest.queue, age_s: oldest.age! } : null,
      verifications,
      reports,
      held_images: held,
      data_requests: data,
      category_density: density,
      maintenance_enabled: maintenance.enabled,
      failed_sections: failed,
      generated_at: now.toISOString(),
    };
  }

  /** Initial cases waiting, re-reviews waiting, and cases sent back (which wait on the professional). */
  private async verifications(now: Date): Promise<NonNullable<AdminDashboard['verifications']>> {
    const [row] = await this.db.sql<
      {
        pending: number;
        re_review: number;
        needs_more: number;
        oldest_s: number | null;
        over_sla: number;
      }[]
    >`
      SELECT count(*) FILTER (WHERE status = 'pending' AND kind = 'initial')::int AS pending,
             count(*) FILTER (WHERE status = 'pending' AND kind = 're_review')::int AS re_review,
             count(*) FILTER (WHERE status = 'needs_more')::int AS needs_more,
             extract(epoch FROM ${now.toISOString()}::timestamptz - min(submitted_at) FILTER (WHERE status = 'pending'))::float8 AS oldest_s,
             count(*) FILTER (WHERE status = 'pending' AND sla_due_at < ${now.toISOString()}::timestamptz)::int AS over_sla
        FROM verification_cases
       WHERE status IN ('pending', 'needs_more')`;
    return {
      pending: row!.pending,
      needs_more: row!.needs_more,
      re_review: row!.re_review,
      oldest_age_s: age(row!.oldest_s),
      over_sla: row!.over_sla,
    };
  }

  /** Open and in-review reports; past SLA by `moderation.sla_hours` (12 §8.4). */
  private async reports(
    now: Date,
    slaHours: number,
  ): Promise<NonNullable<AdminDashboard['reports']>> {
    const [row] = await this.db.sql<
      {
        open: number;
        in_review: number;
        high: number;
        auto_hidden: number;
        oldest_s: number | null;
        over: number;
      }[]
    >`
      SELECT count(*) FILTER (WHERE status = 'open')::int AS open,
             count(*) FILTER (WHERE status = 'in_review')::int AS in_review,
             count(*) FILTER (WHERE severity = 'high')::int AS high,
             count(*) FILTER (WHERE auto_hidden_at IS NOT NULL)::int AS auto_hidden,
             extract(epoch FROM ${now.toISOString()}::timestamptz - min(created_at))::float8 AS oldest_s,
             count(*) FILTER (WHERE created_at < ${now.toISOString()}::timestamptz - make_interval(hours => ${slaHours}))::int AS over
        FROM reports
       WHERE status IN ('open', 'in_review')`;
    return {
      open: row!.open,
      in_review: row!.in_review,
      high_severity: row!.high,
      auto_hidden: row!.auto_hidden,
      oldest_age_s: age(row!.oldest_s),
      over_24h: row!.over,
    };
  }

  /**
   * Portfolio images an automated check flagged (08 §4.3.1: `moderation_status = flagged`).
   * Uploads simply waiting for staff review (`pending`, D-RW-04) are Image review's queue, not
   * counted here, so no image is counted twice (D-P14-24).
   */
  private async heldImages(now: Date): Promise<NonNullable<AdminDashboard['held_images']>> {
    const [row] = await this.db.sql<{ n: number; oldest_s: number | null }[]>`
      SELECT count(*)::int AS n,
             extract(epoch FROM ${now.toISOString()}::timestamptz - min(updated_at))::float8 AS oldest_s
        FROM files
       WHERE moderation_status = 'flagged' AND deleted_at IS NULL`;
    return { count: row!.n, oldest_age_s: age(row!.oldest_s) };
  }

  private async dataRequests(now: Date): Promise<NonNullable<AdminDashboard['data_requests']>> {
    const [row] = await this.db.sql<
      { due: number; exceptions: number; requested: number; failed: number }[]
    >`
      SELECT count(*) FILTER (WHERE kind = 'deletion' AND status = 'pending'
                                AND execute_after < ${now.toISOString()}::timestamptz + interval '48 hours')::int AS due,
             count(*) FILTER (WHERE kind = 'deletion' AND status = 'exception')::int AS exceptions,
             count(*) FILTER (WHERE kind = 'export' AND status = 'requested')::int AS requested,
             count(*) FILTER (WHERE kind = 'export' AND status = 'failed')::int AS failed
        FROM data_requests`;
    return {
      deletions_due_48h: row!.due,
      deletion_exceptions: row!.exceptions,
      exports_requested: row!.requested,
      exports_failed: row!.failed,
    };
  }

  /** Verified and pending professionals by primary category, active categories (MVP-D-047). */
  private async density(): Promise<NonNullable<AdminDashboard['category_density']>> {
    const rows = await this.db.sql<
      {
        category_id: string;
        name: string;
        status: string;
        verified: number;
        pending: number;
        target_count: number | null;
      }[]
    >`
      SELECT c.id AS category_id, c.name, c.status::text AS status,
             count(p.id) FILTER (WHERE p.verification_status = 'verified' AND u.status = 'active')::int AS verified,
             count(p.id) FILTER (WHERE p.verification_status = 'pending')::int AS pending,
             c.target_count
        FROM categories c
        LEFT JOIN professionals p ON p.primary_category_id = c.id AND p.deleted_at IS NULL
        LEFT JOIN users u ON u.id = p.user_id
       WHERE c.status = 'active'
       GROUP BY c.id
       ORDER BY c.sort_order, c.name`;
    return rows.map((r) => ({ ...r }));
  }
}
