import { randomBytes } from 'node:crypto';
import postgres from 'postgres';
import { createDb, type DbHandle } from '../client';
import { migrate, seed } from '../migrator';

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
