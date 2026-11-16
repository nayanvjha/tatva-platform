import { Module } from '@nestjs/common';
import { AiModule } from '../ai/ai.module';
import { PlanAiService } from './plan-ai.service';
import { PlanAssistantService } from './plan-assistant.service';
import { PlanBriefService } from './plan-brief.service';
import { PlanExplainService } from './plan-explain.service';
import { PlanExportsService } from './plan-exports.service';
import { PlansController } from './plans.controller';
import { PlansService } from './plans.service';
import { DesignPlanLinkController, RoomLinksController } from './room-links.controller';
import { RoomLinksService } from './room-links.service';

/**
 * Plan Studio (PS-1): whole-home plans as versions, checked by `@tatva/design` on the server.
 * DS-042: the Studio AI door (`PlanAiService`) runs through the AI gateway and registry from
 * `AiModule`; every Studio capability is off. DS-044: the brief reader (`PlanBriefService`).
 * DS-063: drawing sheets as a server PDF (`PlanExportsService`, J-39), behind `features.plan_sheets`.
 * DS-045: the plan assistant turn (`PlanAssistantService`). DS-046: "Why?" answers grounded in the
 * plan rule catalogue (`PlanExplainService`).
 */
@Module({
  imports: [AiModule],
  controllers: [PlansController, RoomLinksController, DesignPlanLinkController],
  providers: [
    PlansService,
    PlanAiService,
    PlanBriefService,
    PlanExportsService,
    PlanAssistantService,
    PlanExplainService,
    RoomLinksService,
  ],
  exports: [PlanAiService, PlanBriefService, PlanAssistantService],
})
export class PlansModule {}
