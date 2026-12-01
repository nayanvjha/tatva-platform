import { Module } from '@nestjs/common';
import { KnowledgeAdminService } from './knowledge-admin.service';
import {
  AdminKnowledgeController,
  AdminKnowledgeRelationsController,
} from './knowledge.controllers';
import { KnowledgeRelationsAdminService } from './knowledge-relations-admin.service';
import { KnowledgeService } from './knowledge.service';

/**
 * AI3-04 Tatva knowledge engine. `KnowledgeService` is exported for AI workflows (the AI3-05
 * router imports this module); staff manage rows through `/admin/ai/knowledge`, and read and
 * review the IE-M4 design relations through `/admin/ai/knowledge/relations`.
 */
@Module({
  controllers: [AdminKnowledgeRelationsController, AdminKnowledgeController],
  providers: [KnowledgeService, KnowledgeAdminService, KnowledgeRelationsAdminService],
  exports: [KnowledgeService],
})
export class KnowledgeModule {}
