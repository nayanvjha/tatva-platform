import { randomBytes } from 'node:crypto';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ensureLoginRoles } from './roles';
import { createTempDatabase } from './testing/temp-database';

type Temp = Awaited<ReturnType<typeof createTempDatabase>>;
let temp: Temp;
const suffix = randomBytes(4).toString('hex');
const login = `tatva_test_login_${suffix}`;
const group = `tatva_test_group_${suffix}`;
const aiLogin = `tatva_test_ai_${suffix}`;

beforeAll(async () => {
  temp = await createTempDatabase();
});
afterAll(async () => {
  await temp?.sql.unsafe(`DROP ROLE IF EXISTS ${login}`);
  await temp?.sql.unsafe(`DROP ROLE IF EXISTS ${aiLogin}`);
  await temp?.sql.unsafe(`DROP ROLE IF EXISTS ${group}`);
  await temp?.drop();
});

describe('ensureLoginRoles (D-RW-05)', () => {
  it('creates the login in its groups, then rotates the password on the next run', async () => {
    const first = 'a'.repeat(30);
    await ensureLoginRoles(temp.sql, [
      { name: login, password: first, groups: [group], connectionLimit: 3 },
    ]);
    const [row] = await temp.sql<{ rolcanlogin: boolean; rolconnlimit: number }[]>`
      SELECT rolcanlogin, rolconnlimit FROM pg_roles WHERE rolname = ${login}`;
    expect(row).toEqual({ rolcanlogin: true, rolconnlimit: 3 });
    const [member] = await temp.sql`
      SELECT 1 FROM pg_auth_members m JOIN pg_roles g ON g.oid = m.roleid
      JOIN pg_roles u ON u.oid = m.member WHERE g.rolname = ${group} AND u.rolname = ${login}`;
    expect(member).toBeDefined();

    const second = `b'quote${'c'.repeat(30)}`;
    await ensureLoginRoles(temp.sql, [
      { name: login, password: second, groups: [group], connectionLimit: 3 },
    ]);
    const url = new URL(temp.url);
    url.username = login;
    url.password = second;
    const asLogin = postgres(url.toString(), { max: 1 });
    try {
      const [who] = await asLogin<{ u: string }[]>`SELECT current_user AS u`;
      expect(who!.u).toBe(login);
    } finally {
      await asLogin.end();
    }
  });

  it('refuses odd role names and short passwords', async () => {
    await expect(
      ensureLoginRoles(temp.sql, [
        { name: 'x; DROP', password: 'a'.repeat(30), groups: [], connectionLimit: 1 },
      ]),
    ).rejects.toThrow(/invalid role name/);
    await expect(
      ensureLoginRoles(temp.sql, [
        { name: login, password: 'short', groups: [], connectionLimit: 1 },
      ]),
    ).rejects.toThrow(/too short/);
  });
});

describe('tatva_ai group (MB-2, ADR-OSS-08)', () => {
  it('accepts a login in the tatva_ai group created by migration 0013, which cannot read users', async () => {
    await ensureLoginRoles(temp.sql, [
      { name: aiLogin, password: 'z'.repeat(30), groups: ['tatva_ai'], connectionLimit: 2 },
    ]);
    const [member] = await temp.sql`
      SELECT 1 FROM pg_auth_members m JOIN pg_roles g ON g.oid = m.roleid
      JOIN pg_roles u ON u.oid = m.member WHERE g.rolname = 'tatva_ai' AND u.rolname = ${aiLogin}`;
    expect(member).toBeDefined();
    const [g] = await temp.sql<{ users: boolean; features: boolean }[]>`
      SELECT has_table_privilege(${aiLogin}, 'users', 'SELECT') AS users,
             has_table_privilege(${aiLogin}, 'file_features', 'INSERT') AS features`;
    expect(g).toEqual({ users: false, features: true });
  });
  it('cannot read users, sessions or consents, and may update only mutable ai_runs columns (MB-8)', async () => {
    const [g] = await temp.sql<Record<string, boolean>[]>`
      SELECT has_table_privilege(${aiLogin}, 'users', 'SELECT') AS users,
             has_table_privilege(${aiLogin}, 'sessions', 'SELECT') AS sessions,
             has_table_privilege(${aiLogin}, 'consents', 'SELECT') AS consents,
             has_table_privilege(${aiLogin}, 'ai_runs', 'SELECT') AS runs,
             has_column_privilege(${aiLogin}, 'ai_runs', 'status', 'UPDATE') AS status,
             has_column_privilege(${aiLogin}, 'ai_runs', 'user_id', 'UPDATE') AS owner,
             has_table_privilege(${aiLogin}, 'ai_run_outputs', 'INSERT') AS outputs`;
    expect(g).toEqual({
      users: false,
      sessions: false,
      consents: false,
      runs: true,
      status: true,
      owner: false,
      outputs: true,
    });
  });
});
