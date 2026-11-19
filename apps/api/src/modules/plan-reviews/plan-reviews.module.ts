import { Module } from '@nestjs/common';
import { NotificationsModule } from '../notifications/notifications.module';
import { PlansModule } from '../plans/plans.module';
import { PlanReviewsController, PlanReviewsOwnerController } from './plan-reviews.controller';
import { PlanReviewsService } from './plan-reviews.service';

/**
 * BF-141 running DS-054: professional review of one plan version. `PlanReviewsService` is the only
 * writer of `plan_reviews` and `plan_review_comments` (grep test in `apps/api/test`). Off with
 * `features.plan_review` until counsel reads the wording.
 */
@Module({
  imports: [PlansModule, NotificationsModule],
  controllers: [PlanReviewsOwnerController, PlanReviewsController],
  providers: [PlanReviewsService],
  exports: [PlanReviewsService],
})
export class PlanReviewsModule {}
