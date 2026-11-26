import { Global, Module } from '@nestjs/common';
import { AdminCreditsController, MeCreditsController } from './credits.controller';
import { CreditsService } from './credits.service';

/** G-24: credits. Global so the AI gateway can check the price before a run exists. */
@Global()
@Module({
  controllers: [MeCreditsController, AdminCreditsController],
  providers: [CreditsService],
  exports: [CreditsService],
})
export class CreditsModule {}
