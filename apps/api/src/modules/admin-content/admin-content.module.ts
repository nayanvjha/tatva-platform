import { Module } from '@nestjs/common';
import { LibraryModule } from '../library/library.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { ProfessionalsModule } from '../professionals/professionals.module';
import { AdminContentController } from './admin-content.controller';
import { ContentOpsService } from './content-ops.service';
import { StudioAdminController } from './studio-admin.controller';
import { StudioAdminService } from './studio-admin.service';
import { StylesAdminService } from './styles-admin.service';

/**
 * MB-6 content operations in the admin realm (prompt 07 section 7: one module, no new
 * infrastructure), and Studio curation (TC2.4, D-TC-14).
 */
@Module({
  imports: [ProfessionalsModule, NotificationsModule, LibraryModule],
  controllers: [AdminContentController, StudioAdminController],
  providers: [StylesAdminService, ContentOpsService, StudioAdminService],
})
export class AdminContentModule {}
