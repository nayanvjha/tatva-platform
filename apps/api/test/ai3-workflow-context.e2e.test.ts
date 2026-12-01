import { createHash, randomUUID } from 'node:crypto';
import { FakeAdapter } from '@tatva/ai';
import { CreateTurnResponse, RoomPhotoSet, WorkspaceProject } from '@tatva/contracts';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createHarness, type Harness } from './harness';
import { bearer, memberFactory } from './member';

/**
 * AI3-05: the two inline Claude steps of the API (design_turn chat planning and design_spec
 * Improve) gain the workflow context block only when `ai.workflows.context` lists them, and record
 * one `workflow_context` event (ids and counts) after their run row. Files are rows only; nothing
 * touches object storage.
 */

let h: Harness;
let ho: { token: string; userId: string };
let routes: Record<string, Record<string, unknown>>;
let providers: Record<string, Record<string, unknown>>;

const server = () => h.app.getHttpServer();
const setting = (key: string, value: unknown) =>
  h.db
    .sql`INSERT INTO settings (key, value, description) VALUES (${key}, ${JSON.stringify(value)}::jsonb, 'test')
           ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`;
const post = (path: string, token: string) =>
  request(server()).post(`/api/v1${path}`).set(bearer(token)).set('Idempotency-Key', randomUUID());

async function project(m: { token: string; userId: string }) {
  const id = randomUUID();
  const key = `files/${id}/display.jpg`;
  await h.db.sql`
    INSERT INTO files (id, owner_user_id, purpose, visibility, storage_key, mime, size_bytes, width, height, sha256,
                       variants, variants_meta, scan_status, moderation_status, exif_stripped, upload_completed_at, source_kind)
    VALUES (${id}, ${m.userId}, 'ai_input', 'private', ${key}, 'image/jpeg', 2048, 1200, 900,
            ${createHash('sha256').update(id).digest('hex')},
            ${JSON.stringify({ original: key, display: key, thumb: key })}::jsonb,
            ${JSON.stringify({ display: { w: 1200, h: 900 } })}::jsonb,
            'clean', 'pending', true, now(), 'user_upload')`;
  const set = RoomPhotoSet.parse(
    (
      await post('/rooms/photo-sets', m.token)
        .send({ file_ids: [id] })
        .expect(201)
    ).body,
  );
  const p = WorkspaceProject.parse(
    (await post('/workspace/projects', m.token).send({ source_photo_set_id: set.id }).expect(201))
      .body,
  );
  const [v] = await h.db.sql<{ id: string }[]>`
    INSERT INTO redesign_versions (project_id, user_id, number, kind, file_id, original_file_id, made_with_ai)
    VALUES (${p.id}, ${m.userId}, 1, 'original', ${id}, ${id}, false) RETURNING id`;
  await h.db
    .sql`UPDATE design_projects SET current_redesign_version_id = ${v!.id} WHERE id = ${p.id}`;
  return { id: p.id, versionId: v!.id };
}

const events = (runId: string) =>
  h.db.sql<{ step: string; outcome: string; detail: Record<string, unknown> }[]>`
    SELECT step, outcome, detail FROM ai_run_events WHERE run_id = ${runId} AND step = 'workflow_context'`;

const stored = async (capability: string, version?: string) => {
  const [p] = await h.db.sql<{ system: string }[]>`
    SELECT system FROM ai_prompts WHERE capability = ${capability}::ai_capability
       AND ${version ? h.db.sql`version = ${version}` : h.db.sql`active`} LIMIT 1`;
  return p!.system;
};

const systems = () => {
  const spy = vi.spyOn(FakeAdapter.prototype, 'generateText');
  return {
    spy,
    of: (capability: string) =>
      spy.mock.calls
        .map((c) => c[0])
        .filter((r) => r.capability === capability)
        .map((r) => r.system),
  };
};

beforeAll(async () => {
  h = await createHarness({ valkeyDb: 11 });
  ho = await memberFactory(h, '98795')('Lata Menon', 'homeowner');
  const [n] = await h.db.sql<
    { id: string }[]
  >`SELECT id FROM legal_notices WHERE kind = 'ai_processing'`;
  await setting('features.ai', { enabled: true });
  const res = await post('/me/consents', ho.token).send({
    action: 'given',
    consents: [{ notice_id: n!.id, purposes: ['ai_processing'] }],
  });
  if (res.status >= 300) throw new Error(`consent ${res.status}`);
  const [r] = await h.db.sql<{ value: Record<string, Record<string, unknown>> }[]>`
    SELECT value FROM settings WHERE key = 'ai.routes'`;
  routes = {
    ...r!.value,
    room_redesign: { primary: 'fake', model_id: 'fake-image-1', region: 'local' },
    room_edit: { primary: 'fake', model_id: 'fake-image-1', region: 'local' },
    design_turn: { primary: 'fake', model_id: 'fake-text-1', region: 'local' },
    design_spec: { primary: 'fake', model_id: 'fake-text-1', region: 'local' },
  };
  const [p] = await h.db.sql<{ value: Record<string, Record<string, unknown>> }[]>`
    SELECT value FROM settings WHERE key = 'ai.providers'`;
  providers = { ...p!.value, fake: { enabled: true } };
  // One active instruction rule in a domain both workflows read (seed 093 rows are drafts).
  await h.db.sql`UPDATE ai_rules SET status = 'active' WHERE id = 'MAT-WET-01' AND version = 1`;
});

