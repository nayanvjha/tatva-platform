import { Global, Module } from '@nestjs/common';
import { LiveRulesService } from './live-rules.service';
import { AdminAiRulesController, DesignRulesController } from './rulebook.controllers';
import { RulebookService } from './rulebook.service';

/**
 * AI3-03 Tatva AI rulebook. Global so every design entry point (design, plans, workspace) reads
 * the same live rule set from `LiveRulesService` without importing this module.
 */
@Global()
@Module({
  controllers: [DesignRulesController, AdminAiRulesController],
  providers: [LiveRulesService, RulebookService],
  exports: [LiveRulesService, RulebookService],
})
export class RulebookModule {}
