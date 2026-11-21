import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import {
  AskSupplier,
  ReplySupplierEnquiry,
  type SupplierEnquiryList,
  type SupplierEnquiryThread,
} from '@tatva/contracts';
import { Access, WebSession } from '../../common/access/access.decorator';
import { CurrentUser, type UserActor } from '../../common/access/current-user.decorator';
import { ApiError } from '../../common/errors/api-error';
import { RateLimit, type RateLimitPolicy } from '../../common/rate-limit/rate-limit.decorator';
import { ZodPipe } from '../../common/validation/zod.pipe';
import { SupplierEnquiriesService } from './supplier-enquiries.service';

/** Writes need an active, consented account (08 §2.11); homeowners and professionals both ask. */
const MEMBER = { realm: 'app', auth: 'session', states: ['active'], role: 'any' } as const;
const uuid = new ParseUUIDPipe({ exceptionFactory: () => new ApiError('NOT_FOUND') });

/** EC-017 (an estimate to tune): 10 new questions per member per hour; replies 30 a minute. */
const L_ASK: RateLimitPolicy = { id: 'supplier_ask', limit: 10, windowS: 3_600, key: 'user' };
const L_REPLY: RateLimitPolicy = { id: 'supplier_ask_reply', limit: 30, windowS: 60, key: 'user' };
const L_READ: RateLimitPolicy = { id: 'supplier_ask_read', limit: 120, windowS: 60, key: 'user' };

/**
 * EC-017 "Ask the supplier" for members (EC-P-06; D-EC-1707): ask about a listed product with
 * consent, then read and answer the supplier's replies. Web session accepted (the product pages are
 * on the web first); the phone app's screens come with 019. 404 while `supplier_onboarding` is off.
 */
@Controller()
@WebSession()
export class SupplierMemberController {
  constructor(private readonly enquiries: SupplierEnquiriesService) {}

  @Post('catalogue/items/:id/enquiries')
  @HttpCode(201)
  @Access(MEMBER)
  @RateLimit(L_ASK)
  ask(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Body(new ZodPipe(AskSupplier)) body: AskSupplier,
  ): Promise<SupplierEnquiryThread> {
    return this.enquiries.ask(actor, id, body);
  }

  @Get('me/supplier-enquiries')
  @Access(MEMBER)
  @RateLimit(L_READ)
  list(@CurrentUser() actor: UserActor): Promise<SupplierEnquiryList> {
    return this.enquiries.memberList(actor);
  }

  @Get('me/supplier-enquiries/:id')
  @Access(MEMBER)
  @RateLimit(L_READ)
  thread(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
  ): Promise<SupplierEnquiryThread> {
    return this.enquiries.memberThread(actor, id);
  }

  @Post('me/supplier-enquiries/:id/replies')
  @HttpCode(201)
  @Access(MEMBER)
  @RateLimit(L_REPLY)
  reply(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Body(new ZodPipe(ReplySupplierEnquiry)) body: ReplySupplierEnquiry,
  ): Promise<SupplierEnquiryThread> {
    return this.enquiries.memberReply(actor, id, body);
  }
}
