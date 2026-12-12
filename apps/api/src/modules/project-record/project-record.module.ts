import { ApprovalsModule } from '../projects/approvals.module';
import { Module } from '@nestjs/common';
import { FilesModule } from '../files/files.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { ProjectActivityService } from './project-activity.service';
import { ProjectCloseService } from './project-close.service';
import { ProjectHandoverService } from './project-handover.service';
import { ProjectIssuesService } from './project-issues.service';
import { ProjectMilestonesService } from './project-milestones.service';
import { ProjectRecordAdminController } from './project-record-admin.controller';
import { ProjectHomeLinksAdminService } from './project-home-links-admin.service';
import { ProjectRecordAdminService } from './project-record-admin.service';
import { ProjectRecordController } from './project-record.controller';
import { ProjectRecordService } from './project-record.service';

/** Project record, Part 1 (Track A PR-1, PR1.2): projects and their versioned estimates (D-PR1-17);
 * the staff read-only view ADM-PR-01 joined in PR1.4 (D-PR1-52). */
@Module({
  imports: [NotificationsModule, ApprovalsModule, FilesModule],
  controllers: [ProjectRecordController, ProjectRecordAdminController],
  providers: [
    ProjectRecordService,
    ProjectMilestonesService,
    ProjectIssuesService,
    ProjectHandoverService,
    ProjectCloseService,
    ProjectActivityService,
    ProjectRecordAdminService,
    ProjectHomeLinksAdminService,
  ],
})
export class ProjectRecordModule {}
