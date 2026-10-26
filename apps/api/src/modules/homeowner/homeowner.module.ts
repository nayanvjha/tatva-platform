import { Module } from '@nestjs/common';
import { CanvasPreferencesController } from './canvas-preferences.controller';
import { CanvasPreferencesService } from './canvas-preferences.service';
import { HomeownerController } from './homeowner.controller';
import { HomeownerService } from './homeowner.service';

@Module({
  controllers: [HomeownerController, CanvasPreferencesController],
  providers: [HomeownerService, CanvasPreferencesService],
  exports: [CanvasPreferencesService],
})
export class HomeownerModule {}
