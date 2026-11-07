import { Module } from '@nestjs/common';
import { AiModule } from '../ai/ai.module';
import { BoardsModule } from '../boards/boards.module';
import { ConversationsModule } from '../conversations/conversations.module';
import { ProToolsController } from './pro-tools.controller';
import { ProToolsService } from './pro-tools.service';

/** TB-11 professional AI on the fake adapter (roadmap A10, D-TB-97 to D-TB-114). */
@Module({
  imports: [AiModule, BoardsModule, ConversationsModule],
  controllers: [ProToolsController],
  providers: [ProToolsService],
})
export class ProToolsModule {}
