import { Module } from '@nestjs/common';
import { HomeownerModule } from '../homeowner/homeowner.module';
import { IdeasController } from './ideas.controller';
import { IdeasSearchService } from './ideas-search.service';
import { IdeasService } from './ideas.service';

/** Ideas feed, detail, search and related (roadmap A2, MB-4 and MB-5). Reads the `ideas` view only. */
@Module({
  imports: [HomeownerModule],
  controllers: [IdeasController],
  providers: [IdeasService, IdeasSearchService],
  // The Studio maps its source photos with `IdeasService.toIdea` (28-DESIGN-STUDIO, DS-02).
  exports: [IdeasService, IdeasSearchService],
})
export class IdeasModule {}
