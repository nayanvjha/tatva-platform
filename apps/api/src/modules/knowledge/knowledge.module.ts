import { Module } from '@nestjs/common';
import { KnowledgeAdminService } from './knowledge-admin.service';
import { AdminKnowledgeController } from './knowledge.controllers';
import { KnowledgeService } from './knowledge.service';

/**
 * AI3-04 Tatva knowledge engine. `KnowledgeService` is exported for AI workflows (the AI3-05
 * router imports this module); staff manage rows through `/admin/ai/knowledge`.
 */
@Module({
  controllers: [AdminKnowledgeController],
  providers: [KnowledgeService, KnowledgeAdminService],
  exports: [KnowledgeService],
})
export class KnowledgeModule {}
