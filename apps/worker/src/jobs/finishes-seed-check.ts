import { finishSeedDrift } from '@tatva/design';
import type { Sql } from 'postgres';

/** Scenario 2 W0.06: the one-off finishes seed check on the maintenance queue. */
export const FINISHES_SEED_CHECK_JOB = 'finishes-seed-check';

export interface FinishesSeedCheckResult {
  checked: number;
  equal: boolean;
  missing_in_catalogue: string[];
  missing_in_code: string[];
  different: string[];
}

/**
 * Compares `catalogue_finishes` with the code fallback (CODE_FINISHES) on slug, family, tone,
 * swatch and surfaces, and lists the slugs missing on either side or different. The result is the
 * job's return value and one log line; nothing is changed. Plan finishes read the catalogue, so a
 * difference is a look change on screen until it is fixed in the seed or in code.
 */
export async function runFinishesSeedCheck(sql: Sql): Promise<FinishesSeedCheckResult> {
  const rows = await sql<
    {
      slug: string;
      family:
        'wood' | 'laminate' | 'veneer' | 'stone' | 'fabric' | 'metal' | 'paint' | 'gypsum' | 'tile';
      tone: 'light' | 'medium' | 'dark';
      swatch_hex: string;
      surfaces: ('floor' | 'wall' | 'ceiling' | 'furniture')[];
    }[]
  >`SELECT slug, family, tone, swatch_hex, surfaces FROM catalogue_finishes ORDER BY slug`;
  const drift = finishSeedDrift(rows);
  return {
    checked: rows.length,
    equal:
      drift.missing_in_catalogue.length === 0 &&
      drift.missing_in_code.length === 0 &&
      drift.different.length === 0,
    ...drift,
  };
}
