import { Module } from '@nestjs/common';
import { AiModule } from '../ai/ai.module';
import { ApprovalsModule } from './approvals.module';
import { RedesignApprovalController } from './redesign-approval.controller';
import { RedesignApprovalService } from './redesign-approval.service';

/** Scenario 2 W0.04: the redesign approval routes, outside `modules/ai`, writing the approvals record. */
@Module({
  imports: [AiModule, ApprovalsModule],
  controllers: [RedesignApprovalController],
  providers: [RedesignApprovalService],
})
export class RedesignApprovalModule {}
