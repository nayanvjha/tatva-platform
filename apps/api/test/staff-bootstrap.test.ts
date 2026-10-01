import { createHash } from 'node:crypto';
import { schema } from '@tatva/db';
import { createTempDatabase } from '@tatva/db/testing';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bootstrapSuperAdmin } from '../src/cli/staff-bootstrap';

type TempDb = Awaited<ReturnType<typeof createTempDatabase>>;
let temp: TempDb;
beforeAll(async () => {
  temp = await createTempDatabase();
});
afterAll(async () => {
  await temp?.drop();
});

describe('staff:bootstrap (07 §8.7)', () => {
  it('invites one super admin, stores only the token hash, and audits it', async () => {
    const result = await bootstrapSuperAdmin(temp.db, {
      email: 'Founder@Example.test',
      name: 'Founder',
    });
    expect(result.created).toBe(true);
    if (!result.created) return;

    const [row] = await temp.db
      .select()
      .from(schema.staff)
      .where(eq(schema.staff.id, result.staffId));
    expect(row).toMatchObject({
      email: 'founder@example.test',
      role: 'super_admin',
      status: 'invited',
    });
    expect(row?.inviteTokenHash).toBe(
      createHash('sha256').update(result.inviteToken).digest('hex'),
    );
    expect(row?.inviteTokenHash).not.toBe(result.inviteToken);
    expect(row?.passwordHash).toBeNull();

    const audits = await temp.db
      .select()
      .from(schema.auditLog)
      .where(eq(schema.auditLog.entityId, result.staffId));
    expect(audits).toHaveLength(1);
    expect(audits[0]).toMatchObject({ actorType: 'system', action: 'staff.bootstrap_super_admin' });
  });

  it('is a no-op once a super admin exists, whatever the email', async () => {
    expect(
      await bootstrapSuperAdmin(temp.db, { email: 'founder@example.test', name: 'Founder' }),
    ).toEqual({
      created: false,
      reason: 'super_admin_exists',
    });
    expect(
      await bootstrapSuperAdmin(temp.db, { email: 'other@example.test', name: 'Other' }),
    ).toEqual({
      created: false,
      reason: 'super_admin_exists',
    });
    const all = await temp.db.select().from(schema.staff);
    expect(all).toHaveLength(1);
  });

  it('validates the email', async () => {
    await expect(
      bootstrapSuperAdmin(temp.db, { email: 'not-an-email', name: 'X Y' }),
    ).rejects.toThrow();
  });
});
