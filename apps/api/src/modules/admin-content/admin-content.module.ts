import { Module } from '@nestjs/common';
import { NotificationsModule } from '../notifications/notifications.module';
import { ProfessionalsModule } from '../professionals/professionals.module';
import { AdminContentController } from './admin-content.controller';
import { ContentOpsService } from './content-ops.service';
import { StylesAdminService } from './styles-admin.service';

/** MB-6 content operations in the admin realm (prompt 07 section 7: one module, no new infrastructure). */
@Module({
  imports: [ProfessionalsModule, NotificationsModule],
  controllers: [AdminContentController],
  providers: [StylesAdminService, ContentOpsService],
})
export class AdminContentModule {}
