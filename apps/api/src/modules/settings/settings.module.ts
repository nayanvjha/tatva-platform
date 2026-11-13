import { Global, Module } from '@nestjs/common';
import { FeatureFlagsService } from './feature-flags.service';
import { SettingsService } from './settings.service';

@Global()
@Module({
  providers: [SettingsService, FeatureFlagsService],
  exports: [SettingsService, FeatureFlagsService],
})
export class SettingsModule {}
