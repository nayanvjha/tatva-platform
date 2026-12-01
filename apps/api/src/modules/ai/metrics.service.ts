import { Inject, Injectable } from '@nestjs/common';
import {
  ACCEPTED_IMAGE_DEFINITION,
  type AdminAiMetrics,
  type AdminAiMetricsQuery,
  type AiCapability,
} from '@tatva/contracts';
import { type DbHandle } from '@tatva/db';
import { ApiError } from '../../common/errors/api-error';
import { DB } from '../../infra/infra.module';
import { SETTING } from '../settings/keys';
import { SettingsService } from '../settings/settings.service';
import { AiGatewayService } from './gateway.service';

/**
 * ARD 13 staff AI metrics (D-ARD-20), computed from `ai_runs`, `ai_run_events` and `ai_run_outputs`
 * on every request; nothing is stored or entered by hand. Definitions (one place, also in the
 * decision register):
 *
 * - Window: `from` 00:00 UTC to the end of `to` (inclusive), by `ai_runs.created_at`. Default: the
 *   last 30 days up to today. At most 366 days.
 * - Latency: `percentile_cont(0.5)` and `(0.95)` of `ai_runs.latency_ms` per capability and provider,
 *   over runs in the window that recorded a latency.
 * - Failure rate: runs with status `failed` divided by runs that ended (`done`, `failed`,
 *   `blocked_policy`, `unclear_photo`). `cancelled` is a member choice and `blocked_policy` and
 *   `unclear_photo` are answers, not failures; active runs have not ended.
 * - Failures by error code: the failed runs grouped by `error_code` (`unknown` when none), each with
 *   its share of the failed runs.
 * - Retry rate: runs with `attempt > 1` divided by runs that started (`attempt >= 1`).
 * - Runs per day: runs created per UTC day in the window.
 * - Image cost: sum of `cost_paise` of `room_redesign` and `room_edit` runs in the window.
 * - Accepted image (ACCEPTED_IMAGE_DEFINITION): an output with a file of such a run that was kept,
 *   or whose version (`redesign_versions.file_id = ai_run_outputs.file_id`) is a project's current
 *   version, the base of an edit (`workspace_edits.base_version_id` or `ai_runs.base_version_id`),
 *   or exported (`redesign_exports.version_id`). Cost per accepted image is image cost divided by
 *   accepted outputs, null when none.
 * - Envelope: the gateway's month spend (`AiGatewayService.monthSpend`: this month's run cost,
 *   in-flight reservations and eval runs) and `ai.envelope_paise_month`.
 */
