import { Module } from '@nestjs/common';
import { AiModule } from '../ai/ai.module';
import { DesignModule } from '../design/design.module';
import { TaxonomyModule } from '../taxonomy/taxonomy.module';
import { WorkspaceController } from './workspace.controller';
import { PromptAssistService } from './prompt-assist';
import { WorkspaceService } from './workspace.service';
import { WorkspaceStylesService } from './workspace-styles.service';
import { WorkspaceReferencesService } from './workspace-references.service';
import { WorkspaceEditsService } from './workspace-edits.service';
import { WorkspaceTurnsService } from './workspace-turns.service';
import { WorkspaceSceneService } from './workspace-scene.service';

/**
 * ARD 03C: the AI Redesign workspace API (D-ARD-01, D-ARD-02). Reuses the redesign, versions and
 * saved-room services and the gateway from `AiModule`; it calls no provider itself.
 */
@Module({
  imports: [AiModule, TaxonomyModule, DesignModule],
  controllers: [WorkspaceController],
  providers: [
    WorkspaceService,
    PromptAssistService,
    WorkspaceStylesService,
    WorkspaceReferencesService,
    WorkspaceEditsService,
    WorkspaceTurnsService,
    WorkspaceSceneService,
  ],
  exports: [WorkspaceStylesService],
})
export class WorkspaceModule {}
