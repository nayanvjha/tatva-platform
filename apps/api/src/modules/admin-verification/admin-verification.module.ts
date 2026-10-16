import { Module } from '@nestjs/common';
import { NotificationsModule } from '../notifications/notifications.module';
import { ProfessionalsModule } from '../professionals/professionals.module';
import { VerificationModule } from '../verification/verification.module';
import { AdminVerificationController } from './admin-verification.controller';
import { AdminVerificationService } from './admin-verification.service';
import { AdminVerificationViews } from './admin-verification-views';

/** A9 Verification, staff side (08 §4.4; P7 phase 2.3): ADM-03 and ADM-24 read and decide here. */
@Module({
  imports: [VerificationModule, ProfessionalsModule, NotificationsModule],
  controllers: [AdminVerificationController],
  providers: [AdminVerificationService, AdminVerificationViews],
  exports: [AdminVerificationViews],
})
export class AdminVerificationModule {}
