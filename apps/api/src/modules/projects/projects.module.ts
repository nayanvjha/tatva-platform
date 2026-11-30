import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { FilesModule } from '../files/files.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { ProjectAssetsService } from './project-assets.service';
import { ProjectJobsService } from './project-jobs.service';
import { ProjectMembersService } from './project-members.service';
import { ProjectsController } from './projects.controller';

/** G-10: the project spine (members, assets, library). `CollectionsModule` imports it for save to project. */
@Module({
  imports: [AuthModule, FilesModule, NotificationsModule],
  controllers: [ProjectsController],
  providers: [ProjectAssetsService, ProjectMembersService, ProjectJobsService],
  exports: [ProjectAssetsService],
})
export class ProjectsModule {}
