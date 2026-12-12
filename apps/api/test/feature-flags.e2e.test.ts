import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { INTAKE_FIXTURES } from '@tatva/ai';
import {
  AdminFeatureStatus,
  AppFeatures,
  ErrorEnvelope,
  FEATURE_FLAGS,
  FeatureFlagId,
} from '@tatva/contracts';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { SETTING } from '../src/modules/settings/keys';
import { createHarness, type Harness } from './harness';
import { bearer, memberFactory } from './member';
import { staffSession } from './staff-session';
import { sha } from './uploads';

/**
 * EC-003 central feature flags: `GET /app/features`, the console's `GET /admin/features`, and proof
 * that each flag controls its feature (every stored switch a flag owns answers the override; the
 * two sub-switches refuse their routes). The harness runs `APP_ENV=test`, where the stored switch
 * decides; the staging and production defaults are covered in `feature-flags.test.ts`.
 */
const SECRET = 'test-only-gemini-value-never-shown';
let h: Harness;
let ho: { token: string; userId: string };
const server = () => h.app.getHttpServer();

const setting = (key: string, value: unknown) =>
  h.db.sql`UPDATE settings SET value = ${JSON.stringify(value)}::jsonb WHERE key = ${key}`;
const overrides = (o: Record<string, boolean>) => setting('features.flags', { overrides: o });
const features = async () =>
  AppFeatures.parse((await request(server()).get('/api/v1/app/features').expect(200)).body).flags;
const code = (body: unknown) => ErrorEnvelope.parse(body).error.code;

let restore: { key: string; value: unknown }[] = [];
async function remember(...keys: string[]) {
  for (const key of keys) {
    const [row] = await h.db.sql<
      { value: unknown }[]
    >`SELECT value FROM settings WHERE key = ${key}`;
    restore.push({ key, value: row!.value });
  }
}

beforeAll(async () => {
  process.env.GEMINI_API_KEY = SECRET;
  h = await createHarness({ valkeyDb: 5 });
  delete process.env.GEMINI_API_KEY;
  ho = await memberFactory(h, '98133')('Priya Mehta', 'homeowner');
});
afterEach(async () => {
  for (const r of restore.reverse()) await setting(r.key, r.value);
  restore = [];
  await overrides({});
});
afterAll(async () => {
  await h?.close();
});

