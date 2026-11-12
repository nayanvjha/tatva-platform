import { Module } from '@nestjs/common';
import { AiModule } from '../ai/ai.module';
import { PlanAiService } from './plan-ai.service';
import { PlanExportsService } from './plan-exports.service';
import { PlansController } from './plans.controller';
import { PlansService } from './plans.service';

/**
 * Plan Studio (PS-1): whole-home plans as versions, checked by `@tatva/design` on the server.
 * DS-042: the Studio AI door (`PlanAiService`) runs through the AI gateway and registry from
 * `AiModule`; every Studio capability is off.
 * DS-063: drawing sheets as a server PDF (`PlanExportsService`, J-39), behind `features.plan_sheets`.
 */
@Module({
  imports: [AiModule],
  controllers: [PlansController],
  providers: [PlansService, PlanAiService, PlanExportsService],
  exports: [PlanAiService],
})
export class PlansModule {}
