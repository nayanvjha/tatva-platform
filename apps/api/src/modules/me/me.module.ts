import { Module } from '@nestjs/common';
import { AccountService } from './account.service';
import { ConsentService } from './consent.service';
import { LegalNoticesService } from './legal-notices.service';
import { MeController } from './me.controller';
import { MeService } from './me.service';

@Module({
  controllers: [MeController],
  providers: [MeService, LegalNoticesService, ConsentService, AccountService],
  exports: [MeService, LegalNoticesService],
})
export class MeModule {}
