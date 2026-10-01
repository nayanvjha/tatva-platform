import { randomUUID } from 'node:crypto';
import { createTempDatabase } from '@tatva/db/testing';
import { schema } from '@tatva/db';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { AuditService } from '../src/common/audit/audit.service';
import { ApiError } from '../src/common/errors/api-error';
import {
  IdempotencyService,
  canonicalJson,
  requestHash,
} from '../src/common/idempotency/idempotency.service';
import { runWithContext } from '../src/common/request-context';

type TempDb = Awaited<ReturnType<typeof createTempDatabase>>;
let temp: TempDb;
let userId: string;
const service = new IdempotencyService();
const audit = new AuditService();

beforeAll(async () => {
  temp = await createTempDatabase();
  const [u] = await temp.db.insert(schema.users).values({ phone: '+919800000001' }).returning();
  userId = u!.id;
});
afterAll(async () => {
  await temp?.drop();
});

/** A stand-in resource: an audit row created by the protected write. */
async function runProtected(key: string | undefined, body: unknown, create = vi.fn()) {
  return temp.db.transaction((tx) =>
    service.run(
      tx,
      { userId, scope: 'POST /test', key, body },
      async () => {
        create();
        const entityId = randomUUID();
        await audit.write(tx, {
          actor: { actorType: 'user', actorId: userId },
          action: 'test.created',
          entityType: 'test',
          entityId,
        });
        return { status: 201, resourceType: 'test', resourceId: entityId, body: { id: entityId } };
      },
      (_type, id) => Promise.resolve({ id }),
    ),
  );
}

describe('idempotency (08 §1.12)', () => {
  it('hashes canonical JSON independent of key order', () => {
    expect(canonicalJson({ b: 1, a: { d: 2, c: [1, { f: 1, e: 2 }] } })).toBe(
      '{"a":{"c":[1,{"e":2,"f":1}],"d":2},"b":1}',
    );
    expect(requestHash({ a: 1, b: 2 })).toBe(requestHash({ b: 2, a: 1 }));
  });

  it('runs the write once and replays the same resource for the same key and body', async () => {
    const key = randomUUID();
    const create = vi.fn();
    const first = await runProtected(key, { a: 1 }, create);
    const second = await runProtected(key, { a: 1 }, create);
    expect(first).toMatchObject({ status: 201, replayed: false });
    expect(second).toEqual({ status: 201, body: first.body, replayed: true });
    expect(create).toHaveBeenCalledTimes(1);
  });

  it('refuses the same key with a different body (422 IDEMPOTENCY_KEY_REUSED)', async () => {
    const key = randomUUID();
    await runProtected(key, { a: 1 });
    await expect(runProtected(key, { a: 2 })).rejects.toMatchObject({
      code: 'IDEMPOTENCY_KEY_REUSED',
    });
  });

  it('requires a UUID key', async () => {
    await expect(runProtected(undefined, {})).rejects.toBeInstanceOf(ApiError);
    await expect(runProtected('abc', {})).rejects.toMatchObject({
      code: 'IDEMPOTENCY_KEY_REQUIRED',
    });
  });

  it('keeps no key when the write fails, so a retry runs again', async () => {
    const key = randomUUID();
    await expect(
      temp.db.transaction((tx) =>
        service.run(
          tx,
          { userId, scope: 'POST /test', key, body: {} },
          () => Promise.reject(new Error('write failed')),
          () => Promise.resolve({}),
        ),
      ),
    ).rejects.toThrow('write failed');
    const rows = await temp.db
      .select()
      .from(schema.idempotencyKeys)
      .where(eq(schema.idempotencyKeys.key, key));
    expect(rows).toHaveLength(0);
    const retry = await runProtected(key, {});
    expect(retry.replayed).toBe(false);
  });

  it('serialises a concurrent duplicate: exactly one write happens', async () => {
    const key = randomUUID();
    const create = vi.fn();
    const results = await Promise.all([
      runProtected(key, { x: 1 }, create),
      runProtected(key, { x: 1 }, create),
    ]);
    expect(create).toHaveBeenCalledTimes(1);
    expect(results.map((r) => r.replayed).sort()).toEqual([false, true]);
  });
});

describe('audit writer (08 §1.14)', () => {
  it('redacts personal values and records the request id', async () => {
    const requestId = randomUUID();
    await runWithContext({ requestId }, () =>
      temp.db.transaction((tx) =>
        audit.write(tx, {
          actor: { actorType: 'user', actorId: userId },
          action: 'user.profile_updated',
          entityType: 'user',
          entityId: userId,
          before: { name: 'Asha', active_role: null },
          after: { name: 'Asha K', active_role: 'homeowner' },
        }),
      ),
    );
    const [row] = await temp.db
      .select()
      .from(schema.auditLog)
      .where(eq(schema.auditLog.requestId, requestId));
    expect(row?.before).toEqual({ name: '[redacted]', active_role: null });
    expect(row?.after).toEqual({ name: '[redacted]', active_role: 'homeowner' });
  });

  it('rolls the business change back when the audit write fails', async () => {
    await expect(
      temp.db.transaction(async (tx) => {
        await tx.update(schema.users).set({ locale: 'hi-IN' }).where(eq(schema.users.id, userId));
        // Staff actions need a reason (audit_reason_ck): the insert fails.
        await audit.write(tx, {
          actor: { actorType: 'staff', actorId: userId, reason: '' },
          action: 'user.locale_changed',
          entityType: 'user',
        });
      }),
    ).rejects.toThrow();
    const [u] = await temp.db.select().from(schema.users).where(eq(schema.users.id, userId));
    expect(u?.locale).toBe('en-IN');
  });

  it('rejects action names that are not dotted snake_case', async () => {
    await expect(
      temp.db.transaction((tx) =>
        audit.write(tx, { actor: { actorType: 'system' }, action: 'Bad Action', entityType: 'x' }),
      ),
    ).rejects.toThrow(/dotted/);
  });
});
