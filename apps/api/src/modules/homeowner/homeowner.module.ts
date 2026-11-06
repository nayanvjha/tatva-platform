import { Module } from '@nestjs/common';
import { CanvasPreferencesController } from './canvas-preferences.controller';
import { CanvasPreferencesService } from './canvas-preferences.service';
import { HomeownerController } from './homeowner.controller';
import { HomeownerService } from './homeowner.service';
import { InterestsController } from './interests.controller';
import { InterestsService } from './interests.service';

@Module({
  controllers: [HomeownerController, CanvasPreferencesController, InterestsController],
  providers: [HomeownerService, CanvasPreferencesService, InterestsService],
  exports: [CanvasPreferencesService, InterestsService],
})
export class HomeownerModule {}
