import { randomBytes } from 'node:crypto';
import postgres from 'postgres';
import { createDb, type DbHandle } from '../client';
import { migrate, seed } from '../migrator';

/** Group roles the migrations create with `IF NOT EXISTS` (0001, 0013). */
const GROUP_ROLES = ['tatva_app', 'tatva_admin', 'tatva_worker', 'tatva_ai'];
/** Any fixed number; every test process takes the same advisory lock on the admin database. */
const ROLE_LOCK = 742_011;

/**
 * Roles belong to the whole server, so two test processes migrating at once (db and worker under
 * turbo in CI) can both see a role missing and both create it, and one fails on
 * `pg_authid_rolname_index`. Creating them first, one process at a time, leaves the migrations'
 * own `IF NOT EXISTS` with nothing to race on. Migrations are not edited (they are applied).
 */
async function ensureGroupRoles(admin: postgres.Sql): Promise<void> {
  await admin`SELECT pg_advisory_lock(${ROLE_LOCK})`;
  try {
    for (const role of GROUP_ROLES) {
      const [found] = await admin`SELECT 1 FROM pg_roles WHERE rolname = ${role}`;
      if (!found) await admin.unsafe(`CREATE ROLE ${role} NOLOGIN`);
    }
  } finally {
    await admin`SELECT pg_advisory_unlock(${ROLE_LOCK})`;
  }
}

/**
 * Creates a throwaway database on the local or CI PostgreSQL 16 server, migrates and seeds it.
 * TEST_DATABASE_ADMIN_URL points at a database the test user can CREATE DATABASE from.
 */
export async function createTempDatabase(
  options: { seed?: boolean } = {},
): Promise<DbHandle & { url: string; drop(): Promise<void> }> {
  const adminUrl =
    process.env.TEST_DATABASE_ADMIN_URL ?? 'postgres://postgres@127.0.0.1:5433/postgres';
  const name = `tatva_test_${randomBytes(6).toString('hex')}`;
  const admin = postgres(adminUrl, { max: 1, onnotice: () => undefined });
  await ensureGroupRoles(admin);
  await admin.unsafe(`CREATE DATABASE ${name}`);
  const url = new URL(adminUrl);
  url.pathname = `/${name}`;
  const handle = createDb({ url: url.toString(), max: 4, applicationName: 'tatva-test' });
  await migrate(handle.sql);
  if (options.seed !== false) await seed(handle.sql);
  return {
    ...handle,
    url: url.toString(),
    async drop() {
      await handle.close();
      await admin.unsafe(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
      await admin.end({ timeout: 5 });
    },
  };
}
