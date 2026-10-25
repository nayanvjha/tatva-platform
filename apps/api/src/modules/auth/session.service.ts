import { Inject, Injectable, Logger } from '@nestjs/common';
import { type DbHandle, schema } from '@tatva/db';
import { and, eq, isNull, sql } from 'drizzle-orm';
import type { Redis } from 'ioredis';
import { z } from 'zod';
import { randomToken, sha256Hex } from '../../common/crypto';
import type { Tx } from '../../common/database/transaction';
import { DB, VALKEY } from '../../infra/infra.module';
import { SettingsService } from '../settings/settings.service';
import { deleteSessionDevices, deleteUserDevices } from '../notifications/devices.service';

export interface ResolvedSession {
  sessionId: string;
  userId: string;
  expiresAt: number;
}

const CACHE_TTL_S = 300;
const LAST_SEEN_EVERY_MS = 5 * 60_000;
const DAY_MS = 86_400_000;

/**
 * Member sessions (08 §1.2 with the native amendment MVP-D-114): an opaque 256-bit token held in
 * the device keychain and sent as `Authorization: Bearer`; only its SHA-256 is stored. Lookups are
 * cached in Valkey by token hash and every revocation deletes the cache entry in the same step, so
 * there is no revocation lag. Absolute lifetime and idle timeout come from settings.
 */
@Injectable()
export class SessionService {
  private readonly logger = new Logger(SessionService.name);

  constructor(
    @Inject(DB) private readonly db: DbHandle,
    @Inject(VALKEY) private readonly valkey: Redis,
    private readonly settings: SettingsService,
  ) {}

  async create(
    tx: Tx,
    input: {
      userId: string;
      platform: 'android' | 'ios' | 'web';
      appVersion?: string;
      ip?: string;
      userAgent?: string;
    },
  ): Promise<{ token: string; sessionId: string; expiresAt: Date }> {
    const days = await this.settings.get('auth.session_absolute_days', z.number().int().positive());
    const token = randomToken();
    const expiresAt = new Date(Date.now() + days * DAY_MS);
    const [row] = await tx
      .insert(schema.sessions)
      .values({
        userId: input.userId,
        tokenHash: sha256Hex(token),
        platform: input.platform,
        appVersion: input.appVersion ?? null,
        ip: input.ip ?? null,
        userAgent: input.userAgent?.slice(0, 300) ?? null,
        expiresAt,
        lastSeenAt: new Date(),
      })
      .returning({ id: schema.sessions.id });
    return { token, sessionId: row!.id, expiresAt };
  }

  /**
   * Replaces a session with a new one on the same device (10 §2.2.3: rotation on role change).
   * The old row is revoked with reason `rotation` in the same transaction.
   */
  async rotate(
    tx: Tx,
    sessionId: string,
  ): Promise<{ token: string; sessionId: string; expiresAt: Date }> {
    const [old] = await tx
      .update(schema.sessions)
      .set({ revokedAt: sql`now()`, revokedReason: 'rotation' })
      .where(and(eq(schema.sessions.id, sessionId), isNull(schema.sessions.revokedAt)))
      .returning();
    if (!old) throw new Error('session to rotate is not live');
    await this.cacheDelete([old.tokenHash]);
    const next = await this.create(tx, {
      userId: old.userId,
      platform: old.platform,
      appVersion: old.appVersion ?? undefined,
      ip: old.ip ?? undefined,
      userAgent: old.userAgent ?? undefined,
    });
    // The phone is the same: its devices follow the new session, so a later logout removes them.
    await tx.execute(
      sql`UPDATE devices SET session_id = ${next.sessionId} WHERE session_id = ${sessionId}`,
    );
    return next;
  }

