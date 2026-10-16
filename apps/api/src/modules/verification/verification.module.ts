import { Module } from '@nestjs/common';
import { ProfessionalsModule } from '../professionals/professionals.module';
import { VerificationController } from './verification.controller';
import { VerificationService } from './verification.service';
import { VerificationViews } from './verification-views';

/** A9 Verification, professional side (08 §2.9; P7 phase 2.2). Staff routes arrive in 2.3. */
@Module({
  imports: [ProfessionalsModule],
  controllers: [VerificationController],
  providers: [VerificationService, VerificationViews],
  exports: [VerificationService, VerificationViews],
})
export class VerificationModule {}
