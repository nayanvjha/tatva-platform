import { Module } from '@nestjs/common';
import { NotificationsModule } from '../notifications/notifications.module';
import { ProfessionalsModule } from '../professionals/professionals.module';
import { AdminFilesController } from './admin-files.controller';
import { AdminFilesService } from './admin-files.service';

@Module({
  imports: [ProfessionalsModule, NotificationsModule],
  controllers: [AdminFilesController],
  providers: [AdminFilesService],
})
export class AdminFilesModule {}
