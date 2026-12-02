import { Module } from '@nestjs/common';
import { AiModule } from '../ai/ai.module';
import { BoardsModule } from '../boards/boards.module';
import { DesignModule } from '../design/design.module';
import { PlansModule } from '../plans/plans.module';
import { CatalogueModule } from '../catalogue/catalogue.module';
import { TaxonomyModule } from '../taxonomy/taxonomy.module';
import { ConceptProductsService } from './concept-products';
import { WorkspaceController } from './workspace.controller';
import { PromptAssistService } from './prompt-assist';
import { WorkspaceService } from './workspace.service';
import { WorkspaceStylesService } from './workspace-styles.service';
import { WorkspaceReferencesService } from './workspace-references.service';
import { WorkspaceEditsService } from './workspace-edits.service';
import { WorkspaceTurnsService } from './workspace-turns.service';
import { WorkspaceSceneService } from './workspace-scene.service';
import { WorkspaceMoodboardController } from './workspace-moodboard.controller';
import { WorkspaceMoodboardService } from './workspace-moodboard.service';
import { WorkspaceSpatialController } from './workspace-spatial.controller';
import { WorkspaceSpecController } from './workspace-spec.controller';
import { WorkspaceSpecService } from './workspace-spec.service';
import { EngineeringChecksController } from './engineering-checks.controller';
import { EngineeringChecksService } from './engineering-checks.service';
import { FurnitureSpecController } from './furniture-spec.controller';
import { SpatialPlanController } from './spatial-plan.controller';
import { SpatialPlanService } from './spatial-plan.service';
import { FurnitureSpecService } from './furniture-spec.service';
import { DatasetSignalsController } from './dataset-signals.controller';
import { DatasetSignalsService } from './dataset-signals.service';

/**
 * ARD 03C: the AI Redesign workspace API (D-ARD-01, D-ARD-02). Reuses the redesign, versions and
 * saved-room services and the gateway from `AiModule`; it calls no provider itself.
 */
@Module({
  // AI3-11: PlansModule for `PlanAiService` (the spatial_explain rewording).
  imports: [AiModule, TaxonomyModule, DesignModule, BoardsModule, CatalogueModule, PlansModule],
  controllers: [
    WorkspaceController,
    WorkspaceMoodboardController,
    WorkspaceSpatialController,
    WorkspaceSpecController,
    FurnitureSpecController,
    EngineeringChecksController,
    SpatialPlanController,
    // AI3-12: revision reasons (design and canvas paths) and preference pairs on keep.
    DatasetSignalsController,
  ],
  providers: [
    SpatialPlanService,
    WorkspaceService,
    PromptAssistService,
    WorkspaceStylesService,
    WorkspaceReferencesService,
    WorkspaceEditsService,
    WorkspaceTurnsService,
    WorkspaceSceneService,
    WorkspaceMoodboardService,
    ConceptProductsService,
    WorkspaceSpecService,
    FurnitureSpecService,
    EngineeringChecksService,
    DatasetSignalsService,
  ],
  exports: [WorkspaceStylesService],
})
export class WorkspaceModule {}
