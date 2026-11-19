import { Controller, Get, Query } from '@nestjs/common';
import { RateCardsQuery, type RateCardList } from '@tatva/contracts';
import { Access, WebSession } from '../../common/access/access.decorator';
import { RateLimit, type RateLimitPolicy } from '../../common/rate-limit/rate-limit.decorator';
import { ZodPipe } from '../../common/validation/zod.pipe';
import { RateCardsService } from './rate-cards.service';

/** DS-058 (proposal, estimate): 60 rate card reads per minute per address. */
const L_RATE_CARDS: RateLimitPolicy = {
  id: 'rate_card_read',
  limit: 60,
  windowS: 60,
  key: 'ip',
  limitSetting: 'rate_card_read_per_ip_min',
};

/**
 * Published rate cards as the Plan Studio reads them (DS-058, BF-131). Sign-in is optional (the
 * Studio works signed out and works the bands out on the device from the card) and the web
 * session is accepted. 404 unless `features.plan_estimates` and `features.plan_estimates_display`
 * are both on; the second stays off until the source's written permission is recorded (D-DS-071).
 */
@Controller('rate-cards')
@WebSession()
export class RateCardsController {
  constructor(private readonly cards: RateCardsService) {}

  @Get()
  @Access({ realm: 'app', auth: 'optional' })
  @RateLimit(L_RATE_CARDS)
  list(@Query(new ZodPipe(RateCardsQuery)) query: RateCardsQuery): Promise<RateCardList> {
    return this.cards.published(query.city);
  }
}
