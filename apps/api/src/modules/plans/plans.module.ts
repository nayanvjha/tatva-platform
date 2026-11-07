import { Module } from '@nestjs/common';
import { PlansController } from './plans.controller';
import { PlansService } from './plans.service';

/** Plan Studio (PS-1): whole-home plans as versions, checked by `@tatva/design` on the server. */
@Module({
  controllers: [PlansController],
  providers: [PlansService],
})
export class PlansModule {}
