import { Module } from '@nestjs/common';
import { AdminConsoleController } from './admin-console.controller';
import { AdminConsoleService } from './admin-console.service';

/** G-25: console reads (AI spend, queue counts, the audit log). */
@Module({ controllers: [AdminConsoleController], providers: [AdminConsoleService] })
export class AdminConsoleModule {}
