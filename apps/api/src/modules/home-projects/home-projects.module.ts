import { Module } from '@nestjs/common';
import { HomeProjectsController } from './home-projects.controller';
import { HomeProjectsService } from './home-projects.service';

/** BF-081 running DS-009: home projects, the list above plans (`PlansModule` imports it). */
@Module({
  controllers: [HomeProjectsController],
  providers: [HomeProjectsService],
  exports: [HomeProjectsService],
})
export class HomeProjectsModule {}