describe('GET /app/features (EC-003)', () => {
  it('answers every flag, all off from the seed in test except the sharing sub-switch', async () => {
    const res = await request(server()).get('/api/v1/app/features').expect(200);
    expect(res.headers['cache-control']).toBe('public, max-age=30');
    const flags = AppFeatures.parse(res.body).flags;
    expect(Object.keys(flags).sort()).toEqual([...FeatureFlagId.options].sort());
    for (const f of FEATURE_FLAGS)
      expect({ id: f.id, state: flags[f.id]?.state }).toEqual({
        id: f.id,
        state: f.id === 'sharing' ? 'on' : 'off',
      });
  });

  it('follows the stored switch, then a features.flags override, and requires its parents', async () => {
    await remember('features.boards', 'features.ai', 'ai.capabilities');
    await setting('features.boards', { enabled: true });
    expect((await features()).collections?.state).toBe('on');
    await overrides({ collections: false });
    expect((await features()).collections?.state).toBe('off');
    // A capability on without the AI area stays off; with it, the fake runs in test, so "on".
    await h.db
      .sql`UPDATE settings SET value = value || '{"room_analysis":true}' WHERE key = 'ai.capabilities'`;
    expect((await features()).photo_analysis?.state).toBe('off');
    await setting('features.ai', { enabled: true });
    const f = await features();
    expect(f.room_upload?.state).toBe('on');
    expect(f.photo_analysis).toEqual({ state: 'on', missing: [] });
    // Plan AI: a capability switched off (render, no image provider) does not hold back the text
    // ones; switched on while its route cannot run, the flag is "not set up".
    await remember('ai.routes');
    await overrides({ plan_generation: true });
    await h.db.sql`UPDATE settings SET value = value
      || '{"plan_brief":true,"plan_edit":true,"plan_explain":true,"plan_render":false}'
      WHERE key = 'ai.capabilities'`;
    await h.db.sql`UPDATE settings SET value = value
      || '{"plan_render":{"primary":"gemini","model_id":"x","region":"global"}}'
      WHERE key = 'ai.routes'`;
    expect((await features()).plan_ai).toEqual({ state: 'on', missing: [] });
    await h.db
      .sql`UPDATE settings SET value = value || '{"plan_render":true}' WHERE key = 'ai.capabilities'`;
    expect((await features()).plan_ai).toEqual({ state: 'not_set_up', missing: ['ai_key'] });
    // A flag that owns no capability (several redesign versions) is set up exactly when the
    // flag it requires is: room_redesign runnable on the fake here, so both answer "on".
    await h.db
      .sql`UPDATE settings SET value = value || '{"room_redesign":true}' WHERE key = 'ai.capabilities'`;
    const v = await features();
    expect(v.ai_redesign?.state).toBe('on');
    expect(v.redesign_variations).toEqual({ state: 'on', missing: [] });
    // AHS-P05.1: the web 3D editor is off while its stored switch (seed 140) is off, and an
    // override turns it on (Plan Studio is on here).
    expect((await features()).editor_3d?.state).toBe('off');
    await overrides({ plan_generation: true, editor_3d: true });
    const g = await features();
    expect(g.editor_3d?.state).toBe('on');
  });
});

describe('each flag controls its feature (EC-003)', () => {
  // Every SETTING entry whose key a flag owns, with that flag and field.
  const owned = Object.entries(SETTING).flatMap(([name, s]) =>
    FEATURE_FLAGS.flatMap((f) =>
      f.backing.filter((b) => b.key === s.key).map((b) => ({ name, flag: f, field: b.field, s })),
    ),
  );

  it('covers every stored switch the registry names', () => {
    const keys = new Set(owned.map((o) => `${o.s.key}#${o.field}`));
    for (const f of FEATURE_FLAGS)
      for (const b of f.backing) expect(keys.has(`${b.key}#${b.field}`), b.key).toBe(true);
  });

  it.each(owned.map((o) => [`${o.flag.id} ${o.s.key}#${o.field}`, o] as const))(
    '%s: the override decides what every check in the API reads',
    async (_label, { flag, field, s }) => {
      await remember(s.key);
      const [row] = await h.db.sql<{ value: Record<string, unknown> }[]>`
        SELECT value FROM settings WHERE key = ${s.key}`;
      await setting(s.key, { ...row!.value, [field]: true });
      const read = async () =>
        (await h.settings.get<Record<string, unknown>>(s.key, s.schema as never))[field];
      // Stored on: on for a built flag, off for one that is not built (room_redesign).
      expect(await read()).toBe(flag.built);
      await overrides({ [flag.id]: false });
      expect(await read()).toBe(false);
      await setting(s.key, { ...row!.value, [field]: false });
      await overrides({ [flag.id]: true });
      expect(await read()).toBe(flag.built);
    },
  );

  it('room_upload: an AI photo upload is refused while the sub-switch is off', async () => {
    await remember('features.ai', 'ai.capabilities');
    await setting('features.ai', { enabled: true });
    await h.db
      .sql`UPDATE settings SET value = value || '{"room_analysis":true}' WHERE key = 'ai.capabilities'`;
    const bytes = readFileSync(join(__dirname, 'ai/fixtures', INTAKE_FIXTURES[0]!.file));
    const upload = () =>
      request(server())
        .post('/api/v1/files')
        .set(bearer(ho.token))
        .send({
          purpose: 'ai_input',
          mime: 'image/png',
          size_bytes: bytes.length,
          sha256: sha(bytes),
        });
    await overrides({ room_upload: false });
    expect(code((await upload().expect(403)).body)).toBe('FILE_PURPOSE_NOT_ALLOWED');
    await overrides({});
    await upload().expect(201);
  });

  it('sharing: no new board share while the sub-switch is off', async () => {
    await remember('features.boards');
    await setting('features.boards', { enabled: true });
    const created = await request(server())
      .post('/api/v1/boards')
      .set(bearer(ho.token))
      .set('Idempotency-Key', randomUUID())
      .send({ name: 'Living room' })
      .expect(201);
    const share = () =>
      request(server())
        .post(`/api/v1/boards/${(created.body as { id: string }).id}/shares`)
        .set(bearer(ho.token))
        .set('Idempotency-Key', randomUUID())
        .send({ kind: 'link' });
    await overrides({ sharing: false });
    expect(code((await share().expect(404)).body)).toBe('NOT_FOUND');
    await overrides({});
    // Past the switch, the share route's own rules answer (an empty board cannot be shared yet).
    const on = await share();
    expect(on.status).not.toBe(404);
    expect(code(on.body)).not.toBe('NOT_FOUND');
  });
});

