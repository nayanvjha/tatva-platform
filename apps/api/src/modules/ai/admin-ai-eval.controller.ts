import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import {
  AdminEvalRatingRequest,
  type AdminEvalNextPair,
  type AdminEvalRunList,
  type AdminEvalSummaryResponse,
} from '@tatva/contracts';
import { Access } from '../../common/access/access.decorator';
import { ApiError } from '../../common/errors/api-error';
import { CurrentStaff, type StaffActor } from '../../common/access/current-user.decorator';
import { ZodPipe } from '../../common/validation/zod.pipe';
import { AdminAiEvalService } from './admin-ai-eval.service';

/**
 * ARD 12 staff blind A/B review (prompt 12 E): Ops and Super admin. Pair responses never carry a
 * provider or model; the summary reveals them only after the rater has rated every pair, or to a
 * super admin. Each rating writes an `ai.eval_rating` audit row.
 */
const uuid = new ParseUUIDPipe({ exceptionFactory: () => new ApiError('NOT_FOUND') });

@Controller('admin/ai/eval-runs')
export class AdminAiEvalController {
  constructor(private readonly evals: AdminAiEvalService) {}

  @Get()
  @Access({ realm: 'admin', auth: 'staff', staffRoles: ['ops', 'super_admin'] })
  list(@CurrentStaff() staff: StaffActor): Promise<AdminEvalRunList> {
    return this.evals.list(staff.staffId);
  }

  @Get(':id/pairs/next')
  @Access({ realm: 'admin', auth: 'staff', staffRoles: ['ops', 'super_admin'] })
  next(
    @CurrentStaff() staff: StaffActor,
    @Param('id', uuid) id: string,
  ): Promise<AdminEvalNextPair> {
    return this.evals.next(id, staff.staffId);
  }

  @Post(':id/ratings')
  @Access({ realm: 'admin', auth: 'staff', staffRoles: ['ops', 'super_admin'] })
  @HttpCode(201)
  rate(
    @CurrentStaff() staff: StaffActor,
    @Param('id', uuid) id: string,
    @Body(new ZodPipe(AdminEvalRatingRequest)) body: AdminEvalRatingRequest,
  ): Promise<{ id: string }> {
    return this.evals.rate(id, staff.staffId, body);
  }

  @Get(':id/summary')
  @Access({ realm: 'admin', auth: 'staff', staffRoles: ['ops', 'super_admin'] })
  summary(
    @CurrentStaff() staff: StaffActor,
    @Param('id', uuid) id: string,
  ): Promise<AdminEvalSummaryResponse> {
    return this.evals.summary(id, staff.staffId, staff.role === 'super_admin');
  }
}