afterAll(async () => {
  if (h)
    await h.db.sql`UPDATE ai_rules SET status = 'draft' WHERE id = 'MAT-WET-01' AND version = 1`;
  await h?.close();
});

beforeEach(async () => {
  vi.restoreAllMocks();
  const rl = await h.valkey.keys('rl:*');
  if (rl.length) await h.valkey.del(...rl);
  await setting('features.ai', { enabled: true });
  await setting('features.flags', { overrides: {} });
  await setting('ai.capabilities', {
    room_analysis: true,
    room_redesign: true,
    room_edit: true,
    design_turn: true,
    design_spec: true,
  });
  await setting('ai.routes', routes);
  await setting('ai.providers', providers);
  await setting('ai.kill_switch', false);
  await setting('ai.paused_capabilities', []);
  await setting('ai.workflows.context', { enabled: false, capabilities: [] });
  await h.db.sql`DELETE FROM settings WHERE key IN ('ai.limits', 'ai.envelope_paise_month')`;
  await h.db
    .sql`UPDATE ai_runs SET status = 'cancelled' WHERE status IN ('queued', 'running', 'partial')`;
});

const say = (versionId: string, text: string) => ({
  text,
  version_id: versionId,
  nonce: randomUUID().replace(/-/g, ''),
});

describe('AI3-05 design_turn (chat planning)', () => {
  it('off: the system text is the stored prompt and no event is written', async () => {
    const s = systems();
    const p = await project(ho);
    const res = await post(`/workspace/projects/${p.id}/turns`, ho.token)
      .send(say(p.versionId, 'what wood suits a wet bathroom floor'))
      .expect(200);
    const { assistant_turn } = CreateTurnResponse.parse(res.body);
    expect(s.of('design_turn')).toEqual([await stored('design_turn')]);
    expect(await events(assistant_turn.run_id!)).toEqual([]);
  });

  it('on: the block follows the stored text and one event records workflow, step and counts', async () => {
    await setting('ai.workflows.context', { enabled: true, capabilities: ['design_turn'] });
    const s = systems();
    const p = await project(ho);
    const res = await post(`/workspace/projects/${p.id}/turns`, ho.token)
      .send(say(p.versionId, 'what wood suits a wet bathroom floor, oak maybe'))
      .expect(200);
    const { assistant_turn } = CreateTurnResponse.parse(res.body);
    const base = await stored('design_turn');
    const [first] = s.of('design_turn');
    expect(first!.startsWith(`${base}\n\n<tatva_rules>`)).toBe(true);
    expect(first).toContain('water-tolerant floor');
    const [e] = await events(assistant_turn.run_id!);
    expect(e).toMatchObject({ step: 'workflow_context', outcome: 'ok' });
    expect(e!.detail).toMatchObject({
      workflow_id: 'project_question',
      step_ids: ['answer'],
      context_added: true,
      rules: 1,
      outcome: 'ok',
    });
    expect(JSON.stringify(e!.detail)).not.toMatch(/water|oak/i);
  });
});

describe('AI3-05 design_spec (Improve)', () => {
  const improve = (id: string, prompt: string) =>
    post(`/workspace/projects/${id}/prompt-assist`, ho.token).send({ prompt });
  const lastRun = async () => {
    const [r] = await h.db.sql<{ id: string }[]>`
      SELECT id FROM ai_runs WHERE user_id = ${ho.userId} AND capability = 'design_spec'
       ORDER BY created_at DESC LIMIT 1`;
    return r!.id;
  };

  it('off: unchanged and no event; on for design_turn only: still unchanged', async () => {
    const p = await project(ho);
    for (const value of [
      { enabled: false, capabilities: ['design_spec'] },
      { enabled: true, capabilities: ['design_turn'] },
    ]) {
      await setting('ai.workflows.context', value);
      const s = systems();
      await improve(p.id, `warm oak bathroom ${randomUUID().slice(0, 8)}`).expect(200);
      expect(s.of('design_spec')).toEqual([await stored('design_spec', 'a1')]);
      expect(await events(await lastRun())).toEqual([]);
      vi.restoreAllMocks();
    }
  });

  it('on: the block follows the stored text and the event names room_redesign / brief', async () => {
    await setting('ai.workflows.context', { enabled: true, capabilities: ['design_spec'] });
    const s = systems();
    const p = await project(ho);
    await improve(p.id, 'a calm bathroom with wet area finishes').expect(200);
    const [first] = s.of('design_spec');
    expect(first!.startsWith(`${await stored('design_spec', 'a1')}\n\n<tatva_rules>`)).toBe(true);
    const [e] = await events(await lastRun());
    expect(e!.detail).toMatchObject({
      workflow_id: 'room_redesign',
      step_ids: ['brief'],
      context_added: true,
      rules: 1,
    });
  });
});
