import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Sql } from 'postgres';

/**
 * Forward-only SQL migration runner (07 §8.1 rules 1 and 2).
 * - Files `NNNN_name.sql` in ../migrations, applied in order, each in its own transaction.
 * - A session advisory lock serialises concurrent runners (two deploys never race).
 * - The SHA-256 of every applied file is recorded; if an applied file changes, the run fails:
 *   schema changes are always a new migration, never an edit.
 */
export const MIGRATIONS_DIR = join(__dirname, '..', 'migrations');
export const SEEDS_DIR = join(__dirname, '..', 'seeds');

const LOCK_KEY = 7_202_610_01; // arbitrary constant for pg_advisory_lock
const FILE_PATTERN = /^(\d{4})_([a-z0-9_]+)\.sql$/;

export interface MigrationFile {
  version: string;
  name: string;
  checksum: string;
  body: string;
}

export interface MigrationResult {
  applied: string[];
  skipped: string[];
}

export function readMigrations(dir = MIGRATIONS_DIR): MigrationFile[] {
  return readdirSync(dir)
    .filter((f) => FILE_PATTERN.test(f))
    .sort()
    .map((file) => {
      const [, version, name] = FILE_PATTERN.exec(file) as RegExpExecArray;
      const body = readFileSync(join(dir, file), 'utf8');
      return {
        version: version as string,
        name: name as string,
        checksum: createHash('sha256').update(body).digest('hex'),
        body,
      };
    });
}

async function ensureLedger(sql: Sql): Promise<void> {
  await sql`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version    text        PRIMARY KEY,
      name       text        NOT NULL,
      checksum   text        NOT NULL,
      applied_at timestamptz NOT NULL DEFAULT now()
    )`;
}

export async function migrate(sql: Sql, dir = MIGRATIONS_DIR): Promise<MigrationResult> {
  const files = readMigrations(dir);
  const result: MigrationResult = { applied: [], skipped: [] };
  const reserved = await sql.reserve();
  try {
    await reserved`SELECT pg_advisory_lock(${LOCK_KEY})`;
    await ensureLedger(reserved);
    const rows = await reserved<{ version: string; checksum: string }[]>`
      SELECT version, checksum FROM schema_migrations`;
    const applied = new Map(rows.map((r) => [r.version, r.checksum]));

    for (const file of files) {
      const known = applied.get(file.version);
      if (known !== undefined) {
        if (known !== file.checksum) {
          throw new Error(
            `Migration ${file.version}_${file.name} changed after it was applied. ` +
              'Write a new migration instead of editing an applied one.',
          );
        }
        result.skipped.push(file.version);
        continue;
      }
      // A reserved connection has no begin(); the transaction is explicit on the same session
      // that holds the advisory lock.
      await reserved`BEGIN`;
      try {
        await reserved.unsafe(file.body);
        await reserved`
          INSERT INTO schema_migrations (version, name, checksum)
          VALUES (${file.version}, ${file.name}, ${file.checksum})`;
        await reserved`COMMIT`;
      } catch (err) {
        await reserved`ROLLBACK`;
        throw err;
      }
      result.applied.push(file.version);
    }
    return result;
  } finally {
    await reserved`SELECT pg_advisory_unlock(${LOCK_KEY})`.catch(() => undefined);
    reserved.release();
  }
}

/** Seeds are idempotent reference data (ON CONFLICT DO NOTHING) and run in every environment. */
export async function seed(sql: Sql, dir = SEEDS_DIR): Promise<string[]> {
  const files = readdirSync(dir)
    .filter((f) => f.endsWith('.sql'))
    .sort();
  for (const file of files) {
    const body = readFileSync(join(dir, file), 'utf8');
    await sql.begin(async (tx) => {
      await tx.unsafe(body);
    });
  }
  return files;
}

export async function status(
  sql: Sql,
  dir = MIGRATIONS_DIR,
): Promise<{ version: string; name: string; applied: boolean }[]> {
  await ensureLedger(sql);
  const rows = await sql<{ version: string }[]>`SELECT version FROM schema_migrations`;
  const applied = new Set(rows.map((r) => r.version));
  return readMigrations(dir).map((m) => ({
    version: m.version,
    name: m.name,
    applied: applied.has(m.version),
  }));
}
