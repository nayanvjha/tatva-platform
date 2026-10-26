import { Module } from '@nestjs/common';
import { IdeasController } from './ideas.controller';
import { IdeasService } from './ideas.service';

/** MB-4 Ideas feed and detail (roadmap A2 part). Reads the `ideas` view only. */
@Module({
  controllers: [IdeasController],
  providers: [IdeasService],
})
export class IdeasModule {}
