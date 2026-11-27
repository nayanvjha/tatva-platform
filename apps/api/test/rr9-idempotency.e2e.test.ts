import { createHash, randomUUID } from 'node:crypto';
import { CreateTurnResponse, RoomPhotoSet, WorkspaceProject, WorkspaceRun } from '@tatva/contracts';
import request from 'supertest';
import type { AiRegistry } from '@tatva/ai';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { AI_REGISTRY } from '../src/modules/ai/registry.token';
import { createHarness, type Harness } from './harness';
import { bearer, memberFactory } from './member';

/**
 * RR-9 (reliability): a repeated chat message or Generate (double tap, a network retry that lands
 * while the first request is still being answered) gives one run and one use. Files are rows as
 * J-12 leaves them (no object storage); image runs stay queued (no worker here).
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
const nonce = () => randomUUID().replace(/-/g, '');

async function file(owner: string) {
  const id = randomUUID();
  const key = `files/${id}/display.jpg`;
  await h.db.sql`
    INSERT INTO files (id, owner_user_id, purpose, visibility, storage_key, mime, size_bytes, width, height, sha256,
                       variants, variants_meta, scan_status, moderation_status, exif_stripped, upload_completed_at, source_kind)
    VALUES (${id}, ${owner}, 'ai_input'::file_purpose, 'private', ${key}, 'image/jpeg', 2048, 1200, 900,
            ${createHash('sha256').update(id).digest('hex')},
            ${JSON.stringify({ original: key, display: key, thumb: key })}::jsonb,
            ${JSON.stringify({ display: { w: 1200, h: 900 } })}::jsonb,
            'clean', 'pending', true, now(), 'user_upload')`;
  return id;
}

/** A workspace project with its photo as version 1 (current). */
async function project(m: { token: string; userId: string }) {
  const photo = await file(m.userId);
  const set = RoomPhotoSet.parse(
    (
      await post('/rooms/photo-sets', m.token)
        .send({ file_ids: [photo] })
        .expect(201)
    ).body,
  );
  const p = WorkspaceProject.parse(
    (await post('/workspace/projects', m.token).send({ source_photo_set_id: set.id }).expect(201))
      .body,
  );
  const [v] = await h.db.sql<{ id: string }[]>`
    INSERT INTO redesign_versions (project_id, user_id, number, kind, file_id, original_file_id, made_with_ai)
    VALUES (${p.id}, ${m.userId}, 1, 'original', ${photo}, ${photo}, false) RETURNING id`;
  await h.db
    .sql`UPDATE design_projects SET current_redesign_version_id = ${v!.id} WHERE id = ${p.id}`;
  return { id: p.id, versionId: v!.id };
}

