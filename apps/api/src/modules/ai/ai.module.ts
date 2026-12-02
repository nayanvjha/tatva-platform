import { Module } from '@nestjs/common';
import { createAiRegistry } from '@tatva/ai';
import { ENV, type Env } from '../../config/env';
import { MeModule } from '../me/me.module';
import { SafetyModule } from '../safety/safety.module';
import { AdminAiController } from './admin-ai.controller';
import { AdminAiEvalController } from './admin-ai-eval.controller';
import { AdminAiEvalService } from './admin-ai-eval.service';
import { ScorecardController } from './scorecard.controller';
import { ScorecardService } from './scorecard.service';
import { AdminAiReadService } from './admin-ai-read.service';
import { AiMetricsService } from './metrics.service';
import { AiController } from './ai.controller';
import { BoardsModule } from '../boards/boards.module';
import { CatalogueModule } from '../catalogue/catalogue.module';
import { ConversationsModule } from '../conversations/conversations.module';
import { DesignBriefService } from './capabilities/design-brief';
import { MoodboardService } from './capabilities/moodboard';
import { RoomAnalysisService } from './capabilities/room-analysis';
import { AiContextService } from './context.service';
import { AiGatewayService } from './gateway.service';
import { WorkflowContextService } from './workflow-context.service';
import { AI_REGISTRY, AiIntakeService } from './intake';
import { AiRunsService } from './runs.service';
import { RedesignExportsService } from './redesign-exports.service';
import { RedesignProductsService } from './redesign-products.service';
import { RedesignSharesController } from './redesign-shares.controller';
import { RedesignSharesService } from './redesign-shares.service';
import { RedesignVersionsController } from './redesign-versions.controller';
import { RedesignVersionsService } from './redesign-versions.service';
import { RoomRedesignController } from './redesign.controller';
import { RoomRedesignService } from './redesign.service';
import { RoomsController } from './rooms.controller';
import { ImageEngineController } from './image-engine.controller';
import { ImageEngineService } from './image-engine.service';
import { RoomPhotosService } from './rooms.service';

/**
 * MB-8 AI platform (prompt 09): one gateway (consent, flag, kill switch, quota, dedupe, PII strip,
 * run creation), owner reads and actions on runs (A24), staff provenance and settings (C.5), and the
 * board context serialiser. Adapters live in `@tatva/ai`; the worker runs them, and the API runs only
 * the synchronous photo intake check (TB-2, D-TB-21). Capability services (`capabilities/`) create
 * runs through the gateway. Fake only (D-MB8-01), and only in local and test (D-EC-02).
 */
@Module({
  imports: [MeModule, SafetyModule, BoardsModule, ConversationsModule, CatalogueModule],
  controllers: [
    AiController,
    AdminAiController,
    AdminAiEvalController,
    ScorecardController,
    RoomsController,
    RoomRedesignController,
    RedesignVersionsController,
    RedesignSharesController,
    ImageEngineController,
  ],
  providers: [
    AiGatewayService,
    AdminAiEvalService,
    ScorecardService,
    AdminAiReadService,
    AiMetricsService,
    AiRunsService,
    AiContextService,
    AiIntakeService,
    RoomAnalysisService,
    RoomPhotosService,
    RoomRedesignService,
    RedesignProductsService,
    RedesignVersionsService,
    RedesignExportsService,
    RedesignSharesService,
    DesignBriefService,
    MoodboardService,
    ImageEngineService,
    // AI3-05: rules and knowledge for the inline Claude steps (design_turn, design_spec).
    WorkflowContextService,
    // D-EC-02 (EC-003): the fake adapter is registered in local and test only; on staging and
    // production a route naming it answers "not set up", never a made-up result.
    {
      provide: AI_REGISTRY,
      useFactory: (env: Env) => createAiRegistry(env.APP_ENV, env),
      inject: [ENV],
    },
  ],
  // AI_REGISTRY: the design assistant runs its turns inline through the same registry (TB-9, D-TB-70).
  // ARD 03C: the workspace module reuses the redesign, versions and saved-room services.
  exports: [
    // W0.04: the redesign approval routes (modules/projects) read the owner's view through it.
    RedesignSharesService,
    AiGatewayService,
    AiContextService,
    AiRunsService,
    AI_REGISTRY,
    RoomRedesignService,
    RedesignVersionsService,
    RoomPhotosService,
    // ARD 05: the workspace reading starts a reading from a lone photo through this service.
    RoomAnalysisService,
    WorkflowContextService,
    // AI3-11: the spatial plan route starts its optional concept through the image engine.
    ImageEngineService,
  ],
})
export class AiModule {}
