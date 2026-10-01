import {
  Body,
  Controller,
  Get,
  Header,
  Headers,
  HttpCode,
  Post,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import {
  ConsentRequest,
  LegalNoticesQuery,
  type ConsentResult,
  type LegalNoticeList,
  type Me,
} from '@tatva/contracts';
import type { Request, Response } from 'express';
import { Access, Public } from '../../common/access/access.decorator';
import { ANY_STATE, CurrentUser, type UserActor } from '../../common/access/current-user.decorator';
import { ZodPipe } from '../../common/validation/zod.pipe';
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
  ) {}

  @Get('me')
  @Access({ realm: 'app', auth: 'session', states: ANY_STATE, role: 'any' })
  getMe(@CurrentUser() actor: UserActor): Promise<Me> {
    return this.me.build(actor.userId);
  }

  @Post('me/consents')
  @HttpCode(201)
  @Access({ realm: 'app', auth: 'session', states: ['pending_consent', 'active'], role: 'any' })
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

  @Get('legal/notices/current')
  @Public()
  @Header('Cache-Control', 'public, max-age=60')
  async currentNotices(
    @Query(new ZodPipe(LegalNoticesQuery)) query: LegalNoticesQuery,
  ): Promise<LegalNoticeList> {
    return { data: await this.notices.current(query.language ?? 'en', query.kind) };
  }
}
