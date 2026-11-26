import { createHash, randomUUID } from 'node:crypto';
import { FAKE_OUTPUTS, FAKE_ROOM_V3 } from '@tatva/ai';
import {
  ErrorEnvelope,
  ROOM_ANALYSIS_V3_JSON_SCHEMA,
  RoomPhotoSet,
  RoomReadingFindings,
  RoomReadingV3,
  WorkspaceProject,
  WorkspaceReading,
  deriveRoomFindings,
} from '@tatva/contracts';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from './harness';
import { bearer, memberFactory } from './member';

/**
 * ARD 05: the workspace room reading (`POST` and `PATCH /workspace/projects/:id/reading`, and
 * `reading` in `GET /workspace/projects/:id`). Photos are file rows as J-12 leaves them with a passed
 * intake check, so nothing writes to object storage (local SeaweedFS hangs). J-30 is stood in for by
 * writing the run and its `room_findings` row as the worker does for a p3 reading; the worker's own
 * write is tested in `apps/worker/test/ard-room-reading.test.ts`.
 */

let h: Harness;
let ho: { token: string; userId: string };
let other: { token: string; userId: string };
let aiNotice: string;

const server = () => h.app.getHttpServer();
const code = (body: unknown) => ErrorEnvelope.parse(body).error.code;
const setting = (key: string, value: unknown) =>
  h.db
    .sql`INSERT INTO settings (key, value, description) VALUES (${key}, ${JSON.stringify(value)}::jsonb, 'test')
           ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`;
const api = (method: 'get' | 'post' | 'patch', path: string, token: string) => {
  const agent = request(server());
  return agent[method](`/api/v1${path}`).set(bearer(token)).set('Idempotency-Key', randomUUID());
};

/** A clean `ai_input` photo with a passed intake check, as the intake route leaves it. */
async function photo(owner: string, opts: { intake?: boolean } = {}): Promise<string> {
  const id = randomUUID();
  const key = `files/${id}/display.jpg`;
  await h.db.sql`
    INSERT INTO files (id, owner_user_id, purpose, visibility, storage_key, mime, size_bytes, width, height, sha256,
                       variants, scan_status, moderation_status, exif_stripped, upload_completed_at, source_kind)
    VALUES (${id}, ${owner}, 'ai_input', 'private', ${key}, 'image/jpeg', 2048, 2000, 1500,
            ${createHash('sha256').update(id).digest('hex')},
            ${JSON.stringify({ original: key, display: key, thumb: key })}::jsonb, 'clean', 'pending', true, now(),
            'user_upload')`;
  if (opts.intake === false) return id;
  await h.db.sql`
    INSERT INTO ai_runs (user_id, capability, status, provider, model_id, region, prompt_version, input_hash,
                         input_file_ids, params, output, consent_version, data_left_india, finished_at)
    VALUES (${owner}, 'room_analysis', 'done', 'fake', 'fake-vision-1', 'local', 'p3',
            ${createHash('sha256').update(`intake:${id}`).digest('hex')}, ${`{${id}}`}::uuid[],
            '{"stage":"intake"}'::jsonb, '{"refusal":null,"warnings":[]}'::jsonb, 'ai-processing-0', false, now())`;
  return id;
}

async function newProject(
  m: { token: string; userId: string },
  opts: { intake?: boolean } = {},
): Promise<WorkspaceProject> {
  const files = [await photo(m.userId, opts), await photo(m.userId, opts)];
  const set = RoomPhotoSet.parse(
    (await api('post', '/rooms/photo-sets', m.token).send({ file_ids: files }).expect(201)).body,
  );
  const res = await api('post', '/workspace/projects', m.token)
    .send({ source_photo_set_id: set.id })
    .expect(201);
  return WorkspaceProject.parse(res.body);
}

const start = (token: string, id: string, body: Record<string, unknown> = {}) =>
  api('post', `/workspace/projects/${id}/reading`, token).send({ accept_warnings: true, ...body });
const edit = (token: string, id: string, body: Record<string, unknown>) =>
  api('patch', `/workspace/projects/${id}/reading`, token).send(body);
const project = async (token: string, id: string) =>
  WorkspaceProject.parse((await api('get', `/workspace/projects/${id}`, token).expect(200)).body);

