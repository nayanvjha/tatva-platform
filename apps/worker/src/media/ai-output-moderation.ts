import type { Sql } from 'postgres';
import { ModerationSetting, type ImageModerator } from './moderation';

/**
 * ARD 13 (D-ARD-20, debt 15): the moderation outcome of one stored AI image.
 * - `approved`: an automated moderator found nothing; the display file is `approved`.
 * - `flagged`: an automated moderator held it; the file is `flagged` (the owner sees a held copy,
 *   share, send and export refuse it, and the use comes back when every image of the run is held).
 * - `review`: staff review mode (no automated verdict, D-RW-04); the file stays `pending` and waits
 *   in the console image review queue.
 * - `error`: the moderator failed; the file stays `pending` in the queue, never silently approved.
 */
export type AiOutputModeration = 'approved' | 'flagged' | 'review' | 'error';

export interface ModerateDeps {
  sql: Sql;
  moderator: ImageModerator;
  log: { info: (o: object, m: string) => void; warn: (o: object, m: string) => void };
}

/** The `moderation.image` setting (seeded); the J-12 reader, shared so both use one rule. */
export async function readModerationSetting(sql: Sql): Promise<ModerationSetting> {
  const [row] = await sql<{ value: unknown }[]>`
    SELECT value FROM settings WHERE key = 'moderation.image'`;
  const raw = row?.value;
  return ModerationSetting.parse(typeof raw === 'string' ? JSON.parse(raw) : raw);
}

/**
 * Runs the configured moderator (the same instance J-12 uses for uploads) on the display
 * derivative of one `ai_output` file and writes the verdict. Only a file still `pending` is
 * changed, so a staff decision is never overwritten. The untagged `ai_master` stays `pending`: it
 * is never served (`GET /files/:id` refuses every master) and only re-sent to a provider as an
 * edit base, which the API allows only from an approved display file.
 */
export async function moderateAiOutput(
  deps: ModerateDeps,
  input: { fileId: string; display: Buffer; runId?: string },
): Promise<{ outcome: AiOutputModeration; categories: string[] }> {
  let outcome: AiOutputModeration;
  let categories: string[] = [];
  try {
    const setting = await readModerationSetting(deps.sql);
    const verdict = await deps.moderator.check(input.display, setting);
    categories = verdict.categories;
    outcome = verdict.needsReview ? 'review' : verdict.flagged ? 'flagged' : 'approved';
  } catch (err) {
    deps.log.warn(
      { run_id: input.runId, file_id: input.fileId, err: { type: (err as Error).name } },
      'ai output moderation failed; left for staff review',
    );
    return { outcome: 'error', categories: [] };
  }
  if (outcome === 'approved' || outcome === 'flagged') {
    await deps.sql`
      UPDATE files SET moderation_status = ${outcome}::moderation_status
       WHERE id = ${input.fileId} AND purpose = 'ai_output' AND moderation_status = 'pending'`;
  }
  if (outcome === 'flagged') {
    deps.log.info(
      { run_id: input.runId, file_id: input.fileId, categories },
      'ai output held by moderation',
    );
  }
  return { outcome, categories };
}

/**
 * ARD 13 (D-ARD-20): gives a finished run's use back when every image it stored is held
 * (`flagged` or `removed`), once, by the 03A marker `output.usage_returned`. Active runs are left to
 * J-30's own finish, which applies the same rule. Returns true when the use was given back now.
 */
export async function returnUseWhenAllHeld(sql: Sql, runId: string): Promise<boolean> {
  return sql.begin(async (tx) => {
    const [run] = await tx<
      {
        user_id: string;
        capability: string;
        status: string;
        started_at: Date | string | null;
        returned: string | null;
        stored: number;
        held: number;
      }[]
    >`
      SELECT user_id, capability::text AS capability, status::text AS status, started_at,
             output->>'usage_returned' AS returned,
             (SELECT count(*)::int FROM ai_run_outputs o WHERE o.run_id = ai_runs.id) AS stored,
             (SELECT count(*)::int FROM ai_run_outputs o JOIN files f ON f.id = o.file_id
               WHERE o.run_id = ai_runs.id AND f.moderation_status IN ('flagged', 'removed')) AS held
        FROM ai_runs WHERE id = ${runId} FOR UPDATE`;
    if (!run || run.returned != null || !run.started_at) return false;
    if (['queued', 'running', 'partial'].includes(run.status)) return false;
    if (run.stored === 0 || run.held !== run.stored) return false;
    const [limits] = await tx<{ days: number | null }[]>`
      SELECT (value->${run.capability}->>'period_days')::int AS days FROM settings WHERE key = 'ai.limits'`;
    const periodDays = limits?.days ?? 30;
    const periodMs = periodDays * 86_400_000;
    const start = new Date(run.started_at);
    const periodStart = new Date(Math.floor(start.getTime() / periodMs) * periodMs)
      .toISOString()
      .slice(0, 10);
    await tx`
      UPDATE ai_usage SET count = greatest(count - 1, 0)
       WHERE user_id = ${run.user_id} AND capability = ${run.capability}::ai_capability
         AND period_start = ${periodStart}::date`;
    await tx`
      UPDATE ai_runs
         SET output = coalesce(output, '{}'::jsonb) || '{"usage_returned": true}'::jsonb,
             progress = progress || '{"use_returned": true}'::jsonb
       WHERE id = ${runId}`;
    return true;
  });
}

export interface BackfillDeps extends ModerateDeps {
  storage: { read(key: string, maxBytes: number): Promise<Buffer> };
}

/**
 * ARD 13: the one-off backfill (`ai-output-moderation-backfill`). Moderates `ai_output` files still
 * `pending` (oldest first, at most `limit`) exactly as J-30 now does. Under staff review mode the
 * moderator gives no verdict, so nothing changes: those files already wait in the staff queue.
 */
export async function runAiOutputModerationBackfill(
  deps: BackfillDeps,
  data: { limit?: number } = {},
): Promise<Record<AiOutputModeration | 'unreadable' | 'uses_returned', number>> {
  const limit = Math.min(Math.max(data.limit ?? 200, 1), 2000);
  const rows = await deps.sql<{ id: string; display: string | null; run_id: string | null }[]>`
    SELECT f.id, f.variants->>'display' AS display, o.run_id
      FROM files f LEFT JOIN ai_run_outputs o ON o.file_id = f.id
     WHERE f.purpose = 'ai_output' AND f.moderation_status = 'pending' AND f.deleted_at IS NULL
       AND f.scan_status = 'clean'
     ORDER BY f.created_at ASC
     LIMIT ${limit}`;
  const counts = { approved: 0, flagged: 0, review: 0, error: 0, unreadable: 0, uses_returned: 0 };
  for (const row of rows) {
    if (!row.display) {
      counts.unreadable += 1;
      continue;
    }
    let display: Buffer;
    try {
      display = await deps.storage.read(row.display, 15 * 1024 * 1024);
    } catch {
      counts.unreadable += 1;
      continue;
    }
    const { outcome } = await moderateAiOutput(deps, {
      fileId: row.id,
      display,
      ...(row.run_id ? { runId: row.run_id } : {}),
    });
    counts[outcome] += 1;
    if (outcome === 'flagged' && row.run_id && (await returnUseWhenAllHeld(deps.sql, row.run_id)))
      counts.uses_returned += 1;
  }
  return counts;
}
