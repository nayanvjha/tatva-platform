import { Module, type DynamicModule, type Type } from '@nestjs/common';
import { LoggerModule } from 'nestjs-pino';
import { CommonModule } from './common/common.module';
import { loggerParams } from './common/logging/logger';
import { ENV, type Env } from './config/env';
import { InfraModule } from './infra/infra.module';
import { PlatformModule } from './modules/platform/platform.module';
import { SettingsModule } from './modules/settings/settings.module';

/** Feature modules of the modular monolith, in dependency order. P1 ships Platform only. */
export const FEATURE_MODULES: Type[] = [PlatformModule];

@Module({})
export class AppModule {
  /** `extra` lets integration tests mount test-only controllers without shipping them. */
  static register(extra: { controllers?: Type[] } = {}): DynamicModule {
    return {
      module: AppModule,
      imports: [
        InfraModule,
        LoggerModule.forRootAsync({ inject: [ENV], useFactory: (env: Env) => loggerParams(env) }),
        SettingsModule,
        CommonModule,
        ...FEATURE_MODULES,
      ],
      controllers: extra.controllers ?? [],
    };
  }
}
