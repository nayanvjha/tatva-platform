import { Injectable } from '@nestjs/common';
import { RATE_DEFAULT_CITY, type PlanEstimate, type PlanEstimateQuery } from '@tatva/contracts';
import { estimatePlan } from '@tatva/design';
import type { UserActor } from '../../common/access/current-user.decorator';
import { ApiError } from '../../common/errors/api-error';
import { PlansService } from '../plans/plans.service';
import { RateCardsService, todayIndia } from './rate-cards.service';

/**
 * DS-058 item 6 run by BF-131: the estimate bands of a saved plan version, worked out on the
 * server from the stored scene (DS-056's BOQ) and one published rate card (`?card=`, or the
 * newest for `?city=`, Gurugram by default, D-DS-330). Owner only, as every plan read. 404 unless
 * the plan studio, the estimate reads and the member display are all on (BF-131 requirement 4:
 * the display waits for the source's written permission, D-DS-071). 422 `PLAN_ESTIMATE_NO_CARD`
 * when no published card exists. Nothing is stored; no AI is involved (D-DS-074).
 */
@Injectable()
export class PlanEstimatesService {
  constructor(
    private readonly plans: PlansService,
    private readonly cards: RateCardsService,
  ) {}

  async estimate(
    actor: UserActor,
    planId: string,
    query: PlanEstimateQuery,
  ): Promise<PlanEstimate> {
    await this.plans.assertOn();
    await this.cards.assertDisplayOn();
    const { boq } = await this.plans.boq(actor, planId, {
      ...(query.version ? { version: query.version } : {}),
    });
    const card = await this.cards.publishedCard(query.city ?? RATE_DEFAULT_CITY, query.card);
    if (!card) throw new ApiError('PLAN_ESTIMATE_NO_CARD');
    return estimatePlan(boq, card, { budget: query.budget ?? null, today: todayIndia() });
  }
}
