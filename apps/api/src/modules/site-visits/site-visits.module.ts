import { ApprovalsModule } from '../projects/approvals.module';
import { Module } from '@nestjs/common';
import { NotificationsModule } from '../notifications/notifications.module';
import { PlansModule } from '../plans/plans.module';
import {
  ReviewerApprovalController,
  SiteVisitsController,
  SiteVisitsOwnerController,
} from './site-visits.controller';
import { SiteVisitsService } from './site-visits.service';

/**
 * BF-141 running DS-055: site visits and two-party execution approval. `SiteVisitsService` is the
 * only writer of `site_visits`, `site_measurements`, `site_measurement_photos` and
 * `execution_approvals`. Off with `features.plan_site_visit` and `features.plan_execution_approval`
 * until counsel reads the wording.
 */
@Module({
  imports: [PlansModule, NotificationsModule, ApprovalsModule],
  controllers: [SiteVisitsOwnerController, SiteVisitsController, ReviewerApprovalController],
  providers: [SiteVisitsService],
})
export class SiteVisitsModule {}
