import { Controller, Get, Header, HttpStatus, Inject, Res } from '@nestjs/common';
import type {
  AppFeatures,
  AppFlags,
  AppLimits,
  AppStatus,
  ServerVersion,
  HealthLive,
  HealthReady,
} from '@tatva/contracts';
import type { DbHandle } from '@tatva/db';
import type { Response } from 'express';
import type { Redis } from 'ioredis';
import { MaintenanceExempt, Public } from '../../common/access/access.decorator';
import { RateLimit, SkipRateLimit } from '../../common/rate-limit/rate-limit.decorator';
import { ENV, type Env } from '../../config/env';
import { DB, VALKEY } from '../../infra/infra.module';
import { SETTING } from '../settings/keys';
import { FeatureFlagsService } from '../settings/feature-flags.service';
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

const COMMIT_RE = /^[0-9a-f]{7,40}$/;

/**
 * MVP-T11: the commit id GET /version shows. GIT_COMMIT_SHA (any deploy source) wins over the
 * RAILWAY_GIT_COMMIT_SHA Railway sets on GitHub deploys; anything that is not a lowercase hex id
 * of 7 to 40 characters is shown as null, so a stray value is never echoed back.
 */
export function commitOf(
  env: Pick<Env, 'GIT_COMMIT_SHA' | 'RAILWAY_GIT_COMMIT_SHA'>,
): string | null {
  const raw = (env.GIT_COMMIT_SHA ?? env.RAILWAY_GIT_COMMIT_SHA ?? '').trim().toLowerCase();
  return COMMIT_RE.test(raw) ? raw : null;
}

/** A1 Platform (P1): liveness, readiness and GET /app/status (08 §2.3). */
@Controller()
export class PlatformController {
  constructor(
    private readonly settings: SettingsService,
    private readonly features: FeatureFlagsService,
    @Inject(DB) private readonly db: DbHandle,
    @Inject(VALKEY) private readonly valkey: Redis,
    @Inject(ENV) private readonly env: Env,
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

  /**
   * MVP-T11: the commit this API runs and the newest migration in its database's ledger, so
   * anyone can read which code and schema level staging or production has. The ledger is read
   * with the API's own role (SELECT granted in 0126); if it cannot be read the migration is null
   * rather than an error. Never blocked by maintenance. Cacheable 30 s.
   */
  @Get('version')
  @Public()
  @MaintenanceExempt()
  @RateLimit({ id: 'app.version', limit: 60, windowS: 60, key: 'ip' })
  @Header('Cache-Control', 'public, max-age=30')
  async version(): Promise<ServerVersion> {
    const migration = await withTimeout(
      this.db.sql<{ version: string; name: string }[]>`
        SELECT version, name FROM schema_migrations ORDER BY version DESC LIMIT 1`,
    ).then(
      ([row]) => (row ? { version: row.version, name: row.name } : null),
      () => null,
    );
    return { commit: commitOf(this.env), migration };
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

  /**
   * EC-003: every feature of the central registry, the one route new app builds read flags from.
   * `on`, `off` or `not_set_up` (on, but an AI key or a data source is missing, D-EC-02), plus what
   * is missing. `/app/flags` stays for installed builds, which parse it strictly. Cacheable 30 s.
   */
  @Get('app/features')
  @Public()
  @Header('Cache-Control', 'public, max-age=30')
  appFeatures(): Promise<AppFeatures> {
    return this.features.forApp();
  }

  /**
   * G-04: the public AI limits the pricing page states ("Tatva AI designs have a limit", 05_WEBSITE
   * 4.12), read from `ai.limits` now so no number is typed into a page. Counts and periods only:
   * nothing personal, never a price. Cacheable 60 s.
   */
  @Get('app/limits')
  @Public()
  @RateLimit({ id: 'app.limits', limit: 60, windowS: 60, key: 'ip' })
  @Header('Cache-Control', 'public, max-age=60')
  async limits(): Promise<AppLimits> {
    const all = await this.settings.get(SETTING.aiLimits.key, SETTING.aiLimits.schema);
    const pick = (row: { count: number; period_days: number } | undefined) =>
      row ? { count: row.count, period_days: row.period_days } : null;
    return { ai_designs: pick(all.room_redesign), room_analysis: pick(all.room_analysis) };
  }
}
