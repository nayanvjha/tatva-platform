import {
  Body,
  Controller,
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
  CabinetsQuery,
  CreateCabinetScheduleExport,
  FillCabinetRun,
  SaveCabinets,
  type CabinetsView,
  type FillCabinetResult,
  type PlanExport,
} from '@tatva/contracts';
import type { Response } from 'express';
import { Access, WebSession } from '../../common/access/access.decorator';
import { CurrentUser, type UserActor } from '../../common/access/current-user.decorator';
import { ApiError } from '../../common/errors/api-error';
import { RateLimit } from '../../common/rate-limit/rate-limit.decorator';
import { ZodPipe } from '../../common/validation/zod.pipe';
import { PlanCabinetsService } from './plan-cabinets.service';
import { PlanExportsService } from './plan-exports.service';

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
 * Scenario 2 W3.03: modular cabinets of a plan. Read (runs, schedule, parts, hardware, sheets,
 * findings and the two CSV downloads) by any reader; replaced and scheduled by its owner or an
 * editor (403 for a viewer, 404 for a stranger). 404 while `features.plan_modules` is off.
 */
@Controller('plans')
@WebSession()
export class PlanCabinetsController {
  constructor(
    private readonly cabinets: PlanCabinetsService,
    private readonly exports: PlanExportsService,
  ) {}

  @Get(':id/cabinets')
  @Access(READ)
  get(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Query(new ZodPipe(CabinetsQuery)) q: CabinetsQuery,
  ): Promise<CabinetsView> {
    return this.cabinets.get(actor, id, q.version);
  }

  /** Replaces every run; saved as a new plan version through the plan store. */
  @Put(':id/cabinets')
  @Access(WRITE)
  @RateLimit(L_PLAN)
  save(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Body(new ZodPipe(SaveCabinets)) body: SaveCabinets,
  ): Promise<CabinetsView> {
    return this.cabinets.save(actor, id, body);
  }

  /** Proposes modules and fillers for one run; nothing is saved (any reader may try). */
  @Post(':id/cabinets/fill')
  @HttpCode(200)
  @Access(READ)
  @RateLimit(L_PLAN)
  fill(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Body(new ZodPipe(FillCabinetRun)) body: FillCabinetRun,
  ): Promise<FillCabinetResult> {
    return this.cabinets.fill(actor, id, body);
  }

  /** The cut list in the Tatva generic columns (no machine code). */
  @Get(':id/cabinets/cut-list.csv')
  @Access(READ)
  @Header('Content-Type', 'text/csv; charset=utf-8')
  @Header('Cache-Control', 'private, no-store')
  async cutList(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Query(new ZodPipe(CabinetsQuery)) q: CabinetsQuery,
    @Res({ passthrough: true }) res: Response,
  ): Promise<string> {
    const text = await this.cabinets.cutList(actor, id, q.version, q.family);
    res.setHeader('Content-Disposition', 'attachment; filename="cut-list.csv"');
    return text;
  }

  @Get(':id/cabinets/hardware.csv')
  @Access(READ)
  @Header('Content-Type', 'text/csv; charset=utf-8')
  @Header('Cache-Control', 'private, no-store')
  async hardware(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Query(new ZodPipe(CabinetsQuery)) q: CabinetsQuery,
    @Res({ passthrough: true }) res: Response,
  ): Promise<string> {
    const text = await this.cabinets.hardware(actor, id, q.version, q.family);
    res.setHeader('Content-Disposition', 'attachment; filename="hardware.csv"');
    return text;
  }

  /** The cabinet schedule PDF made on the server; read and remove it with the export routes (it
   * needs `features.plan_sheets` too, as every plan export). */
  @Post(':id/exports/cabinet-schedule')
  @Access(WRITE)
  @RateLimit(L_PLAN)
  async schedule(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Body(new ZodPipe(CreateCabinetScheduleExport)) body: CreateCabinetScheduleExport,
    @Res({ passthrough: true }) res: Response,
  ): Promise<PlanExport> {
    const result = await this.exports.createCabinetSchedule(actor, id, body);
    res.status(result.status);
    return result.body;
  }
}
