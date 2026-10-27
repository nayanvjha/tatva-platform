import { AiCapability } from '@tatva/contracts';
import type { Sql } from 'postgres';
import { aiSettings } from './settings';

/** Period length used when `ai.limits` has no row for a capability (OD-08 open). */
export const DEFAULT_PERIOD_DAYS = 30;

/**
 * J-32 usage period reset (MB-8 T12): removes `ai_usage` rows whose period has ended. Periods are
 * aligned to the Unix epoch in whole days, as the gateway counts them.
 */
export async function runAiUsageReset(sql: Sql): Promise<{ removed: number }> {
  const limits = (await aiSettings.limits(sql)) ?? {};
  let removed = 0;
  for (const cap of AiCapability.options) {
    const days = limits[cap]?.period_days ?? DEFAULT_PERIOD_DAYS;
    const r = await sql`
      DELETE FROM ai_usage
       WHERE capability = ${cap}::ai_capability AND period_start + ${days}::int <= current_date`;
    removed += r.count;
  }
  return { removed };
}
