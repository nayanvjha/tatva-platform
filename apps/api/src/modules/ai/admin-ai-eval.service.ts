import { createHash } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import {
  RoomEvalCaseResult,
  type AdminEvalNextPair,
  type AdminEvalRatingRequest,
  type AdminEvalRunList,
  type AdminEvalSummaryResponse,
} from '@tatva/contracts';
import type { DbHandle } from '@tatva/db';
import { sql } from 'drizzle-orm';
import type { Storage } from '@tatva/storage';
import { ApiError } from '../../common/errors/api-error';
import { AuditService } from '../../common/audit/audit.service';
import { DB, STORAGE } from '../../infra/infra.module';

/**
 * ARD 12 staff blind A/B review of room eval runs (prompt 12 E "Staff console human review").
 * Pairs come from the eval outputs stored in the private bucket; each side is an opaque ref and
 * the provider mapping stays here. Pictures go out as 5-minute signed links, made fresh per pair.
 * Providers are revealed only to a rater who has rated every pair, or to a super admin.
 */

export const PAIR_LINK_TTL_S = 300;
const ROOM_SETS = 'room-image/%';

interface EvalRow {
  id: string;
  capability: string;
  set_version: string;
  provider: string;
  model_id: string;
  results: unknown;
  summary: Record<string, unknown> | string;
  created_at: string;
}

interface Side {
  ref: string;
  key: string;
  row: EvalRow;
}

export interface EvalPair {
  case_id: string;
  pair_key: string;
  a: Side;
  b: Side;
  input_key: string | null;
  brief: string;
  preservation: RoomEvalCaseResult['preservation'];
  kind: RoomEvalCaseResult['kind'];
}

const json = <T>(v: unknown): T => (typeof v === 'string' ? (JSON.parse(v) as T) : (v as T));

/**
 * LIVE-02 (F-3): a row whose summary was stored as
 * a JSON string (staging row 4172ad2a, the same round as e0235bcf) is parsed, and it is dropped when
 * an object row of the same group, capability and provider exists. Object rows are all kept, in order.
 */
export function dedupeEvalRows<R extends EvalRow>(rows: readonly R[]): R[] {
  const key = (r: EvalRow) => {
    const g = json<Record<string, unknown>>(r.summary).group;
    return typeof g === 'string' ? `${g}|${r.capability}|${r.provider}` : null;
  };
  const objectKeys = new Set(rows.filter((r) => typeof r.summary !== 'string').map(key));
  return rows.filter((r) => {
    if (typeof r.summary !== 'string') return true;
    const k = key(r);
    return k === null || !objectKeys.has(k);
  });
}

/** An opaque, stable ref for one stored output (never the provider or the storage key). */
export function outputRef(rowId: string, caseId: string, index: number): string {
  return createHash('sha256')
    .update(`eval-output:${rowId}:${caseId}:${index}`)
    .digest('hex')
    .slice(0, 20);
}

/** Left or right per rater and pair: random-looking, but stable when the page reloads. */
export function leftIsA(staffId: string, pairKey: string): boolean {
  return (createHash('sha256').update(`${staffId}:${pairKey}`).digest()[0]! & 1) === 0;
}

const typeOf = (key: string) =>
  key.endsWith('.jpg') ? 'image/jpeg' : key.endsWith('.webp') ? 'image/webp' : 'image/png';

/** Pure: the pairs of one run inside its group (other providers' rows, or two outputs of one row). */
export function buildPairs(run: EvalRow, group: readonly EvalRow[]): EvalPair[] {
  const cases = (row: EvalRow) =>
    new Map(
      json<unknown[]>(row.results)
        .map((r) => RoomEvalCaseResult.safeParse(r))
        .filter((r) => r.success)
        .map((r) => [r.data.case_id, r.data] as const),
    );
  const mine = cases(run);
  const others = group.filter((g) => g.id !== run.id && g.capability === run.capability);
  const pairs: EvalPair[] = [];
  const add = (c: RoomEvalCaseResult, a: Side, b: Side) => {
    const [x, y] = [a, b].sort((p, q) => (p.ref < q.ref ? -1 : 1)) as [Side, Side];
    pairs.push({
      case_id: c.case_id,
      pair_key: `${c.case_id}:${x.ref}|${y.ref}`,
      a: x,
      b: y,
      input_key: c.input_ref,
      brief: c.brief.slice(0, 500),
      preservation: c.preservation,
      kind: c.kind,
    });
  };
  for (const [caseId, c] of [...mine.entries()].sort(([p], [q]) => (p < q ? -1 : 1))) {
    if (c.status !== 'done' || c.output_refs.length === 0) continue;
    const a: Side = { ref: outputRef(run.id, caseId, 0), key: c.output_refs[0]!, row: run };
    if (others.length) {
      for (const o of [...others].sort((p, q) => (p.id < q.id ? -1 : 1))) {
        const oc = cases(o).get(caseId);
        if (!oc || oc.status !== 'done' || oc.output_refs.length === 0) continue;
        add(c, a, { ref: outputRef(o.id, caseId, 0), key: oc.output_refs[0]!, row: o });
      }
    } else if (c.output_refs.length > 1) {
      add(c, a, { ref: outputRef(run.id, caseId, 1), key: c.output_refs[1]!, row: run });
    }
  }
  return pairs;
}

