import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTempDatabase } from './testing/temp-database';

/** Migration 0087: an approximate room remembers the AI concept it was made from (T2-7). */
type TempDb = Awaited<ReturnType<typeof createTempDatabase>>;
let temp: TempDb;
beforeAll(async () => {
  temp = await createTempDatabase();
});
afterAll(async () => temp?.drop());

describe('0087 design source output', () => {
  it('adds design_projects.source_output_id, nullable, set null when the output goes', async () => {
    const [c] = await temp.sql<{ data_type: string; is_nullable: string }[]>`
      SELECT data_type, is_nullable FROM information_schema.columns
       WHERE table_name = 'design_projects' AND column_name = 'source_output_id'`;
    expect(c).toEqual({ data_type: 'uuid', is_nullable: 'YES' });
    const [fk] = await temp.sql<{ delete_rule: string }[]>`
      SELECT rc.delete_rule FROM information_schema.referential_constraints rc
        JOIN information_schema.key_column_usage k ON k.constraint_name = rc.constraint_name
       WHERE k.table_name = 'design_projects' AND k.column_name = 'source_output_id'`;
    expect(fk).toEqual({ delete_rule: 'SET NULL' });
  });
});
