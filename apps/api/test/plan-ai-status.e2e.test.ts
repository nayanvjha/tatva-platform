import { randomUUID } from 'node:crypto';
import { ErrorEnvelope, PlanAiCapability, PlanAiStatus } from '@tatva/contracts';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from './harness';
import { bearer, memberFactory } from './member';

/**
 * DS-042 (D-DS-205): `GET /api/v1/plans/ai/status` against the real database and seeds. Every
 * Studio capability reads off with the seeds; a switch turned on in the test database (with
 * `features.ai` on and consent given) reads on; plan studio off answers 404 like every plan route.
 */

let h: Harness;
let ho: { token: string; userId: string };
let fresh: { token: string; userId: string };
const URL = '/api/v1/plans/ai/status';
const server = () => h.app.getHttpServer();
const code = (body: unknown) => ErrorEnvelope.parse(body).error.code;
const setting = (key: string, value: unknown) =>
  h.db
    .sql`INSERT INTO settings (key, value, description) VALUES (${key}, ${JSON.stringify(value)}::jsonb, 'test')
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`;
const status = async (token: string) =>
  PlanAiStatus.parse((await request(server()).get(URL).set(bearer(token)).expect(200)).body);
let seededCaps: Record<string, boolean>;

beforeAll(async () => {
  h = await createHarness({ valkeyDb: 14 });
  const member = memberFactory(h, '9842');
  ho = await member('Ira Menon', 'homeowner');
  fresh = await member('Dev Rao', 'homeowner');
  const [caps] = await h.db.sql<{ value: Record<string, boolean> }[]>`
    SELECT value FROM settings WHERE key = 'ai.capabilities'`;
  seededCaps = caps!.value;
  // The AI notice is current (and consent can be given) only while features.ai is on.
  await setting('features.ai', { enabled: true });
  const [n] = await h.db.sql<
    { id: string }[]
  >`SELECT id FROM legal_notices WHERE kind = 'ai_processing'`;
  await request(server())
    .post('/api/v1/me/consents')
    .set(bearer(ho.token))
    .set('Idempotency-Key', randomUUID())
    .send({ action: 'given', consents: [{ notice_id: n!.id, purposes: ['ai_processing'] }] })
    .expect(201);
});

afterAll(async () => {
  await h?.close();
});

beforeEach(async () => {
  await setting('features.plan_studio', { enabled: true });
  await setting('features.ai', { enabled: false });
  await setting('ai.capabilities', seededCaps);
  await setting('ai.kill_switch', false);
  await setting('ai.paused_capabilities', []);
});

describe('GET /plans/ai/status (DS-042)', () => {
  it('reads every Studio capability off with the seeds', async () => {
    for (const c of PlanAiCapability.options) expect(seededCaps[c]).toBe(false);
    const s = await status(ho.token);
    for (const c of PlanAiCapability.options)
      expect(s.capabilities[c]).toEqual({ enabled: false, reason: 'feature_off' });
    await setting('features.ai', { enabled: true });
    const s2 = await status(ho.token);
    for (const c of PlanAiCapability.options)
      expect(s2.capabilities[c]).toEqual({ enabled: false, reason: 'capability_off' });
  });

  it('reads one switch on once features.ai is on and consent is given', async () => {
    await setting('features.ai', { enabled: true });
    await setting('ai.capabilities', { ...seededCaps, plan_edit: true });
    const s = await status(ho.token);
    expect(s.capabilities.plan_edit).toEqual({ enabled: true, reason: 'on' });
    expect(s.capabilities.plan_brief).toEqual({ enabled: false, reason: 'capability_off' });
    // Without consent the same switch reads consent_required.
    expect((await status(fresh.token)).capabilities.plan_edit).toEqual({
      enabled: false,
      reason: 'consent_required',
    });
    await setting('ai.paused_capabilities', ['plan_edit']);
    expect((await status(ho.token)).capabilities.plan_edit.reason).toBe('paused');
    await setting('ai.paused_capabilities', []);
    await setting('ai.kill_switch', true);
    expect((await status(ho.token)).capabilities.plan_edit.reason).toBe('paused');
  });

  it('a missing ai.capabilities row reads every capability off, never a 500', async () => {
    await setting('features.ai', { enabled: true });
    await h.db.sql`DELETE FROM settings WHERE key = 'ai.capabilities'`;
    const s = await status(ho.token);
    for (const c of PlanAiCapability.options)
      expect(s.capabilities[c]).toEqual({ enabled: false, reason: 'capability_off' });
  });

  it('answers 404 when plan studio is off, and 401 without a session', async () => {
    await setting('features.plan_studio', { enabled: false });
    expect(code((await request(server()).get(URL).set(bearer(ho.token)).expect(404)).body)).toBe(
      'NOT_FOUND',
    );
    await setting('features.plan_studio', { enabled: true });
    await request(server()).get(URL).expect(401);
  });
});