@Injectable()
export class AdminAiEvalService {
  constructor(
    @Inject(DB) private readonly db: DbHandle,
    @Inject(STORAGE) private readonly storage: Storage,
    private readonly audit: AuditService,
  ) {}

  private async row(id: string): Promise<EvalRow> {
    const rows = await this.db.sql<EvalRow[]>`
      SELECT id, capability::text AS capability, set_version, provider, model_id, results, summary,
             to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS created_at
        FROM ai_eval_runs WHERE id = ${id}::uuid AND set_version LIKE ${ROOM_SETS}`;
    if (!rows[0]) throw new ApiError('NOT_FOUND');
    return rows[0];
  }

  private async group(run: EvalRow): Promise<EvalRow[]> {
    const g = json<Record<string, unknown>>(run.summary).group;
    if (typeof g !== 'string') return [run];
    const rows = await this.db.sql<EvalRow[]>`
      SELECT id, capability::text AS capability, set_version, provider, model_id, results, summary,
             created_at::text AS created_at
        FROM ai_eval_runs
       WHERE set_version = ${run.set_version}
         AND (CASE WHEN jsonb_typeof(summary) = 'string' AND left(summary #>> '{}', 1) = '{'
                   THEN (summary #>> '{}')::jsonb ELSE summary END)->>'group' = ${g}`;
    const kept = dedupeEvalRows(rows);
    return kept.some((r) => r.id === run.id) ? kept : [run, ...kept];
  }

  async pairs(id: string): Promise<{ run: EvalRow; pairs: EvalPair[] }> {
    const run = await this.row(id);
    return { run, pairs: buildPairs(run, await this.group(run)) };
  }

  async list(staffId: string): Promise<AdminEvalRunList> {
    const rows = await this.db.sql<(EvalRow & { mine: number })[]>`
      SELECT e.id, e.capability::text AS capability, e.set_version, e.provider, e.model_id, e.results, e.summary,
             to_char(e.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS created_at,
             (SELECT count(*)::int FROM ai_eval_ratings r WHERE r.eval_run_id = e.id AND r.rater_staff_id = ${staffId}::uuid) AS mine
        FROM ai_eval_runs e WHERE e.set_version LIKE ${ROOM_SETS}
       ORDER BY e.created_at DESC LIMIT 100`;
    const data = [];
    for (const r of dedupeEvalRows(rows)) {
      const summary = json<Record<string, unknown>>(r.summary);
      data.push({
        id: r.id,
        capability: r.capability as AdminEvalRunList['data'][number]['capability'],
        set_version: r.set_version,
        created_at: r.created_at,
        case_count: json<unknown[]>(r.results).length,
        pair_count: buildPairs(r, await this.group(r)).length,
        rated_by_me: r.mine,
        real: summary.real === true,
      });
    }
    return { data };
  }

  private async rated(id: string, staffId: string): Promise<Set<string>> {
    const rows = await this.db.sql<{ pair_key: string }[]>`
      SELECT pair_key FROM ai_eval_ratings WHERE eval_run_id = ${id}::uuid AND rater_staff_id = ${staffId}::uuid`;
    return new Set(rows.map((r) => r.pair_key));
  }

