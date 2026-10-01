import { Injectable, type CanActivate, type ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { SettingsService } from '../../modules/settings/settings.service';
import { SETTING } from '../../modules/settings/keys';
import { isAdminPath } from '../access/route-catalogue';
import { MAINTENANCE_EXEMPT_KEY } from '../access/access.decorator';
import { ApiError } from '../errors/api-error';

const DEFAULT_RETRY_AFTER_S = 300;

/**
 * Honest maintenance (08 §1.15, A-23): while `settings.maintenance.enabled` is true every
 * member-realm route answers 503 MAINTENANCE with Retry-After and `details.ends_at`.
 * The staff realm and exempt routes (GET /app/status, health probes) keep working.
 * Unlike Rapidry's switch, nothing here imitates an outage or a fake error.
 */
@Injectable()
export class MaintenanceGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly settings: SettingsService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<Request>();
    if (isAdminPath(req.path)) return true;
    const exempt = this.reflector.getAllAndOverride<boolean>(MAINTENANCE_EXEMPT_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (exempt) return true;

    const maintenance = await this.settings.get(
      SETTING.maintenance.key,
      SETTING.maintenance.schema,
    );
    if (!maintenance.enabled) return true;

    const retryAfterS = maintenance.ends_at
      ? Math.max(1, Math.ceil((Date.parse(maintenance.ends_at) - Date.now()) / 1000))
      : DEFAULT_RETRY_AFTER_S;
    throw new ApiError('MAINTENANCE', { ends_at: maintenance.ends_at }, undefined, {
      'Retry-After': String(retryAfterS),
    });
  }
}
