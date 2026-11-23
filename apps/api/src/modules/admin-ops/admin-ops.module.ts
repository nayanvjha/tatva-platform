import { Module } from '@nestjs/common';
import { NotificationsModule } from '../notifications/notifications.module';
import { SafetyModule } from '../safety/safety.module';
import { AccountActionsService } from './account-actions.service';
import { AdminOpsController } from './admin-ops.controller';
import { DashboardService } from './dashboard.service';
import { MaintenanceAdminService } from './maintenance-admin.service';
import { ModerationService } from './moderation.service';
import { PeopleService } from './people.service';
import { ReportsAdminService } from './reports-admin.service';
import { SpatialCalibrationAdminService } from './spatial-calibration-admin.service';

/** A16 Admin operations (08 §4.3, §4.5, §4.6, §4.12; P14, Part 7). */
@Module({
  imports: [NotificationsModule, SafetyModule],
  controllers: [AdminOpsController],
  providers: [
    DashboardService,
    PeopleService,
    AccountActionsService,
    ModerationService,
    ReportsAdminService,
    MaintenanceAdminService,
    SpatialCalibrationAdminService,
  ],
  exports: [AccountActionsService],
})
export class AdminOpsModule {}
