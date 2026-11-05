import { Module } from '@nestjs/common';
import { IdeasModule } from '../ideas/ideas.module';
import { LibraryModule } from '../library/library.module';
import { StudioController } from './studio.controller';
import { StudioService } from './studio.service';

/** Design Studio Phase 1 Discovery (28-DESIGN-STUDIO). Reads `studio_designs` over the `ideas` view. */
@Module({
  imports: [IdeasModule, LibraryModule],
  controllers: [StudioController],
  providers: [StudioService],
  // The one Canvas feed maps designs with it (TC-2, D-TC-10).
  exports: [StudioService],
})
export class StudioModule {}