describe('GET /admin/features (EC-A-01, EC-A-10)', () => {
  it('shows every flag per environment and AI keys as yes or no, never the value', async () => {
    await setting('features.flags', { overrides: { vastu: false } });
    const cookie = await staffSession(h, 'support@tatva.test', 'support');
    const res = await request(server())
      .get('/api/v1/admin/features')
      .set('Cookie', cookie)
      .expect(200);
    expect(JSON.stringify(res.body)).not.toContain(SECRET);
    const status = AdminFeatureStatus.parse(res.body);
    expect(status.environment).toBe('test');
    expect(status.flags.map((f) => f.id)).toEqual(FEATURE_FLAGS.map((f) => f.id));
    const room = status.flags.find((f) => f.id === 'photo_analysis')!;
    expect(room.defaults).toEqual({ local: true, staging: true, production: false });
    expect(room.backing).toEqual(['ai.capabilities#room_analysis']);
    // AHS-P05.1 (C9 option A): the web 3D editor keeps its stored switch everywhere (seed 140, off).
    const editor3d = status.flags.find((f) => f.id === 'editor_3d')!;
    expect(editor3d).toMatchObject({
      built: true,
      backing: ['features.editor_3d#enabled'],
      defaults: { local: false, staging: false, production: false },
      here: { state: 'off', source: 'switch' },
    });
    // EC-010: product matching is built, needs the catalogue and the AI redesign.
    const matching = status.flags.find((f) => f.id === 'product_matching')!;
    expect(matching).toMatchObject({ built: true, requires: ['catalogue', 'ai_redesign'] });
    // EC-006: product search is built and follows the catalogue.
    const search = status.flags.find((f) => f.id === 'product_search')!;
    expect(search).toMatchObject({ built: true, requires: ['catalogue'] });
    // EC-004: the catalogue is built on the BF-092 switch; 003a: web sign-in keeps its stored switch.
    const catalogue = status.flags.find((f) => f.id === 'catalogue')!;
    expect(catalogue).toMatchObject({ built: true, backing: ['features.plan_catalogue#enabled'] });
    const web = status.flags.find((f) => f.id === 'web_sign_in')!;
    expect(web).toMatchObject({ built: true, backing: ['features.web_member_signin#enabled'] });
    expect(web.defaults.staging).toBe(false);
    expect(status.flags.find((f) => f.id === 'vastu')?.override).toBe(false);
    expect(status.providers.find((p) => p.name === 'gemini')).toEqual({
      name: 'gemini',
      key_configured: true,
      adapter_built: true,
      allowed_here: true,
      enabled_in_settings: false,
      // ARD 03B (seed 055): gemini is the fallback of the room_edit route; G-11 (seed 073) puts
      // outpaint and enhance on the same route.
      used_by: ['image_enhance', 'image_outpaint', 'room_edit'],
    });
    expect(status.providers.find((p) => p.name === 'openai')?.key_configured).toBe(false);
    // ARD 03B: the new adapters' rows, with no key in the test env.
    expect(status.providers.find((p) => p.name === 'openai-image')).toEqual({
      name: 'openai-image',
      key_configured: false,
      adapter_built: true,
      allowed_here: false,
      enabled_in_settings: true,
      // G-11 (seed 073): outpaint, enhance and upscale share the room_edit route.
      used_by: ['image_enhance', 'image_outpaint', 'image_upscale', 'room_edit'],
    });
    expect(status.providers.find((p) => p.name === 'fal')).toEqual({
      name: 'fal',
      key_configured: false,
      adapter_built: true,
      allowed_here: false,
      enabled_in_settings: true,
      used_by: ['room_segment'],
    });
    expect(status.providers.find((p) => p.name === 'fake')).toMatchObject({
      key_configured: null,
      allowed_here: true,
    });
    // The test env sets GEMINI_API_KEY and the Gemini adapter is built (Wall Studio).
    expect(status.needs).toEqual({ ai_key: true, rate_source: false, vastu_source: true });
  });

  it('EC-016: the rate source is met only with both estimate switches on and a published card', async () => {
    await remember('features.plan_estimates', 'features.plan_estimates_display');
    const cookie = await staffSession(h, 'ops-ec016@tatva.test', 'ops');
    const needs = async () =>
      AdminFeatureStatus.parse(
        (await request(server()).get('/api/v1/admin/features').set('Cookie', cookie).expect(200))
          .body,
      ).needs.rate_source;
    const [card] = await h.db.sql<{ id: string }[]>`
      INSERT INTO rate_cards (title, source_kind, source_name, source_url, edition, city_slug,
                              effective_date, retrieved_on, review_by, band_method, licence_note,
                              status, published_at)
      VALUES ('TEST FIXTURE, not a rate', 'public_works_schedule', 'Fixture', 'https://example.test/f',
              'Fixture', 'gurugram', '2026-04-01', '2026-04-02', '2027-03-31', 'Fixture', 'Fixture',
              'published', now())
      RETURNING id`;
    try {
      // A published card alone is not enough: members may not see rupee bands yet.
      await setting('features.plan_estimates', { enabled: true });
      await setting('features.plan_estimates_display', { enabled: false });
      expect(await needs()).toBe(false);
      await setting('features.plan_estimates_display', { enabled: true });
      expect(await needs()).toBe(true);
      expect((await features()).cost_estimation?.missing ?? []).not.toContain('rate_source');
    } finally {
      await h.db.sql`DELETE FROM rate_cards WHERE id = ${card!.id}`;
    }
  });

  it('records who changed an override and why', async () => {
    const before = { overrides: {} };
    const after = { overrides: { design_canvas: false } };
    await h.db.sql`
      INSERT INTO audit_log (actor_type, action, entity_type, before, after, reason)
      VALUES ('system', 'settings.update', 'setting',
              ${JSON.stringify({ key: 'features.flags', value: before })}::jsonb,
              ${JSON.stringify({ key: 'features.flags', value: after })}::jsonb, 'walk found a crash')`;
    const cookie = await staffSession(h, 'ops@tatva.test', 'ops');
    const status = AdminFeatureStatus.parse(
      (await request(server()).get('/api/v1/admin/features').set('Cookie', cookie).expect(200))
        .body,
    );
    expect(status.flags.find((f) => f.id === 'design_canvas')?.last_change).toMatchObject({
      key: 'features.flags',
      reason: 'walk found a crash',
    });
    expect(status.flags.find((f) => f.id === 'collections')?.last_change).toBeNull();
  });

  it('is staff only', async () => {
    await request(server()).get('/api/v1/admin/features').expect(401);
  });
});
