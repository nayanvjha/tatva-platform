import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createTempDatabase } from '@tatva/db/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { chargeRun } from '../src/ai/credits';
import { newRun, newUser } from './ard-helpers';

/** G-24 gap: the saved reconciliation query returns nothing when the books agree, and names a mismatch. */
type TempDb = Awaited<ReturnType<typeof createTempDatabase>>;
let temp: TempDb;
const query = readFileSync(join(__dirname, '../../../infra/load/sql/credit-reconcile.sql'), 'utf8');

beforeAll(async () => {
  temp = await createTempDatabase();
});
afterAll(async () => temp?.drop());

describe('credit-reconcile.sql', () => {
  it('agrees after a grant and a charge, and reports a balance edited outside the ledger', async () => {
    const owner = await newUser(temp.sql, '+919800024777');
    await temp.sql`INSERT INTO credit_accounts (user_id, balance) VALUES (${owner}, 5)`;
    await temp.sql`INSERT INTO credit_ledger (user_id, kind, amount, balance_after, idempotency_key)
                   VALUES (${owner}, 'starter', 5, 5, 'starter')`;
    const run = await newRun(temp.sql, owner, 'room_redesign', {});
    await chargeRun(temp.sql, {
      id: run,
      user_id: owner,
      capability: 'room_redesign',
      credit_price: 2,
    });
    expect(await temp.sql.unsafe(query)).toEqual([]);
    await temp.sql`UPDATE credit_accounts SET balance = 9 WHERE user_id = ${owner}`;
    const rows = await temp.sql.unsafe<{ check_name: string; subject: string }[]>(query);
    expect(rows.map((r) => r.check_name).sort()).toEqual([
      'balance_vs_last_row',
      'balance_vs_ledger',
    ]);
    expect(rows.every((r) => r.subject === owner)).toBe(true);
  });
});
