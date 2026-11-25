import { Module } from '@nestjs/common';
import { BoardsModule } from '../boards/boards.module';
import { ProjectsModule } from '../projects/projects.module';
import { CollectionsAdminController } from './collections-admin.controller';
import { CollectionsAdminService } from './collections-admin.service';
import { CollectionsController } from './collections.controller';
import { CollectionsService } from './collections.service';

/** G-05 public reads and G-06 staff workspace for collections and the browse taxonomy (07_COLLECTIONS.md). */
@Module({
  imports: [BoardsModule, ProjectsModule],
  controllers: [CollectionsController, CollectionsAdminController],
  providers: [CollectionsService, CollectionsAdminService],
})
export class CollectionsModule {}
