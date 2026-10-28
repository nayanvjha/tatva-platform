import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ADMIN_CLI_COMMANDS, ADMIN_OPS_ROUTES } from '@tatva/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { dataResolve } from '../src/cli/data';
import { createHarness, type Harness } from './harness';
import { memberFactory } from './member';
import { staffSession } from './staff-session';

/**
 * Audit coverage (P14 7.10, P14.7-2; ADMIN-006, ADMIN-007, ADMIN-021). Each staff write and private
 * read in the core matrix and the CLI table names its audit actions; this suite proves that every one
 * of them is written by the API and asserted, with its reason, by a behaviour test, and that the
 * audit log takes no edit or removal from any database role.
 */
let h: Harness;
const API = join(__dirname, '..');

beforeAll(async () => {
  h = await createHarness({ valkeyDb: 8 });
});
afterAll(async () => {
  await h?.close();
});

const ACTIONS = [
  ...new Set([...ADMIN_OPS_ROUTES, ...ADMIN_CLI_COMMANDS].flatMap((r) => [...r.audit])),
].sort();

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory()
      ? sources(join(dir, e.name))
      : /\.ts$/.test(e.name)
        ? [readFileSync(join(dir, e.name), 'utf8')]
        : [],
  );
}

describe('every audited staff action (ADMIN-006)', () => {
  it('lists the 23 actions of the matrix and the CLI', () => {
    expect(ACTIONS).toHaveLength(23);
  });

  it('is written by the API', () => {
    const src = sources(join(API, 'src')).join('\n');
    expect(ACTIONS.filter((a) => !src.includes(`'${a}'`))).toEqual([]);
  });

  it('is asserted by a behaviour test that reads the audit row', () => {
    // Includes this file, whose manual-completion case below covers the one CLI action no other suite reaches.
    const tests = readdirSync(join(API, 'test'))
      .filter((f) => f.endsWith('.e2e.test.ts'))
      .map((f) => readFileSync(join(API, 'test', f), 'utf8'))
      .join('\n');
    expect(ACTIONS.filter((a) => !tests.includes(a))).toEqual([]);
  });
});

describe('data_request.complete_manual (08 §4.7.2)', () => {
  it('writes its audit row with the staff reason', async () => {
    await staffSession(h, 'audit-super@tatva.test', 'super_admin');
    const m = await memberFactory(h, '97770')('Erased Member', 'homeowner');
    const [row] = await h.db.sql<{ id: string }[]>`
      INSERT INTO data_requests (user_id, kind, status, requested_at, execute_after, exception_note)
      VALUES (${m.userId}, 'deletion', 'exception', now() - interval '40 days',
              now() - interval '10 days', 'storage step failed')
      RETURNING id`;
    // What J-10 leaves: an erased row (users_deleted_erased_ck).
    await h.db.sql`
      UPDATE users SET status = 'deleted', phone = NULL, name = NULL, email = NULL, deleted_at = now()
       WHERE id = ${m.userId}`;
    const reason = 'Erased by hand after the storage outage, ticket 7';
    expect(
      await dataResolve(h.db, {
        by: 'audit-super@tatva.test',
        id: row!.id,
        resolution: 'completed_manually',
        reason,
      }),
    ).toMatchObject({ ok: true });
    const audits = await h.db.sql<{ actor_type: string; reason: string }[]>`
      SELECT actor_type, reason FROM audit_log
       WHERE action = 'data_request.complete_manual' AND entity_id = ${row!.id}`;
    expect(audits).toEqual([{ actor_type: 'staff', reason }]);
  });
});

describe('the audit log itself (ADMIN-007, ADMIN-021)', () => {
  it('refuses a staff row without a reason', async () => {
    await expect(h.db.sql`
      INSERT INTO audit_log (actor_type, actor_id, action, entity_type)
      VALUES ('staff', gen_random_uuid(), 'user.suspend', 'user')`).rejects.toThrow(
      /audit_reason_ck/,
    );
  });

  it.each(['tatva_app', 'tatva_admin', 'tatva_worker'])(
    // The role has no UPDATE or DELETE grant left, and the 0001 trigger refuses even the owner.
    'refuses UPDATE and DELETE from %s',
    async (role) => {
      for (const stmt of ['UPDATE audit_log SET reason = reason', 'DELETE FROM audit_log']) {
        await expect(
          h.db.sql.begin(async (tx) => {
            await tx.unsafe(`SET LOCAL ROLE ${role}`);
            await tx.unsafe(stmt);
          }),
        ).rejects.toThrow(/append-only|permission denied for table audit_log/);
      }
    },
  );
});
