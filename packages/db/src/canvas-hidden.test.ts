import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTempDatabase } from './testing/temp-database';

/** Migration 0086: canvas elements carry a saved `hidden` mark, shown by default. */
type TempDb = Awaited<ReturnType<typeof createTempDatabase>>;
let temp: TempDb;
beforeAll(async () => {
  temp = await createTempDatabase();
});
afterAll(async () => temp?.drop());

describe('0086 canvas hidden', () => {
  it('adds canvas_elements.hidden, not null, default false', async () => {
    const [c] = await temp.sql<
      { data_type: string; is_nullable: string; column_default: string }[]
    >`
      SELECT data_type, is_nullable, column_default FROM information_schema.columns
       WHERE table_name = 'canvas_elements' AND column_name = 'hidden'`;
    expect(c).toEqual({ data_type: 'boolean', is_nullable: 'NO', column_default: 'false' });
  });
});
