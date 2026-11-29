import {
  Body,
  Controller,
  Get,
  Header,
  Headers,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import {
  AiCapability,
  type CreditBalance,
  CreditGrantCreate,
  type CreditLedgerPage,
  CreditLedgerQuery,
  type CreditPrice,
  CreditPriceUpdate,
} from '@tatva/contracts';
import { rolesFor } from '@tatva/core';
import { Access, WebSession } from '../../common/access/access.decorator';
import {
  CurrentStaff,
  CurrentUser,
  type StaffActor,
  type UserActor,
} from '../../common/access/current-user.decorator';
import { MEMBER_READ } from '../../common/access/policies';
import { ApiError } from '../../common/errors/api-error';
import { AccessReason, ActionReason } from '../../common/http/action-reason';
import { RateLimit } from '../../common/rate-limit/rate-limit.decorator';
import { ZodPipe } from '../../common/validation/zod.pipe';
import { CreditsService } from './credits.service';

const uuid = new ParseUUIDPipe({ exceptionFactory: () => new ApiError('NOT_FOUND') });
const L_READ = { id: 'credits.read', limit: 120, windowS: 60, key: 'user' } as const;
const L_GRANT = { id: 'admin.credits.grant', limit: 30, windowS: 3600, key: 'user' } as const;
const staff = (method: 'GET' | 'POST' | 'PUT', path: string) =>
  Access({ realm: 'admin', auth: 'staff', staffRoles: rolesFor(method, path) });

/** G-24: a member's own credits (balance with what running runs hold, and the history). */
@Controller('me/credits')
@WebSession()
export class MeCreditsController {
  constructor(private readonly credits: CreditsService) {}

  @Get()
  @Access(MEMBER_READ)
  @RateLimit(L_READ)
  @Header('Cache-Control', 'no-store')
  balance(@CurrentUser() actor: UserActor): Promise<CreditBalance> {
    return this.credits.balance(actor.userId);
  }

  @Get('ledger')
  @Access(MEMBER_READ)
  @RateLimit(L_READ)
  @Header('Cache-Control', 'no-store')
  ledger(
    @CurrentUser() actor: UserActor,
    @Query(new ZodPipe(CreditLedgerQuery)) q: CreditLedgerQuery,
  ): Promise<CreditLedgerPage> {
    return this.credits.ledger(actor.userId, q.cursor, q.limit);
  }
}

/** G-24: staff credits (route matrix rows 105 and 106). Grants and price changes are super admin only. */
@Controller('admin/credits')
export class AdminCreditsController {
  constructor(private readonly credits: CreditsService) {}

  @Get('prices')
  @staff('GET', '/admin/credits/prices')
  @Header('Cache-Control', 'no-store')
  async prices(): Promise<{ data: CreditPrice[] }> {
    return { data: await this.credits.prices() };
  }

  @Put('prices/:capability')
  @staff('PUT', '/admin/credits/prices/{capability}')
  setPrice(
    @CurrentStaff() actor: StaffActor,
    @Param('capability', new ZodPipe(AiCapability)) capability: AiCapability,
    @ActionReason('C1') reason: string,
    @Body(new ZodPipe(CreditPriceUpdate)) body: CreditPriceUpdate,
  ): Promise<CreditPrice> {
    return this.credits.setPrice(actor, capability, body, reason);
  }

  @Get(':id')
  @staff('GET', '/admin/credits/{id}')
  @Header('Cache-Control', 'no-store')
  person(
    @CurrentStaff() actor: StaffActor,
    @Param('id', uuid) id: string,
    @AccessReason() reason: string,
  ) {
    return this.credits.staffView(actor, id, reason);
  }

  @Post(':id/grants')
  @staff('POST', '/admin/credits/{id}/grants')
  @RateLimit(L_GRANT)
  grant(
    @CurrentStaff() actor: StaffActor,
    @Param('id', uuid) id: string,
    @ActionReason('C1') reason: string,
    @Headers('idempotency-key') key: string | undefined,
    @Body(new ZodPipe(CreditGrantCreate)) body: CreditGrantCreate,
  ): Promise<CreditBalance> {
    if (!key || !/^[0-9a-f-]{36}$/i.test(key)) throw new ApiError('IDEMPOTENCY_KEY_REQUIRED');
    return this.credits.grant(actor, id, body, reason, key);
  }
}
