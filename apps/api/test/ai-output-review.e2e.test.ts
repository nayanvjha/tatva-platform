import { randomUUID } from 'node:crypto';
import { ErrorEnvelope } from '@tatva/contracts';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { conversationKit } from './conversations';
import { createHarness, type Harness } from './harness';
import { bearer } from './member';
import { ADMIN_ORIGIN, staffSession } from './staff-session';

/**
 * ARD 13 (D-ARD-20, debt 15): an AI image that moderation has not approved stays with its owner.
 * Share links, approval for sharing, send to a professional, PNG export and save to a board answer
 * 409 `AI_OUTPUT_UNDER_REVIEW` (`checking` or `held`); a held image is not served even to its owner;
 * staff see AI images in the image review queue, and removing every image of a run gives its use
 * back once. File rows are written as J-12 and J-30 leave them (no object storage).
 */
let h: Harness;
let k: ReturnType<typeof conversationKit>;
let ho: { token: string; userId: string };
let pro: { token: string; userId: string; proId: string };
let conversationId: string;
let ops: string;

const server = () => h.app.getHttpServer();
const error = (body: unknown) => ErrorEnvelope.parse(body).error;
const setting = (key: string, value: unknown) =>
  h.db
    .sql`INSERT INTO settings (key, value, description) VALUES (${key}, ${JSON.stringify(value)}::jsonb, 'test')
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`;
const api = (method: 'get' | 'post', path: string, token: string) => {
  const agent = request(server());
  return agent[method](`/api/v1${path}`).set(bearer(token)).set('Idempotency-Key', randomUUID());
};

async function file(owner: string, purpose: 'ai_input' | 'ai_output', status: string) {
  const key = `files/${randomUUID()}`;
  const [row] = await h.db.sql<{ id: string }[]>`
    INSERT INTO files (owner_user_id, purpose, visibility, storage_key, mime, size_bytes, scan_status,
                       exif_stripped, moderation_status, variants, source_kind)
    VALUES (${owner}, ${purpose}, 'private', ${key}, 'image/jpeg', 10, 'clean', true,
            ${status}::moderation_status,
            ${JSON.stringify({ original: `${key}/o.jpg`, display: `${key}/display.jpg`, thumb: `${key}/thumb.jpg` })}::jsonb,
            ${purpose === 'ai_output' ? 'ai_output' : 'user_upload'})
    RETURNING id`;
  return row!.id;
}

/** A project with the photo (v1) and one AI version (v2) made by a finished run with one output. */
async function project(status: string) {
  const [p] = await h.db.sql<{ id: string }[]>`
    INSERT INTO design_projects (owner_user_id, title, room_type)
    VALUES (${ho.userId}, 'Study', 'study') RETURNING id`;
  const photo = await file(ho.userId, 'ai_input', 'pending');
  const made = await file(ho.userId, 'ai_output', status);
  const [run] = await h.db.sql<{ id: string }[]>`
    INSERT INTO ai_runs (user_id, capability, status, prompt_version, input_hash, consent_version,
                         data_left_india, started_at, finished_at)
    VALUES (${ho.userId}, 'room_redesign', 'done', 'c4', ${'a'.repeat(64)}, 'v1', false,
            now(), now()) RETURNING id`;
  const [out] = await h.db.sql<{ id: string }[]>`
    INSERT INTO ai_run_outputs (run_id, variant_index, file_id) VALUES (${run!.id}, 0, ${made})
    RETURNING id`;
  await h.db.sql`
    INSERT INTO redesign_versions (project_id, user_id, number, kind, file_id, original_file_id, made_with_ai)
    VALUES (${p!.id}, ${ho.userId}, 1, 'original', ${photo}, ${photo}, false)`;
  const [v2] = await h.db.sql<{ id: string }[]>`
    INSERT INTO redesign_versions (project_id, user_id, number, kind, file_id, original_file_id, made_with_ai, run_id)
    VALUES (${p!.id}, ${ho.userId}, 2, 'ai_redesign', ${made}, ${photo}, true, ${run!.id}) RETURNING id`;
  return { id: p!.id, v2: v2!.id, made, runId: run!.id, outputId: out!.id };
}

beforeAll(async () => {
  h = await createHarness({ valkeyDb: 11 });
  k = conversationKit(h, '9819');
  ho = await k.homeowner('Kavya Rao', 'homeowner');
  pro = await k.verifiedPro('Review Pro');
  await h.valkey.flushdb();
  conversationId = (await k.enquire(ho.token, pro.proId)).conversation.id;
  ops = await staffSession(h, 'ops-review@tatva.test', 'ops');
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
    design_brief: false,
    room_redesign: true,
    moodboard: false,
  });
});

