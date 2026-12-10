import {
  Controller,
  Get,
  Header,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
} from '@nestjs/common';
import {
  type AdminAiSpend,
  type AdminAuditPage,
  AdminAuditQuery,
  type AdminJobFailure,
  type AdminJobFailureList,
  AdminJobFailureQuery,
  type AdminProviderHealth,
  type AdminQueues,
  type AdminWeeklyKpi,
  AdminWeeklyKpiQuery,
} from '@tatva/contracts';
import { ApiError } from '../../common/errors/api-error';
import { rolesFor } from '@tatva/core';
import { Access } from '../../common/access/access.decorator';
import { CurrentStaff, type StaffActor } from '../../common/access/current-user.decorator';
import { ActionReason } from '../../common/http/action-reason';
import { RateLimit } from '../../common/rate-limit/rate-limit.decorator';
import { ZodPipe } from '../../common/validation/zod.pipe';
import { AdminConsoleService } from './admin-console.service';

const uuid = new ParseUUIDPipe({ exceptionFactory: () => new ApiError('NOT_FOUND') });
const L_ACT = { id: 'admin.job_failures.act', limit: 60, windowS: 3600, key: 'user' } as const;
const staff = (method: 'GET' | 'POST', path: string) =>
  Access({ realm: 'admin', auth: 'staff', staffRoles: rolesFor(method, path) });
const L_QUEUES = { id: 'admin.queues.read', limit: 60, windowS: 60, key: 'user' } as const;
/** G-25 gap: a provider check is a live call with a stored key; a few a minute per staff member. */
const L_HEALTH = { id: 'admin.ai.provider_health', limit: 6, windowS: 60, key: 'user' } as const;
const providerName = (v: string) => {
  if (!/^[a-z0-9_-]{1,40}$/.test(v)) throw new ApiError('NOT_FOUND');
  return v;
};

/** G-25: console reads (route matrix rows 107 to 109). Read-only; no key value in any answer. */
@Controller('admin')
export class AdminConsoleController {
  constructor(private readonly console_: AdminConsoleService) {}

  @Get('ai/spend')
  @staff('GET', '/admin/ai/spend')
  @Header('Cache-Control', 'no-store')
  spend(): Promise<AdminAiSpend> {
    return this.console_.spend();
  }

  /** MVP-T34: the weekly funnel counts behind the console's KPI export (Ops; counts only). */
  @Get('kpi/weekly')
  @staff('GET', '/admin/kpi/weekly')
  @RateLimit(L_QUEUES)
  @Header('Cache-Control', 'no-store')
  weeklyKpi(
    @Query(new ZodPipe(AdminWeeklyKpiQuery)) q: AdminWeeklyKpiQuery,
  ): Promise<AdminWeeklyKpi> {
    return this.console_.weeklyKpi(q.weeks ?? 8);
  }

  @Get('ops/queues')
  @staff('GET', '/admin/ops/queues')
  @RateLimit(L_QUEUES)
  @Header('Cache-Control', 'no-store')
  queues(): Promise<AdminQueues> {
    return this.console_.queues();
  }

  @Get('audit')
  @staff('GET', '/admin/audit')
  @Header('Cache-Control', 'no-store')
  audit(
    @CurrentStaff() actor: StaffActor,
    @ActionReason('R') reason: string,
    @Query(new ZodPipe(AdminAuditQuery)) q: AdminAuditQuery,
  ): Promise<AdminAuditPage> {
    return this.console_.auditLog(actor, q, reason);
  }

  @Get('ops/job-failures')
  @staff('GET', '/admin/ops/job-failures')
  @Header('Cache-Control', 'no-store')
  jobFailures(
    @Query(new ZodPipe(AdminJobFailureQuery)) q: AdminJobFailureQuery,
  ): Promise<AdminJobFailureList> {
    return this.console_.jobFailures(q);
  }

  @Post('ops/job-failures/:id/retry')
  @staff('POST', '/admin/ops/job-failures/{id}/retry')
  @RateLimit(L_ACT)
  @HttpCode(200)
  retry(
    @CurrentStaff() actor: StaffActor,
    @Param('id', uuid) id: string,
    @ActionReason('C1') reason: string,
  ): Promise<AdminJobFailure> {
    return this.console_.handleFailure(actor, id, 'retry', reason);
  }

  @Post('ops/job-failures/:id/discard')
  @staff('POST', '/admin/ops/job-failures/{id}/discard')
  @RateLimit(L_ACT)
  @HttpCode(200)
  discard(
    @CurrentStaff() actor: StaffActor,
    @Param('id', uuid) id: string,
    @ActionReason('C1') reason: string,
  ): Promise<AdminJobFailure> {
    return this.console_.handleFailure(actor, id, 'discard', reason);
  }

  @Post('ai/providers/:name/health')
  @staff('POST', '/admin/ai/providers/{name}/health')
  @RateLimit(L_HEALTH)
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  providerHealth(
    @CurrentStaff() actor: StaffActor,
    @Param('name') name: string,
    @ActionReason('R') reason: string,
  ): Promise<AdminProviderHealth> {
    return this.console_.providerHealth(actor, providerName(name), reason);
  }
}
