import { Inject, Injectable } from '@nestjs/common';
import type { DbHandle } from '@tatva/db';
import type { ZodType } from 'zod';
import { ENV, type Env } from '../../config/env';
import { DB } from '../../infra/infra.module';

interface CacheEntry {
  value: unknown;
  expiresAt: number;
}

/**
 * Reads `settings` rows (07 §8.5) with a per-process cache of at most 60 s, so a change
 * made by a super admin takes effect within 60 s without a deploy (REQ-PLAT-004).
 * Every read is validated against the key's schema; an invalid row is a defect and throws.
 */
@Injectable()
export class SettingsService {
  private readonly cache = new Map<string, CacheEntry>();

  constructor(
    @Inject(DB) private readonly db: DbHandle,
    @Inject(ENV) private readonly env: Env,
  ) {}

  async get<T>(key: string, schema: ZodType<T>): Promise<T> {
    const now = Date.now();
    const hit = this.cache.get(key);
    if (hit && hit.expiresAt > now) return schema.parse(hit.value);
    const rows = await this.db.sql<
      { value: unknown }[]
    >`SELECT value FROM settings WHERE key = ${key}`;
    if (rows.length === 0) throw new Error(`settings key missing: ${key}`);
    const value = rows[0]?.value;
    const parsed = schema.parse(value);
    this.cache.set(key, { value, expiresAt: now + this.env.SETTINGS_CACHE_MS });
    return parsed;
  }

  /** A key that may be absent (MB-8: `ai.limits`, `ai.envelope_paise_month` while OD-08 is open). */
  async getOptional<T>(key: string, schema: ZodType<T>): Promise<T | undefined> {
    const rows = await this.db.sql<
      { value: unknown }[]
    >`SELECT value FROM settings WHERE key = ${key}`;
    if (rows.length === 0) return undefined;
    return schema.parse(rows[0]?.value);
  }

  /** Drops cached values (used after a settings write in this process, and by tests). */
  invalidate(key?: string): void {
    if (key) this.cache.delete(key);
    else this.cache.clear();
  }
}
