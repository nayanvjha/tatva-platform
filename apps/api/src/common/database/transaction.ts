import type { Database, SqlRunner } from '@tatva/db';
import { sql, type SQL } from 'drizzle-orm';

/** A Drizzle transaction handle. Business writes, their audit row and idempotency key share one. */
export type Tx = Parameters<Parameters<Database['transaction']>[0]>[0];

/**
 * The Drizzle transaction as the `SqlRunner` of `@tatva/db`, so SQL rules shared with the worker
 * (the portfolio hold rule, D-P6-07) run inside the API's business transaction. Placeholders
 * `$1`, `$2`, ... become bound parameters; nothing is spliced into the text.
 */
export function runnerOf(tx: Tx): SqlRunner {
  return async (text, params) => {
    const parts = text.split(/\$(\d+)/);
    const chunks: SQL[] = parts.map((part, i) =>
      i % 2 === 0 ? sql.raw(part) : sql`${params[Number(part) - 1]}`,
    );
    return await tx.execute(sql.join(chunks));
  };
}
