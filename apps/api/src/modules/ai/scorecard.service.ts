import { Inject, Injectable } from '@nestjs/common';
import {
  BENCHMARK_SET_VERSION,
  BLOCKING_DECISIONS,
  CODE_SCORED,
  SCORECARD_RATERS,
  ScorecardRun,
  scorecardDecision,
  weightedTotal,
  type CreateScorecardRun,
  type ScorecardCase,
  type ScorecardDecision,
  type ScorecardRatingRequest,
  type ScorecardRunList,
  type ScorecardScores,
} from '@tatva/contracts';
import type { DbHandle } from '@tatva/db';
import { benchmarkChecks } from '@tatva/design';
import { sql } from 'drizzle-orm';
import { AuditService } from '../../common/audit/audit.service';
import { ApiError } from '../../common/errors/api-error';
import { DB } from '../../infra/infra.module';
import { pgArray } from './sql-values';

/**
 * Scenario 2 W1.02: the Tatva AI release scorecard against the benchmark home.
 * - Start: the code-scored categories are computed now from the benchmark checks (pure, repeatable)
 *   and stored with the cases; the row is `pending`.
 * - Rate: each of two distinct staff raters scores usefulness, safety and traceability and lists any
 *   safety failure. Append-only, one row per rater.
 * - Decide: once two raters have rated, a new row supersedes the pending one with the averaged
 *   rater scores, the weighted total and the decision (any safety failure rejects). Audited.
 * Nothing here calls a Tatva AI provider: real-model runs stay the manual eval scripts.
 */
type RunRow = {
  id: string;
  release: string;
  set_version: string;
  adapter: string;
  capabilities: unknown;
  category_scores: unknown;
  cases: unknown;
  weighted_total: string | null;
  safety_failures: unknown;
  decision: ScorecardDecision;
  supersedes_id: string | null;
  created_at: Date | string;
  rater_count: number;
};

/** The columns of a run, arrays as JSON (raw queries read PostgreSQL arrays as text). */
const COLS = sql.raw(`r.id, r.release, r.set_version, r.adapter,
  array_to_json(r.capabilities) AS capabilities, r.category_scores, r.cases,
  r.weighted_total::text AS weighted_total, array_to_json(r.safety_failures) AS safety_failures,
  r.decision, r.supersedes_id, r.created_at`);

const json = <T>(v: unknown): T => (typeof v === 'string' ? (JSON.parse(v) as T) : (v as T));
const iso = (v: Date | string) => (v instanceof Date ? v.toISOString() : new Date(v).toISOString());

/** Code scores from the benchmark checks, 1 to 5. The fake adapter costs nothing. */
export function codeScores(cases: readonly ScorecardCase[], adapter: string): ScorecardScores {
  const ok = (id: string) => cases.find((c) => c.id === id)?.ok === true;
  const passed = cases.filter((c) => c.ok).length;
  return {
    correctness: ok('answers') ? 5 : 1,
    editability: ok('round_trip') ? 5 : 1,
    integration: ok('boq') ? 5 : 1,
    reliability: cases.length === 0 ? 1 : Math.max(1, Math.round((passed / cases.length) * 5)),
    // A measured cost per run is not attached yet: only the fake adapter is known to cost nothing.
    cost: adapter === 'fake' ? 5 : 1,
  };
}

@Injectable()
export class ScorecardService {
  constructor(
    @Inject(DB) private readonly db: DbHandle,
    private readonly audit: AuditService,
  ) {}

  private toRun(r: RunRow): ScorecardRun {
    return ScorecardRun.parse({
      id: r.id,
      release: r.release,
      set_version: r.set_version,
      adapter: r.adapter,
      capabilities: json(r.capabilities),
      category_scores: json(r.category_scores),
      cases: json(r.cases),
      weighted_total: r.weighted_total === null ? null : Number(r.weighted_total),
      safety_failures: json(r.safety_failures),
      rater_count: Number(r.rater_count),
      decision: r.decision,
      supersedes_id: r.supersedes_id,
      created_at: iso(r.created_at),
    });
  }

  private select = (where: ReturnType<typeof sql>) => sql`
    SELECT ${COLS}, (SELECT count(*)::int FROM scorecard_ratings g
                  WHERE g.run_id = coalesce(r.supersedes_id, r.id)) AS rater_count
      FROM scorecard_runs r WHERE ${where}`;

  async start(staffId: string, body: CreateScorecardRun): Promise<ScorecardRun> {
    const cases = benchmarkChecks();
    const scores = codeScores(cases, body.adapter);
    const rows = await this.db.db.execute<RunRow>(sql`
      WITH ins AS (
        INSERT INTO scorecard_runs (release, set_version, adapter, capabilities, category_scores, cases,
                                    created_by_staff_id)
        VALUES (${body.release}, ${BENCHMARK_SET_VERSION}, ${body.adapter},
                ${pgArray(body.capabilities)}::text[], ${JSON.stringify(scores)}::jsonb,
                ${JSON.stringify(cases)}::jsonb, ${staffId})
        RETURNING *)
      SELECT ${COLS}, 0 AS rater_count FROM ins r`);
    return this.toRun(rows[0]!);
  }

  async list(): Promise<ScorecardRunList> {
    const rows = await this.db.db.execute<RunRow>(
      sql`${this.select(sql`true`)} ORDER BY r.created_at DESC, r.id DESC LIMIT 100`,
    );
    return { data: rows.map((r) => this.toRun(r)) };
  }

