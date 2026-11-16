import { sql, type SQL } from 'drizzle-orm';

/**
 * A bound Postgres array: `ARRAY[$1, $2]::uuid[]`, or an empty typed array. Drizzle spreads a
 * plain JS array into a row (`($1, $2)`), which Postgres cannot cast to an array.
 */
export function pgArray(values: readonly string[], type: 'uuid' | 'text'): SQL {
  if (values.length === 0) return sql.raw(`'{}'::${type}[]`);
  return sql`ARRAY[${sql.join(
    values.map((v) => sql`${v}`),
    sql`, `,
  )}]::${sql.raw(type)}[]`;
}
