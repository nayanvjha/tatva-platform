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

beforeAll(async () => {
  temp = await createTempDatabase();
});
afterAll(async () => {
  await temp?.sql.unsafe(`DROP ROLE IF EXISTS ${login}`);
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