function window(q: AdminAiMetricsQuery, now: Date): { from: string; to: string } {
  const today = now.toISOString().slice(0, 10);
  const to = q.to ?? today;
  const from =
    q.from ?? new Date(Date.parse(`${to}T00:00:00Z`) - 29 * 86_400_000).toISOString().slice(0, 10);
  const days = (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000;
  if (days < 0 || days > 365)
    throw new ApiError('VALIDATION_FAILED', { fields: { from: 'window' } });
  return { from, to };
}

const rate = (num: number, den: number) => (den > 0 ? num / den : null);
const numOrNull = (v: unknown) => (v === null || v === undefined ? null : Number(v));

@Injectable()
export class AiMetricsService {
  constructor(
    @Inject(DB) private readonly db: DbHandle,
    private readonly settings: SettingsService,
    private readonly gateway: AiGatewayService,
  ) {}

  async metrics(q: AdminAiMetricsQuery, now = new Date()): Promise<AdminAiMetrics> {
    const { from, to } = window(q, now);
    const sql = this.db.sql;
    const start = `${from}T00:00:00Z`;
    const end = new Date(Date.parse(`${to}T00:00:00Z`) + 86_400_000).toISOString();
    const scope = sql`r.created_at >= ${start}::timestamptz AND r.created_at < ${end}::timestamptz
      ${q.capability ? sql`AND r.capability = ${q.capability}::ai_capability` : sql``}
      ${q.provider ? sql`AND r.provider = ${q.provider}` : sql``}`;

    const [totals] = await sql<Record<string, string>[]>`
      SELECT count(*)::int AS runs,
             count(*) FILTER (WHERE r.status = 'failed')::int AS failed,
             count(*) FILTER (WHERE r.status IN ('done', 'failed', 'blocked_policy', 'unclear_photo'))::int AS ended,
             count(*) FILTER (WHERE r.attempt > 1)::int AS retried,
             count(*) FILTER (WHERE r.attempt >= 1)::int AS started
        FROM ai_runs r WHERE ${scope}`;
    const latency = await sql<Record<string, unknown>[]>`
      SELECT r.capability::text AS capability, r.provider, count(*)::int AS runs,
             percentile_cont(0.5) WITHIN GROUP (ORDER BY r.latency_ms) AS p50,
             percentile_cont(0.95) WITHIN GROUP (ORDER BY r.latency_ms) AS p95
        FROM ai_runs r WHERE ${scope} AND r.latency_ms IS NOT NULL
       GROUP BY r.capability, r.provider ORDER BY r.capability, r.provider NULLS FIRST`;
    const failures = await sql<{ code: string; runs: number }[]>`
      SELECT coalesce(r.error_code, 'unknown') AS code, count(*)::int AS runs
        FROM ai_runs r WHERE ${scope} AND r.status = 'failed'
       GROUP BY 1 ORDER BY 2 DESC, 1`;
    const perDay = await sql<{ day: string; runs: number }[]>`
      SELECT to_char(date_trunc('day', r.created_at AT TIME ZONE 'UTC'), 'YYYY-MM-DD') AS day, count(*)::int AS runs
        FROM ai_runs r WHERE ${scope} GROUP BY 1 ORDER BY 1`;
    const imageScope = sql`${scope} AND r.capability IN ('room_redesign', 'room_edit')`;
    const [images] = await sql<Record<string, string>[]>`
      SELECT (SELECT coalesce(sum(r.cost_paise), 0)::bigint FROM ai_runs r WHERE ${imageScope}) AS cost,
             count(o.id)::int AS outputs,
             count(o.id) FILTER (WHERE o.kept OR EXISTS (
               SELECT 1 FROM redesign_versions v
                WHERE v.file_id = o.file_id
                  AND (EXISTS (SELECT 1 FROM design_projects p WHERE p.current_redesign_version_id = v.id)
                    OR EXISTS (SELECT 1 FROM workspace_edits e WHERE e.base_version_id = v.id)
                    OR EXISTS (SELECT 1 FROM ai_runs b WHERE b.base_version_id = v.id)
                    OR EXISTS (SELECT 1 FROM redesign_exports x WHERE x.version_id = v.id
                                         AND x.kind <> 'spec_pdf'))))::int AS accepted
        FROM ai_runs r JOIN ai_run_outputs o ON o.run_id = r.id AND o.file_id IS NOT NULL
       WHERE ${imageScope}`;
    const [spend, envelope] = await Promise.all([
      this.gateway.monthSpend(now),
      this.settings.getOptional(SETTING.aiEnvelope.key, SETTING.aiEnvelope.schema),
    ]);

    const failed = Number(totals?.failed ?? 0);
    const accepted = Number(images?.accepted ?? 0);
    const cost = Number(images?.cost ?? 0);
    return {
      from,
      to,
      computed_at: now.toISOString(),
      totals: {
        runs: Number(totals?.runs ?? 0),
        failed,
        failure_rate: rate(failed, Number(totals?.ended ?? 0)),
        retried: Number(totals?.retried ?? 0),
        retry_rate: rate(Number(totals?.retried ?? 0), Number(totals?.started ?? 0)),
      },
      latency: latency.map((l) => ({
        capability: l.capability as AiCapability,
        provider: (l.provider as string | null) ?? null,
        runs: Number(l.runs),
        p50_ms: numOrNull(l.p50),
        p95_ms: numOrNull(l.p95),
      })),
      failures: failures.map((f) => ({
        error_code: f.code,
        runs: Number(f.runs),
        share: failed > 0 ? Number(f.runs) / failed : 0,
      })),
      runs_per_day: perDay.map((d) => ({ day: d.day, runs: Number(d.runs) })),
      images: {
        image_cost_paise: cost,
        outputs: Number(images?.outputs ?? 0),
        accepted,
        cost_per_accepted_paise: accepted > 0 ? cost / accepted : null,
        definition: ACCEPTED_IMAGE_DEFINITION,
      },
      envelope: { month_spend_paise: Math.round(spend), envelope_paise_month: envelope ?? null },
    };
  }
}
