import { randomUUID } from 'node:crypto';
import { ErrorEnvelope, PlanBriefReadResult, PlanScene } from '@tatva/contracts';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from './harness';
import { bearer, memberFactory } from './member';

/**
 * DS-044 (D-DS-232, D-DS-233): `POST /api/v1/plans/brief/read` against the real database and seeds.
 * With every seed the fixed reader answers. With `plan_brief` switched on in the test database (and
 * consent given) the fake model answers through the merge; a planted bad output, a limit reached and
 * a missing consent fall back to the fixed reader. No response holds a plan and no plan is stored.
 */

let h: Harness;
let ho: { token: string; userId: string };
let fresh: { token: string; userId: string };
const URL = '/api/v1/plans/brief/read';
const server = () => h.app.getHttpServer();
const code = (body: unknown) => ErrorEnvelope.parse(body).error.code;
const setting = (key: string, value: unknown) =>
  h.db
    .sql`INSERT INTO settings (key, value, description) VALUES (${key}, ${JSON.stringify(value)}::jsonb, 'test')
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`;
let seededCaps: Record<string, boolean>;
let seededLimits: Record<string, unknown>;

const post = (token: string, text: string) =>
  request(server()).post(URL).set(bearer(token)).send({ text });
const read = async (token: string, text: string) => {
  const res = await post(token, text);
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return PlanBriefReadResult.parse(res.body);
};
const switchOn = async () => {
  await setting('features.ai', { enabled: true });
  await setting('ai.capabilities', { ...seededCaps, plan_brief: true });
};
const runs = async (userId: string) =>
  (
    await h.db.sql<{ n: number }[]>`
    SELECT count(*)::int AS n FROM ai_runs WHERE user_id = ${userId} AND capability = 'plan_brief'`
  )[0]!.n;

beforeAll(async () => {
  h = await createHarness({ valkeyDb: 14 });
  const member = memberFactory(h, '9854');
  ho = await member('Asha Pillai', 'homeowner');
  fresh = await member('Kabir Sen', 'homeowner');
  const [caps] = await h.db.sql<{ value: Record<string, boolean> }[]>`
    SELECT value FROM settings WHERE key = 'ai.capabilities'`;
  seededCaps = caps!.value;
  const [lim] = await h.db.sql<{ value: Record<string, unknown> }[]>`
    SELECT value FROM settings WHERE key = 'ai.limits'`;
  seededLimits = lim!.value;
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
  await setting('ai.limits', seededLimits);
});