async function count(sqlText: 'turns' | 'design_turn' | 'room_redesign', projectId: string) {
  if (sqlText === 'turns') {
    const [r] = await h.db.sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM workspace_turns WHERE project_id = ${projectId}`;
    return r!.n;
  }
  const [r] = await h.db.sql<{ n: number }[]>`
    SELECT count(*)::int AS n FROM ai_runs
     WHERE capability = ${sqlText}::ai_capability
       AND (project_id = ${projectId} OR params->>'project_id' = ${projectId})`;
  return r!.n;
}

async function designTurnUses(userId: string) {
  const [r] = await h.db.sql<{ n: number }[]>`
    SELECT coalesce(sum(count), 0)::int AS n FROM ai_usage
     WHERE user_id = ${userId} AND capability = 'design_turn'`;
  return r!.n;
}

beforeAll(async () => {
  h = await createHarness({ valkeyDb: 9 });
  const member = memberFactory(h, '98794');
  ho = await member('Asha Menon', 'homeowner');
  const [n] = await h.db.sql<
    { id: string }[]
  >`SELECT id FROM legal_notices WHERE kind = 'ai_processing'`;
  await setting('features.ai', { enabled: true });
  const c = await post('/me/consents', ho.token).send({
    action: 'given',
    consents: [{ notice_id: n!.id, purposes: ['ai_processing'] }],
  });
  if (c.status >= 300) throw new Error(`consent ${c.status}`);
  const [r] = await h.db.sql<{ value: Record<string, Record<string, unknown>> }[]>`
    SELECT value FROM settings WHERE key = 'ai.routes'`;
  routes = {
    ...r!.value,
    room_redesign: { primary: 'fake', model_id: 'fake-image-1', region: 'local' },
    room_edit: { primary: 'fake', model_id: 'fake-image-1', region: 'local' },
    room_segment: { primary: 'fake', model_id: 'fake-seg-1', region: 'local' },
    design_turn: { primary: 'fake', model_id: 'fake-text-1', region: 'local' },
  };
  const [p] = await h.db.sql<{ value: Record<string, Record<string, unknown>> }[]>`
    SELECT value FROM settings WHERE key = 'ai.providers'`;
  providers = { ...p!.value, fake: { enabled: true } };
});

afterAll(async () => {
  await h?.close();
});

beforeEach(async () => {
  const rl = await h.valkey.keys('rl:*');
  if (rl.length) await h.valkey.del(...rl);
  await setting('features.ai', { enabled: true });
  await setting('features.flags', { overrides: {} });
  await setting('ai.capabilities', {
    room_analysis: true,
    room_redesign: true,
    room_edit: true,
    room_segment: true,
    design_turn: true,
  });
  await setting('ai.routes', routes);
  await setting('ai.providers', providers);
  await setting('ai.kill_switch', false);
  await setting('ai.paused_capabilities', []);
  await setting('ai.workspace', {
    max_concepts: 4,
    max_references: 3,
    prompt_max_chars: 1000,
    edit_feather_px: 8,
  });
  await h.db.sql`DELETE FROM settings WHERE key IN ('ai.limits', 'ai.envelope_paise_month')`;
  await h.db
    .sql`UPDATE ai_runs SET status = 'cancelled' WHERE status IN ('queued', 'running', 'partial')`;
});

afterEach(() => {
  vi.restoreAllMocks();
});

/** Slows the fake planner, so a second request arrives while the first is still being answered. */
function slowPlanner(ms: number) {
  const registry = h.app.get<AiRegistry>(AI_REGISTRY);
  const fake = registry.resolve('design_turn', routes, providers as never).primary;
  const original = fake.generateText.bind(fake);
  return vi.spyOn(fake, 'generateText').mockImplementation(async (req) => {
    await new Promise((r) => setTimeout(r, ms));
    return original(req);
  });
}

describe('RR-9: chat turns with the same nonce', () => {
  it('a retry after the answer replays the same turns and uses nothing more', async () => {
    const p = await project(ho);
    const body = {
      text: 'make it Japandi with more plants',
      version_id: p.versionId,
      nonce: nonce(),
    };
    const before = await designTurnUses(ho.userId);
    const a = await post(`/workspace/projects/${p.id}/turns`, ho.token).send(body).expect(200);
    const b = await post(`/workspace/projects/${p.id}/turns`, ho.token).send(body).expect(200);
    expect(b.headers['idempotent-replayed']).toBe('true');
    expect(b.body).toEqual(a.body);
    expect(await count('turns', p.id)).toBe(2);
    expect(await count('design_turn', p.id)).toBe(1);
    expect(await count('room_redesign', p.id)).toBe(1);
    expect((await designTurnUses(ho.userId)) - before).toBe(1);
  });

  it(
    'a double tap (both requests in flight together) gives one pair of turns, one run, one use',
    { repeats: 3 },
    async () => {
      const p = await project(ho);
      const spy = slowPlanner(400);
      const body = {
        text: 'make it Japandi with more plants',
        version_id: p.versionId,
        nonce: nonce(),
      };
      const before = await designTurnUses(ho.userId);
      const [a, b] = await Promise.all([
        post(`/workspace/projects/${p.id}/turns`, ho.token).send(body),
        post(`/workspace/projects/${p.id}/turns`, ho.token).send(body),
      ]);
      expect([a.status, b.status]).toEqual([200, 200]);
      const ta = CreateTurnResponse.parse(a.body);
      const tb = CreateTurnResponse.parse(b.body);
      expect(tb.member_turn.id).toBe(ta.member_turn.id);
      expect(tb.assistant_turn.id).toBe(ta.assistant_turn.id);
      expect(
        [a.headers['idempotent-replayed'], b.headers['idempotent-replayed']].filter(Boolean),
      ).toEqual(['true']);
      expect(await count('turns', p.id)).toBe(2);
      expect(await count('design_turn', p.id)).toBe(1);
      expect(await count('room_redesign', p.id)).toBe(1);
      expect((await designTurnUses(ho.userId)) - before).toBe(1);
      // Only one request reached the planner.
      expect(spy).toHaveBeenCalledTimes(1);
    },
  );
});

describe('RR-9: Generate pressed twice', () => {
  const generate = (projectId: string, body: Record<string, unknown>) =>
    post(`/workspace/projects/${projectId}/generations`, ho.token).send(body);

  it('two presses in flight together answer the same run', { repeats: 3 }, async () => {
    const p = await project(ho);
    const body = { settings: { prompt: 'Light oak floor', preservation: 'flexible' }, concepts: 2 };
    const [a, b] = await Promise.all([generate(p.id, body), generate(p.id, body)]);
    expect([a.status, b.status]).toEqual([202, 202]);
    expect(WorkspaceRun.parse(b.body).run_id).toBe(WorkspaceRun.parse(a.body).run_id);
    expect(await count('room_redesign', p.id)).toBe(1);
  });
});

describe('RR-9: Change one part pressed twice', () => {
  it(
    'two presses with the same nonce in flight together answer the same edit and run',
    { repeats: 3 },
    async () => {
      const p = await project(ho);
      const body = {
        base_version_id: p.versionId,
        kind: 'material',
        instruction: 'light oak floor',
        selection: { kind: 'box', x: 0.2, y: 0.6, w: 0.6, h: 0.3, mode: 'paint' },
        nonce: nonce(),
      };
      const [a, b] = await Promise.all([
        post(`/workspace/projects/${p.id}/edits`, ho.token).send(body),
        post(`/workspace/projects/${p.id}/edits`, ho.token).send(body),
      ]);
      expect([a.status, b.status]).toEqual([202, 202]);
      const ea = a.body as { edit_id: string; run_id: string };
      const eb = b.body as { edit_id: string; run_id: string };
      expect(eb).toEqual(ea);
      const [n] = await h.db.sql<{ edits: number; runs: number }[]>`
      SELECT (SELECT count(*)::int FROM workspace_edits WHERE project_id = ${p.id}) AS edits,
             (SELECT count(*)::int FROM ai_runs WHERE capability = 'room_edit' AND params->>'project_id' = ${p.id}) AS runs`;
      expect(n).toEqual({ edits: 1, runs: 1 });
    },
  );
});
