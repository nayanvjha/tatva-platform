import { Global, Module } from '@nestjs/common';
import { APP_GUARD, DiscoveryModule } from '@nestjs/core';
import { AccessGuard } from './access/access.guard';
import { ServerEventsService } from './analytics/server-events.service';
import { RouteCatalogue } from './access/route-catalogue';
import { AuditService } from './audit/audit.service';
import { IdempotencyService } from './idempotency/idempotency.service';
import { RouteTemplateGuard } from './logging/route-template.guard';
import { MaintenanceGuard } from './maintenance/maintenance.guard';
import { RateLimitGuard } from './rate-limit/rate-limit.guard';
import { RateLimitService } from './rate-limit/rate-limit.service';
import { SessionService } from '../modules/auth/session.service';
import { StaffSessionService } from '../modules/staff/staff-session.service';

/**
 * Cross-cutting conventions every module relies on. Global guards run in this order
 * (08 §1.5): route template (logging only) → maintenance → access (session, state, role)
 * → rate limit.
 */
@Global()
@Module({
  imports: [DiscoveryModule],
  providers: [
    RouteCatalogue,
    AuditService,
    IdempotencyService,
    RateLimitService,
    ServerEventsService,
    SessionService,
    StaffSessionService,
    { provide: APP_GUARD, useClass: RouteTemplateGuard },
    { provide: APP_GUARD, useClass: MaintenanceGuard },
    { provide: APP_GUARD, useClass: AccessGuard },
    { provide: APP_GUARD, useClass: RateLimitGuard },
  ],
  exports: [
    RouteCatalogue,
    AuditService,
    IdempotencyService,
    RateLimitService,
    ServerEventsService,
    SessionService,
    StaffSessionService,
  ],
})
export class CommonModule {}