describe('AI images under review stay with their owner (D-ARD-20)', () => {
  it.each([
    ['pending', 'checking'],
    ['flagged', 'held'],
    ['removed', 'held'],
  ])('a %s image: share, approve, send and export answer 409 %s', async (status, state) => {
    const p = await project(status);
    for (const res of [
      await api('post', `/rooms/versions/${p.v2}/shares`, ho.token).send({}),
      await api('post', `/rooms/versions/${p.v2}/approve`, ho.token).send({ confirm: true }),
      await api('post', `/rooms/versions/${p.v2}/send`, ho.token).send({
        conversation_id: conversationId,
      }),
      await api('post', `/rooms/versions/${p.v2}/exports`, ho.token).send({ kind: 'image' }),
    ]) {
      expect(res.status, JSON.stringify(res.body)).toBe(409);
      expect(error(res.body)).toMatchObject({
        code: 'AI_OUTPUT_UNDER_REVIEW',
        details: { state },
      });
    }
  });

  it('an approved image shares and exports as before', async () => {
    const p = await project('approved');
    await api('post', `/rooms/versions/${p.v2}/shares`, ho.token).send({}).expect(201);
    await api('post', `/rooms/versions/${p.v2}/exports`, ho.token)
      .send({ kind: 'image' })
      .expect(201);
  });

  it('a link made while approved stops showing the image once staff remove it', async () => {
    const p = await project('approved');
    const link = (
      await api('post', `/rooms/versions/${p.v2}/shares`, ho.token).send({}).expect(201)
    ).body as { token: string };
    await request(server()).get(`/api/v1/rooms/shared/${link.token}`).expect(200);
    await h.db.sql`UPDATE files SET moderation_status = 'pending' WHERE id = ${p.made}`;
    await request(server()).get(`/api/v1/rooms/shared/${link.token}`).expect(404);
  });

  it('GET /files/:id serves the owner an image being checked, never a held one', async () => {
    const checking = await project('pending');
    const res = await api('get', `/files/${checking.made}`, ho.token);
    // W0.07 (AC-07): was [200, 302]; GET /files/:id always answers a 302 to a signed link.
    expect(res.status).toBe(302);
    for (const status of ['flagged', 'removed']) {
      const held = await project(status);
      expect((await api('get', `/files/${held.made}`, ho.token)).status).toBe(404);
    }
  });
});

describe('staff image review queue with AI images (D-ARD-20)', () => {
  const admin = (method: 'get' | 'post', path: string) => {
    const agent = request(server());
    return agent[method](`/api/v1/admin${path}`)
      .set('Origin', ADMIN_ORIGIN)
      .set('Cookie', ops)
      .set('X-Action-Reason', 'Checking an AI image');
  };

  it('lists waiting AI images; approve makes it shareable, remove returns the use once', async () => {
    const a = await project('pending');
    const b = await project('pending');
    const queue = (await admin('get', '/files/review').expect(200)).body as {
      data: { file_id: string; purpose: string }[];
    };
    const ids = queue.data.filter((i) => i.purpose === 'ai_output').map((i) => i.file_id);
    expect(ids).toEqual(expect.arrayContaining([a.made, b.made]));

    await admin('post', `/files/${a.made}/moderation`).send({ decision: 'approve' }).expect(200);
    await api('post', `/rooms/versions/${a.v2}/shares`, ho.token).send({}).expect(201);

    const period = new Date(Math.floor(Date.now() / (30 * 86_400_000)) * 30 * 86_400_000)
      .toISOString()
      .slice(0, 10);
    await h.db.sql`DELETE FROM settings WHERE key = 'ai.limits'`;
    await h.db.sql`
      INSERT INTO ai_usage (user_id, capability, period_start, count)
      VALUES (${ho.userId}, 'room_redesign', ${period}::date, 3)
      ON CONFLICT (user_id, capability, period_start) DO UPDATE SET count = 3`;
    await admin('post', `/files/${b.made}/moderation`).send({ decision: 'remove' }).expect(200);
    const [u] = await h.db.sql<{ count: number }[]>`
      SELECT count FROM ai_usage WHERE user_id = ${ho.userId} AND capability = 'room_redesign'
         AND period_start = ${period}::date`;
    expect(u!.count).toBe(2);
    const [run] = await h.db.sql<{ output: unknown; progress: unknown }[]>`
      SELECT output, progress FROM ai_runs WHERE id = ${b.runId}`;
    const json = (v: unknown) =>
      (typeof v === 'string' ? JSON.parse(v) : v) as Record<string, unknown>;
    expect(json(run!.output).usage_returned).toBe(true);
    expect(json(run!.progress).use_returned).toBe(true);
    const res = await api('post', `/rooms/versions/${b.v2}/shares`, ho.token).send({});
    expect(error(res.body)).toMatchObject({
      code: 'AI_OUTPUT_UNDER_REVIEW',
      details: { state: 'held' },
    });
  });
});
