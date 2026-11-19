import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { CreateRateCard, type AdminRateCard, type AdminRateCardList } from '@tatva/contracts';
import { Access } from '../../common/access/access.decorator';
import { CurrentStaff, type StaffActor } from '../../common/access/current-user.decorator';
import { ApiError } from '../../common/errors/api-error';
import { ActionReason } from '../../common/http/action-reason';
import { ZodPipe } from '../../common/validation/zod.pipe';
import { RateCardsService } from './rate-cards.service';

/** Every staff role reads; Operations and Super admins enter, publish and withdraw. */
const ALL = ['ops', 'support', 'super_admin'] as const;
const OPS = ['ops', 'super_admin'] as const;

const uuid = new ParseUUIDPipe({ exceptionFactory: () => new ApiError('NOT_FOUND') });

/**
 * Rate cards in the admin realm (DS-058 item 5, BF-131; SD-12 B, staged). Every write takes
 * `X-Action-Reason` and writes one audit row (`rate_card.create`, `rate_card.publish`,
 * `rate_card.withdraw`). A card is published by a different staff member from the one who entered
 * it (D-DS-329). Writes keep the staff default rate (L-29), as the other `admin/studio` writes.
 */
@Controller('admin/studio/rate-cards')
export class RateCardsAdminController {
  constructor(private readonly cards: RateCardsService) {}

  @Get()
  @Access({ realm: 'admin', auth: 'staff', staffRoles: ALL })
  list(): Promise<AdminRateCardList> {
    return this.cards.adminList();
  }

  @Post()
  @HttpCode(201)
  @Access({ realm: 'admin', auth: 'staff', staffRoles: OPS })
  create(
    @CurrentStaff() staff: StaffActor,
    @ActionReason('R') reason: string,
    @Body(new ZodPipe(CreateRateCard)) body: CreateRateCard,
  ): Promise<AdminRateCard> {
    return this.cards.create(staff, body, reason);
  }

  @Get(':id')
  @Access({ realm: 'admin', auth: 'staff', staffRoles: ALL })
  get(@Param('id', uuid) id: string): Promise<AdminRateCard> {
    return this.cards.adminGet(id);
  }

  @Post(':id/publish')
  @HttpCode(200)
  @Access({ realm: 'admin', auth: 'staff', staffRoles: OPS })
  publish(
    @CurrentStaff() staff: StaffActor,
    @Param('id', uuid) id: string,
    @ActionReason('R') reason: string,
  ): Promise<AdminRateCard> {
    return this.cards.publish(staff, id, reason);
  }

  @Post(':id/withdraw')
  @HttpCode(200)
  @Access({ realm: 'admin', auth: 'staff', staffRoles: OPS })
  withdraw(
    @CurrentStaff() staff: StaffActor,
    @Param('id', uuid) id: string,
    @ActionReason('R') reason: string,
  ): Promise<AdminRateCard> {
    return this.cards.withdraw(staff, id, reason);
  }
}
