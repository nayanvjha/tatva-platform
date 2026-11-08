import { Module } from '@nestjs/common';
import { NotificationsModule } from '../notifications/notifications.module';
import { ProjectRecordController } from './project-record.controller';
import { ProjectRecordService } from './project-record.service';

/** Project record, Part 1 (Track A PR-1, PR1.2): projects and their versioned estimates (D-PR1-17). */
@Module({
  imports: [NotificationsModule],
  controllers: [ProjectRecordController],
  providers: [ProjectRecordService],
})
export class ProjectRecordModule {}
