import { Module } from '@nestjs/common';
import { CanvasDocumentsController } from './canvas-documents.controller';
import { CanvasDocumentsService } from './canvas-documents.service';

/** G-13: Creative Canvas documents (09_CANVAS). Separate from `CanvasModule` (`GET /canvas/feed`). */
@Module({
  controllers: [CanvasDocumentsController],
  providers: [CanvasDocumentsService],
})
export class CanvasDocumentsModule {}
