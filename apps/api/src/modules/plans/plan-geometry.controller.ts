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
  Query,
  Res,
} from '@nestjs/common';
import {
  GeometryJobRequest,
  GeometryJobsQuery,
  PartPreviewQuery,
  PlanId,
  type GeometryJob,
  type GeometryJobList,
} from '@tatva/contracts';
import type { Response } from 'express';
import { Access, WebSession } from '../../common/access/access.decorator';
import { CurrentUser, type UserActor } from '../../common/access/current-user.decorator';
import { ApiError } from '../../common/errors/api-error';
import { RateLimit } from '../../common/rate-limit/rate-limit.decorator';
import { ZodPipe } from '../../common/validation/zod.pipe';
import { PlanGeometryService } from './plan-geometry.service';

const uuid = new ParseUUIDPipe({ exceptionFactory: () => new ApiError('NOT_FOUND') });
const objectId = {
  transform(v: string): string {
    if (!PlanId.safeParse(v).success) throw new ApiError('NOT_FOUND');
    return v;
  },
};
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
 * AHS-P02.4: geometry previews of furniture pieces with a part spec. Start a build (202, or 200
 * when a built preview already answers), poll it, list a plan's builds, ask to cancel, and open the
 * newest preview as a 5-minute signed link. 404 while `features.part_model` is off.
 */
@Controller('plans')
@WebSession()
export class PlanGeometryController {
  constructor(private readonly geometry: PlanGeometryService) {}

  @Post(':id/geometry-jobs')
  @Access(WRITE)
  @RateLimit(L_PLAN)
  @Header('Cache-Control', 'no-store')
  async enqueue(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Body(new ZodPipe(GeometryJobRequest)) body: GeometryJobRequest,
    @Res({ passthrough: true }) res: Response,
  ): Promise<GeometryJob> {
    const out = await this.geometry.enqueue(actor, id, body);
    res.status(out.status);
    return out.body;
  }

  @Get(':id/geometry-jobs')
  @Access(READ)
  @Header('Cache-Control', 'no-store')
  list(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Query(new ZodPipe(GeometryJobsQuery)) q: GeometryJobsQuery,
  ): Promise<GeometryJobList> {
    return this.geometry.list(actor, id, q.cursor);
  }

  @Get(':id/geometry-jobs/:jid')
  @Access(READ)
  @Header('Cache-Control', 'no-store')
  get(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Param('jid', uuid) jid: string,
  ): Promise<GeometryJob> {
    return this.geometry.get(actor, id, jid);
  }

  /** Sets the cancel request; the worker stops the child. 409 once the job has ended. */
  @Delete(':id/geometry-jobs/:jid')
  @HttpCode(202)
  @Access(WRITE)
  @RateLimit(L_PLAN)
  @Header('Cache-Control', 'no-store')
  cancel(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Param('jid', uuid) jid: string,
  ): Promise<GeometryJob> {
    return this.geometry.cancel(actor, id, jid);
  }

  @Get(':id/parts/:objectId/preview.glb')
  @Access(READ)
  async preview(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Param('objectId', objectId) object: string,
    @Query(new ZodPipe(PartPreviewQuery)) q: PartPreviewQuery,
    @Res() res: Response,
  ): Promise<void> {
    const url = await this.geometry.previewLink(actor, id, object, q.version, q.proposal_id);
    res.setHeader('Cache-Control', 'private, no-store');
    res.redirect(302, url);
  }
}
