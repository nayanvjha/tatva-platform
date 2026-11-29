import { randomUUID } from 'node:crypto';
import type { AiRegistry } from '@tatva/ai';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { UserActor } from '../src/common/access/current-user.decorator';
import { AiGatewayService } from '../src/modules/ai/gateway.service';
import { AI_REGISTRY } from '../src/modules/ai/registry.token';
import { createHarness, type Harness } from './harness';
import { bearer, memberFactory } from './member';

/**
 * Scenario 2 W0.02 (A19, roadmap register 6, S2): the monthly Tatva AI envelope is checked and held
 * inside the run's insert transaction, under one advisory lock for every member, and text runs
 * reserve their estimate. The adapter's price is a test estimate of 500 paise (the fake adapter
 * prices nothing); no provider is called.
 */

let h: Harness;
let gateway: AiGatewayService;
let a: { token: string; userId: string };
let b: { token: string; userId: string };
const ESTIMATE = 500;

const server = () => h.app.getHttpServer();
const actor = (userId: string) => ({ kind: 'user', userId }) as unknown as UserActor;
const setting = (key: string, value: unknown) =>
  h.db
    .sql`INSERT INTO settings (key, value, description) VALUES (${key}, ${JSON.stringify(value)}::jsonb, 'test')
           ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`;

async function consent(who: { token: string }, noticeId: string) {
  await request(server())
    .post('/api/v1/me/consents')
    .set(bearer(who.token))
    .set('Idempotency-Key', randomUUID())
    .send({ action: 'given', consents: [{ notice_id: noticeId, purposes: ['ai_processing'] }] })
    .expect((res) => {
      if (res.status >= 300) throw new Error(`consent ${res.status}`);
    });
}

/** The fake adapter the text route resolves to, priced at ESTIMATE for this test only. */
async function priceText() {
  const [routes] = await h.db.sql<
    { value: unknown }[]
  >`SELECT value FROM settings WHERE key = 'ai.routes'`;
  const [providers] = await h.db.sql<
    { value: unknown }[]
  >`SELECT value FROM settings WHERE key = 'ai.providers'`;
  const registry = h.app.get<AiRegistry>(AI_REGISTRY);
  const fake = registry.resolve(
    'design_brief',
    routes!.value as never,
    providers!.value as never,
  ).primary;
  return vi.spyOn(fake, 'estimate').mockReturnValue({ paise: ESTIMATE, basis: 'test estimate' });
}

beforeAll(async () => {
  h = await createHarness({ valkeyDb: 14 });
  gateway = h.app.get(AiGatewayService);
  const make = memberFactory(h, '9871');
  a = await make('Ira Menon', 'homeowner');
  b = await make('Dev Malhotra', 'homeowner');
  const [n] = await h.db.sql<
    { id: string }[]
  >`SELECT id FROM legal_notices WHERE kind = 'ai_processing'`;
  await setting('features.ai', { enabled: true });
  await consent(a, n!.id);
  await consent(b, n!.id);
  await setting('ai.capabilities', { design_brief: true });
  await setting('ai.kill_switch', false);
  await setting('ai.paused_capabilities', []);
  await h.db.sql`DELETE FROM settings WHERE key = 'ai.limits'`;
});

afterAll(async () => {
  if (h) await h.db.sql`DELETE FROM settings WHERE key = 'ai.envelope_paise_month'`;
  await h?.close();
});

describe('A19 (register 6) the envelope under one global lock', () => {
  it('A19 (register 6) two users at the cap, only one passes', async () => {
    const spy = await priceText();
    try {
      // Room for one priced run and not two.
      const spent = await gateway.monthSpend();
      await setting('ai.envelope_paise_month', spent + ESTIMATE + ESTIMATE / 2);
      const results = await Promise.allSettled(
        [a, b].map((who) =>
          gateway.createRun(actor(who.userId), {
            capability: 'design_brief',
            inputFileIds: [],
            userText: 'A calm two bedroom flat',
            params: { race: randomUUID() },
          }),
        ),
      );
      const made = results.filter((r) => r.status === 'fulfilled');
      const refused = results.filter((r) => r.status === 'rejected');
      expect(made).toHaveLength(1);
      expect(refused).toHaveLength(1);
      expect((refused[0] as PromiseRejectedResult).reason).toMatchObject({
        code: 'AI_DISABLED',
        details: { reason: 'paused' },
      });
      const [n] = await h.db.sql<{ n: number }[]>`
        SELECT count(*)::int AS n FROM ai_runs
         WHERE user_id IN (${a.userId}, ${b.userId}) AND capability = 'design_brief'`;
      expect(n!.n).toBe(1);
    } finally {
      spy.mockRestore();
      await h.db
        .sql`UPDATE ai_runs SET status = 'cancelled', reserved_paise = 0, finished_at = now()
                      WHERE user_id IN (${a.userId}, ${b.userId}) AND status = 'queued'`;
    }
  });

  it('AC-10: a text run with a non-zero estimate holds exactly the estimate in reserved_paise', async () => {
    const spy = await priceText();
    try {
      const spent = await gateway.monthSpend();
      await setting('ai.envelope_paise_month', spent + 10 * ESTIMATE);
      const run = await gateway.createRun(actor(a.userId), {
        capability: 'design_brief',
        inputFileIds: [],
        userText: 'A bright kitchen',
        params: { reserve: randomUUID() },
      });
      const [row] = await h.db.sql<{ reserved_paise: number }[]>`
        SELECT reserved_paise FROM ai_runs WHERE id = ${run.runId}`;
      expect(row!.reserved_paise).toBe(ESTIMATE);
    } finally {
      spy.mockRestore();
      await h.db
        .sql`UPDATE ai_runs SET status = 'cancelled', reserved_paise = 0, finished_at = now()
                      WHERE user_id = ${a.userId} AND status = 'queued'`;
    }
  });
});
