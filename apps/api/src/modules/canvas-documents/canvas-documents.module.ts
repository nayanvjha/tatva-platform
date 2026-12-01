import { Module } from '@nestjs/common';
import { AiModule } from '../ai/ai.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { BoardBriefController } from './board-brief.controller';
import { BoardBriefService } from './board-brief.service';
import { BoardRoomImageService } from './board-room-image.service';
import { BoardToPlanService } from './board-to-plan.service';
import { PlansModule } from '../plans/plans.module';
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
 * Scenario 2 W2.02: Make a brief (the Tatva AI gateway from `AiModule`).
 */
@Module({
  imports: [NotificationsModule, AiModule, PlansModule],
  controllers: [
    CanvasDocumentsController,
    CanvasCollabController,
    RealtimeController,
    BoardBriefController,
  ],
  providers: [
    BoardBriefService,
    BoardRoomImageService,
    BoardToPlanService,
    CanvasDocumentsService,
    CanvasCollabService,
    CanvasExportsService,
    RealtimeService,
  ],
})
export class CanvasDocumentsModule {}
