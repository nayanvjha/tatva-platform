import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTempDatabase } from './testing/temp-database';

/** Migration 0126 (MVP-T11): the API's role may read the migration ledger and never change it. */
type TempDb = Awaited<ReturnType<typeof createTempDatabase>>;
let temp: TempDb;
beforeAll(async () => {
  temp = await createTempDatabase();
});
afterAll(async () => temp?.drop());

describe('0126 schema_migrations read grant', () => {
  it('lets tatva_app read the ledger and nothing more', async () => {
    const [g] = await temp.sql<Record<string, boolean>[]>`
      SELECT has_table_privilege('tatva_app', 'schema_migrations', 'SELECT') AS sel,
             has_table_privilege('tatva_app', 'schema_migrations', 'INSERT') AS ins,
             has_table_privilege('tatva_app', 'schema_migrations', 'UPDATE') AS upd,
             has_table_privilege('tatva_app', 'schema_migrations', 'DELETE') AS del`;
    expect(g).toEqual({ sel: true, ins: false, upd: false, del: false });
  });

  it('gives the AI and worker roles nothing on the ledger', async () => {
    const [g] = await temp.sql<Record<string, boolean>[]>`
      SELECT has_table_privilege('tatva_ai', 'schema_migrations', 'SELECT') AS ai,
             has_table_privilege('tatva_worker', 'schema_migrations', 'SELECT') AS worker`;
    expect(g).toEqual({ ai: false, worker: false });
  });

  it('reads the newest row as the role the API uses', async () => {
    const rows = await temp.sql.begin(async (tx) => {
      await tx`SET LOCAL ROLE tatva_app`;
      return tx<{ version: string }[]>`
        SELECT version FROM schema_migrations ORDER BY version DESC LIMIT 1`;
    });
    expect(rows[0]?.version).toMatch(/^\d{4}$/);
    expect(Number(rows[0]?.version)).toBeGreaterThanOrEqual(126);
  });
});
