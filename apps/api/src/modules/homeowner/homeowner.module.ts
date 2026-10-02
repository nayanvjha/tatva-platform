import { Module } from '@nestjs/common';
import { HomeownerController } from './homeowner.controller';
import { HomeownerService } from './homeowner.service';

@Module({ controllers: [HomeownerController], providers: [HomeownerService] })
export class HomeownerModule {}
