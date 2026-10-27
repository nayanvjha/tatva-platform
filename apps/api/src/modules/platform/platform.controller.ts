import { Controller, Get, Header, HttpStatus, Inject, Res } from '@nestjs/common';
import type { AppFlags, AppStatus, HealthLive, HealthReady } from '@tatva/contracts';
import type { DbHandle } from '@tatva/db';
import type { Response } from 'express';
import type { Redis } from 'ioredis';
import { MaintenanceExempt, Public } from '../../common/access/access.decorator';
import { SkipRateLimit } from '../../common/rate-limit/rate-limit.decorator';
import { DB, VALKEY } from '../../infra/infra.module';
import { SETTING } from '../settings/keys';
import { SettingsService } from '../settings/settings.service';

const PROBE_TIMEOUT_MS = 1_500;

function withTimeout<T>(promise: Promise<T>): Promise<T> {
  return Promise.race([
    promise,
    new Promise<T>((_, reject) =>
      setTimeout(() => reject(new Error('probe timeout')), PROBE_TIMEOUT_MS),
    ),
  ]);
}

/** A1 Platform (P1): liveness, readiness and GET /app/status (08 §2.3). */
@Controller()
export class PlatformController {
  constructor(
    private readonly settings: SettingsService,
    @Inject(DB) private readonly db: DbHandle,
    @Inject(VALKEY) private readonly valkey: Redis,
  ) {}

  @Get('health')
  @Public()
  @MaintenanceExempt()
  @SkipRateLimit()
  live(): HealthLive {
    return { status: 'ok' };
  }

  @Get('health/ready')
  @Public()
  @MaintenanceExempt()
  @SkipRateLimit()
  async ready(@Res({ passthrough: true }) res: Response): Promise<HealthReady> {
    const [database, valkey] = await Promise.all([
      withTimeout(this.db.sql`SELECT 1`).then(
        () => 'up' as const,
        () => 'down' as const,
      ),
      withTimeout(this.valkey.ping()).then(
        () => 'up' as const,
        () => 'down' as const,
      ),
    ]);
    const ready = database === 'up' && valkey === 'up';
    res.status(ready ? HttpStatus.OK : HttpStatus.SERVICE_UNAVAILABLE);
    return { status: ready ? 'ready' : 'not_ready', checks: { database, valkey } };
  }

  /** Never blocked by maintenance; the app polls it on launch and on resume. Cacheable 30 s. */
  @Get('app/status')
  @Public()
  @MaintenanceExempt()
  @Header('Cache-Control', 'public, max-age=30')
  async status(): Promise<AppStatus> {
    const maintenance = await this.settings.get(
      SETTING.maintenance.key,
      SETTING.maintenance.schema,
    );
    const versions = await this.settings.get(SETTING.appVersions.key, SETTING.appVersions.schema);
    return {
      maintenance,
      server_time: new Date().toISOString(),
      min_supported_version: versions.min_supported,
      latest_version: versions.latest,
    };
  }

  /**
   * Amendment A switches (MB-2, D-MB2-03). A separate route instead of new `AppStatus` keys:
   * installed builds parse `AppStatus` strictly and would fail on an unknown key. Cacheable 30 s.
   */
  @Get('app/flags')
  @Public()
  @Header('Cache-Control', 'public, max-age=30')
  async flags(): Promise<AppFlags> {
    const [canvas, boards, prefs, ai] = await Promise.all([
      this.settings.get(SETTING.canvasFeatures.key, SETTING.canvasFeatures.schema),
      this.settings.get(SETTING.boardsFeatures.key, SETTING.boardsFeatures.schema),
      this.settings.get(SETTING.canvasPrefsFeatures.key, SETTING.canvasPrefsFeatures.schema),
      this.settings.get(SETTING.aiFeatures.key, SETTING.aiFeatures.schema),
    ]);
    return {
      canvas: canvas.enabled,
      boards: boards.enabled,
      canvas_prefs: prefs.enabled,
      ai: ai.enabled,
    };
  }
}
