import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTempDatabase } from './testing/temp-database';

/** Migration 0084: the AI role may write analytics rows (the credits charge event) but not read them. */
type TempDb = Awaited<ReturnType<typeof createTempDatabase>>;
let temp: TempDb;
beforeAll(async () => {
  temp = await createTempDatabase();
});
afterAll(async () => temp?.drop());

describe('0084 credits events grant', () => {
  it('lets tatva_ai insert analytics events and nothing more', async () => {
    const [g] = await temp.sql<Record<string, boolean>[]>`
      SELECT has_table_privilege('tatva_ai', 'analytics_events', 'INSERT') AS ins,
             has_table_privilege('tatva_ai', 'analytics_events', 'SELECT') AS sel,
             has_table_privilege('tatva_ai', 'analytics_events', 'UPDATE') AS upd,
             has_table_privilege('tatva_ai', 'analytics_events', 'DELETE') AS del`;
    expect(g).toEqual({ ins: true, sel: false, upd: false, del: false });
  });
});
