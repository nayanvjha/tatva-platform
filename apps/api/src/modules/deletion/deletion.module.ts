import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { MeModule } from '../me/me.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { DeletionController } from './deletion.controller';
import { DeletionService } from './deletion.service';

@Module({
  imports: [AuthModule, MeModule, NotificationsModule],
  controllers: [DeletionController],
  providers: [DeletionService],
})
export class DeletionModule {}
