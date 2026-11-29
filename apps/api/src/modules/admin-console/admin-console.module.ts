import { Module } from '@nestjs/common';
import { AiModule } from '../ai/ai.module';
import { AdminConsoleController } from './admin-console.controller';
import { AdminConsoleService } from './admin-console.service';

/** G-25: console reads (AI spend, queue counts, the audit log). */
@Module({
  imports: [AiModule],
  controllers: [AdminConsoleController],
  providers: [AdminConsoleService],
})
export class AdminConsoleModule {}
