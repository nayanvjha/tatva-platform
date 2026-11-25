import { Module } from '@nestjs/common';
import { NotificationsModule } from '../notifications/notifications.module';
import { CanvasCollabController } from './canvas-collab.controller';
import { CanvasCollabService } from './canvas-collab.service';
import { CanvasDocumentsController } from './canvas-documents.controller';
import { CanvasDocumentsService } from './canvas-documents.service';
import { CanvasExportsService } from './canvas-exports.service';
import { RealtimeController } from './realtime.controller';
import { RealtimeService } from './realtime.service';

/**
 * G-13: Creative Canvas documents (09_CANVAS). Separate from `CanvasModule` (`GET /canvas/feed`).
 * G-15: versions, comments, exports and share links. G-16: realtime tickets and the service's routes.
 */
@Module({
  imports: [NotificationsModule],
  controllers: [CanvasDocumentsController, CanvasCollabController, RealtimeController],
  providers: [CanvasDocumentsService, CanvasCollabService, CanvasExportsService, RealtimeService],
})
export class CanvasDocumentsModule {}
