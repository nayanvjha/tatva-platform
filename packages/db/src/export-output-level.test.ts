import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTempDatabase } from './testing/temp-database';

/** Scenario 2 W1.01 (0095): each export table keeps a level from 1 to 5, or none. */
let temp: Awaited<ReturnType<typeof createTempDatabase>>;
beforeAll(async () => {
  temp = await createTempDatabase();
}, 120_000);
afterAll(async () => {
  await temp?.drop();
});

describe('0095 export output level', () => {
  it.each(['board_exports', 'plan_exports', 'redesign_exports', 'canvas_exports'])(
    '%s.output_level is a nullable smallint with a 1 to 5 check',
    async (table) => {
      const [col] = await temp.sql<{ data_type: string; is_nullable: string }[]>`
        SELECT data_type, is_nullable FROM information_schema.columns
         WHERE table_name = ${table} AND column_name = 'output_level'`;
      expect(col).toEqual({ data_type: 'smallint', is_nullable: 'YES' });
      const [check] = await temp.sql<{ def: string }[]>`
        SELECT pg_get_constraintdef(oid) AS def FROM pg_constraint
         WHERE conname = ${`${table}_output_level_check`}`;
      expect(check!.def).toMatch(/output_level >= 1/);
      expect(check!.def).toMatch(/output_level <= 5/);
    },
  );
});
