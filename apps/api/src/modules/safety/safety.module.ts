import { Module } from '@nestjs/common';
import { SafetyController } from './safety.controller';
import { BlocksService } from './blocks.service';

/** A12 Safety (08 §2.13): blocks (P10) and reports (P10, phase 5.4). */
@Module({
  controllers: [SafetyController],
  providers: [BlocksService],
  exports: [BlocksService],
})
export class SafetyModule {}
