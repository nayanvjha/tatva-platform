import { describe, expect, it } from 'vitest';
import type { Env } from '../../config/env';
import { AiGatewayService } from './gateway.service';

/**
 * ARD 03C gateway changes: the nonce joins the input hash (debt 4) and the envelope reservation
 * refuses a run whose estimate would pass the monthly cap (debt 5). Stubs only; the database
 * behaviour is in `test/workspace.e2e.test.ts` and the worker's release in `ard-use-return`.
 */

const SETTINGS: Record<string, unknown> = {
  'ai.routes': { room_redesign: { primary: 'fake', model_id: 'fake-image-1', region: 'local' } },
  'ai.providers': { fake: { enabled: true } },
};

function gateway(opts: {
  envelope?: number;
  spent: number;
  inFlight: number;
  estimate: number;
  registry?: boolean;
}) {
  const db = {
    sql: () => Promise.resolve([{ s: String(opts.spent), r: String(opts.inFlight) }]),
  };
  const settings = {
    get: (key: string) => Promise.resolve(SETTINGS[key]),
    getOptional: (key: string) =>
      Promise.resolve(key === 'ai.envelope_paise_month' ? opts.envelope : SETTINGS[key]),
  };
  const registry = {
    resolve: () => ({
      primary: { estimate: () => ({ paise: opts.estimate, basis: 'test' }) },
      modelId: 'fake-image-1',
      region: 'local',
    }),
  };
  return new AiGatewayService(
    db as never,
    {} as never,
    settings as never,
    {} as never,
    { APP_ENV: 'test' } as Env,
    opts.registry === false ? undefined : (registry as never),
  );
}

const run = (capability: 'room_redesign' | 'room_analysis' = 'room_redesign') => ({
  capability,
  inputFileIds: ['f1', 'f2'],
  params: { concepts: 3, instruction: 'Edit this photograph' },
});

describe('input hash with a nonce (debt 4)', () => {
  it('the same settings and nonce give the same hash; a new nonce gives a new one', () => {
    const params = { concepts: 2, instruction: 'x', project_id: 'p' };
    const a = AiGatewayService.inputHash(['s1'], { ...params, nonce: 'n'.repeat(64) }, '');
    const b = AiGatewayService.inputHash(['s1'], { ...params, nonce: 'n'.repeat(64) }, '');
    const c = AiGatewayService.inputHash(['s1'], { ...params, nonce: 'm'.repeat(36) }, '');
    expect(a).toBe(b);
    expect(a).not.toBe(c);
    expect(AiGatewayService.inputHash(['s1'], params, '')).not.toBe(a);
  });
});

describe('envelope reservation (debt 5)', () => {
  it('refuses with AI_DISABLED paused when spend, reservations and the estimate pass the cap', async () => {
    await expect(
      gateway({ envelope: 1600, spent: 1000, inFlight: 200, estimate: 500 }).reserve(run()),
    ).rejects.toMatchObject({ code: 'AI_DISABLED', details: { reason: 'paused' } });
  });

  it('reserves the estimate when it fits, and exactly at the cap', async () => {
    expect(
      await gateway({ envelope: 1800, spent: 1000, inFlight: 200, estimate: 500 }).reserve(run()),
    ).toBe(500);
    expect(
      await gateway({ envelope: 1700, spent: 1000, inFlight: 200, estimate: 500 }).reserve(run()),
    ).toBe(500);
    expect(await gateway({ spent: 9e9, inFlight: 0, estimate: 500 }).reserve(run())).toBe(500);
  });

  it('reserves nothing for text capabilities or without a registry', async () => {
    expect(
      await gateway({ envelope: 0, spent: 10, inFlight: 0, estimate: 500 }).reserve(
        run('room_analysis'),
      ),
    ).toBe(0);
    expect(
      await gateway({
        envelope: 0,
        spent: 10,
        inFlight: 0,
        estimate: 500,
        registry: false,
      }).reserve(run()),
    ).toBe(0);
  });

  it('counts reservations in flight in the month spend', async () => {
    expect(await gateway({ spent: 1000, inFlight: 250, estimate: 0 }).monthSpend()).toBe(1250);
  });
});
