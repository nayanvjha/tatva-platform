import {
  Body,
  Controller,
  Get,
  Header,
  Param,
  ParseUUIDPipe,
  Put,
  Query,
  Res,
} from '@nestjs/common';
import { PanelsQuery, SavePanels, type PanelsView } from '@tatva/contracts';
import type { Response } from 'express';
import { Access, WebSession } from '../../common/access/access.decorator';
import { CurrentUser, type UserActor } from '../../common/access/current-user.decorator';
import { ApiError } from '../../common/errors/api-error';
import { RateLimit } from '../../common/rate-limit/rate-limit.decorator';
import { ZodPipe } from '../../common/validation/zod.pipe';
import { PlanPanelsService } from './plan-panels.service';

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
 * Scenario 2 W3.05: wall panel designs of a plan. Read and the DXF profile by any reader; replaced
 * by the owner or an editor (403 for a viewer, 404 for a stranger). 404 while `features.plan_panels`
 * is off.
 */
@Controller('plans')
@WebSession()
export class PlanPanelsController {
  constructor(private readonly panels: PlanPanelsService) {}

  @Get(':id/panels')
  @Access(READ)
  get(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Query(new ZodPipe(PanelsQuery)) q: PanelsQuery,
  ): Promise<PanelsView> {
    return this.panels.get(actor, id, q.version);
  }

  @Put(':id/panels')
  @Access(WRITE)
  @RateLimit(L_PLAN)
  save(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Body(new ZodPipe(SavePanels)) body: SavePanels,
  ): Promise<PanelsView> {
    return this.panels.save(actor, id, body);
  }

  /** The DXF profile (layout outline and section, mm, no toolpaths). */
  @Get(':id/panels/:panelId/profile.dxf')
  @Access(READ)
  @Header('Content-Type', 'application/dxf')
  @Header('Cache-Control', 'private, no-store')
  async profile(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Param('panelId') panelId: string,
    @Query(new ZodPipe(PanelsQuery)) q: PanelsQuery,
    @Res({ passthrough: true }) res: Response,
  ): Promise<string> {
    if (!/^[a-z0-9_-]{1,40}$/.test(panelId)) throw new ApiError('NOT_FOUND');
    const text = await this.panels.profile(actor, id, panelId, q.version);
    res.setHeader('Content-Disposition', `attachment; filename="panel-${panelId}.dxf"`);
    return text;
  }
}
