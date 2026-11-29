import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { UserActor } from '../src/common/access/current-user.decorator';
import { AiGatewayService } from '../src/modules/ai/gateway.service';
import { createHarness, type Harness } from './harness';
import { bearer, memberFactory } from './member';

/**
 * ARD 03A (D-ARD-06, D-ARD-07): one active run per member per capability plus the
 * `ai.max_active_runs_per_user` cap, and `GET /files/{id}` never serving an `ai_master`.
 */

let h: Harness;
let gateway: AiGatewayService;
let ho: { token: string; userId: string };
let aiNoticeId: string;

const server = () => h.app.getHttpServer();
const actor = (userId: string) => ({ kind: 'user', userId }) as unknown as UserActor;
const setting = (key: string, value: unknown) =>
  h.db
    .sql`INSERT INTO settings (key, value, description) VALUES (${key}, ${JSON.stringify(value)}::jsonb, 'test')
           ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`;

async function file(purpose: 'ai_output' | 'ai_master'): Promise<string> {
  const id = randomUUID();
  const key = `files/${id}/display.jpg`;
  await h.db.sql`
    INSERT INTO files (id, owner_user_id, purpose, visibility, storage_key, mime, size_bytes, width, height, sha256,
                       variants, scan_status, moderation_status, exif_stripped, upload_completed_at, source_kind)
    VALUES (${id}, ${ho.userId}, ${purpose}::file_purpose, 'private', ${key}, 'image/jpeg', 100, 10, 10, ${'c'.repeat(64)},
            ${JSON.stringify({ original: key, display: key, thumb: key })}::jsonb, 'clean', 'pending', true, now(),
            'ai_output')`;
  return id;
}

beforeAll(async () => {
  h = await createHarness({ valkeyDb: 12 });
  gateway = h.app.get(AiGatewayService);
  ho = await memberFactory(h, '9879')('Kavya Iyer', 'homeowner');
  const [n] = await h.db.sql<
    { id: string }[]
  >`SELECT id FROM legal_notices WHERE kind = 'ai_processing'`;
  aiNoticeId = n!.id;
  await setting('features.ai', { enabled: true });
  await request(server())
    .post('/api/v1/me/consents')
    .set(bearer(ho.token))
    .set('Idempotency-Key', randomUUID())
    .send({ action: 'given', consents: [{ notice_id: aiNoticeId, purposes: ['ai_processing'] }] })
    .expect((res) => {
      if (res.status >= 300) throw new Error(`consent ${res.status}`);
    });
});

afterAll(async () => {
  await h?.close();
});

beforeEach(async () => {
  await h.db.sql`DELETE FROM ai_runs`;
  await setting('ai.capabilities', {
    room_analysis: true,
    design_brief: true,
    room_redesign: true,
    moodboard: true,
  });
  await setting('ai.kill_switch', false);
  await setting('ai.paused_capabilities', []);
  await setting('ai.max_active_runs_per_user', 3);
  await h.db.sql`DELETE FROM settings WHERE key IN ('ai.limits', 'ai.envelope_paise_month')`;
});

describe('active-run rule (D-ARD-06)', () => {
  it('a reading and a redesign queue together; a second redesign is refused as same_capability', async () => {
    const reading = await gateway.createRun(actor(ho.userId), {
      capability: 'room_analysis',
      inputFileIds: [],
      params: { n: 1 },
    });
    const redesign = await gateway.createRun(actor(ho.userId), {
      capability: 'room_redesign',
      inputFileIds: [],
      params: { n: 2 },
    });
    expect(reading.replayed).toBe(false);
    expect(redesign.replayed).toBe(false);
    await expect(
      gateway.createRun(actor(ho.userId), {
        capability: 'room_redesign',
        inputFileIds: [],
        params: { n: 3 },
      }),
    ).rejects.toMatchObject({
      code: 'AI_RUN_IN_PROGRESS',
      details: { reason: 'same_capability', capability: 'room_redesign' },
    });
  });

  it('a fourth active capability over the cap of 3 is refused as max_active', async () => {
    for (const capability of ['room_analysis', 'room_redesign', 'design_brief'] as const) {
      await gateway.createRun(actor(ho.userId), {
        capability,
        inputFileIds: [],
        params: { capability },
      });
    }
    await expect(
      gateway.createRun(actor(ho.userId), {
        capability: 'moodboard',
        inputFileIds: [],
        params: { m: 1 },
      }),
    ).rejects.toMatchObject({
      code: 'AI_RUN_IN_PROGRESS',
      details: { reason: 'max_active', limit: 3 },
    });
    const [n] = await h.db.sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM ai_runs WHERE user_id = ${ho.userId} AND status = 'queued'`;
    expect(n!.n).toBe(3);
  });
});

describe('masters are never served (D-ARD-07)', () => {
  it('GET /files/{master} answers 404 for the owner; the tagged output is served', async () => {
    const master = await file('ai_master');
    const output = await file('ai_output');
    await request(server()).get(`/api/v1/files/${master}`).set(bearer(ho.token)).expect(404);
    await request(server())
      .get(`/api/v1/files/${master}?variant=original`)
      .set(bearer(ho.token))
      .expect(404);
    await request(server()).get(`/api/v1/files/${output}`).set(bearer(ho.token)).expect(302);
  });
});
