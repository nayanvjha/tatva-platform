import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
  Res,
} from '@nestjs/common';
import {
  SpecColourIn,
  SpecColourQuery,
  SpecificationLineIn,
  SpecOptionsQuery,
  SpecSampleRecordIn,
  type SpecSample,
  type SpecColour,
  type SpecColourList,
  type SpecificationLine,
  type SpecificationList,
  type SpecOptions,
} from '@tatva/contracts';
import type { Response } from 'express';
import { Access, WebSession } from '../../common/access/access.decorator';
import {
  CurrentStaff,
  CurrentUser,
  type StaffActor,
  type UserActor,
} from '../../common/access/current-user.decorator';
import { ApiError } from '../../common/errors/api-error';
import { ActionReason } from '../../common/http/action-reason';
import { RateLimit } from '../../common/rate-limit/rate-limit.decorator';
import { ZodPipe } from '../../common/validation/zod.pipe';
import { PlanSamplesService } from './plan-samples.service';
import { PlanSpecificationService } from './plan-specification.service';

const uuid = new ParseUUIDPipe({ exceptionFactory: () => new ApiError('NOT_FOUND') });
const READ = {
  realm: 'app',
  auth: 'session',
  states: ['active', 'suspended'],
  role: 'any',
} as const;
const WRITE = { realm: 'app', auth: 'session', states: ['active'], role: 'any' } as const;
const L_PLAN = {
  id: 'L-PLAN',
  limit: 60,
  windowS: 60,
  key: 'user',
  limitSetting: 'design_write_per_min',
} as const;

/**
 * Scenario 2 W3.01: exact product specification lines of a plan (`/plans/{id}/specification`).
 * Read by any reader of the plan; written by its owner or an editor (403 for a viewer). 404 while
 * `features.plan_specification` is off.
 */
@Controller('plans')
@WebSession()
export class PlanSpecificationController {
  constructor(
    private readonly spec: PlanSpecificationService,
    private readonly samples: PlanSamplesService,
  ) {}

  @Get(':id/specification')
  @Access(READ)
  list(@CurrentUser() actor: UserActor, @Param('id', uuid) id: string): Promise<SpecificationList> {
    return this.spec.list(actor, id);
  }

  /** What a line may name for one kind of surface (the picker's lists). */
  @Get(':id/specification/options')
  @Access(READ)
  options(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Query(new ZodPipe(SpecOptionsQuery)) q: SpecOptionsQuery,
  ): Promise<SpecOptions> {
    return this.spec.options(actor, id, q.subject_kind);
  }

  /** The schedule as CSV (maker, code, SKU, finish, size, state). */
  @Get(':id/specification.csv')
  @Access(READ)
  @Header('Content-Type', 'text/csv; charset=utf-8')
  @Header('Cache-Control', 'private, no-store')
  async csv(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Res({ passthrough: true }) res: Response,
  ): Promise<string> {
    const text = await this.spec.csv(actor, id);
    res.setHeader('Content-Disposition', 'attachment; filename="specification.csv"');
    return text;
  }

  @Put(':id/specification/lines/:lineId')
  @Access(WRITE)
  @RateLimit(L_PLAN)
  put(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Param('lineId', uuid) lineId: string,
    @Body(new ZodPipe(SpecificationLineIn)) body: SpecificationLineIn,
  ): Promise<SpecificationLine> {
    return this.spec.put(actor, id, lineId, body);
  }

  @Delete(':id/specification/lines/:lineId')
  @Access(WRITE)
  @RateLimit(L_PLAN)
  @HttpCode(204)
  remove(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Param('lineId', uuid) lineId: string,
  ): Promise<void> {
    return this.spec.remove(actor, id, lineId);
  }

  /** W3.02: ask for a physical sample of a line (a writer; answers the open one if one waits). */
  @Post(':id/specification/lines/:lineId/samples')
  @Access(WRITE)
  @RateLimit(L_PLAN)
  @HttpCode(201)
  requestSample(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Param('lineId', uuid) lineId: string,
  ): Promise<SpecSample> {
    return this.samples.request(actor, id, lineId);
  }

  /** W3.02: the sample's photo, note and batch reference, written once (a retry is answered). */
  @Put(':id/specification/lines/:lineId/samples/:sampleId/record')
  @Access(WRITE)
  @RateLimit(L_PLAN)
  recordSample(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Param('lineId', uuid) lineId: string,
    @Param('sampleId', uuid) sampleId: string,
    @Body(new ZodPipe(SpecSampleRecordIn)) body: SpecSampleRecordIn,
  ): Promise<SpecSample> {
    return this.samples.record(actor, id, lineId, sampleId, body);
  }

  /** W3.02: lock a line after its approved sample (`SPEC_SAMPLE_REQUIRED` otherwise). */
  @Post(':id/specification/lines/:lineId/lock')
  @Access(WRITE)
  @RateLimit(L_PLAN)
  @HttpCode(200)
  lock(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Param('lineId', uuid) lineId: string,
  ): Promise<SpecificationLine> {
    return this.spec.lock(actor, id, lineId);
  }
}

const ALL = ['ops', 'support', 'super_admin'] as const;
const OPS = ['ops', 'super_admin'] as const;

/** Scenario 2 W3.01: staff colour codes, each with its source (`SPEC_CODE_UNSOURCED` otherwise). */
@Controller('admin/studio/catalogue')
export class SpecColoursAdminController {
  constructor(private readonly spec: PlanSpecificationService) {}

  @Get('colours')
  @Access({ realm: 'admin', auth: 'staff', staffRoles: ALL })
  colours(@Query(new ZodPipe(SpecColourQuery)) q: SpecColourQuery): Promise<SpecColourList> {
    return this.spec.colours(q);
  }

  @Post('colours')
  @HttpCode(201)
  @Access({ realm: 'admin', auth: 'staff', staffRoles: OPS })
  createColour(
    @CurrentStaff() staff: StaffActor,
    @ActionReason('R') reason: string,
    @Body(new ZodPipe(SpecColourIn)) body: SpecColourIn,
  ): Promise<SpecColour> {
    return this.spec.createColour(staff, body, reason);
  }
}
