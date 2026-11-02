import { Module } from '@nestjs/common';
import { IdeasModule } from '../ideas/ideas.module';
import { StudioController } from './studio.controller';
import { StudioService } from './studio.service';

/** Design Studio Phase 1 Discovery (28-DESIGN-STUDIO). Reads `studio_designs` over the `ideas` view. */
@Module({
  imports: [IdeasModule],
  controllers: [StudioController],
  providers: [StudioService],
})
export class StudioModule {}
