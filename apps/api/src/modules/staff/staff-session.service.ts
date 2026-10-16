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

/** Why a staff session ended (`SESSION_EXPIRED` details.reason). */
export type StaffExpiry = 'idle' | 'absolute' | 'revoked';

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
    const result = await this.resolveWithReason(token);
    return 'session' in result ? result.session : null;
  }

  /**
   * As `resolve`, but says why there is no session, so the console can tell the person (ADM-01
   * notices): `idle` after 30 minutes without a request, `absolute` after 8 hours, `revoked` when
   * the session was ended elsewhere (sign-out, account disabled, two-step verification reset).
   * An unknown or malformed token is `revoked` too: nothing about it is disclosed.
   */
  async resolveWithReason(
    token: string,
  ): Promise<{ session: StaffSession } | { expired: StaffExpiry }> {
    if (!/^[A-Za-z0-9_-]{40,64}$/.test(token)) return { expired: 'revoked' };
    const [row] = await this.db.db
      .select()
      .from(schema.staffSessions)
      .where(eq(schema.staffSessions.tokenHash, sha256Hex(token)));
    if (!row || !row.mfaVerifiedAt) return { expired: 'revoked' };
    const lastSeen = (row.lastSeenAt ?? row.mfaVerifiedAt).getTime();
    if (row.revokedAt) {
      // An idle session is revoked on the request that finds it idle; later requests still say idle.
      const idleAtRevoke = row.revokedAt.getTime() - lastSeen > STAFF_IDLE_MS;
      return { expired: idleAtRevoke ? 'idle' : 'revoked' };
    }
    if (row.expiresAt.getTime() <= Date.now()) return { expired: 'absolute' };
    if (Date.now() - lastSeen > STAFF_IDLE_MS) {
      await this.revoke(row.id);
      return { expired: 'idle' };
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
      session: {
        sessionId: row.id,
        staffId: row.staffId,
        expiresAt: row.expiresAt,
        idleExpiresAt: new Date(Math.min(seen + STAFF_IDLE_MS, row.expiresAt.getTime())),
      },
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
