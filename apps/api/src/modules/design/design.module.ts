import { Module } from '@nestjs/common';
import { AiModule } from '../ai/ai.module';
import { IdeasModule } from '../ideas/ideas.module';
import { DesignOrchestratorService } from './design-orchestrator.service';
import { DesignController } from './design.controller';
import { DesignService } from './design.service';

/**
 * AI design slice (26-AI-DESIGN-PLATFORM): room projects, versioned scene graphs, deterministic
 * validation and rule-based adaptation from an idea. Reads Ideas through IdeasService only. The
 * design assistant (TB-9) runs its turns through the AI gateway and registry from `AiModule`.
 */
@Module({
  imports: [IdeasModule, AiModule],
  controllers: [DesignController],
  providers: [DesignService, DesignOrchestratorService],
  // ARD 11: the workspace scene route creates its room designer project through DesignService.
  exports: [DesignService],
})
export class DesignModule {}
