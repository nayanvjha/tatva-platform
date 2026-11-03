import { Module } from '@nestjs/common';
import { IdeasModule } from '../ideas/ideas.module';
import { StudioModule } from '../studio/studio.module';
import { CanvasController } from './canvas.controller';
import { CanvasService } from './canvas.service';

/** The one Canvas feed (Track C Part 2): Ideas and curated Studio designs in one scroll. */
@Module({
  imports: [IdeasModule, StudioModule],
  controllers: [CanvasController],
  providers: [CanvasService],
})
export class CanvasModule {}
