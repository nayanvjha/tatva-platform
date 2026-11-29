import { ApprovalsModule } from '../projects/approvals.module';
import { Module } from '@nestjs/common';
import { NotificationsModule } from '../notifications/notifications.module';
import { PlansModule } from '../plans/plans.module';
import { PlanEstimatesController } from './plan-estimates.controller';
import { PlanEstimatesService } from './plan-estimates.service';
import { PlanQuotesService } from './plan-quotes.service';
import { RateCardsAdminController } from './rate-cards-admin.controller';
import { RateCardsController } from './rate-cards.controller';
import { RateCardsService } from './rate-cards.service';

/**
 * Rate cards, estimate bands and vendor quotes (DS-058 run by BF-131; SD-12 B, staged). Reads the
 * plans module's BOQ; queries `pro_documents` and `conversations` read-only to link a sent
 * quotation. No other module queries these tables. No AI module is imported (D-DS-074), and no
 * payment, ledger or contract module exists or is imported (DS-058 item 11).
 */
@Module({
  imports: [PlansModule, NotificationsModule, ApprovalsModule],
  controllers: [RateCardsController, RateCardsAdminController, PlanEstimatesController],
  providers: [RateCardsService, PlanEstimatesService, PlanQuotesService],
})
export class PlanEstimatesModule {}
