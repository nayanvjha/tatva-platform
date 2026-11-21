import {
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Res,
} from '@nestjs/common';
import {
  ApproveRedesignVersion,
  CreateRedesignShare,
  SendRedesignVersion,
  type Message,
  type ReceivedRedesign,
  type RedesignShareCreated,
  type RedesignSharing,
  type SharedRedesign,
} from '@tatva/contracts';
import type { Response } from 'express';
import { Access, WebSession } from '../../common/access/access.decorator';
import { CurrentUser, type UserActor } from '../../common/access/current-user.decorator';
import { ApiError } from '../../common/errors/api-error';
import { RateLimit } from '../../common/rate-limit/rate-limit.decorator';
import { ZodPipe } from '../../common/validation/zod.pipe';
import { RedesignSharesService } from './redesign-shares.service';

const uuid = new ParseUUIDPipe({ exceptionFactory: () => new ApiError('NOT_FOUND') });

/** The owner's actions: homeowners, as every redesign route (EC-009). */
const HOMEOWNER = { realm: 'app', auth: 'session', states: ['active'], role: 'homeowner' } as const;
const HOMEOWNER_READ = {
  realm: 'app',
  auth: 'session',
  states: ['active', 'suspended'],
  role: 'homeowner',
} as const;
/** The conversation read: either participant (a professional, or the homeowner who sent it). */
const PARTICIPANT_READ = {
  realm: 'app',
  auth: 'session',
  states: ['active', 'suspended'],
  role: 'any',
} as const;
const AI_WRITE = {
  id: 'L-41',
  limit: 20,
  windowS: 60,
  key: 'user',
  limitSetting: 'ai_write_per_min',
} as const;
/** The link read per IP, to slow token guessing (the plan link's setting, D-EC-1802). */
const L_ROOM_SHARE = {
  id: 'L-ROOM-SHARE',
  limit: 30,
  windowS: 60,
  key: 'ip',
  limitSetting: 'plan_share_read_per_ip_min',
} as const;

/**
 * EC-018 (TATVA-DOCS/36 Prompt 018): sharing one room redesign version as an expiring link or into a
 * conversation, and the owner's named approval. Web sessions are accepted (003a gap, D-EC-1801) so
 * the web pages can use these routes with the DS-008 cookie; writes then pass the CSRF check.
 * 404 while `ai_redesign` or `sharing` is off.
 */
@Controller('rooms')
@WebSession()
export class RedesignSharesController {
  constructor(private readonly shares: RedesignSharesService) {}

  @Get('projects/:projectId/sharing')
  @Access(HOMEOWNER_READ)
  sharing(
    @CurrentUser() actor: UserActor,
    @Param('projectId', uuid) projectId: string,
  ): Promise<RedesignSharing> {
    return this.shares.sharing(actor, projectId);
  }

  @Post('versions/:versionId/shares')
  @Access(HOMEOWNER)
  @RateLimit(AI_WRITE)
  @HttpCode(201)
  createLink(
    @CurrentUser() actor: UserActor,
    @Param('versionId', uuid) versionId: string,
    @Body(new ZodPipe(CreateRedesignShare)) body: CreateRedesignShare,
  ): Promise<RedesignShareCreated> {
    return this.shares.createLink(actor, versionId, body);
  }

  @Delete('versions/:versionId/shares/:shareId')
  @Access(HOMEOWNER)
  @RateLimit(AI_WRITE)
  @HttpCode(204)
  async revoke(
    @CurrentUser() actor: UserActor,
    @Param('versionId', uuid) versionId: string,
    @Param('shareId', uuid) shareId: string,
  ): Promise<void> {
    await this.shares.revoke(actor, versionId, shareId);
  }

  @Post('versions/:versionId/approve')
  @Access(HOMEOWNER)
  @RateLimit(AI_WRITE)
  @HttpCode(200)
  approve(
    @CurrentUser() actor: UserActor,
    @Param('versionId', uuid) versionId: string,
    @Body(new ZodPipe(ApproveRedesignVersion)) _body: ApproveRedesignVersion,
  ): Promise<RedesignSharing> {
    return this.shares.approve(actor, versionId);
  }

  @Post('projects/:projectId/approval/withdraw')
  @Access(HOMEOWNER)
  @RateLimit(AI_WRITE)
  @HttpCode(200)
  withdraw(
    @CurrentUser() actor: UserActor,
    @Param('projectId', uuid) projectId: string,
  ): Promise<RedesignSharing> {
    return this.shares.withdraw(actor, projectId);
  }

  @Post('versions/:versionId/send')
  @Access(HOMEOWNER)
  @RateLimit(AI_WRITE)
  async send(
    @CurrentUser() actor: UserActor,
    @Param('versionId', uuid) versionId: string,
    @Body(new ZodPipe(SendRedesignVersion)) body: SendRedesignVersion,
    @Headers('idempotency-key') key: string | undefined,
    @Res({ passthrough: true }) res: Response,
  ): Promise<Message> {
    const result = await this.shares.send(actor, versionId, body, key);
    res.status(result.status);
    if (result.replayed) res.setHeader('Idempotent-Replayed', 'true');
    return result.body;
  }

  /** No sign-in. A malformed token gets the same 404 as every other failure. */
  @Get('shared/:token')
  @Access({ realm: 'app', auth: 'optional' })
  @RateLimit(L_ROOM_SHARE)
  shared(@Param('token') token: string): Promise<SharedRedesign> {
    return this.shares.shared(token);
  }

  @Get('received/:conversationId/:shareId')
  @Access(PARTICIPANT_READ)
  received(
    @CurrentUser() actor: UserActor,
    @Param('conversationId', uuid) conversationId: string,
    @Param('shareId', uuid) shareId: string,
  ): Promise<ReceivedRedesign> {
    return this.shares.received(actor, conversationId, shareId);
  }
}
