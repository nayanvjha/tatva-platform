import { Module } from '@nestjs/common';
import { DevicesService } from './devices.service';
import { MeNotificationsController } from './me-notifications.controller';
import { NotificationService } from './notification.service';
import { NotificationsController } from './notifications.controller';
import { PreferencesService } from './preferences.service';

@Module({
  controllers: [NotificationsController, MeNotificationsController],
  providers: [NotificationService, DevicesService, PreferencesService],
  exports: [NotificationService, DevicesService],
})
export class NotificationsModule {}
