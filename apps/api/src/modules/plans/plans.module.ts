import {
  PlanSpecificationController,
  SpecColoursAdminController,
} from './plan-specification.controller';
import { PlanSpecificationService } from './plan-specification.service';
import { PlanCabinetsController } from './plan-cabinets.controller';
import { PlanCabinetsService } from './plan-cabinets.service';
import { PlanGeometryController } from './plan-geometry.controller';
import { PlanGeometryService } from './plan-geometry.service';
import { PlanPartsController } from './plan-parts.controller';
import { PlanPartAiService } from './plan-part-ai.service';
import { PlanPartsService } from './plan-parts.service';
import { PlanPanelsController } from './plan-panels.controller';
import { PlanPanelsService } from './plan-panels.service';
import { PlanSamplesService } from './plan-samples.service';
import { FilesModule } from '../files/files.module';
import { Module } from '@nestjs/common';
import { AiModule } from '../ai/ai.module';
import { AuthModule } from '../auth/auth.module';
import { ConversationsModule } from '../conversations/conversations.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { HomeProjectsModule } from '../home-projects/home-projects.module';
import { CatalogueModule } from '../catalogue/catalogue.module';
import { PlanAiService } from './plan-ai.service';
import { PlanAssistantService } from './plan-assistant.service';
import { PlanBriefService } from './plan-brief.service';
import { PlanCommentsController } from './plan-comments.controller';
import { PlanCommentsService } from './plan-comments.service';
import { PlanSendController } from './plan-send.controller';
import { PlanSendService } from './plan-send.service';
import { PlanInvitesController, PlanSharesController } from './plan-shares.controller';
import { PlanSharesService } from './plan-shares.service';
import { PlanExplainService } from './plan-explain.service';
import { SpatialExplainService } from './spatial-explain.service';
import { PlanExportsService } from './plan-exports.service';
import { PlanGlbService } from './plan-glb.service';
import { PlanInterpretService } from './plan-interpret.service';
import { PlansController } from './plans.controller';
import { PlanVersionsController } from './plan-versions.controller';
import { PlanVersionsService } from './plan-versions.service';
import { PlansService } from './plans.service';
import { DesignPlanLinkController, RoomLinksController } from './room-links.controller';
import { PlanLocksController } from './plan-locks.controller';
import { PlanLocksService } from './plan-locks.service';
import { DrawingIssuesController } from './drawing-issues.controller';
import { DrawingIssuesService } from './drawing-issues.service';
import { RoomLinksService } from './room-links.service';

/**
 * Plan Studio (PS-1): whole-home plans as versions, checked by `@tatva/design` on the server.
 * DS-042: the Studio AI door (`PlanAiService`) runs through the AI gateway and registry from
 * `AiModule`; every Studio capability is off. DS-044: the brief reader (`PlanBriefService`).
 * DS-063: drawing sheets as a server PDF (`PlanExportsService`, J-39), behind `features.plan_sheets`.
 * DS-045: the plan assistant turn (`PlanAssistantService`). DS-046: "Why?" answers grounded in the
 * plan rule catalogue (`PlanExplainService`). BF-110: the stateless interpret route
 * (`PlanInterpretService`), on the fake adapter with every switch off. BF-140 (DS-059 to DS-061):
 * sharing and roles (`PlanSharesService`, one permission check `planAccess`), comments
 * (`PlanCommentsService`) and sending a plan into a conversation (`PlanSendService`).
 */
@Module({
  imports: [
    AiModule,
    HomeProjectsModule,
    CatalogueModule,
    AuthModule,
    ConversationsModule,
    NotificationsModule,
    FilesModule,
  ],
  // DS-011: versions first, so `GET /plans/compare` is matched before `GET /plans/:id`. BF-140: the
  // sharing, send and comment controllers before `PlansController`, so `shared-with-me`,
  // `shared/:token` and `by-conversation/...` are matched before `GET /plans/:id`.
  controllers: [
    PlanVersionsController,
    PlanLocksController,
    DrawingIssuesController,
    PlanSpecificationController,
    PlanCabinetsController,
    PlanPartsController,
    PlanGeometryController,
    PlanPanelsController,
    SpecColoursAdminController,
    PlanSharesController,
    PlanInvitesController,
    PlanSendController,
    PlanCommentsController,
    PlansController,
    RoomLinksController,
    DesignPlanLinkController,
  ],
  providers: [
    PlansService,
    PlanLocksService,
    DrawingIssuesService,
    PlanSpecificationService,
    PlanCabinetsService,
    PlanPartsService,
    PlanGeometryService,
    PlanPartAiService,
    PlanPanelsService,
    PlanSamplesService,
    PlanVersionsService,
    PlanGlbService,
    PlanAiService,
    PlanBriefService,
    PlanExportsService,
    PlanAssistantService,
    PlanExplainService,
    SpatialExplainService,
    RoomLinksService,
    PlanInterpretService,
    PlanSharesService,
    PlanCommentsService,
    PlanSendService,
  ],
  exports: [PlanAiService, PlanBriefService, PlanAssistantService, PlansService],
})
export class PlansModule {}
