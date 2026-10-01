import { Injectable, Logger, type CanActivate, type ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { ApiError } from '../errors/api-error';
import { ACCESS_KEY, type AccessPolicy } from './access.decorator';
import { isAdminPath } from './route-catalogue';

export interface Actor {
  kind: 'guest';
}

/**
 * Enforces the declared AccessPolicy (08 §1.5, §1.6). Order on every request:
 * maintenance (MaintenanceGuard) → this guard → rate limit.
 *
 * P1 status: sessions do not exist yet. Member sessions (bearer, MVP-D-114) and the staff
 * realm (cookie + TOTP) are built in P3; until then every `session` and `staff` route fails
 * closed with 401 UNAUTHENTICATED. Nothing is ever allowed by default.
 */
@Injectable()
export class AccessGuard implements CanActivate {
  private readonly logger = new Logger(AccessGuard.name);

  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const policy = this.reflector.getAllAndOverride<AccessPolicy | undefined>(ACCESS_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    const req = context.switchToHttp().getRequest<Request & { actor?: Actor }>();
    const route = `${context.getClass().name}.${context.getHandler().name}`;

    if (!policy) {
      this.logger.error({ route }, 'route has no access policy; refusing (fail closed)');
      throw new ApiError('INTERNAL_ERROR');
    }
    const adminPath = isAdminPath(req.path);
    if ((policy.realm === 'admin') !== adminPath) {
      this.logger.error({ route }, 'access policy realm does not match the route prefix');
      throw new ApiError('INTERNAL_ERROR');
    }

    switch (policy.auth) {
      case 'none':
      case 'optional':
        req.actor = { kind: 'guest' };
        return true;
      case 'session':
      case 'staff':
        // PLANNED (P3): resolve the bearer session or the staff cookie here.
        throw new ApiError('UNAUTHENTICATED');
    }
  }
}
