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
  Query,
  Res,
} from '@nestjs/common';
import {
  AcceptPlanQuote,
  LinkPlanQuote,
  PlanEstimateQuery,
  QuoteCompareQuery,
  WithdrawQuoteAcceptance,
  type PlanEstimate,
  type PlanQuoteLink,
  type PlanQuoteList,
  type QuoteAcceptance,
  type QuoteCompare,
} from '@tatva/contracts';
import type { Response } from 'express';
import { Access, WebSession } from '../../common/access/access.decorator';
import { CurrentUser, type UserActor } from '../../common/access/current-user.decorator';
import { ApiError } from '../../common/errors/api-error';
import { RateLimit } from '../../common/rate-limit/rate-limit.decorator';
import { ZodPipe } from '../../common/validation/zod.pipe';
import { PlanEstimatesService } from './plan-estimates.service';
import { PlanQuotesService } from './plan-quotes.service';

const uuid = new ParseUUIDPipe({ exceptionFactory: () => new ApiError('NOT_FOUND') });
const READ = {
  realm: 'app',
  auth: 'session',
  states: ['active', 'suspended'],
  role: 'any',
} as const;
const WRITE = { realm: 'app', auth: 'session', states: ['active'], role: 'any' } as const;
/** Accepting or withdrawing is the homeowner's own action (DS-058 item 10). */
const HOMEOWNER = { realm: 'app', auth: 'session', states: ['active'], role: 'homeowner' } as const;

/** Quote writes share the design write rate (`limits.rate.design_write_per_min`, seed 019). */
const L_QUOTE = {
  id: 'L-PLAN-QUOTE',
  limit: 60,
  windowS: 60,
  key: 'user',
  limitSetting: 'design_write_per_min',
} as const;

/**
 * DS-058 run by BF-131: a saved plan's estimate bands and its vendor quotes. Owner only; another
 * member's plan is 404. The estimate answers 404 until the member display is switched on (after
 * the source's written permission); the quote routes answer 404 while `features.plan_quotes` is
 * off. Nothing here creates a payment, deposit, invoice, ledger entry or contract (DS-058 item 11).
 */
@Controller('plans')
@WebSession()
export class PlanEstimatesController {
  constructor(
    private readonly estimates: PlanEstimatesService,
    private readonly quotes: PlanQuotesService,
  ) {}

  @Get(':id/estimate')
  @Access(READ)
  estimate(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Query(new ZodPipe(PlanEstimateQuery)) query: PlanEstimateQuery,
  ): Promise<PlanEstimate> {
    return this.estimates.estimate(actor, id, query);
  }

  @Get(':id/quotes')
  @Access(READ)
  list(@CurrentUser() actor: UserActor, @Param('id', uuid) id: string): Promise<PlanQuoteList> {
    return this.quotes.list(actor, id);
  }

  @Get(':id/quotes/compare')
  @Access(READ)
  compare(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Query(new ZodPipe(QuoteCompareQuery)) query: QuoteCompareQuery,
  ): Promise<QuoteCompare> {
    return this.quotes.compare(actor, id, query.ids);
  }

  @Post(':id/quotes')
  @Access(WRITE)
  @RateLimit(L_QUOTE)
  async link(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Body(new ZodPipe(LinkPlanQuote)) body: LinkPlanQuote,
    @Headers('idempotency-key') key: string | undefined,
    @Res({ passthrough: true }) res: Response,
  ): Promise<PlanQuoteLink> {
    const result = await this.quotes.link(actor, id, body, key);
    res.status(result.status);
    if (result.replayed) res.setHeader('Idempotent-Replayed', 'true');
    return result.body;
  }

  @Delete(':id/quotes/:linkId')
  @HttpCode(204)
  @Access(WRITE)
  @RateLimit(L_QUOTE)
  async unlink(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Param('linkId', uuid) linkId: string,
  ): Promise<void> {
    await this.quotes.unlink(actor, id, linkId);
  }

  @Post(':id/quotes/:linkId/accept')
  @HttpCode(200)
  @Access(HOMEOWNER)
  @RateLimit(L_QUOTE)
  accept(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Param('linkId', uuid) linkId: string,
    @Body(new ZodPipe(AcceptPlanQuote)) _body: AcceptPlanQuote,
  ): Promise<QuoteAcceptance> {
    return this.quotes.accept(actor, id, linkId);
  }

  @Post(':id/quotes/:linkId/withdraw-acceptance')
  @HttpCode(200)
  @Access(HOMEOWNER)
  @RateLimit(L_QUOTE)
  withdraw(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Param('linkId', uuid) linkId: string,
    @Body(new ZodPipe(WithdrawQuoteAcceptance)) _body: WithdrawQuoteAcceptance,
  ): Promise<QuoteAcceptance> {
    return this.quotes.withdraw(actor, id, linkId);
  }
}
