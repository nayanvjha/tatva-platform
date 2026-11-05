import { Module } from '@nestjs/common';
import { CommunityController } from './community.controller';
import { CommunityService } from './community.service';

/**
 * Design Studio community: posts, engagement, follows and member profiles (D-TC-32: one community
 * module; the content library is its own module). Phase 1 holds the status route only.
 */
@Module({
  controllers: [CommunityController],
  providers: [CommunityService],
  exports: [CommunityService],
})
export class CommunityModule {}
