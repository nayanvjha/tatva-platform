import { Module } from '@nestjs/common';
import { DevicesService } from './devices.service';
import { MeNotificationsController } from './me-notifications.controller';
import { NoticeEmailService } from './notice-email.service';
import { NotificationService } from './notification.service';
import { NotificationsController } from './notifications.controller';
import { PreferencesService } from './preferences.service';

@Module({
  controllers: [NotificationsController, MeNotificationsController],
  providers: [NotificationService, DevicesService, PreferencesService, NoticeEmailService],
  exports: [NotificationService, DevicesService],
})
export class NotificationsModule {}
