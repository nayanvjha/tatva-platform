import { Module } from '@nestjs/common';
import { IdeasController } from './ideas.controller';
import { IdeasSearchService } from './ideas-search.service';
import { IdeasService } from './ideas.service';

/** Ideas feed, detail, search and related (roadmap A2, MB-4 and MB-5). Reads the `ideas` view only. */
@Module({
  controllers: [IdeasController],
  providers: [IdeasService, IdeasSearchService],
})
export class IdeasModule {}
