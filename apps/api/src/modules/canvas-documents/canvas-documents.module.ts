import { Module } from '@nestjs/common';
import { NotificationsModule } from '../notifications/notifications.module';
import { CanvasCollabController } from './canvas-collab.controller';
import { CanvasCollabService } from './canvas-collab.service';
import { CanvasDocumentsController } from './canvas-documents.controller';
import { CanvasDocumentsService } from './canvas-documents.service';
import { CanvasExportsService } from './canvas-exports.service';

/**
 * G-13: Creative Canvas documents (09_CANVAS). Separate from `CanvasModule` (`GET /canvas/feed`).
 * G-15: versions, comments, exports and share links.
 */
@Module({
  imports: [NotificationsModule],
  controllers: [CanvasDocumentsController, CanvasCollabController],
  providers: [CanvasDocumentsService, CanvasCollabService, CanvasExportsService],
})
export class CanvasDocumentsModule {}
