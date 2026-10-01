import {
  Inject,
  Injectable,
  Logger,
  type CanActivate,
  type ExecutionContext,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { type DbHandle, schema } from '@tatva/db';
import { eq } from 'drizzle-orm';
import type { Request } from 'express';
import { DB } from '../../infra/infra.module';
import { SessionService } from '../../modules/auth/session.service';
import { ApiError } from '../errors/api-error';
import { ACCESS_KEY, type AccessPolicy, type UserState } from './access.decorator';
import { isAdminPath } from './route-catalogue';

export type Actor =
  | { kind: 'guest' }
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
    @Inject(DB) private readonly db: DbHandle,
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

    if (policy.auth === 'staff') throw new ApiError('UNAUTHENTICATED'); // staff realm: later in P3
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
    if (!session) throw new ApiError('SESSION_EXPIRED');

    const [user] = await this.db.db
      .select({ status: schema.users.status, activeRole: schema.users.activeRole })
      .from(schema.users)
      .where(eq(schema.users.id, session.userId));
    if (!user || user.status === 'deleted') throw new ApiError('SESSION_EXPIRED');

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
      throw new ApiError(code);
    }
    if (policy.role !== 'any' && user.activeRole !== policy.role) {
      throw new ApiError('ROLE_REQUIRED', { required_role: policy.role });
    }
    return true;
  }
}

function bearerToken(req: Request): string | null {
  const header = req.get('authorization');
  if (!header) return null;
  const match = /^Bearer\s+(\S+)$/i.exec(header.trim());
  return match?.[1] ?? null;
}
