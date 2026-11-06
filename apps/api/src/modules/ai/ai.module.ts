import { Module } from '@nestjs/common';
import { AiRegistry, FakeAdapter } from '@tatva/ai';
import { MeModule } from '../me/me.module';
import { SafetyModule } from '../safety/safety.module';
import { AdminAiController } from './admin-ai.controller';
import { AiController } from './ai.controller';
import { BoardsModule } from '../boards/boards.module';
import { ConversationsModule } from '../conversations/conversations.module';
import { DesignBriefService } from './capabilities/design-brief';
import { MoodboardService } from './capabilities/moodboard';
import { RoomAnalysisService } from './capabilities/room-analysis';
import { AiContextService } from './context.service';
import { AiGatewayService } from './gateway.service';
import { AI_REGISTRY, AiIntakeService } from './intake';
import { AiRunsService } from './runs.service';

/**
 * MB-8 AI platform (prompt 09): one gateway (consent, flag, kill switch, quota, dedupe, PII strip,
 * run creation), owner reads and actions on runs (A24), staff provenance and settings (C.5), and the
 * board context serialiser. Adapters live in `@tatva/ai`; the worker runs them, and the API runs only
 * the synchronous photo intake check (TB-2, D-TB-21). Capability services (`capabilities/`) create
 * runs through the gateway. Fake only (D-MB8-01).
 */
@Module({
  imports: [MeModule, SafetyModule, BoardsModule, ConversationsModule],
  controllers: [AiController, AdminAiController],
  providers: [
    AiGatewayService,
    AiRunsService,
    AiContextService,
    AiIntakeService,
    RoomAnalysisService,
    DesignBriefService,
    MoodboardService,
    { provide: AI_REGISTRY, useFactory: () => new AiRegistry([new FakeAdapter()]) },
  ],
  // AI_REGISTRY: the design assistant runs its turns inline through the same registry (TB-9, D-TB-70).
  exports: [AiGatewayService, AiContextService, AiRunsService, AI_REGISTRY],
})
export class AiModule {}
