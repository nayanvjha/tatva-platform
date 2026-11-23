import { describe, expect, it } from 'vitest';
import type { Env } from '../../config/env';
import { FeatureFlagsService, KEYED_PROVIDERS } from './feature-flags.service';

/**
 * ARD 03B: the console's provider rows and `needs.ai_key` with each key present or absent. The
 * settings and the database are stubbed (no harness): routes and providers as seed 055 leaves them.
 */

const routes = {
  room_redesign: {
    primary: 'gemini',
    model_id: 'gemini-nano-banana-2.1',
    region: 'global',
    fallback: 'openai-image',
    fallback_model_id: 'gpt-image-2',
  },
  room_edit: {
    primary: 'openai-image',
    model_id: 'gpt-image-2',
    region: 'global',
    fallback: 'gemini',
    fallback_model_id: 'gemini-nano-banana-2.1',
  },
  room_segment: { primary: 'fal', model_id: 'fal-ai/sam-3/image', region: 'global' },
};
const providers = {
  gemini: { enabled: true },
  anthropic: { enabled: true },
  'openai-image': { enabled: true },
  fal: { enabled: true },
};

function service(keys: Partial<Env>) {
  const raw: Record<string, unknown> = { 'ai.routes': routes, 'ai.providers': providers };
  const settings = {
    raw: (k: string) => Promise.resolve(raw[k]),
    flagOverrides: () => Promise.resolve({}),
  };
  const db = { sql: () => Promise.resolve([]) };
  return new FeatureFlagsService(
    settings as never,
    { APP_ENV: 'staging', ...keys } as Env,
    db as never,
  );
}

const row = async (keys: Partial<Env>, name: string) =>
  (await service(keys).forConsole()).providers.find((p) => p.name === name);

describe('provider rows (ARD 03B, D.3)', () => {
  it('keeps the old openai row and adds openai-image and fal', () => {
    expect(KEYED_PROVIDERS.map((p) => p.name)).toEqual([
      'anthropic',
      'gemini',
      'openai',
      'openai-image',
      'fal',
    ]);
  });

  it('with no keys: openai-image and fal are built, not configured, not allowed here', async () => {
    expect(await row({}, 'openai-image')).toEqual({
      name: 'openai-image',
      key_configured: false,
      adapter_built: true,
      allowed_here: false,
      enabled_in_settings: true,
      used_by: ['room_edit', 'room_redesign'],
    });
    expect(await row({}, 'fal')).toEqual({
      name: 'fal',
      key_configured: false,
      adapter_built: true,
      allowed_here: false,
      enabled_in_settings: true,
      used_by: ['room_segment'],
    });
    expect(await row({}, 'openai')).toMatchObject({ key_configured: false, adapter_built: false });
    expect((await service({}).forConsole()).needs.ai_key).toBe(false);
  });

  it('with OPENAI_API_KEY: openai-image configured and allowed; the old openai row reports the key too', async () => {
    expect(await row({ OPENAI_API_KEY: 'k' }, 'openai-image')).toMatchObject({
      key_configured: true,
      allowed_here: true,
    });
    expect(await row({ OPENAI_API_KEY: 'k' }, 'openai')).toMatchObject({
      key_configured: true,
      adapter_built: false,
    });
    expect((await service({ OPENAI_API_KEY: 'k' }).forConsole()).needs.ai_key).toBe(true);
  });

  it('with FAL_KEY: fal configured and allowed; ai_key true', async () => {
    expect(await row({ FAL_KEY: 'k' }, 'fal')).toMatchObject({
      key_configured: true,
      allowed_here: true,
    });
    expect((await service({ FAL_KEY: 'k' }).forConsole()).needs.ai_key).toBe(true);
  });

  it('each key shows only its own adapter as configured', async () => {
    for (const [key, name] of [
      ['ANTHROPIC_API_KEY', 'anthropic'],
      ['GEMINI_API_KEY', 'gemini'],
      ['OPENAI_API_KEY', 'openai-image'],
      ['FAL_KEY', 'fal'],
    ] as const) {
      const rows = (await service({ [key]: 'k' }).forConsole()).providers;
      const configured = rows
        .filter((r) => r.key_configured === true && r.adapter_built)
        .map((r) => r.name);
      expect(configured).toEqual([name]);
    }
  });
});
