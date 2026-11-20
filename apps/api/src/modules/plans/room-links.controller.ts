import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
} from '@nestjs/common';
import {
  ApplyRoomChanges,
  PlanId,
  ReviewRoomLink,
  type RoomChangesApplied,
  type CreateRoomLinkResult,
  type PlanLinkForDesign,
  type PlanRoomLink,
  type PlanRoomLinkList,
  type RoomLinkDifferences,
} from '@tatva/contracts';
import { Access } from '../../common/access/access.decorator';
import { CurrentUser, type UserActor } from '../../common/access/current-user.decorator';
import { ApiError } from '../../common/errors/api-error';
import { RateLimit } from '../../common/rate-limit/rate-limit.decorator';
import { ZodPipe } from '../../common/validation/zod.pipe';
import { RoomLinksService } from './room-links.service';

const uuid = new ParseUUIDPipe({ exceptionFactory: () => new ApiError('NOT_FOUND') });
const roomId = new ZodPipe(PlanId);
const READ = {
  realm: 'app',
  auth: 'session',
  states: ['active', 'suspended'],
  role: 'any',
} as const;
const WRITE = { realm: 'app', auth: 'session', states: ['active'], role: 'any' } as const;
/** Plan writes share the design write rate (`limits.rate.design_write_per_min`, seed 019). */
const L_PLAN = {
  id: 'L-PLAN',
  limit: 60,
  windowS: 60,
  key: 'user',
  limitSetting: 'design_write_per_min',
} as const;

/**
 * EC-012 stage 1 = DS-037: a plan room opened in the room designer (ADR 0009). Owner only;
 * `features.plan_studio` for every route and `features.design_studio` where a room is made or read.
 */
@Controller('plans')
export class RoomLinksController {
  constructor(private readonly links: RoomLinksService) {}

  @Post(':id/rooms/:roomId/design-project')
  @Access(WRITE)
  @RateLimit(L_PLAN)
  @HttpCode(201)
  create(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Param('roomId', roomId) room: string,
  ): Promise<CreateRoomLinkResult> {
    return this.links.create(actor, id, room);
  }

  @Get(':id/room-links')
  @Access(READ)
  list(@CurrentUser() actor: UserActor, @Param('id', uuid) id: string): Promise<PlanRoomLinkList> {
    return this.links.list(actor, id);
  }

  @Get(':id/room-links/:linkId/differences')
  @Access(READ)
  differences(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Param('linkId', uuid) linkId: string,
  ): Promise<RoomLinkDifferences> {
    return this.links.differences(actor, id, linkId);
  }

  @Post(':id/room-links/:linkId/reviewed')
  @Access(WRITE)
  @RateLimit(L_PLAN)
  @HttpCode(200)
  review(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Param('linkId', uuid) linkId: string,
    @Body(new ZodPipe(ReviewRoomLink)) body: ReviewRoomLink,
  ): Promise<PlanRoomLink> {
    return this.links.review(actor, id, linkId, body);
  }

  /** EC-012 stage 2: the room designer's changes written to the plan (a preview writes nothing). */
  @Post(':id/room-links/:linkId/apply-room-changes')
  @Access(WRITE)
  @RateLimit(L_PLAN)
  @HttpCode(200)
  applyRoomChanges(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Param('linkId', uuid) linkId: string,
    @Body(new ZodPipe(ApplyRoomChanges)) body: ApplyRoomChanges,
  ): Promise<RoomChangesApplied> {
    return this.links.applyRoomChanges(actor, id, linkId, body);
  }

  @Delete(':id/room-links/:linkId')
  @Access(WRITE)
  @RateLimit(L_PLAN)
  @HttpCode(204)
  unlink(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Param('linkId', uuid) linkId: string,
  ): Promise<void> {
    return this.links.unlink(actor, id, linkId);
  }
}

/** The phone's read, on its own route so the strict project responses do not change. */
@Controller('design/projects')
export class DesignPlanLinkController {
  constructor(private readonly links: RoomLinksService) {}

  @Get(':id/plan-link')
  @Access(READ)
  get(@CurrentUser() actor: UserActor, @Param('id', uuid) id: string): Promise<PlanLinkForDesign> {
    return this.links.forDesign(actor, id);
  }
}
