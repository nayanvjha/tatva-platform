import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTempDatabase } from './testing/temp-database';

/**
 * Migration 0090 Part 3 (Scenario 2 W0.02; FD-04, roadmap register 4, S2): a saved plan version is
 * history. UPDATE always fails; DELETE of a version alone fails; deleting the plan removes its
 * versions through the cascade. tatva_app no longer holds UPDATE on the table.
 */
type TempDb = Awaited<ReturnType<typeof createTempDatabase>>;
let temp: TempDb;
beforeAll(async () => {
  temp = await createTempDatabase({ seed: false });
});
afterAll(async () => temp?.drop());

let n = 0;
async function savedPlan(): Promise<{ planId: string; owner: string }> {
  n += 1;
  const [u] = await temp.sql<{ id: string }[]>`
    INSERT INTO users (phone) VALUES (${`+9190910${String(n).padStart(5, '0')}`}) RETURNING id`;
  const [p] = await temp.sql<{ id: string }[]>`
    INSERT INTO home_plans (owner_user_id, title, current_version) VALUES (${u!.id}, 'Flat', 2)
    RETURNING id`;
  await temp.sql`
    INSERT INTO home_plan_versions (plan_id, version, scene, findings, errors, warnings, status, created_by)
    VALUES (${p!.id}, 1, '{"name":"one"}'::jsonb, '[]'::jsonb, 0, 0, 'user_edited', ${u!.id}),
           (${p!.id}, 2, '{"name":"two"}'::jsonb, '[]'::jsonb, 0, 0, 'user_edited', ${u!.id})`;
  return { planId: p!.id, owner: u!.id };
}

describe('FD-04 (register 4) saved plan versions are frozen', () => {
  it('UPDATE fails with check_violation and the stored scene is unchanged', async () => {
    const { planId } = await savedPlan();
    await expect(
      temp.sql`UPDATE home_plan_versions SET scene = '{"name":"rewritten"}'::jsonb
                WHERE plan_id = ${planId} AND version = 1`,
    ).rejects.toMatchObject({ code: '23514' });
    const [v] = await temp.sql<{ name: string }[]>`
      SELECT scene->>'name' AS name FROM home_plan_versions WHERE plan_id = ${planId} AND version = 1`;
    expect(v!.name).toBe('one');
  });

  it('DELETE of a version alone fails', async () => {
    const { planId } = await savedPlan();
    await expect(
      temp.sql`DELETE FROM home_plan_versions WHERE plan_id = ${planId} AND version = 1`,
    ).rejects.toMatchObject({ code: '23514' });
    expect(await temp.sql`SELECT 1 FROM home_plan_versions WHERE plan_id = ${planId}`).toHaveLength(
      2,
    );
  });

  it('deleting the plan removes its versions through the cascade, with no trigger error', async () => {
    const { planId } = await savedPlan();
    await temp.sql`DELETE FROM home_plans WHERE id = ${planId}`;
    expect(await temp.sql`SELECT 1 FROM home_plan_versions WHERE plan_id = ${planId}`).toHaveLength(
      0,
    );
  });

  it('tatva_app has no UPDATE on home_plan_versions; it keeps SELECT, INSERT and DELETE', async () => {
    const [g] = await temp.sql<
      { select: boolean; insert: boolean; update: boolean; delete: boolean }[]
    >`
      SELECT has_table_privilege('tatva_app', 'home_plan_versions', 'SELECT') AS select,
             has_table_privilege('tatva_app', 'home_plan_versions', 'INSERT') AS insert,
             has_table_privilege('tatva_app', 'home_plan_versions', 'UPDATE') AS update,
             has_table_privilege('tatva_app', 'home_plan_versions', 'DELETE') AS delete`;
    expect(g).toEqual({ select: true, insert: true, update: false, delete: true });
  });
});
