import { AdminContentModule } from './modules/admin-content/admin-content.module';
import { AiModule } from './modules/ai/ai.module';
import { RulebookModule } from './modules/rulebook/rulebook.module';
import { KnowledgeModule } from './modules/knowledge/knowledge.module';
import { WorkspaceModule } from './modules/workspace/workspace.module';
import { Module, type DynamicModule, type Type } from '@nestjs/common';
import { LoggerModule } from 'nestjs-pino';
import { CommonModule } from './common/common.module';
import { loggerParams } from './common/logging/logger';
import { ENV, type Env } from './config/env';
import { InfraModule } from './infra/infra.module';
import { AuthModule } from './modules/auth/auth.module';
import { AdminTaxonomyModule } from './modules/admin-taxonomy/admin-taxonomy.module';
import { AdminFilesModule } from './modules/admin-files/admin-files.module';
import { AdminOpsModule } from './modules/admin-ops/admin-ops.module';
import { FilesModule } from './modules/files/files.module';
import { HomeModule } from './modules/home/home.module';
import { HomeownerModule } from './modules/homeowner/homeowner.module';
import { DeletionModule } from './modules/deletion/deletion.module';
import { BoardsModule } from './modules/boards/boards.module';
import { IdeasModule } from './modules/ideas/ideas.module';
import { StudioModule } from './modules/studio/studio.module';
import { CommunityModule } from './modules/community/community.module';
import { LibraryModule } from './modules/library/library.module';
import { CatalogueModule } from './modules/catalogue/catalogue.module';
import { SupplierModule } from './modules/supplier/supplier.module';
import { CanvasModule } from './modules/canvas/canvas.module';
import { DesignModule } from './modules/design/design.module';
import { ProToolsModule } from './modules/pro-tools/pro-tools.module';
import { ProjectRecordModule } from './modules/project-record/project-record.module';
import { PlansModule } from './modules/plans/plans.module';
import { PlanEstimatesModule } from './modules/plan-estimates/plan-estimates.module';
import { PlanReviewsModule } from './modules/plan-reviews/plan-reviews.module';
import { SiteVisitsModule } from './modules/site-visits/site-visits.module';
import { ConversationsModule } from './modules/conversations/conversations.module';
import { SafetyModule } from './modules/safety/safety.module';
import { DiscoveryModule } from './modules/discovery/discovery.module';
import { LeadsModule } from './modules/leads/leads.module';
import { SeoModule } from './modules/seo/seo.module';
import { CollectionsModule } from './modules/collections/collections.module';
import { ProjectsModule } from './modules/projects/projects.module';
import { ApprovalsModule } from './modules/projects/approvals.module';
import { RedesignApprovalModule } from './modules/projects/redesign-approval.module';
import { CanvasDocumentsModule } from './modules/canvas-documents/canvas-documents.module';
import { CreditsModule } from './modules/credits/credits.module';
import { AdminConsoleModule } from './modules/admin-console/admin-console.module';
import { EventsModule } from './modules/events/events.module';
import { NotificationsModule } from './modules/notifications/notifications.module';
import { ProfessionalsModule } from './modules/professionals/professionals.module';
import { TaxonomyModule } from './modules/taxonomy/taxonomy.module';
import { MeModule } from './modules/me/me.module';
import { PlatformModule } from './modules/platform/platform.module';
import { PortfolioModule } from './modules/portfolio/portfolio.module';
import { SettingsModule } from './modules/settings/settings.module';
import { StaffModule } from './modules/staff/staff.module';
import { VerificationModule } from './modules/verification/verification.module';
import { AdminVerificationModule } from './modules/admin-verification/admin-verification.module';

/** Feature modules of the modular monolith, in dependency order. */
export const FEATURE_MODULES: Type[] = [
  PlatformModule,
  MeModule,
  AuthModule,
  DeletionModule,
  NotificationsModule,
  EventsModule,
  TaxonomyModule,
  ProfessionalsModule,
  PortfolioModule,
  AdminTaxonomyModule,
  HomeownerModule,
  FilesModule,
  AdminFilesModule,
  AdminOpsModule,
  StaffModule,
  VerificationModule,
  AdminVerificationModule,
  DiscoveryModule,
  SeoModule,
  CollectionsModule,
  ProjectsModule,
  ApprovalsModule,
  RedesignApprovalModule,
  CanvasDocumentsModule,
  CreditsModule,
  AdminConsoleModule,
  LeadsModule,
  ConversationsModule,
  SafetyModule,
  BoardsModule,
  IdeasModule,
  StudioModule,
  CanvasModule,
  DesignModule,
  PlansModule,
  PlanReviewsModule,
  SiteVisitsModule,
  AdminContentModule,
  AiModule,
  ProToolsModule,
  HomeModule,
  CommunityModule,
  LibraryModule,
  ProjectRecordModule,
  CatalogueModule,
  SupplierModule,
  PlanEstimatesModule,
  WorkspaceModule,
  RulebookModule,
  KnowledgeModule,
];

@Module({})
export class AppModule {
  /** `extra` lets integration tests mount test-only controllers without shipping them. */
  static register(extra: { controllers?: Type[] } = {}): DynamicModule {
    return {
      module: AppModule,
      imports: [
        InfraModule,
        LoggerModule.forRootAsync({ inject: [ENV], useFactory: (env: Env) => loggerParams(env) }),
        SettingsModule,
        CommonModule,
        ...FEATURE_MODULES,
      ],
      controllers: extra.controllers ?? [],
    };
  }
}
