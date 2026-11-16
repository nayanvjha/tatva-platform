import { Module } from '@nestjs/common';
import { AiModule } from '../ai/ai.module';
import { HomeProjectsModule } from '../home-projects/home-projects.module';
import { CatalogueModule } from '../catalogue/catalogue.module';
import { PlanAiService } from './plan-ai.service';
import { PlanAssistantService } from './plan-assistant.service';
import { PlanBriefService } from './plan-brief.service';
import { PlanExplainService } from './plan-explain.service';
import { PlanExportsService } from './plan-exports.service';
import { PlanInterpretService } from './plan-interpret.service';
import { PlansController } from './plans.controller';
import { PlanVersionsController } from './plan-versions.controller';
import { PlanVersionsService } from './plan-versions.service';
import { PlansService } from './plans.service';
import { DesignPlanLinkController, RoomLinksController } from './room-links.controller';
import { RoomLinksService } from './room-links.service';

/**
 * Plan Studio (PS-1): whole-home plans as versions, checked by `@tatva/design` on the server.
 * DS-042: the Studio AI door (`PlanAiService`) runs through the AI gateway and registry from
 * `AiModule`; every Studio capability is off. DS-044: the brief reader (`PlanBriefService`).
 * DS-063: drawing sheets as a server PDF (`PlanExportsService`, J-39), behind `features.plan_sheets`.
 * DS-045: the plan assistant turn (`PlanAssistantService`). DS-046: "Why?" answers grounded in the
 * plan rule catalogue (`PlanExplainService`). BF-110: the stateless interpret route
 * (`PlanInterpretService`), on the fake adapter with every switch off.
 */
@Module({
  imports: [AiModule, HomeProjectsModule, CatalogueModule],
  // DS-011: versions first, so `GET /plans/compare` is matched before `GET /plans/:id`.
  controllers: [
    PlanVersionsController,
    PlansController,
    RoomLinksController,
    DesignPlanLinkController,
  ],
  providers: [
    PlansService,
    PlanVersionsService,
    PlanAiService,
    PlanBriefService,
    PlanExportsService,
    PlanAssistantService,
    PlanExplainService,
    RoomLinksService,
    PlanInterpretService,
  ],
  exports: [PlanAiService, PlanBriefService, PlanAssistantService],
})
export class PlansModule {}