  async next(id: string, staffId: string): Promise<AdminEvalNextPair> {
    const { pairs } = await this.pairs(id);
    if (pairs.length === 0) return { state: 'empty' };
    const done = await this.rated(id, staffId);
    const index = pairs.findIndex((p) => !done.has(p.pair_key));
    if (index < 0) return { state: 'done', rated: done.size };
    const p = pairs[index]!;
    const [left, right] = leftIsA(staffId, p.pair_key) ? [p.a, p.b] : [p.b, p.a];
    const sign = async (key: string) =>
      (await this.storage.signedRead(key, typeOf(key), PAIR_LINK_TTL_S)).url;
    const inputUrl = p.input_key ? await sign(p.input_key) : null;
    return {
      state: 'pair',
      pair: {
        eval_run_id: id,
        case_id: p.case_id,
        pair_key: p.pair_key,
        position: index + 1,
        total: pairs.length,
        brief: p.brief,
        preservation: p.preservation,
        kind: p.kind,
        input_url: inputUrl,
        left: { ref: left.ref, url: await sign(left.key) },
        right: { ref: right.ref, url: await sign(right.key) },
        expires_in_s: PAIR_LINK_TTL_S,
      },
    };
  }

  async rate(id: string, staffId: string, body: AdminEvalRatingRequest): Promise<{ id: string }> {
    const { pairs } = await this.pairs(id);
    const pair = pairs.find((p) => p.pair_key === body.pair_key);
    const refs = new Set([pair?.a.ref, pair?.b.ref]);
    if (
      !pair ||
      body.left_ref === body.right_ref ||
      !refs.has(body.left_ref) ||
      !refs.has(body.right_ref)
    )
      throw new ApiError('NOT_FOUND');
    return this.db.db.transaction(async (tx) => {
      const rows = await tx.execute<{ id: string }>(sql`
        INSERT INTO ai_eval_ratings (eval_run_id, case_id, pair_key, left_ref, right_ref, rater_staff_id, choice, scores, failures)
        VALUES (${id}::uuid, ${pair.case_id}, ${body.pair_key}, ${body.left_ref}, ${body.right_ref}, ${staffId}::uuid,
                ${body.choice}, ${JSON.stringify(body.scores)}::jsonb, ${`{${body.failures.join(',')}}`}::text[])
        ON CONFLICT (eval_run_id, pair_key, rater_staff_id) DO NOTHING
        RETURNING id`);
      const created = rows[0];
      if (!created) throw new ApiError('ALREADY_EXISTS');
      await this.audit.write(tx, {
        actor: { actorType: 'staff', actorId: staffId, reason: 'Blind eval rating' },
        action: 'ai.eval_rating',
        entityType: 'ai_eval_runs',
        entityId: id,
        after: { pair_key: body.pair_key, choice: body.choice },
      });
      return { id: created.id };
    });
  }

  async summary(
    id: string,
    staffId: string,
    superAdmin: boolean,
  ): Promise<AdminEvalSummaryResponse> {
    const { pairs } = await this.pairs(id);
    const mine = await this.rated(id, staffId);
    if (!superAdmin && (pairs.length === 0 || pairs.some((p) => !mine.has(p.pair_key))))
      return { state: 'hidden', rated: mine.size, total: pairs.length };
    const owner = new Map<string, EvalRow>();
    for (const p of pairs) {
      owner.set(p.a.ref, p.a.row);
      owner.set(p.b.ref, p.b.row);
    }
    const ratings = await this.db.sql<
      { left_ref: string; right_ref: string; choice: string; rater_staff_id: string }[]
    >`SELECT left_ref, right_ref, choice, rater_staff_id FROM ai_eval_ratings WHERE eval_run_id = ${id}::uuid`;
    const tally = new Map<
      string,
      {
        provider: string;
        model_id: string;
        wins: number;
        losses: number;
        ties: number;
        both_bad: number;
      }
    >();
    const of = (ref: string) => {
      const row = owner.get(ref);
      if (!row) return null;
      const k = `${row.provider}:${row.model_id}`;
      if (!tally.has(k))
        tally.set(k, {
          provider: row.provider,
          model_id: row.model_id,
          wins: 0,
          losses: 0,
          ties: 0,
          both_bad: 0,
        });
      return tally.get(k)!;
    };
    for (const r of ratings) {
      const l = of(r.left_ref);
      const rt = of(r.right_ref);
      if (!l || !rt) continue;
      if (r.choice === 'left') {
        l.wins++;
        rt.losses++;
      } else if (r.choice === 'right') {
        rt.wins++;
        l.losses++;
      } else if (r.choice === 'tie') {
        l.ties++;
        rt.ties++;
      } else {
        l.both_bad++;
        rt.both_bad++;
      }
    }
    return {
      state: 'revealed',
      raters: new Set(ratings.map((r) => r.rater_staff_id)).size,
      ratings: ratings.length,
      candidates: [...tally.values()].map((t) => {
        const n = t.wins + t.losses + t.ties + t.both_bad;
        return { ...t, win_rate: n ? Math.round((t.wins / n) * 1000) / 1000 : null };
      }),
    };
  }
}
