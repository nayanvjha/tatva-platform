import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import {
  CreateScorecardRun,
  ScorecardRatingRequest,
  type ScorecardRun,
  type ScorecardRunList,
} from '@tatva/contracts';
import { Access } from '../../common/access/access.decorator';
import { CurrentStaff, type StaffActor } from '../../common/access/current-user.decorator';
import { ActionReason } from '../../common/http/action-reason';
import { ApiError } from '../../common/errors/api-error';
import { ZodPipe } from '../../common/validation/zod.pipe';
import { ScorecardService } from './scorecard.service';

/** Scenario 2 W1.02: the Tatva AI release scorecard. Ops and Super admin, like the eval review. */
const uuid = new ParseUUIDPipe({ exceptionFactory: () => new ApiError('NOT_FOUND') });
const STAFF = { realm: 'admin', auth: 'staff', staffRoles: ['ops', 'super_admin'] } as const;

@Controller('admin/ai/scorecard')
export class ScorecardController {
  constructor(private readonly scorecard: ScorecardService) {}

  @Post()
  @Access(STAFF)
  @HttpCode(201)
  start(
    @CurrentStaff() staff: StaffActor,
    @Body(new ZodPipe(CreateScorecardRun)) body: CreateScorecardRun,
  ): Promise<ScorecardRun> {
    return this.scorecard.start(staff.staffId, body);
  }

  @Get()
  @Access(STAFF)
  list(): Promise<ScorecardRunList> {
    return this.scorecard.list();
  }

  @Get(':id')
  @Access(STAFF)
  get(@Param('id', uuid) id: string): Promise<ScorecardRun> {
    return this.scorecard.get(id);
  }

  @Post(':id/ratings')
  @Access(STAFF)
  @HttpCode(201)
  rate(
    @CurrentStaff() staff: StaffActor,
    @Param('id', uuid) id: string,
    @Body(new ZodPipe(ScorecardRatingRequest)) body: ScorecardRatingRequest,
  ): Promise<{ id: string }> {
    return this.scorecard.rate(id, staff.staffId, body);
  }

  @Post(':id/decide')
  @Access(STAFF)
  @HttpCode(200)
  decide(
    @CurrentStaff() staff: StaffActor,
    @Param('id', uuid) id: string,
    @ActionReason('R') reason: string,
  ): Promise<ScorecardRun> {
    return this.scorecard.decide(id, staff.staffId, reason);
  }
}
