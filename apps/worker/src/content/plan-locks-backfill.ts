import { LOCKS_MAX, Lock, PlanSceneAny } from '@tatva/contracts';
import { upgradePlan } from '@tatva/design';
import type { Sql } from 'postgres';

/**
 * Scenario 2 W1.07 one-off maintenance backfill: locks that were kept only in the browser and sent
 * to `home_projects.design.locks` become server locks on each plan of that project, owned by the
 * project owner. A room lock is copied only when its room is in the plan's current saved scene;
 * `outer_walls` and `plot` locks always are. At most LOCKS_MAX per plan.
 *
 * Idempotent: a plan that already has any lock row (current or stopped) is skipped, so a lock a
 * person stopped is never brought back. Mode is `ops.plan_locks_backfill.mode` (seed 099): `off`,
 * `dry_run` (the stored value: counts only) or `live`.
 */
export const PLAN_LOCKS_BACKFILL_JOB = 'plan-locks-backfill';

export type PlanLocksBackfillMode = 'off' | 'dry_run' | 'live';
export interface PlanLocksBackfillResult {
  mode: PlanLocksBackfillMode;
  plans: number;
  locks: number;
}

async function storedMode(sql: Sql): Promise<PlanLocksBackfillMode> {
  const [r] = await sql<{ mode: string | null }[]>`
    SELECT value ->> 'mode' AS mode FROM settings WHERE key = 'ops.plan_locks_backfill'`;
  return r?.mode === 'live' || r?.mode === 'dry_run' ? r.mode : 'off';
}

export async function runPlanLocksBackfill(
  sql: Sql,
  mode?: PlanLocksBackfillMode,
): Promise<PlanLocksBackfillResult> {
  const m = mode ?? (await storedMode(sql));
  const out: PlanLocksBackfillResult = { mode: m, plans: 0, locks: 0 };
  if (m === 'off') return out;
  const rows = await sql<{ plan_id: string; owner: string; locks: unknown; scene: unknown }[]>`
    SELECT p.id AS plan_id, hp.owner_user_id AS owner, hp.design -> 'locks' AS locks, v.scene
      FROM home_projects hp
      JOIN home_plans p ON p.project_id = hp.id AND p.deleted_at IS NULL
      JOIN home_plan_versions v ON v.plan_id = p.id AND v.version = p.current_version
     WHERE hp.deleted_at IS NULL
       AND jsonb_typeof(hp.design -> 'locks') = 'array'
       AND jsonb_array_length(hp.design -> 'locks') > 0
       AND NOT EXISTS (SELECT 1 FROM plan_locks l WHERE l.plan_id = p.id)
     ORDER BY p.created_at, p.id`;
  for (const row of rows) {
    const parsedScene = PlanSceneAny.safeParse(row.scene);
    if (!parsedScene.success) continue;
    const rooms = new Set(upgradePlan(parsedScene.data).rooms.map((r) => r.id));
    const raw = Array.isArray(row.locks) ? row.locks : [];
    const locks = raw
      .flatMap((l) => {
        const p = Lock.safeParse(l);
        return p.success ? [p.data] : [];
      })
      .filter((l) => !l.room_id || rooms.has(l.room_id))
      .filter((l, i, all) => all.findIndex((x) => x.id === l.id) === i)
      .slice(0, LOCKS_MAX);
    if (locks.length === 0) continue;
    out.plans += 1;
    out.locks += locks.length;
    if (m !== 'live') continue;
    await sql.begin(async (tx) => {
      // Checked again inside the transaction, so two runs at once write a plan's locks once.
      const [taken] = await tx<{ n: number }[]>`
        SELECT count(*)::int AS n FROM plan_locks WHERE plan_id = ${row.plan_id}`;
      if ((taken?.n ?? 0) > 0) return;
      for (const l of locks)
        await tx`
          INSERT INTO plan_locks (plan_id, lock_id, lock, created_by, created_by_name_snapshot)
          VALUES (${row.plan_id}, ${l.id}, ${JSON.stringify(l)}::jsonb, ${row.owner},
                  (SELECT left(nullif(btrim(name), ''), 120) FROM users WHERE id = ${row.owner}))`;
    });
  }
  return out;
}
