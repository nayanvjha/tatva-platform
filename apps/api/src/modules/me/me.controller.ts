import {
  Body,
  Controller,
  Get,
  Header,
  Headers,
  HttpCode,
  Patch,
  Post,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import {
  AddRole,
  ConsentHistoryQuery,
  ConsentRequest,
  type ConsentHistory,
  LegalNoticesQuery,
  SwitchRole,
  UpdateMe,
  type RoleAddResult,
  type ConsentResult,
  type LegalNoticeList,
  type Me,
} from '@tatva/contracts';
import type { Request, Response } from 'express';
import { Access, WebSession, Public } from '../../common/access/access.decorator';
import { ANY_STATE, CurrentUser, type UserActor } from '../../common/access/current-user.decorator';
import { RateLimit } from '../../common/rate-limit/rate-limit.decorator';
import { ZodPipe } from '../../common/validation/zod.pipe';
import { AccountService } from './account.service';
import { ConsentService } from './consent.service';
import { LegalNoticesService } from './legal-notices.service';
import { MeService } from './me.service';

/** A3 Me, consent (08 §2.2). */
@Controller()
export class MeController {
  constructor(
    private readonly me: MeService,
    private readonly consents: ConsentService,
    private readonly notices: LegalNoticesService,
    private readonly account: AccountService,
  ) {}

  @Patch('me')
  @Access({ realm: 'app', auth: 'session', states: ['active'], role: 'any' })
  @RateLimit({ id: 'L-10', limit: 30, windowS: 3600, key: 'user' })
  updateMe(
    @CurrentUser() actor: UserActor,
    @Body(new ZodPipe(UpdateMe)) body: UpdateMe,
  ): Promise<Me> {
    return this.account.update(actor.userId, body);
  }

  @Patch('me/roles')
  @Access({ realm: 'app', auth: 'session', states: ['active'], role: 'any' })
  addRole(
    @CurrentUser() actor: UserActor,
    @Body(new ZodPipe(AddRole)) body: AddRole,
  ): Promise<RoleAddResult> {
    return this.account.addRole(actor.userId, actor.sessionId, body.add);
  }

  @Patch('me/active-role')
  @Access({ realm: 'app', auth: 'session', states: ['active'], role: 'any' })
  switchRole(
    @CurrentUser() actor: UserActor,
    @Body(new ZodPipe(SwitchRole)) body: SwitchRole,
  ): Promise<Me> {
    return this.account.switchRole(actor.userId, body.role);
  }

  @Get('me')
  @Access({ realm: 'app', auth: 'session', states: ANY_STATE, role: 'any' })
  @WebSession()
  getMe(@CurrentUser() actor: UserActor): Promise<Me> {
    return this.me.build(actor.userId);
  }

  @Post('me/consents')
  @HttpCode(201)
  @Access({ realm: 'app', auth: 'session', states: ['pending_consent', 'active'], role: 'any' })
  @WebSession()
  async recordConsent(
    @CurrentUser() actor: UserActor,
    @Body(new ZodPipe(ConsentRequest)) body: ConsentRequest,
    @Headers('idempotency-key') idempotencyKey: string | undefined,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<ConsentResult | undefined> {
    const result = await this.consents.record(
      { userId: actor.userId, status: actor.status, ip: req.ip, userAgent: req.get('user-agent') },
      body,
      idempotencyKey,
    );
    res.status(result.status);
    if (result.replayed) res.setHeader('Idempotent-Replayed', 'true');
    return result.body ?? undefined;
  }

  @Get('me/consents')
  @Access({
    realm: 'app',
    auth: 'session',
    states: ['active', 'suspended', 'deletion_pending'],
    role: 'any',
  })
  @WebSession()
  consentHistory(
    @CurrentUser() actor: UserActor,
    @Query(new ZodPipe(ConsentHistoryQuery)) query: ConsentHistoryQuery,
  ): Promise<ConsentHistory> {
    return this.consents.history(actor.userId, query);
  }

  @Get('legal/notices/current')
  @Public()
  @Header('Cache-Control', 'public, max-age=60')
  async currentNotices(
    @Query(new ZodPipe(LegalNoticesQuery)) query: LegalNoticesQuery,
  ): Promise<LegalNoticeList> {
    return { data: await this.notices.current(query.language ?? 'en', query.kind) };
  }
}
