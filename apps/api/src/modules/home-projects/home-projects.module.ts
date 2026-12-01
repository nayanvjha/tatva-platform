import { Module } from '@nestjs/common';
import { HomeProjectsController } from './home-projects.controller';
import { HomeProjectTeamService } from './home-project-team.service';
import { ProjectRequirementsController } from './requirements.controller';
import { RequirementsService } from './requirements.service';
import { HomeProjectsService } from './home-projects.service';

/** BF-081 running DS-009: home projects, the list above plans (`PlansModule` imports it). */
@Module({
  controllers: [HomeProjectsController, ProjectRequirementsController],
  providers: [HomeProjectsService, HomeProjectTeamService, RequirementsService],
  exports: [HomeProjectsService],
})
export class HomeProjectsModule {}
