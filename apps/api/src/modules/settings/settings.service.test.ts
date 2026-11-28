import type { DbHandle } from '@tatva/db';
import { describe, expect, it } from 'vitest';
import type { Env } from '../../config/env';
import { AiGatewayService } from '../ai/gateway.service';
import { SettingsService } from './settings.service';

/** A settings table in memory: `sql` answers `SELECT value FROM settings WHERE key = $1`. */
function service(appEnv: Env['APP_ENV'], rows: Record<string, unknown>) {
  const sql = (_s: TemplateStringsArray, key: string) =>
    Promise.resolve(key in rows ? [{ value: rows[key] }] : []);
  const db = { sql } as unknown as DbHandle;
  return new SettingsService(db, { APP_ENV: appEnv, SETTINGS_CACHE_MS: 0 } as Env);
}

const seeded = {
  'features.canvas': { enabled: false },
  'features.licensed_content': { enabled: false },
  'features.board_export': { enabled: false, url_ttl_seconds: 300, sweep_after_minutes: 30 },
  'ai.capabilities': { room_analysis: false, room_redesign: false, design_brief: false },
  'features.flags': { overrides: {} },
};

describe('SettingsService flag overlay (EC-003, D-EC-01)', () => {
  it('answers ON on staging and local for every built switch, leaving other fields as stored', async () => {
    for (const env of ['staging', 'local'] as const) {
      const s = service(env, seeded);
      expect(await s.raw('features.canvas')).toEqual({ enabled: false });
      expect(await s.get('features.canvas', anySchema)).toEqual({ enabled: true });
      expect(await s.get('features.board_export', anySchema)).toEqual({
        enabled: true,
        url_ttl_seconds: 300,
        sweep_after_minutes: 30,
      });
      expect(await s.getOptional('ai.capabilities', anySchema)).toMatchObject({
        room_analysis: true,
        // Built in EC-009: on, like the others.
        room_redesign: true,
        design_brief: true,
      });
      // A legal gate keeps its stored value on staging.
      expect(await s.get('features.licensed_content', anySchema)).toEqual({ enabled: false });
    }
  });

  it('answers the stored switch in production, and an override first everywhere', async () => {
    const prod = service('production', {
      ...seeded,
      'features.canvas': { enabled: true },
    });
    expect(await prod.get('features.canvas', anySchema)).toEqual({ enabled: true });
    expect(await prod.getOptional('ai.capabilities', anySchema)).toMatchObject({
      room_analysis: false,
    });
    const staging = service('staging', {
      ...seeded,
      'features.flags': { overrides: { inspiration_feed: false, photo_analysis: false } },
    });
    expect(await staging.get('features.canvas', anySchema)).toEqual({ enabled: false });
    expect(await staging.getOptional('ai.capabilities', anySchema)).toMatchObject({
      room_analysis: false,
      design_brief: true,
    });
  });

  it('leaves keys no flag owns untouched', async () => {
    const s = service('staging', { maintenance: { enabled: false } });
    expect(await s.get('maintenance', anySchema)).toEqual({ enabled: false });
  });
});

describe('Tatva AI gateway set-up check (D-EC-02)', () => {
  const gateway = (appEnv: Env['APP_ENV']) =>
    new AiGatewayService(
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      { APP_ENV: appEnv } as Env,
    );
  const fakeRoute = { primary: 'fake', model_id: 'fake-1', region: 'local' };

  it('a fake route is set up only in local and test', () => {
    expect(gateway('test').setUp(fakeRoute)).toBe(true);
    expect(gateway('local').setUp(fakeRoute)).toBe(true);
    expect(gateway('staging').setUp(fakeRoute)).toBe(false);
    expect(gateway('production').setUp(fakeRoute)).toBe(false);
    expect(gateway('staging').setUp({ ...fakeRoute, primary: 'gemini' })).toBe(false);
    expect(gateway('test').setUp(undefined)).toBe(false);
  });

  it('ARD 03B: a keyed adapter is set up with its key, except fal for photo capabilities (trains on inputs)', () => {
    const keyed = (keys: Partial<Env>) =>
      new AiGatewayService(
        {} as never,
        {} as never,
        {} as never,
        {} as never,
        {
          APP_ENV: 'staging',
          ...keys,
        } as Env,
      );
    const openai = { primary: 'openai-image', model_id: 'gpt-image-2', region: 'global' };
    const fal = { primary: 'fal', model_id: 'fal-ai/sam-3/image', region: 'global' };
    expect(keyed({}).setUp(openai, 'room_edit')).toBe(false);
    expect(keyed({ OPENAI_API_KEY: 'k' }).setUp(openai, 'room_edit')).toBe(true);
    expect(keyed({}).setUp(fal, 'room_segment')).toBe(false);
    expect(keyed({ FAL_KEY: 'k' }).setUp(fal)).toBe(true);
    expect(keyed({ FAL_KEY: 'k' }).setUp(fal, 'room_segment')).toBe(false);
    expect(keyed({ FAL_KEY: 'k' }).setUp(fal, 'room_redesign')).toBe(false);
  });
});

const anySchema = { parse: (v: unknown) => v } as never;
