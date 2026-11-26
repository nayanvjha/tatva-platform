import { Controller, Get, Header, Query } from '@nestjs/common';
import { type AdminAiSpend, type AdminAuditPage, AdminAuditQuery, type AdminQueues } from '@tatva/contracts';
import { rolesFor } from '@tatva/core';
import { Access } from '../../common/access/access.decorator';
import { CurrentStaff, type StaffActor } from '../../common/access/current-user.decorator';
import { ActionReason } from '../../common/http/action-reason';
import { RateLimit } from '../../common/rate-limit/rate-limit.decorator';
import { ZodPipe } from '../../common/validation/zod.pipe';
import { AdminConsoleService } from './admin-console.service';

const staff = (method: 'GET', path: string) => Access({ realm: 'admin', auth: 'staff', staffRoles: rolesFor(method, path) });
const L_QUEUES = { id: 'admin.queues.read', limit: 60, windowS: 60, key: 'user' } as const;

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
}