/** J-30's result for a p3 reading on the fake adapter (ok.png reading). */
async function finishReading(runId: string) {
  await h.db.sql`
    UPDATE ai_runs SET status = 'done', output = ${JSON.stringify(FAKE_OUTPUTS.room_analysis)}::jsonb,
           finished_at = now(), progress = '{"stage":"storing"}'::jsonb
     WHERE id = ${runId}`;
  await h.db.sql`
    INSERT INTO room_findings (run_id, details, provenance, analysis, analysis_version)
    VALUES (${runId}, ${JSON.stringify(deriveRoomFindings(FAKE_ROOM_V3))}::jsonb,
            ${JSON.stringify({ source: 'photos', photo_count: 2, calibrated: false, measurements: 'none' })}::jsonb,
            ${JSON.stringify(FAKE_ROOM_V3)}::jsonb, 3)`;
}

async function failReading(runId: string) {
  await h.db.sql`
    UPDATE ai_runs SET status = 'failed', error_code = 'EMPTY_OUTPUT', finished_at = now(),
           progress = '{"stage":"validating","use_returned":true}'::jsonb
     WHERE id = ${runId}`;
}

beforeAll(async () => {
  h = await createHarness({ valkeyDb: 7 });
  const member = memberFactory(h, '98713');
  ho = await member('Kavya Rao', 'homeowner');
  other = await member('Rohan Das', 'homeowner');
  const [n] = await h.db.sql<{ id: string }[]>`
    SELECT id FROM legal_notices WHERE kind = 'ai_processing'`;
  aiNotice = n!.id;
  await setting('features.ai', { enabled: true });
  for (const m of [ho, other]) {
    await api('post', '/me/consents', m.token)
      .send({ action: 'given', consents: [{ notice_id: aiNotice, purposes: ['ai_processing'] }] })
      .expect((r) => expect(r.status).toBeLessThan(300));
  }
  const [r] = await h.db.sql<{ value: Record<string, unknown> }[]>`
    SELECT value FROM settings WHERE key = 'ai.routes'`;
  await setting('ai.routes', {
    ...r!.value,
    room_analysis: { primary: 'fake', model_id: 'fake-vision-1', region: 'local' },
  });
  const [p] = await h.db.sql<{ value: Record<string, unknown> }[]>`
    SELECT value FROM settings WHERE key = 'ai.providers'`;
  await setting('ai.providers', { ...p!.value, fake: { enabled: true } });
  // The recorded staging statement (prompt 05 section E.11), on the temp database.
  await h.db.sql.begin(async (tx) => {
    await tx`UPDATE ai_prompts SET active = false WHERE capability = 'room_analysis' AND active`;
    await tx`UPDATE ai_prompts SET active = true WHERE capability = 'room_analysis' AND version = 'p3'`;
  });
});

afterAll(async () => {
  await h?.close();
});

beforeEach(async () => {
  const rl = await h.valkey.keys('rl:*');
  if (rl.length) await h.valkey.del(...rl);
  await setting('features.flags', { overrides: {} });
  await setting('ai.capabilities', {
    room_analysis: true,
    design_brief: false,
    room_redesign: false,
    moodboard: false,
  });
  await h.db.sql`DELETE FROM settings WHERE key IN ('ai.limits', 'ai.envelope_paise_month')`;
  await h.db
    .sql`UPDATE ai_runs SET status = 'cancelled' WHERE status IN ('queued', 'running', 'partial')`;
});

describe('seed 062', () => {
  it('holds room_analysis p3 with the v3 schema (inactive in the seed)', async () => {
    const [row] = await h.db.sql<{ schema: unknown }[]>`
      SELECT schema FROM ai_prompts WHERE capability = 'room_analysis' AND version = 'p3'`;
    expect(row!.schema).toEqual(ROOM_ANALYSIS_V3_JSON_SCHEMA);
  });
});

