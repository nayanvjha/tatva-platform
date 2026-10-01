import { drizzle, type PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import postgres, { type Sql } from 'postgres';
import * as schema from './schema';

export type Database = PostgresJsDatabase<typeof schema>;

export interface DbHandle {
  /**
   * Raw postgres.js client for SQL the query builder cannot express (health checks, migrations).
   * Note: drizzle() switches this client to return timestamp columns as strings.
   */
  sql: Sql;
  /** Typed query builder over the Tatva schema. */
  db: Database;
  close(): Promise<void>;
}

export interface DbOptions {
  url: string;
  /** Pool size per process. The single launch box runs API, worker and web (T-1). */
  max?: number;
  applicationName?: string;
  /** Statement timeout in milliseconds; protects the box from runaway queries. */
  statementTimeoutMs?: number;
}

export function createDb(options: DbOptions): DbHandle {
  const sql = postgres(options.url, {
    max: options.max ?? 10,
    idle_timeout: 30,
    connect_timeout: 10,
    // Timestamps stay ISO strings in UTC; the API formats them per 08 §1.16.
    connection: {
      application_name: options.applicationName ?? 'tatva',
      statement_timeout: options.statementTimeoutMs ?? 15_000,
      TimeZone: 'UTC',
    },
    onnotice: () => undefined,
  });
  const db = drizzle(sql, { schema });
  return { sql, db, close: () => sql.end({ timeout: 5 }) };
}
