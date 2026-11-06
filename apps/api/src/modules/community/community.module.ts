import { Module } from '@nestjs/common';
import { CommunityController } from './community.controller';
import { IdeasModule } from '../ideas/ideas.module';
import { StudioModule } from '../studio/studio.module';
import { CommunityService } from './community.service';
import { IdeaHideController, StudioHideController } from './hide.controller';
import { HideService } from './hide.service';

/**
 * Design Studio community: posts, engagement, follows and member profiles (D-TC-32: one community
 * module; the content library is its own module). Phase 1 holds the status route; TC-6a adds
 * "Not for me" (hide and undo) on designs and ideas (D-TC-93).
 */
@Module({
  imports: [IdeasModule, StudioModule],
  controllers: [CommunityController, StudioHideController, IdeaHideController],
  providers: [CommunityService, HideService],
  exports: [CommunityService],
})
export class CommunityModule {}
