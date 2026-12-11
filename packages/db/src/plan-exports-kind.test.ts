import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTempDatabase } from './testing/temp-database';

/**
 * Scenario 2 W2.10 (0109): `plan_exports.kind` accepts `a3_set` and still refuses an unknown kind,
 * and only an a3_set row may name a drawing issue. Foreign keys are switched off inside a rolled
 * back transaction (`session_replication_role = replica`), so the checks are tested on their own.
 */
let temp: Awaited<ReturnType<typeof createTempDatabase>>;
beforeAll(async () => {
  temp = await createTempDatabase();
}, 120_000);
afterAll(async () => {
  await temp?.drop();
});

class Rollback extends Error {}

async function tryInsert(kind: string, withIssue = false): Promise<string> {
  let outcome = 'ok';
  try {
    await temp.sql.begin(async (tx) => {
      await tx`SET LOCAL session_replication_role = replica`;
      try {
        await tx`
          INSERT INTO plan_exports (plan_id, version, kind, requested_by_user_id, issue_id)
          VALUES (gen_random_uuid(), 1, ${kind}, gen_random_uuid(),
                  ${withIssue ? temp.sql`gen_random_uuid()` : null})`;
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

describe('0109 plan_exports a3_set kind', () => {
  it('accepts a3_set, sheets and spatial_snapshot', async () => {
    expect(await tryInsert('a3_set')).toBe('ok');
    expect(await tryInsert('sheets')).toBe('ok');
    expect(await tryInsert('spatial_snapshot')).toBe('ok');
  });

  it('still refuses an unknown kind', async () => {
    expect(await tryInsert('dwg')).toBe('plan_exports_kind_ck');
  });

  it('accepts cabinet_schedule (0112, W3.03)', async () => {
    expect(await tryInsert('cabinet_schedule')).toBe('ok');
  });

  it('accepts part_glb and step_draft (0139, AHS-P03.5), still not stl', async () => {
    expect(await tryInsert('part_glb')).toBe('ok');
    expect(await tryInsert('step_draft')).toBe('ok');
    expect(await tryInsert('stl')).toBe('plan_exports_kind_ck');
  });

  it('lets only an a3_set row name a drawing issue', async () => {
    expect(await tryInsert('a3_set', true)).toBe('ok');
    expect(await tryInsert('sheets', true)).toBe('plan_exports_issue_kind_ck');
  });
});
