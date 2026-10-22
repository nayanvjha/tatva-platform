import { Module } from '@nestjs/common';
import { LeadsController } from './leads.controller';
import { LeadsService } from './leads.service';

/** Website leads (08 §2.16, P8). */
@Module({ controllers: [LeadsController], providers: [LeadsService] })
export class LeadsModule {}
