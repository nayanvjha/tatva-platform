import { Module } from '@nestjs/common';
import { CatalogueModule } from '../catalogue/catalogue.module';
import { ConversationsModule } from '../conversations/conversations.module';
import { LibraryModule } from '../library/library.module';
import { BoardAccess } from './board-access';
import { BoardsController, SharedBoardsController } from './boards.controller';
import { BoardsService } from './boards.service';
import { CanvasService } from './canvas.service';
import { ExportsService } from './exports.service';
import { SharesService } from './shares.service';

/**
 * MB-3 boards (roadmap A3 subset): private boards, items, palette and shares into one
 * conversation. Depends on conversations, never the reverse (prompt 04 section 7).
 */
@Module({
  imports: [ConversationsModule, LibraryModule, CatalogueModule],
  controllers: [BoardsController, SharedBoardsController],
  providers: [BoardAccess, BoardsService, SharesService, CanvasService, ExportsService],
  exports: [BoardsService, SharesService],
})
export class BoardsModule {}
