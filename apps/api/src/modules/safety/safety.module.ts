import { Module } from '@nestjs/common';
import { SafetyController } from './safety.controller';
import { BlocksService } from './blocks.service';
import { NotificationsModule } from '../notifications/notifications.module';
import { ReportsService } from './reports.service';

/** A12 Safety (08 §2.13): blocks and reports (P10). */
@Module({
  imports: [NotificationsModule],
  controllers: [SafetyController],
  providers: [BlocksService, ReportsService],
  exports: [BlocksService, ReportsService],
})
export class SafetyModule {}