describe('workspace reading', () => {
  it('starts, replays the same nonce, refuses a second while active, then reads again after a failure', async () => {
    const p = await newProject(ho);
    expect(p.reading).toBeNull();

    const first = await start(ho.token, p.id).expect(202);
    const r1 = WorkspaceReading.parse(first.body);
    expect(r1).toMatchObject({ status: 'queued', version: 3, prompt_version: 'p3', v3: null });
    expect(first.headers['idempotent-replayed']).toBeUndefined();

    const again = await start(ho.token, p.id).expect(202);
    expect(WorkspaceReading.parse(again.body).run_id).toBe(r1.run_id);
    expect(again.headers['idempotent-replayed']).toBe('true');

    const busy = await start(ho.token, p.id, { nonce: randomUUID() });
    expect(busy.status).toBe(409);
    expect(code(busy.body)).toBe('AI_RUN_IN_PROGRESS');

    // The project payload carries the reading, and the draft PATCH keeps the link.
    await api('patch', `/workspace/projects/${p.id}`, ho.token)
      .send({ settings: { room_type: 'living' } })
      .expect(200);
    const after = await project(ho.token, p.id);
    expect(after.reading?.run_id).toBe(r1.run_id);
    expect(after.settings).toEqual({ room_type: 'living' });

    await failReading(r1.run_id);
    const failed = (await project(ho.token, p.id)).reading!;
    expect(failed).toMatchObject({ status: 'failed', can_retry: true, use_returned: true });

    const nonce = randomUUID();
    const retry = await start(ho.token, p.id, { nonce }).expect(202);
    const r2 = WorkspaceReading.parse(retry.body);
    expect(r2.run_id).not.toBe(r1.run_id);
    const replay = await start(ho.token, p.id, { nonce }).expect(202);
    expect(WorkspaceReading.parse(replay.body).run_id).toBe(r2.run_id);
    expect(replay.headers['idempotent-replayed']).toBe('true');
    const [stored] = await h.db.sql<
      { nonce: string }[]
    >`SELECT nonce FROM ai_runs WHERE id = ${r2.run_id}`;
    expect(stored!.nonce).toBe(nonce);
  });

  it('AIA-1 (W2): reads a fresh own photo whose moderation is pending and has no intake check', async () => {
    const p = await newProject(ho, { intake: false });
    const [f] = await h.db.sql<{ moderation_status: string; scan_status: string }[]>`
      SELECT moderation_status::text AS moderation_status, scan_status::text AS scan_status
        FROM files WHERE id = ${p.source_file_id}`;
    expect(f).toEqual({ moderation_status: 'pending', scan_status: 'clean' });
    const res = await start(ho.token, p.id).expect(202);
    expect(WorkspaceReading.parse(res.body)).toMatchObject({ status: 'queued', version: 3 });
  });

  it('AIA-1 (W2): still refuses a flagged, removed, unscanned or unstripped photo, and other people', async () => {
    const cases: [string, string][] = [
      ["moderation_status = 'flagged'", 'moderation'],
      ["moderation_status = 'removed'", 'moderation'],
      ["scan_status = 'pending'", 'not_scanned'],
      ['exif_stripped = false', 'not_stripped'],
    ];
    for (const [change, reason] of cases) {
      const p = await newProject(ho, { intake: false });
      await h.db.sql.unsafe(
        `UPDATE files SET ${change} WHERE id IN (
           SELECT file_id FROM room_photo_set_files WHERE set_id = $1)`,
        [p.source_photo_set_id],
      );
      const res = await start(ho.token, p.id);
      expect(res.status).toBe(422);
      expect(ErrorEnvelope.parse(res.body).error).toMatchObject({
        code: 'FILE_NOT_READY',
        details: { reason },
      });
    }
    const mine = await newProject(ho, { intake: false });
    expect((await start(other.token, mine.id)).status).toBe(404);
  });

  it('a done current reading shows v3, words and summary, and is not read again', async () => {
    const p = await newProject(ho);
    const r = WorkspaceReading.parse((await start(ho.token, p.id).expect(202)).body);
    await finishReading(r.run_id);
    const reading = (await project(ho.token, p.id)).reading!;
    expect(reading).toMatchObject({ status: 'done', version: 3, can_retry: false, refusal: null });
    expect(RoomReadingV3.parse(reading.v3)).toEqual(FAKE_ROOM_V3);
    expect(reading.summary[0]).toBe('A living room seen at eye level from a corner.');
    for (const line of reading.summary) expect(line).not.toMatch(/\d|%/);
    const refused = await start(ho.token, p.id, { nonce: randomUUID() });
    expect(refused.status).toBe(409);
    expect(code(refused.body)).toBe('INVALID_STATE');
  });

  it('edits change only user_edits.v3; the summary follows; the old route still parses (acceptance 6, 9)', async () => {
    const p = await newProject(ho);
    const r = WorkspaceReading.parse((await start(ho.token, p.id).expect(202)).body);
    const early = await edit(ho.token, p.id, { room_type: 'study' });
    expect(early.status).toBe(409);
    await finishReading(r.run_id);

    const res = await edit(ho.token, p.id, {
      room_type: 'study',
      floor: { material: 'marble' },
      furniture: { add: ['bench'], remove: ['sofa'] },
    }).expect(200);
    const edited = WorkspaceReading.parse(res.body);
    expect(edited.edits).toMatchObject({ room_type: 'study', floor: { material: 'marble' } });
    expect(edited.summary[0]).toBe('A study seen at eye level from a corner.');
    expect(edited.summary).toContain('The floor looks like polished marble.');
    // A second edit merges into the first.
    const more = WorkspaceReading.parse(
      (await edit(ho.token, p.id, { camera: { height: 'high' } }).expect(200)).body,
    );
    expect(more.edits).toMatchObject({ room_type: 'study', camera: { height: 'high' } });

    const [row] = await h.db.sql<{ analysis: unknown; user_edits: Record<string, unknown> }[]>`
      SELECT analysis, user_edits FROM room_findings WHERE run_id = ${r.run_id}`;
    expect(row!.analysis).toEqual(FAKE_ROOM_V3);
    expect(Object.keys(row!.user_edits)).toEqual(['v3']);

    const unknown = await edit(ho.token, p.id, { furniture: { add: ['flying-carpet'] } });
    expect(unknown.status).toBe(400);
    expect((await edit(ho.token, p.id, {})).status).toBe(400);

    // Installed app builds read the old route strictly: no `v3` in its edits.
    const old = await api('get', `/rooms/readings/${r.run_id}`, ho.token).expect(200);
    const parsed = RoomReadingFindings.parse(old.body);
    expect(parsed.details?.openings).toHaveLength(3);
    expect('v3' in parsed.edits).toBe(false);
    // An old-route correction keeps the workspace edits.
    await api('patch', `/rooms/readings/${r.run_id}`, ho.token)
      .send({ walls_visible: 'two' })
      .expect(200);
    const [kept] = await h.db.sql<{ user_edits: Record<string, unknown> }[]>`
      SELECT user_edits FROM room_findings WHERE run_id = ${r.run_id}`;
    expect(kept!.user_edits).toMatchObject({ walls_visible: 'two', v3: { room_type: 'study' } });
  });

  it('AIA-6: with room type Auto, Vastu follows the project reading and the member correction', async () => {
    const p = await newProject(ho);
    const r = WorkspaceReading.parse((await start(ho.token, p.id).expect(202)).body);
    await finishReading(r.run_id);
    const on = WorkspaceProject.parse(
      (
        await api('patch', `/workspace/projects/${p.id}`, ho.token)
          .send({ settings: { room_type: 'auto', vastu: 'on' } })
          .expect(200)
      ).body,
    );
    // The reading saw a living room: the room type is in the payload at reading.v3.
    expect(on.reading!.v3!.room_type_guess).toBe('living');
    expect(on.vastu!.lines).toEqual([]);
    await edit(ho.token, p.id, { room_type: 'kitchen' }).expect(200);
    const kitchen = await project(ho.token, p.id);
    expect(kitchen.reading!.edits.room_type).toBe('kitchen');
    expect(kitchen.vastu!.lines[0]).toBe(
      'Commonly cited in Vastu: Kitchen in the south-east part of the home.',
    );
  });

  it('answers 404 to another member and while the workspace is off', async () => {
    const p = await newProject(ho);
    await start(ho.token, p.id).expect(202);
    for (const res of [
      await start(other.token, p.id),
      await edit(other.token, p.id, { room_type: 'study' }),
    ]) {
      expect(res.status).toBe(404);
      expect(code(res.body)).toBe('NOT_FOUND');
    }
    await setting('features.flags', { overrides: { ai_workspace: false } });
    expect((await start(ho.token, p.id)).status).toBe(404);
    expect((await edit(ho.token, p.id, { room_type: 'study' })).status).toBe(404);
    expect((await api('post', '/workspace/projects/not-a-uuid/reading', ho.token)).status).toBe(
      404,
    );
  });

  it('a switched-off capability answers 503 AI_DISABLED and starts nothing', async () => {
    const p = await newProject(ho);
    await setting('ai.capabilities', {
      room_analysis: false,
      design_brief: false,
      room_redesign: false,
      moodboard: false,
    });
    const res = await start(ho.token, p.id);
    expect(res.status).toBe(503);
    expect(code(res.body)).toBe('AI_DISABLED');
    expect((await project(ho.token, p.id)).reading).toBeNull();
  });
});
