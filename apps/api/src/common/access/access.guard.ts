import {
  Inject,
  Injectable,
  Logger,
  type CanActivate,
  type ExecutionContext,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { type DbHandle, schema } from '@tatva/db';
import { and, eq } from 'drizzle-orm';
import type { Request } from 'express';
import { DB } from '../../infra/infra.module';
import { SessionService } from '../../modules/auth/session.service';
import { StaffSessionService } from '../../modules/staff/staff-session.service';
import { ADMIN_SESSION_COOKIE } from '@tatva/contracts';
import { ENV, type Env } from '../../config/env';
import { ApiError } from '../errors/api-error';
import { ACCESS_KEY, type AccessPolicy, type UserState } from './access.decorator';
import { isAdminPath } from './route-catalogue';

export type Actor =
  | { kind: 'guest' }
  | {
      kind: 'staff';
      staffId: string;
      sessionId: string;
      role: 'ops' | 'support' | 'super_admin';
      expiresAt: Date;
      idleExpiresAt: Date;
    }
  | {
      kind: 'user';
      userId: string;
      sessionId: string;
      status: UserState;
      activeRole: 'homeowner' | 'professional' | null;
    };

export type ActorRequest = Request & { actor?: Actor; userId?: string };

const STATE_ERROR: Record<
  UserState,
  'CONSENT_REQUIRED' | 'ACCOUNT_SUSPENDED' | 'DELETION_PENDING' | 'FORBIDDEN'
> = {
  pending_consent: 'CONSENT_REQUIRED',
  suspended: 'ACCOUNT_SUSPENDED',
  deletion_pending: 'DELETION_PENDING',
  active: 'FORBIDDEN',
};

/**
 * Enforces the declared AccessPolicy (08 §1.5, §1.6) in the order the contract fixes:
 * session → account state → active role. Ownership is a predicate inside each query.
 * The member realm reads only `Authorization: Bearer` (MVP-D-114) and ignores cookies.
 * The staff realm (cookie + TOTP) is built later in P3; until then staff routes fail closed.
 */
@Injectable()
export class AccessGuard implements CanActivate {
  private readonly logger = new Logger(AccessGuard.name);

  constructor(
    private readonly reflector: Reflector,
    private readonly sessions: SessionService,
    private readonly staffSessions: StaffSessionService,
    @Inject(DB) private readonly db: DbHandle,
    @Inject(ENV) private readonly env: Env,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const policy = this.reflector.getAllAndOverride<AccessPolicy | undefined>(ACCESS_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    const req = context.switchToHttp().getRequest<ActorRequest>();
    const route = `${context.getClass().name}.${context.getHandler().name}`;

    if (!policy) {
      this.logger.error({ route }, 'route has no access policy; refusing (fail closed)');
      throw new ApiError('INTERNAL_ERROR');
    }
    if ((policy.realm === 'admin') !== isAdminPath(req.path)) {
      this.logger.error({ route }, 'access policy realm does not match the route prefix');
      throw new ApiError('INTERNAL_ERROR');
    }

    if (policy.realm === 'admin') return this.staffRealm(policy, req);
    if (policy.auth === 'none') {
      req.actor = { kind: 'guest' };
      return true;
    }

    const token = bearerToken(req);
    if (!token) {
      if (policy.auth === 'optional') {
        req.actor = { kind: 'guest' };
        return true;
      }
      throw new ApiError('UNAUTHENTICATED');
    }
    const session = await this.sessions.resolve(token);
    if (!session) {
      // A stale token on an optional route (for example sign-in from a device that was signed
      // out elsewhere) is treated as a guest rather than blocking the request.
      if (policy.auth === 'optional') {
        req.actor = { kind: 'guest' };
        return true;
      }
      throw new ApiError('SESSION_EXPIRED');
    }

    const [user] = await this.db.db
      .select({ status: schema.users.status, activeRole: schema.users.activeRole })
      .from(schema.users)
      .where(eq(schema.users.id, session.userId));
    if (!user || user.status === 'deleted') {
      if (policy.auth === 'optional') {
        req.actor = { kind: 'guest' };
        return true;
      }
      throw new ApiError('SESSION_EXPIRED');
    }

    const actor: Actor = {
      kind: 'user',
      userId: session.userId,
      sessionId: session.sessionId,
      status: user.status,
      activeRole: user.activeRole,
    };
    req.actor = actor;
    req.userId = session.userId;

    if (policy.auth === 'optional') return true;

    if (!policy.states.includes(user.status)) {
      const code = STATE_ERROR[user.status];
      throw new ApiError(code, await this.stateDetails(session.userId, user.status));
    }
    if (policy.role !== 'any' && user.activeRole !== policy.role) {
      throw new ApiError('ROLE_REQUIRED', { required_role: policy.role });
    }
    return true;
  }

  /** DELETION_PENDING carries `execute_after` so the app can show A-20 without another call. */
  private async stateDetails(userId: string, status: UserState): Promise<Record<string, unknown>> {
    if (status !== 'deletion_pending') return {};
    const [row] = await this.db.db
      .select({ executeAfter: schema.dataRequests.executeAfter })
      .from(schema.dataRequests)
      .where(
        and(
          eq(schema.dataRequests.userId, userId),
          eq(schema.dataRequests.kind, 'deletion'),
          eq(schema.dataRequests.status, 'pending'),
        ),
      );
    return { execute_after: row?.executeAfter?.toISOString() ?? null };
  }

  /**
   * Staff realm (08 §4.1): every non-GET request must come from the admin origin (CSRF, §4.1.5);
   * the member bearer token is ignored here; staff routes need the admin cookie, an active account
   * and an allowed role (super admin holds every role).
   */
  private async staffRealm(
    policy: Extract<AccessPolicy, { realm: 'admin' }>,
    req: ActorRequest,
  ): Promise<boolean> {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      const origin = req.get('origin');
      const sameOrigin = !origin && req.get('sec-fetch-site') === 'same-origin';
      if (!sameOrigin && !(origin && this.env.ADMIN_ORIGINS.includes(origin)))
        throw new ApiError('CSRF_REJECTED');
    }
    if (policy.auth === 'none') {
      req.actor = { kind: 'guest' };
      return true;
    }
    const token = cookieValue(req, ADMIN_SESSION_COOKIE);
    if (!token) throw new ApiError('UNAUTHENTICATED');
    const resolved = await this.staffSessions.resolveWithReason(token);
    if (!('session' in resolved))
      throw new ApiError('SESSION_EXPIRED', { reason: resolved.expired });
    const { session } = resolved;
    const [staff] = await this.db.db
      .select({ role: schema.staff.role, status: schema.staff.status })
      .from(schema.staff)
      .where(eq(schema.staff.id, session.staffId));
    if (!staff || staff.status !== 'active')
      throw new ApiError('SESSION_EXPIRED', { reason: 'revoked' });
    req.actor = {
      kind: 'staff',
      staffId: session.staffId,
      sessionId: session.sessionId,
      role: staff.role,
      expiresAt: session.expiresAt,
      idleExpiresAt: session.idleExpiresAt,
    };
    req.userId = `staff:${session.staffId}`;
    if (staff.role !== 'super_admin' && !policy.staffRoles.includes(staff.role))
      throw new ApiError('STAFF_ROLE_REQUIRED');
    return true;
  }
}

/** Reads one cookie value without a parser dependency. */
export function cookieValue(req: Request, name: string): string | null {
  for (const part of (req.get('cookie') ?? '').split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === name) return decodeURIComponent(v.join('='));
  }
  return null;
}

function bearerToken(req: Request): string | null {
  const header = req.get('authorization');
  if (!header) return null;
  const match = /^Bearer\s+(\S+)$/i.exec(header.trim());
  return match?.[1] ?? null;
}
