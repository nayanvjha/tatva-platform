import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTempDatabase } from './testing/temp-database';

/**
 * Migration 0090 Part 2 (Scenario 2 W0.02; FD-03, roadmap register 3, S2): a linked quote and its
 * acceptance history no longer cascade away when a person row is hard-deleted. The three links to
 * people are RESTRICT, and each row carries the name it showed.
 */
type TempDb = Awaited<ReturnType<typeof createTempDatabase>>;
let temp: TempDb;
beforeAll(async () => {
  temp = await createTempDatabase({ seed: false });
});
afterAll(async () => temp?.drop());

let n = 0;
async function user(name: string | null): Promise<string> {
  n += 1;
  const [u] = await temp.sql<{ id: string }[]>`
    INSERT INTO users (phone, name, status)
    VALUES (${`+9190900${String(n).padStart(5, '0')}`}, ${name}, 'active')
    RETURNING id`;
  return u!.id;
}

async function fixture() {
  const owner = await user('Asha Rao');
  const proUser = await user('Ankit Sharma');
  // (The professional row itself is also held by conversations.professional_id, so its link is
  // checked in pg_constraint above rather than by a raw delete.)
  const [cat] = await temp.sql<{ id: string }[]>`
    INSERT INTO categories (slug, name) VALUES (${`fd03-cat-${n}`}, 'FD-03') RETURNING id`;
  const [pro] = await temp.sql<{ id: string }[]>`
    INSERT INTO professionals (user_id, slug, display_name, primary_category_id)
    VALUES (${proUser}, ${`fd03-pro-${n}`}, 'Ankit Sharma', ${cat!.id}) RETURNING id`;
  const [conv] = await temp.sql<{ id: string }[]>`
    INSERT INTO conversations (homeowner_user_id, professional_id) VALUES (${owner}, ${pro!.id})
    RETURNING id`;
  const [plan] = await temp.sql<{ id: string }[]>`
    INSERT INTO home_plans (owner_user_id, title, current_version) VALUES (${owner}, 'Flat', 1)
    RETURNING id`;
  const [quote] = await temp.sql<{ id: string }[]>`
    INSERT INTO plan_quotes (plan_id, plan_version, pro_document_version, conversation_id,
                             professional_id, professional_name_snapshot, title_snapshot,
                             body_snapshot, totals_snapshot, snapshot_hash, linked_by_user_id)
    VALUES (${plan!.id}, 1, 1, ${conv!.id}, ${pro!.id}, 'Ankit Sharma', 'Quote', '{}'::jsonb,
            '{}'::jsonb, ${'a'.repeat(64)}, ${owner})
    RETURNING id`;
  return { owner, planId: plan!.id, quoteId: quote!.id };
}

describe('FD-03 (register 3) quote records survive a person row being deleted', () => {
  it('the three links to people are ON DELETE RESTRICT (read from pg_constraint)', async () => {
    const rows = await temp.sql<{ name: string; action: string }[]>`
      SELECT conname AS name, confdeltype AS action FROM pg_constraint
       WHERE conname IN ('plan_quotes_professional_id_fkey', 'plan_quotes_linked_by_user_id_fkey',
                         'plan_quote_acceptances_by_user_id_fkey')
       ORDER BY conname`;
    expect(rows).toEqual([
      { name: 'plan_quote_acceptances_by_user_id_fkey', action: 'r' },
      { name: 'plan_quotes_linked_by_user_id_fkey', action: 'r' },
      { name: 'plan_quotes_professional_id_fkey', action: 'r' },
    ]);
  });

  it('a raw DELETE FROM users for the accepting member fails on the acceptance link instead of erasing it', async () => {
    const f = await fixture();
    // A member who owns nothing else, so the only link that can stop the delete is the acceptance.
    const accepter = await user('Ravi Kumar');
    const [acc] = await temp.sql<{ id: string }[]>`
      INSERT INTO plan_quote_acceptances (quote_id, action, by_user_id, wording_version, snapshot_hash)
      VALUES (${f.quoteId}, 'accepted', ${accepter}, 'qa-1', ${'a'.repeat(64)}) RETURNING id`;
    await expect(temp.sql`DELETE FROM users WHERE id = ${accepter}`).rejects.toMatchObject({
      code: '23503',
      constraint_name: 'plan_quote_acceptances_by_user_id_fkey',
    });
    expect(await temp.sql`SELECT 1 FROM plan_quote_acceptances WHERE id = ${acc!.id}`).toHaveLength(
      1,
    );
  });

  it('acceptances stay append-only except for the name snapshot; the plan still takes its own records with it', async () => {
    const f = await fixture();
    const [acc] = await temp.sql<{ id: string }[]>`
      INSERT INTO plan_quote_acceptances (quote_id, action, by_user_id, wording_version, snapshot_hash,
                                          by_name_snapshot)
      VALUES (${f.quoteId}, 'accepted', ${f.owner}, 'qa-1', ${'a'.repeat(64)}, 'Asha Rao') RETURNING id`;
    await expect(
      temp.sql`UPDATE plan_quote_acceptances SET action = 'withdrawn' WHERE id = ${acc!.id}`,
    ).rejects.toThrow(/append-only/);
    await temp.sql`
      UPDATE plan_quote_acceptances SET by_name_snapshot = 'Former Tatva member' WHERE id = ${acc!.id}`;
    const [after] = await temp.sql<{ by_name_snapshot: string }[]>`
      SELECT by_name_snapshot FROM plan_quote_acceptances WHERE id = ${acc!.id}`;
    expect(after!.by_name_snapshot).toBe('Former Tatva member');
    const [grant] = await temp.sql<{ worker: boolean; app: boolean }[]>`
      SELECT has_column_privilege('tatva_worker', 'plan_quote_acceptances', 'by_name_snapshot', 'UPDATE') AS worker,
             has_column_privilege('tatva_app', 'plan_quote_acceptances', 'by_name_snapshot', 'UPDATE') AS app`;
    expect(grant).toEqual({ worker: true, app: false });
    await temp.sql`DELETE FROM home_plans WHERE id = ${f.planId}`;
    expect(await temp.sql`SELECT 1 FROM plan_quotes WHERE id = ${f.quoteId}`).toHaveLength(0);
    expect(await temp.sql`SELECT 1 FROM plan_quote_acceptances WHERE id = ${acc!.id}`).toHaveLength(
      0,
    );
  });
});
