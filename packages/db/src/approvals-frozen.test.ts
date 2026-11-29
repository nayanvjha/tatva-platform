import { getTableColumns } from 'drizzle-orm';
import type { Sql } from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as schema from './schema';
import { createTempDatabase } from './testing/temp-database';

/**
 * Scenario 2 W0.04 (migration 0093): `approvals` is append-only. tatva_app may insert and read but
 * never update or delete (AC-03); the freeze trigger refuses every change except the former-member
 * name and a cleared home project; the chain indexes refuse a second first row and a second row
 * superseding the same one.
 */
type Temp = Awaited<ReturnType<typeof createTempDatabase>>;
let temp: Temp;
let user: string;
let project: string;
const HASH = 'a'.repeat(64);

beforeAll(async () => {
  temp = await createTempDatabase();
  const [u] = await temp.sql<{ id: string }[]>`
    INSERT INTO users (phone, name, status, active_role) VALUES ('+919800000941', 'Asha Rao', 'active', 'homeowner') RETURNING id`;
  user = u!.id;
  const [p] = await temp.sql<{ id: string }[]>`
    INSERT INTO home_projects (owner_user_id, name) VALUES (${user}, 'Flat') RETURNING id`;
  project = p!.id;
});
afterAll(async () => {
  await temp?.drop?.();
});

const row = (o: Record<string, unknown> = {}) => ({
  home_project_id: project,
  subject_kind: 'estimate',
  subject_id: '00000000-0000-4000-8000-000000000001',
  subject_version: 1,
  scope: 'commercial',
  decision: 'approved',
  approver_user_id: user,
  approver_role: 'homeowner',
  approver_name_snapshot: 'Asha Rao',
  wording_version: 'estimate-accept-v1',
  content_hash: HASH,
  ...o,
});
const insert = (sql: Sql, o: Record<string, unknown> = {}) => {
  const r = row(o);
  const names = Object.keys(r);
  return sql.unsafe(
    `INSERT INTO approvals (${names.join(', ')}) VALUES (${names.map((_, i) => `$${i + 1}`).join(', ')}) RETURNING id`,
    Object.values(r) as string[],
  ) as unknown as Promise<{ id: string }[]>;
};
const asApp = <T>(fn: (tx: Sql) => Promise<T>) =>
  temp.sql.begin(async (tx) => {
    await tx`SET LOCAL ROLE tatva_app`;
    return fn(tx as unknown as Sql);
  });

describe('approvals (0093)', () => {
  it('mirrors every column in schema.ts and is listed in ALL_TABLES', async () => {
    const cols = (
      await temp.sql<{ column_name: string }[]>`
        SELECT column_name FROM information_schema.columns WHERE table_name = 'approvals'`
    )
      .map((r) => r.column_name)
      .sort();
    expect(
      Object.values(getTableColumns(schema.approvals))
        .map((c: { name: string }) => c.name)
        .sort(),
    ).toEqual(cols);
    expect(schema.ALL_TABLES).toContain('approvals');
  });

  it('tatva_app inserts and reads; an UPDATE or DELETE as tatva_app fails and nothing changes (AC-03)', async () => {
    const [a] = await asApp((tx) => insert(tx));
    await expect(
      asApp((tx) => tx`UPDATE approvals SET decision = 'rejected' WHERE id = ${a!.id}`),
    ).rejects.toThrow(/permission denied/);
    await expect(asApp((tx) => tx`DELETE FROM approvals WHERE id = ${a!.id}`)).rejects.toThrow(
      /permission denied/,
    );
    const [r] = await temp.sql<{ decision: string }[]>`
      SELECT decision FROM approvals WHERE id = ${a!.id}`;
    expect(r!.decision).toBe('approved');
    const [g] = await temp.sql<Record<string, boolean>[]>`
      SELECT has_table_privilege('tatva_app', 'approvals', 'INSERT') AS ins,
             has_table_privilege('tatva_app', 'approvals', 'SELECT') AS sel,
             has_table_privilege('tatva_app', 'approvals', 'UPDATE') AS upd,
             has_table_privilege('tatva_app', 'approvals', 'DELETE') AS del,
             has_table_privilege('tatva_admin', 'approvals', 'UPDATE') AS admin_upd`;
    expect(g).toEqual({ ins: true, sel: true, upd: false, del: false, admin_upd: false });
  });

  it('the trigger refuses any change, even by the owner role, except the two erasure changes', async () => {
    const [a] = await insert(temp.sql, { subject_id: '00000000-0000-4000-8000-000000000002' });
    await expect(
      temp.sql`UPDATE approvals SET decision = 'rejected' WHERE id = ${a!.id}`,
    ).rejects.toThrow(/append-only/);
    await expect(
      temp.sql`UPDATE approvals SET approver_name_snapshot = 'Someone else' WHERE id = ${a!.id}`,
    ).rejects.toThrow(/former-member/);
    await expect(temp.sql`DELETE FROM approvals WHERE id = ${a!.id}`).rejects.toThrow(
      /never deleted/,
    );
    await temp.sql`UPDATE approvals SET approver_name_snapshot = 'Former Tatva member' WHERE id = ${a!.id}`;
    await temp.sql`UPDATE approvals SET home_project_id = NULL WHERE id = ${a!.id}`;
    await expect(
      temp.sql`UPDATE approvals SET home_project_id = ${project} WHERE id = ${a!.id}`,
    ).rejects.toThrow(/only ever clears/);
    const [r] = await temp.sql<{ name: string; hp: string | null }[]>`
      SELECT approver_name_snapshot AS name, home_project_id AS hp FROM approvals WHERE id = ${a!.id}`;
    expect(r).toEqual({ name: 'Former Tatva member', hp: null });
  });

  it('erasing the home project clears the link and keeps the row', async () => {
    const [p] = await temp.sql<{ id: string }[]>`
      INSERT INTO home_projects (owner_user_id, name) VALUES (${user}, 'Gone') RETURNING id`;
    const [a] = await insert(temp.sql, {
      home_project_id: p!.id,
      subject_id: '00000000-0000-4000-8000-000000000003',
    });
    await temp.sql`DELETE FROM home_projects WHERE id = ${p!.id}`;
    const [r] = await temp.sql<{ hp: string | null }[]>`
      SELECT home_project_id AS hp FROM approvals WHERE id = ${a!.id}`;
    expect(r!.hp).toBeNull();
  });

  it('one first row per subject, scope and role; each row is superseded once', async () => {
    const subject = '00000000-0000-4000-8000-000000000004';
    const [first] = await insert(temp.sql, { subject_id: subject });
    await expect(insert(temp.sql, { subject_id: subject })).rejects.toThrow(/approvals_first_uq/);
    // A professional's chain on the same subject is separate.
    await insert(temp.sql, { subject_id: subject, approver_role: 'professional' });
    await insert(temp.sql, {
      subject_id: subject,
      decision: 'withdrawn',
      supersedes_id: first!.id,
    });
    await expect(
      insert(temp.sql, { subject_id: subject, supersedes_id: first!.id }),
    ).rejects.toThrow(/approvals_supersedes_uq/);
    await expect(insert(temp.sql, { content_hash: 'xyz' })).rejects.toThrow(/approvals_hash_ck/);
  });
});
