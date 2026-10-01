import { createHash } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { UUID_PATTERN } from '@tatva/contracts';
import { schema } from '@tatva/db';
import { and, eq, sql } from 'drizzle-orm';
import { ApiError } from '../errors/api-error';
import type { Tx } from '../database/transaction';

/** Canonical JSON: object keys sorted at every level, so key order never changes the hash. */
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(',')}}`;
  }
  return JSON.stringify(value ?? null);
}

export function requestHash(body: unknown): string {
  return createHash('sha256').update(canonicalJson(body)).digest('hex');
}

export interface IdempotentRequest {
  userId: string;
  /** Method plus route template, e.g. "POST /conversations". */
  scope: string;
  key: string | undefined;
  body: unknown;
}

export interface Created<T> {
  status: number;
  resourceType: string;
  resourceId: string;
  body: T;
}

export interface IdempotentResult<T> {
  status: number;
  body: T;
  replayed: boolean;
}

const LOCK_NOT_AVAILABLE = '55P03';

/**
 * 08 §1.12 (MVP-D-071): the key row is inserted in the same transaction as the resource it
 * protects. A concurrent duplicate waits on the unique index (lock timeout 5 s, then 409
 * IDEMPOTENCY_IN_PROGRESS). A replay re-reads the resource; no response body is stored and
 * no side effect runs twice. A failure rolls back the key, so a retry runs again.
 */
@Injectable()
export class IdempotencyService {
  async run<T>(
    tx: Tx,
    request: IdempotentRequest,
    create: () => Promise<Created<T>>,
    replay: (resourceType: string, resourceId: string) => Promise<T>,
  ): Promise<IdempotentResult<T>> {
    const key = request.key?.trim();
    if (!key || !UUID_PATTERN.test(key)) throw new ApiError('IDEMPOTENCY_KEY_REQUIRED');
    const hash = requestHash(request.body);

    await tx.execute(sql`SET LOCAL lock_timeout = '5s'`);
    let inserted: { key: string }[];
    try {
      inserted = await tx
        .insert(schema.idempotencyKeys)
        .values({ userId: request.userId, scope: request.scope, key, requestHash: hash })
        .onConflictDoNothing()
        .returning({ key: schema.idempotencyKeys.key });
    } catch (err) {
      if (pgCode(err) === LOCK_NOT_AVAILABLE) throw new ApiError('IDEMPOTENCY_IN_PROGRESS');
      throw err;
    }

    const where = and(
      eq(schema.idempotencyKeys.userId, request.userId),
      eq(schema.idempotencyKeys.scope, request.scope),
      eq(schema.idempotencyKeys.key, key),
    );

    if (inserted.length === 1) {
      const created = await create();
      await tx
        .update(schema.idempotencyKeys)
        .set({
          responseStatus: created.status,
          resourceType: created.resourceType,
          resourceId: created.resourceId,
        })
        .where(where);
      return { status: created.status, body: created.body, replayed: false };
    }

    const [existing] = await tx.select().from(schema.idempotencyKeys).where(where);
    if (!existing) throw new ApiError('IDEMPOTENCY_IN_PROGRESS');
    if (existing.requestHash !== hash) throw new ApiError('IDEMPOTENCY_KEY_REUSED');
    if (!existing.resourceType || !existing.resourceId || existing.responseStatus === null) {
      throw new ApiError('IDEMPOTENCY_IN_PROGRESS');
    }
    const body = await replay(existing.resourceType, existing.resourceId);
    return { status: existing.responseStatus, body, replayed: true };
  }
}

function pgCode(err: unknown): string | undefined {
  let current: unknown = err;
  for (let depth = 0; depth < 3 && current; depth += 1) {
    const code = (current as { code?: unknown }).code;
    if (typeof code === 'string') return code;
    current = (current as { cause?: unknown }).cause;
  }
  return undefined;
}
