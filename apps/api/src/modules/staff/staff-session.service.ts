import { Inject, Injectable } from '@nestjs/common';
import { type DbHandle, schema } from '@tatva/db';
import { and, eq, gt, isNull, lt, sql } from 'drizzle-orm';
import { randomToken, sha256Hex } from '../../common/crypto';
import type { Tx } from '../../common/database/transaction';
import { ApiError } from '../../common/errors/api-error';
import { DB } from '../../infra/infra.module';

export const CHALLENGE_TTL_MS = 5 * 60_000;
export const STAFF_SESSION_MS = 8 * 60 * 60_000;
export const STAFF_IDLE_MS = 30 * 60_000;
export const MAX_MFA_ATTEMPTS = 5;

export interface StaffSession {
  sessionId: string;
  staffId: string;
  expiresAt: Date;
  idleExpiresAt: Date;
}

/**
 * Staff sessions (08 §4.1.2): a password success creates a challenge row (no token) valid
 * 5 minutes; a correct TOTP turns it into a session with an opaque cookie token (only its
 * SHA-256 stored), 8 hours absolute and 30 minutes idle. Lookups read the database every time:
 * revocation is immediate and staff traffic is small.
 */
@Injectable()
export class StaffSessionService {
  constructor(@Inject(DB) private readonly db: DbHandle) {}

  async createChallenge(tx: Tx, staffId: string, ip?: string, userAgent?: string) {
    // Older unused challenges of the same person are revoked.
    await tx
      .update(schema.staffSessions)
      .set({ revokedAt: sql`now()` })
      .where(
        and(
          eq(schema.staffSessions.staffId, staffId),
          isNull(schema.staffSessions.mfaVerifiedAt),
          isNull(schema.staffSessions.revokedAt),
        ),
      );
    const [row] = await tx
      .insert(schema.staffSessions)
      .values({
        staffId,
        ip: ip ?? null,
        userAgent: userAgent?.slice(0, 300) ?? null,
        expiresAt: sql`now() + interval '5 minutes'`,
      })
      .returning({ id: schema.staffSessions.id, expiresAt: schema.staffSessions.expiresAt });
    return row!;
  }

  /** A live, unverified challenge with attempts left, locked for update; else CHALLENGE_EXPIRED. */
  async liveChallenge(tx: Tx, id: string) {
    const [row] = await tx
      .select()
      .from(schema.staffSessions)
      .where(
        and(
          eq(schema.staffSessions.id, id),
          isNull(schema.staffSessions.mfaVerifiedAt),
          isNull(schema.staffSessions.revokedAt),
          gt(schema.staffSessions.expiresAt, sql`now()`),
          lt(schema.staffSessions.mfaAttempts, MAX_MFA_ATTEMPTS),
        ),
      )
      .for('update');
    if (!row) throw new ApiError('CHALLENGE_EXPIRED');
    return row;
  }

  async countFailedCode(tx: Tx, id: string): Promise<number> {
    const [row] = await tx
      .update(schema.staffSessions)
      .set({
        mfaAttempts: sql`least(${schema.staffSessions.mfaAttempts} + 1, ${MAX_MFA_ATTEMPTS})`,
      })
      .where(eq(schema.staffSessions.id, id))
      .returning({ attempts: schema.staffSessions.mfaAttempts });
    return row?.attempts ?? MAX_MFA_ATTEMPTS;
  }

  /** Turns a verified challenge into a session; returns the cookie token (never stored). */
  async complete(tx: Tx, id: string): Promise<{ token: string; expiresAt: Date }> {
    const token = randomToken();
    const [row] = await tx
      .update(schema.staffSessions)
      .set({
        tokenHash: sha256Hex(token),
        mfaVerifiedAt: sql`now()`,
        expiresAt: sql`${schema.staffSessions.createdAt} + interval '8 hours'`,
        lastSeenAt: sql`now()`,
      })
      .where(eq(schema.staffSessions.id, id))
      .returning({ expiresAt: schema.staffSessions.expiresAt });
    return { token, expiresAt: row!.expiresAt };
  }

  async resolve(token: string): Promise<StaffSession | null> {
    if (!/^[A-Za-z0-9_-]{40,64}$/.test(token)) return null;
    const [row] = await this.db.db
      .select()
      .from(schema.staffSessions)
      .where(
        and(
          eq(schema.staffSessions.tokenHash, sha256Hex(token)),
          isNull(schema.staffSessions.revokedAt),
        ),
      );
    if (!row || !row.mfaVerifiedAt || row.expiresAt.getTime() <= Date.now()) return null;
    const lastSeen = (row.lastSeenAt ?? row.mfaVerifiedAt).getTime();
    if (Date.now() - lastSeen > STAFF_IDLE_MS) {
      await this.revoke(row.id);
      return null;
    }
    let seen = lastSeen;
    if (Date.now() - lastSeen > 60_000) {
      seen = Date.now();
      await this.db.db
        .update(schema.staffSessions)
        .set({ lastSeenAt: sql`now()` })
        .where(eq(schema.staffSessions.id, row.id));
    }
    return {
      sessionId: row.id,
      staffId: row.staffId,
      expiresAt: row.expiresAt,
      idleExpiresAt: new Date(Math.min(seen + STAFF_IDLE_MS, row.expiresAt.getTime())),
    };
  }

  async revoke(sessionId: string, tx?: Tx): Promise<void> {
    await (tx ?? this.db.db)
      .update(schema.staffSessions)
      .set({ revokedAt: sql`now()` })
      .where(and(eq(schema.staffSessions.id, sessionId), isNull(schema.staffSessions.revokedAt)));
  }

  async revokeAll(staffId: string, tx?: Tx): Promise<number> {
    const rows = await (tx ?? this.db.db)
      .update(schema.staffSessions)
      .set({ revokedAt: sql`now()` })
      .where(and(eq(schema.staffSessions.staffId, staffId), isNull(schema.staffSessions.revokedAt)))
      .returning({ id: schema.staffSessions.id });
    return rows.length;
  }
}