  /** Returns the live session for a bearer token, or null (unknown, revoked, expired or idle). */
  async resolve(token: string): Promise<ResolvedSession | null> {
    if (!/^[A-Za-z0-9_-]{40,64}$/.test(token)) return null;
    const hash = sha256Hex(token);
    const cached = await this.cacheGet(hash);
    if (cached && cached.expiresAt > Date.now()) return cached;

    const [row] = await this.db.db
      .select()
      .from(schema.sessions)
      .where(and(eq(schema.sessions.tokenHash, hash), isNull(schema.sessions.revokedAt)));
    if (!row || row.expiresAt.getTime() <= Date.now()) return null;

    const idleDays = await this.settings.get(
      'auth.session_idle_days',
      z.number().int().positive().nullable(),
    );
    const lastSeen = row.lastSeenAt ?? row.createdAt;
    if (idleDays !== null && Date.now() - lastSeen.getTime() > idleDays * DAY_MS) {
      await this.db.db
        .update(schema.sessions)
        .set({ revokedAt: new Date(), revokedReason: 'idle' })
        .where(eq(schema.sessions.id, row.id));
      return null;
    }
    if (Date.now() - lastSeen.getTime() > LAST_SEEN_EVERY_MS) {
      await this.db.db
        .update(schema.sessions)
        .set({ lastSeenAt: new Date() })
        .where(eq(schema.sessions.id, row.id));
    }
    const session = { sessionId: row.id, userId: row.userId, expiresAt: row.expiresAt.getTime() };
    await this.cacheSet(hash, session);
    return session;
  }

  async revoke(sessionId: string, reason: string): Promise<void> {
    const rows = await this.db.db
      .update(schema.sessions)
      .set({ revokedAt: new Date(), revokedReason: reason })
      .where(and(eq(schema.sessions.id, sessionId), isNull(schema.sessions.revokedAt)))
      .returning({ tokenHash: schema.sessions.tokenHash });
    // A signed-out phone gets no more pushes (P11-PLAN §5): sessions are kept, so devices go here.
    await deleteSessionDevices(this.db.db, sessionId);
    await this.cacheDelete(rows.map((r) => r.tokenHash));
  }

  /** Revokes every live session of a user; returns how many were revoked. */
  async revokeAll(userId: string, reason: string, tx?: Tx): Promise<number> {
    const runner = tx ?? this.db.db;
    const rows = await runner
      .update(schema.sessions)
      .set({ revokedAt: sql`now()`, revokedReason: reason })
      .where(and(eq(schema.sessions.userId, userId), isNull(schema.sessions.revokedAt)))
      .returning({ tokenHash: schema.sessions.tokenHash });
    await deleteUserDevices(runner, userId);
    await this.cacheDelete(rows.map((r) => r.tokenHash));
    return rows.length;
  }

  /** Drops cache entries for sessions about to disappear with their user (hard delete). */
  async forgetUser(userId: string, tx: Tx): Promise<void> {
    const rows = await tx
      .select({ tokenHash: schema.sessions.tokenHash })
      .from(schema.sessions)
      .where(eq(schema.sessions.userId, userId));
    await this.cacheDelete(rows.map((r) => r.tokenHash));
  }

  private async cacheGet(hash: string): Promise<ResolvedSession | null> {
    try {
      const raw = await this.valkey.get(`sess:${hash}`);
      return raw ? (JSON.parse(raw) as ResolvedSession) : null;
    } catch {
      return null; // The cache is an optimisation; the database stays authoritative.
    }
  }

  private async cacheSet(hash: string, session: ResolvedSession): Promise<void> {
    const ttl = Math.min(CACHE_TTL_S, Math.floor((session.expiresAt - Date.now()) / 1000));
    if (ttl <= 0) return;
    await this.valkey
      .set(`sess:${hash}`, JSON.stringify(session), 'EX', ttl)
      .catch(() => undefined);
  }

  private async cacheDelete(hashes: string[]): Promise<void> {
    if (hashes.length === 0) return;
    try {
      await this.valkey.del(...hashes.map((h) => `sess:${h}`));
    } catch (err) {
      // A stale entry would outlive revocation by at most CACHE_TTL_S; surface it loudly.
      this.logger.error(
        { err: err instanceof Error ? err.message : 'unknown' },
        'session cache delete failed',
      );
    }
  }
}
