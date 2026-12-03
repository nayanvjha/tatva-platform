import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTempDatabase } from './testing/temp-database';

/**
 * Scenario 2 W3.03 (0112) and W3.05 (0113): `rate_card_items.category` accepts `cabinets` and
 * `panels` and still refuses an unknown category. Foreign keys are off inside a rolled back
 * transaction, so only the check is tested.
 */
let temp: Awaited<ReturnType<typeof createTempDatabase>>;
beforeAll(async () => {
  temp = await createTempDatabase();
}, 120_000);
afterAll(async () => {
  await temp?.drop();
});

class Rollback extends Error {}

async function tryInsert(category: string): Promise<string> {
  let outcome = 'ok';
  try {
    await temp.sql.begin(async (tx) => {
      await tx`SET LOCAL session_replication_role = replica`;
      try {
        await tx`
          INSERT INTO rate_card_items (card_id, item_code, category, description, unit, low_paise, high_paise)
          VALUES (gen_random_uuid(), 'X-1', ${category}, 'Fixture line', 'nos', 100, 200)`;
      } catch (err) {
        outcome = (err as { constraint_name?: string }).constraint_name ?? 'error';
      }
      throw new Rollback();
    });
  } catch (err) {
    if (!(err instanceof Rollback)) throw err;
  }
  return outcome;
}

describe('rate card categories (0112, 0113)', () => {
  it('accepts cabinets and panels', async () => {
    expect(await tryInsert('cabinets')).toBe('ok');
    expect(await tryInsert('panels')).toBe('ok');
  });
  it('still refuses an unknown category', async () => {
    expect(await tryInsert('robots')).toBe('rate_card_items_cat_ck');
  });
});
