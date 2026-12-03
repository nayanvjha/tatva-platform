import { Module } from '@nestjs/common';
import { NotificationsModule } from '../notifications/notifications.module';
import { ApprovalsController } from './approvals.controller';
import { ApprovalsService } from './approvals.service';

/**
 * Scenario 2 W0.04: the approvals record. The estimate, plan quote and execution flows import it
 * for `ApprovalsService.record`; the redesign approval routes live in `RedesignApprovalModule`
 * (outside `modules/ai`, so no Tatva AI code can reach the approvals service).
 */
@Module({
  imports: [NotificationsModule],
  controllers: [ApprovalsController],
  providers: [ApprovalsService],
  exports: [ApprovalsService],
})
export class ApprovalsModule {}
