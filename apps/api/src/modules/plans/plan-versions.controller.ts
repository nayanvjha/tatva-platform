import {
  Header,
  HttpCode,
  Body,
  Controller,
  Get,
  Param,
  ParseIntPipe,
  ParseUUIDPipe,
  Post,
  Query,
} from '@nestjs/common';
import {
  CreateAlternative,
  CreatePlanCheckpoint,
  PlanCompareQuery,
  PlanPairCompareQuery,
  PlanVersionListQuery,
  ElevationViewQuery,
  SectionViewQuery,
  RcpViewQuery,
  RestorePlanVersion,
  type PlanComparison,
  type PlanDetail,
  type PlanVersionDetailWithLocks,
  type PlanVersionSummary,
  type PlanVersionList,
} from '@tatva/contracts';
import { Access, WebSession } from '../../common/access/access.decorator';
import { CurrentUser, type UserActor } from '../../common/access/current-user.decorator';
import { ApiError } from '../../common/errors/api-error';
import { RateLimit } from '../../common/rate-limit/rate-limit.decorator';
import { ZodPipe } from '../../common/validation/zod.pipe';
import { elevationOf, elevationSvg, rcpOf, rcpSvg, sectionOf, sectionSvg } from '@tatva/design';
import { FeatureFlagsService } from '../settings/feature-flags.service';
import { PlanVersionsService } from './plan-versions.service';

const uuid = new ParseUUIDPipe({ exceptionFactory: () => new ApiError('NOT_FOUND') });
const int = new ParseIntPipe({ exceptionFactory: () => new ApiError('NOT_FOUND') });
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
 * BF-081 running DS-011: version history, restore, alternatives and compare, in its own file so
 * other work in `plans.controller.ts` does not collide. Registered before `PlansController`, so the
 * static `GET /plans/compare` is matched before `GET /plans/:id`. No route edits or deletes a
 * single version.
 */
@Controller('plans')
@WebSession()
export class PlanVersionsController {
  constructor(
    private readonly versions: PlanVersionsService,
    private readonly flags: FeatureFlagsService,
  ) {}

  @Get('compare')
  @Access(READ)
  comparePair(
    @CurrentUser() actor: UserActor,
    @Query(new ZodPipe(PlanPairCompareQuery)) q: PlanPairCompareQuery,
  ): Promise<PlanComparison> {
    return this.versions.comparePair(actor, q.left, q.right);
  }

  /** Scenario 2 W1.08: name the current saved state ("Client approved layout"). */
  @Post(':id/checkpoints')
  @Access(WRITE)
  @RateLimit(L_PLAN)
  @HttpCode(201)
  checkpoint(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Body(new ZodPipe(CreatePlanCheckpoint)) body: CreatePlanCheckpoint,
  ): Promise<PlanVersionSummary> {
    return this.versions.checkpoint(actor, id, body);
  }

  @Get(':id/checkpoints')
  @Access(READ)
  checkpoints(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Query(new ZodPipe(PlanVersionListQuery)) q: PlanVersionListQuery,
  ): Promise<PlanVersionList> {
    return this.versions.checkpoints(actor, id, q);
  }

  @Get(':id/versions')
  @Access(READ)
  list(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Query(new ZodPipe(PlanVersionListQuery)) q: PlanVersionListQuery,
  ): Promise<PlanVersionList> {
    return this.versions.list(actor, id, q);
  }

  @Get(':id/versions/:version')
  @Access(READ)
  get(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Param('version', int) version: number,
  ): Promise<PlanVersionDetailWithLocks> {
    if (version < 1) throw new ApiError('NOT_FOUND');
    return this.versions.get(actor, id, version);
  }

  /**
   * Scenario 2 W2.05: one wall elevation of a saved version, seen from the room, as SVG. Computed from
   * the stored scene on every read (never stored); the same access as the version read.
   */
  @Get(':id/versions/:version/views/elevation')
  @Access(READ)
  @Header('Content-Type', 'image/svg+xml; charset=utf-8')
  @Header('Cache-Control', 'private, no-store')
  async elevation(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Param('version', int) version: number,
    @Query(new ZodPipe(ElevationViewQuery)) q: ElevationViewQuery,
  ): Promise<string> {
    if (version < 1) throw new ApiError('NOT_FOUND');
    const v = await this.versions.get(actor, id, version);
    const d = elevationOf(v.scene, q.room, q.wall);
    if (!d) throw new ApiError('NOT_FOUND');
    return elevationSvg(d);
  }

  /**
   * Scenario 2 W2.06: the section along a saved section line of a saved version, as SVG, computed from
   * the stored model on every read. A line that cuts no wall answers a short SVG that says so.
   */
  @Get(':id/versions/:version/views/section')
  @Access(READ)
  @Header('Content-Type', 'image/svg+xml; charset=utf-8')
  @Header('Cache-Control', 'private, no-store')
  async section(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Param('version', int) version: number,
    @Query(new ZodPipe(SectionViewQuery)) q: SectionViewQuery,
  ): Promise<string> {
    if (version < 1) throw new ApiError('NOT_FOUND');
    const v = await this.versions.get(actor, id, version);
    const d = sectionOf(v.scene, q.line);
    if (!d) throw new ApiError('NOT_FOUND');
    if ('empty' in d)
      return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 4000 600" font-family="Helvetica, Arial, sans-serif"><text class="empty" x="100" y="300" font-size="200" fill="#1E1D1A">${d.message}</text></svg>`;
    return sectionSvg(d);
  }

  /**
   * Scenario 2 W2.07: the reflected ceiling plan of one level of a saved version, as SVG, computed from
   * the stored model on every read. Behind `features.plan_ceilings` (404 when off, AC-05).
   */
  @Get(':id/versions/:version/views/rcp')
  @Access(READ)
  @Header('Content-Type', 'image/svg+xml; charset=utf-8')
  @Header('Cache-Control', 'private, no-store')
  async rcp(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Param('version', int) version: number,
    @Query(new ZodPipe(RcpViewQuery)) q: RcpViewQuery,
  ): Promise<string> {
    await this.flags.assertOn('plan_ceilings');
    if (version < 1) throw new ApiError('NOT_FOUND');
    const v = await this.versions.get(actor, id, version);
    const d = rcpOf(v.scene, q.level);
    if (!d) throw new ApiError('NOT_FOUND');
    return rcpSvg(d);
  }

  @Get(':id/compare')
  @Access(READ)
  compare(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Query(new ZodPipe(PlanCompareQuery)) q: PlanCompareQuery,
  ): Promise<PlanComparison> {
    return this.versions.compare(actor, id, q.a, q.b);
  }

  @Post(':id/versions/:version/restore')
  @Access(WRITE)
  @RateLimit(L_PLAN)
  restore(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Param('version', int) version: number,
    @Body(new ZodPipe(RestorePlanVersion)) body: RestorePlanVersion,
  ): Promise<PlanDetail> {
    if (version < 1) throw new ApiError('NOT_FOUND');
    return this.versions.restore(actor, id, version, body);
  }

  @Post(':id/alternatives')
  @Access(WRITE)
  @RateLimit(L_PLAN)
  alternative(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Body(new ZodPipe(CreateAlternative)) body: CreateAlternative,
  ): Promise<PlanDetail> {
    return this.versions.alternative(actor, id, body);
  }
}