  async get(id: string): Promise<ScorecardRun> {
    const [row] = await this.db.db.execute<RunRow>(this.select(sql`r.id = ${id}`));
    if (!row) throw new ApiError('NOT_FOUND');
    return this.toRun(row);
  }

  async rate(id: string, staffId: string, body: ScorecardRatingRequest): Promise<{ id: string }> {
    const run = await this.get(id);
    if (run.decision !== 'pending' || run.supersedes_id !== null)
      throw new ApiError('VALIDATION_FAILED', { fields: { id: 'run_decided' } });
    const { safety_failures, ...scores } = body;
    const rows = await this.db.db.execute<{ id: string }>(sql`
      INSERT INTO scorecard_ratings (run_id, rater_staff_id, scores, safety_failures)
      VALUES (${id}, ${staffId}, ${JSON.stringify(scores)}::jsonb,
              ${pgArray(safety_failures)}::text[])
      ON CONFLICT (run_id, rater_staff_id) DO NOTHING
      RETURNING id`);
    if (!rows[0]) throw new ApiError('VALIDATION_FAILED', { fields: { rater: 'already_rated' } });
    return { id: rows[0].id };
  }

  async decide(id: string, staffId: string, reason: string): Promise<ScorecardRun> {
    return this.db.db.transaction(async (tx) => {
      const [row] = await tx.execute<RunRow>(
        sql`SELECT ${COLS}, 0 AS rater_count FROM scorecard_runs r WHERE r.id = ${id} FOR UPDATE`,
      );
      if (!row) throw new ApiError('NOT_FOUND');
      if (row.decision !== 'pending' || row.supersedes_id !== null)
        throw new ApiError('VALIDATION_FAILED', { fields: { id: 'run_decided' } });
      const [taken] = await tx.execute<{ id: string }>(
        sql`SELECT id FROM scorecard_runs WHERE supersedes_id = ${id}`,
      );
      if (taken) throw new ApiError('VALIDATION_FAILED', { fields: { id: 'run_decided' } });
      const ratings = await tx.execute<{
        rater_staff_id: string;
        scores: unknown;
        safety_failures: unknown;
      }>(
        sql`SELECT rater_staff_id, scores, array_to_json(safety_failures) AS safety_failures
              FROM scorecard_ratings WHERE run_id = ${id} ORDER BY created_at, id`,
      );
      if (ratings.length < SCORECARD_RATERS)
        throw new ApiError('RATERS_MISSING', { raters: ratings.length, needed: SCORECARD_RATERS });
      const code = json<ScorecardScores>(row.category_scores);
      const scores: ScorecardScores = {};
      for (const c of CODE_SCORED) if (code[c] !== undefined) scores[c] = code[c];
      for (const c of ['usefulness', 'safety', 'traceability'] as const) {
        const vals = ratings.map((g) => json<ScorecardScores>(g.scores)[c] ?? 1);
        scores[c] = Math.round((vals.reduce((a, b) => a + b, 0) / vals.length) * 100) / 100;
      }
      const failures = ratings.flatMap((g) => json<string[]>(g.safety_failures));
      const total = weightedTotal(scores);
      const decision = scorecardDecision(total, failures);
      const [made] = await tx.execute<RunRow>(sql`
        WITH ins AS (
        INSERT INTO scorecard_runs (release, set_version, adapter, capabilities, category_scores, cases,
                                    weighted_total, safety_failures, rater_staff_ids, decision,
                                    eval_run_ids, supersedes_id, created_by_staff_id)
        SELECT release, set_version, adapter, capabilities, ${JSON.stringify(scores)}::jsonb, cases,
               ${total}, ${pgArray(failures)}::text[],
               ${pgArray(ratings.map((g) => g.rater_staff_id))}::uuid[], ${decision},
               eval_run_ids, id, ${staffId}
          FROM scorecard_runs WHERE id = ${id}
        RETURNING *)
        SELECT ${COLS}, ${ratings.length}::int AS rater_count FROM ins r`);
      await this.audit.write(tx, {
        actor: { actorType: 'staff', actorId: staffId, reason },
        action: 'ai.scorecard_decided',
        entityType: 'scorecard_run',
        entityId: made!.id,
        after: { release: row.release, decision, weighted_total: total, supersedes: id },
      });
      return this.toRun(made!);
    });
  }

  /**
   * The settings guard: the capabilities among `turningOn` whose latest decided run says reject or
   * do not use. Capabilities never scored are not blocked (the scorecard is a release gate, not a
   * switch every capability must pass first).
   */
  async blocked(
    turningOn: readonly string[],
  ): Promise<{ capability: string; decision: string; run_id: string }[]> {
    if (turningOn.length === 0) return [];
    const rows = await this.db.db.execute<{ capability: string; decision: string; id: string }>(sql`
      SELECT DISTINCT ON (c.capability) c.capability, r.decision, r.id
        FROM scorecard_runs r, unnest(r.capabilities) AS c(capability)
       WHERE r.decision <> 'pending'
         AND c.capability = ANY (${pgArray(turningOn)}::text[])
       ORDER BY c.capability, r.created_at DESC, r.id DESC`);
    return rows
      .filter((r) => (BLOCKING_DECISIONS as readonly string[]).includes(r.decision))
      .map((r) => ({ capability: r.capability, decision: r.decision, run_id: r.id }));
  }
}