describe('POST /plans/brief/read (DS-044)', () => {
  it('answers with the fixed reader with every seed, and calls no model', async () => {
    expect(seededCaps.plan_brief).toBe(false);
    const before = await runs(ho.userId);
    const r = await read(ho.token, '3BHK, 30 by 40 feet, east facing, pooja room');
    expect(r.reader).toBe('grammar');
    expect(r.fallback_reason).toBe('ai_off');
    expect(r.brief).toMatchObject({ bedrooms: 3, plot_width_mm: 9_144, facing: 'east' });
    expect(r.from_words).toMatchObject({ plot: '30 by 40 feet', facing: 'east facing' });
    expect(r.needs).toEqual(['home', 'budget']);
    expect(await runs(ho.userId)).toBe(before);
  });

  it('accepts Hindi and Hinglish and asks for what it could not read', async () => {
    const hi = await read(ho.token, 'हमें दो बेडरूम का फ्लैट चाहिए, पूर्व मुखी।');
    expect(hi).toMatchObject({ reader: 'grammar', language: 'hi', from_words: {} });
    expect(hi.needs).toContain('plot');
    expect(hi.questions.length).toBeGreaterThan(0);
    const hl = await read(ho.token, '3BHK flat chahiye, east facing, 30 x 40 ka plot');
    expect(hl.language).toBe('hinglish');
    expect(hl.from_words.plot).toBeUndefined();
    expect(hl.needs).toContain('plot');
  });

  it('answers with the fake model when the switch is on and consent is given', async () => {
    await switchOn();
    const before = await runs(ho.userId);
    const r = await read(ho.token, 'A 3BHK flat, 30 by 40 feet, east facing, open kitchen');
    expect(r.reader).toBe('model');
    expect(r.fallback_reason).toBeUndefined();
    expect(r.run_id).toBeTruthy();
    expect(r.brief).toMatchObject({
      home: 'apartment',
      bedrooms: 3,
      plot_width_mm: 9_144,
      plot_depth_mm: 12_192,
      facing: 'east',
      kitchen: 'open',
      budget: 'unknown',
    });
    expect(r.needs).toEqual(['budget']);
    expect(await runs(ho.userId)).toBe(before + 1);
    // Without consent: the fixed reader, with the reason.
    const f = await read(fresh.token, 'A 3BHK flat');
    expect(f).toMatchObject({ reader: 'grammar', fallback_reason: 'consent_required' });
  });

  it('never fills facing, plot or budget the person did not say', async () => {
    await switchOn();
    const r = await read(ho.token, `A home for my family ${'[[fake:plan-brief]]'}`);
    expect(r.reader).toBe('model');
    expect(r.from_words).toEqual({});
    expect(r.brief.facing).toBeNull();
    expect(r.brief.budget).toBe('unknown');
    expect(r.needs).toEqual(['plot', 'facing', 'home', 'bedrooms', 'budget']);
  });

  it('a planted bad output falls back to the fixed reader; a planted false quote is stripped', async () => {
    await switchOn();
    const text = 'A 2BHK flat for a small family.';
    const coord = { plot_width_mm: 9000 };
    const bad = await read(ho.token, `${text}[[fake:output]]${JSON.stringify(coord)}`);
    expect(bad).toMatchObject({ reader: 'grammar', fallback_reason: 'model_failed' });
    expect(bad.run_id).toBeTruthy();
    const none = { value: null, quote: null };
    const planted = {
      home: { value: 'apartment', quote: 'flat' },
      plot: { width: 40, depth: 60, unit: 'ft', quote: '40 x 60 ft' },
      facing: { value: 'east', quote: 'east facing' },
      bedrooms: { value: 2, quote: '2BHK' },
      bathrooms: none,
      kitchen: none,
      extras: [],
      priorities: [],
      vastu: none,
      budget: { value: 'luxury', quote: 'luxury' },
      questions: [],
      language: 'en',
      flags: { injection_suspected: false },
    };
    const r = await read(ho.token, `${text}[[fake:output]]${JSON.stringify(planted)}`);
    expect(r.reader).toBe('model');
    expect(r.from_words).toEqual({ home: 'flat', bedrooms: '2BHK' });
    expect(r.brief.facing).toBeNull();
    expect(r.brief.budget).toBe('unknown');
    expect(r.needs).toContain('plot');
  });

  it('a schema miss is retried twice, then the fixed reader answers', async () => {
    await switchOn();
    const before = await runs(ho.userId);
    const r = await read(ho.token, 'A 2BHK flat.[[fake:output]]{"home":"flat"}');
    expect(r).toMatchObject({ reader: 'grammar', fallback_reason: 'model_failed' });
    expect(await runs(ho.userId)).toBe(before + 3);
  });

  it('a limit reached falls back with the date AI reading resumes', async () => {
    await switchOn();
    await setting('ai.limits', {
      ...seededLimits,
      plan_brief: { count: 1, period_days: 7, warn_at: 1 },
    });
    await read(ho.token, 'A 4BHK independent house, north facing.');
    const r = await read(ho.token, 'A 4BHK independent house, west facing.');
    expect(r).toMatchObject({ reader: 'grammar', fallback_reason: 'limit_reached' });
    expect(Date.parse(r.paused_until!)).toBeGreaterThan(Date.now());
  });

  it('never returns or stores a plan', async () => {
    await switchOn();
    const count = async () =>
      (await h.db.sql<{ n: number }[]>`SELECT count(*)::int AS n FROM home_plans`)[0]!.n;
    const plansBefore = await count();
    const r = await read(ho.token, '3BHK flat, 9 x 12 m, south facing, vastu');
    expect(PlanScene.safeParse(r).success).toBe(false);
    const body = JSON.stringify(r);
    for (const k of ['walls', 'openings', 'rooms', 'scene', 'variants'])
      expect(body).not.toContain(`"${k}"`);
    expect(await count()).toBe(plansBefore);
  });

  it('validates the text, needs a session and answers 404 while plan studio is off', async () => {
    const empty = await post(ho.token, '   ');
    expect(empty.status).toBe(400);
    const long = await post(ho.token, 'x'.repeat(2_001));
    expect(long.status).toBe(400);
    const pii = await post(ho.token, 'me@example.com 9876543210');
    expect(pii.status).toBe(400);
    expect(code(pii.body)).toBe('VALIDATION_FAILED');
    const anon = await request(server()).post(URL).send({ text: '3BHK' });
    expect(anon.status).toBe(401);
    await setting('features.plan_studio', { enabled: false });
    const off = await post(ho.token, '3BHK');
    expect(off.status).toBe(404);
  });
});
