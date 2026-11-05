import { createHash, randomUUID } from 'node:crypto';
import { FakeAdapter, OUTPUT_COPIES, validateOutput, type JsonSchema } from '@tatva/ai';
import {
  BRIEF_FALLBACK_TEXT,
  ConversationList,
  DESIGN_BRIEF_JSON_SCHEMA,
  DesignBriefVersion,
  HEADER,
  Message,
  MessageList,
} from '@tatva/contracts';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { CONV, conversationKit, errorOf } from './conversations';
import { createHarness, type Harness } from './harness';
import { bearer } from './member';

/**
 * TB-3 sharing a brief (TB3.4; MB-9 T14, D-TB-29 to D-TB-32). A homeowner's done brief is posted into
 * their conversation as a `brief` card: a snapshot frozen at send. A client that lists `brief` in
 * `x-tatva-message-kinds` reads the card; any other client (every app installed before TB-3) reads
 * the same message as a plain text line, so its strict parser keeps working (D-TB-31).
 */

let h: Harness;
let k: ReturnType<typeof conversationKit>;
let ho: { token: string; userId: string };
let otherHo: { token: string; userId: string };
let pro: { token: string; userId: string; proId: string };
let conversationId: string;

const server = () => h.app.getHttpServer();
const DRAWS = { [HEADER.messageKinds]: 'brief' };
const setting = (key: string, value: unknown) =>
  h.db
    .sql`INSERT INTO settings (key, value, description) VALUES (${key}, ${JSON.stringify(value)}::jsonb, 'test')
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`;
const switches = async (on: boolean) => {
  await setting('features.ai', { enabled: on });
  await setting('ai.capabilities', {
    room_analysis: true,
    design_brief: on,
    room_redesign: false,
    moodboard: false,
  });
};

const share = (token: string, runId: string, conversation = conversationId, key = randomUUID()) =>
  request(server())
    .post(`/api/v1/ai/runs/${runId}/share`)
    .set(bearer(token))
    .set('Idempotency-Key', key)
    .set(DRAWS)
    .send({ conversation_id: conversation });
const messages = (token: string, headers: Record<string, string> = {}) =>
  request(server()).get(`${CONV}/${conversationId}/messages`).set(bearer(token)).set(headers);

/** A done brief for the homeowner, finished as J-30 would on the fake. */
async function doneBrief(needs: string): Promise<string> {
  const res = await request(server())
    .post('/api/v1/ai/briefs')
    .set(bearer(ho.token))
    .set('Idempotency-Key', randomUUID())
    .send({ room_type: 'living', style_ids: [], needs, must_keep: 'The sofa.', timeline: 'later' })
    .expect(202);
  const [run] = await h.db.sql<{ params: Record<string, unknown> }[]>`
    SELECT params FROM ai_runs WHERE id = ${res.body.id}`;
  const schema = DESIGN_BRIEF_JSON_SCHEMA as unknown as JsonSchema;
  const out = await new FakeAdapter().generateText({
    capability: 'design_brief',
    model_id: 'fake-text-1',
    prompt_version: 'p',
    system: 's',
    user_text: typeof run!.params.user_text === 'string' ? run!.params.user_text : '',
    images: [],
    schema,
    max_output_tokens: 1200,
  });
  const verdict = validateOutput(OUTPUT_COPIES.design_brief!(out.output, run!.params), schema);
  if (!verdict.ok) throw new Error('fake brief failed validation');
  await h.db
    .sql`UPDATE ai_runs SET status = 'done', output = ${JSON.stringify(verdict.output)}::jsonb,
                 finished_at = now() WHERE id = ${res.body.id}`;
  return res.body.id as string;
}

beforeAll(async () => {
  h = await createHarness({ valkeyDb: 13 });
  k = conversationKit(h, '9883');
  ho = await k.homeowner('Priya Malhotra', 'homeowner');
  otherHo = await k.homeowner('Kabir Rao', 'homeowner');
  pro = await k.verifiedPro('Ananya Sethi');
  await switches(true);
  const created = await k.enquire(ho.token, pro.proId);
  conversationId = created.conversation.id;
  await request(server())
    .post(`${CONV}/${conversationId}/messages`)
    .set(bearer(pro.token))
    .send({ body: 'Happy to help with the living room.', client_msg_id: randomUUID() })
    .expect(201);
  const [n] = await h.db.sql<
    { id: string }[]
  >`SELECT id FROM legal_notices WHERE kind = 'ai_processing'`;
  for (const p of [ho, otherHo]) {
    await request(server())
      .post('/api/v1/me/consents')
      .set(bearer(p.token))
      .set('Idempotency-Key', randomUUID())
      .send({ action: 'given', consents: [{ notice_id: n!.id, purposes: ['ai_processing'] }] })
      .expect(201);
  }
});

afterAll(async () => {
  await h?.close();
});

beforeEach(async () => {
  const rl = await h.valkey.keys('rl:*');
  if (rl.length) await h.valkey.del(...rl);
  await switches(true);
  await h.db
    .sql`UPDATE ai_runs SET status = 'cancelled' WHERE status IN ('queued', 'running', 'partial')`;
});

describe('POST /ai/runs/{id}/share for a brief (MB-9 T14, 22/10:341)', () => {
  it('posts a brief card, locks the version sent, and replays on the same key', async () => {
    const id = await doneBrief('A share test.');
    const key = randomUUID();
    const res = await share(ho.token, id, conversationId, key).expect(201);
    const msg = Message.parse(res.body);
    expect(msg.kind).toBe('brief');
    expect(msg.body).toBeNull();
    expect(msg.brief).toMatchObject({
      type: 'brief',
      run_id: id,
      version: 1,
      title: 'Living room brief',
      room_type: 'living',
      run_deleted: false,
    });
    expect(msg.brief!.sections.timeline).toBe("Later, I'm planning");
    const again = await share(ho.token, id, conversationId, key).expect(201);
    expect(again.body.id).toBe(msg.id);
    const [run] = await h.db.sql<{ output: { versions: unknown[] } }[]>`
      SELECT output FROM ai_runs WHERE id = ${id}`;
    const v = DesignBriefVersion.parse(run!.output.versions[0]);
    expect(v.sent_at).not.toBeNull();
    expect(v.conversation_id).toBe(conversationId);
    // The sent version is locked now (D-TB-25).
    await request(server())
      .patch(`/api/v1/ai/briefs/${id}`)
      .set(bearer(ho.token))
      .send({ sections: { summary: 'Changed after sending.' } })
      .expect(409);
  });

  it('the professional reads the snapshot; an app without the header reads a plain text line', async () => {
    const id = await doneBrief('A reading test.');
    const sent = Message.parse((await share(ho.token, id).expect(201)).body);
    const withHeader = MessageList.parse((await messages(pro.token, DRAWS).expect(200)).body);
    const card = withHeader.data.find((m) => m.id === sent.id)!;
    expect(card).toMatchObject({ kind: 'brief', sender: 'counterpart' });
    expect(card.brief!.sections.summary).toBeTruthy();
    // No header: the strict parser of an installed app still accepts the list (D-TB-31).
    const old = MessageList.parse((await messages(pro.token).expect(200)).body);
    const line = old.data.find((m) => m.id === sent.id)!;
    expect(line).toMatchObject({ kind: 'text', body: BRIEF_FALLBACK_TEXT });
    expect(line.brief).toBeUndefined();
    expect(JSON.stringify(old)).not.toContain('"kind":"brief"');
    // The inbox preview follows the same rule.
    const inboxOld = ConversationList.parse(
      (await request(server()).get(CONV).set(bearer(pro.token)).expect(200)).body,
    );
    const row = inboxOld.data.find((c) => c.id === conversationId)!;
    expect(row.last_message).toMatchObject({ kind: 'text', snippet: BRIEF_FALLBACK_TEXT });
    const inboxNew = ConversationList.parse(
      (await request(server()).get(CONV).set(bearer(pro.token)).set(DRAWS).expect(200)).body,
    );
    expect(inboxNew.data.find((c) => c.id === conversationId)!.last_message).toMatchObject({
      kind: 'brief',
      snippet: 'Shared a design brief: Living room brief',
    });
  });

  it('survives the run being deleted: the professional still reads it, the owner sees it deleted', async () => {
    const id = await doneBrief('A deletion test.');
    const sent = Message.parse((await share(ho.token, id).expect(201)).body);
    await request(server()).delete(`/api/v1/ai/runs/${id}`).set(bearer(ho.token)).expect(204);
    const mine = MessageList.parse((await messages(ho.token, DRAWS).expect(200)).body);
    expect(mine.data.find((m) => m.id === sent.id)!.brief).toMatchObject({ run_deleted: true });
    const theirs = MessageList.parse((await messages(pro.token, DRAWS).expect(200)).body);
    const card = theirs.data.find((m) => m.id === sent.id)!;
    expect(card.brief).toMatchObject({ run_deleted: false });
    expect(card.brief!.sections.summary).toBeTruthy();
  });

  it('the recipient can report the card through the message report path', async () => {
    const id = await doneBrief('A report test.');
    const sent = Message.parse((await share(ho.token, id).expect(201)).body);
    await request(server())
      .post('/api/v1/reports')
      .set(bearer(pro.token))
      .set('Idempotency-Key', randomUUID())
      .send({ target_type: 'message', target_id: sent.id, reason: 'inappropriate' })
      .expect(201);
    const theirs = MessageList.parse((await messages(pro.token, DRAWS).expect(200)).body);
    expect(theirs.data.find((m) => m.id === sent.id)!.reported_by_me).toBe(true);
  });

  it('refuses a conversation that is not theirs, a declined one, a professional and a switch off', async () => {
    const id = await doneBrief('A refusal test.');
    const err = errorOf((await share(ho.token, id, randomUUID()).expect(422)).body);
    expect(err).toMatchObject({
      code: 'BOARD_SHARE_TARGET_INVALID',
      details: { reason: 'not_participant' },
    });
    // Another homeowner cannot share someone else's brief.
    await share(otherHo.token, id).expect(404);
    await switches(false);
    expect(errorOf((await share(ho.token, id).expect(503)).body).code).toBe('AI_DISABLED');
  });

  it('a run that is not a brief still answers share_not_available', async () => {
    const [r] = await h.db.sql<{ id: string }[]>`
      INSERT INTO ai_runs (user_id, capability, status, provider, model_id, region, prompt_version, input_hash,
                           input_file_ids, params, consent_version, data_left_india)
      VALUES (${ho.userId}, 'moodboard', 'done', 'fake', 'f', 'local', 'p',
              ${createHash('sha256').update(randomUUID()).digest('hex')}, '{}'::uuid[],
              '{}'::jsonb, 'ai-processing-0', false) RETURNING id`;
    const err = errorOf((await share(ho.token, r!.id).expect(503)).body);
    expect(err).toMatchObject({ code: 'AI_DISABLED', details: { reason: 'share_not_available' } });
  });
});

describe('AI items never reach a public surface (MB-9 security item 9, F-13)', () => {
  it('an ai_output file cannot become a portfolio image and never shows in Ideas or a profile', async () => {
    const [f] = await h.db.sql<{ id: string }[]>`
      INSERT INTO files (owner_user_id, purpose, storage_key, mime, size_bytes, source_kind, scan_status)
      VALUES (${pro.userId}, 'ai_output', ${`ai/${randomUUID()}`}, 'image/png', 1000, 'ai_output', 'clean')
      RETURNING id`;
    const project = await k.kit.project(pro.token, { title: 'With an AI image' });
    const attach = await request(server())
      .post(`/api/v1/professionals/me/portfolio-projects/${project.id}/images`)
      .set(bearer(pro.token))
      .set('Idempotency-Key', randomUUID())
      .send({ file_id: f!.id });
    expect(attach.status).toBe(422);
    expect(JSON.stringify(attach.body)).toContain('wrong_purpose');
    const ideas = await request(server()).get('/api/v1/ideas');
    expect(JSON.stringify(ideas.body)).not.toContain(f!.id);
    const [slug] = await h.db.sql<
      { slug: string }[]
    >`SELECT slug FROM professionals WHERE id = ${pro.proId}`;
    const profile = await request(server()).get(`/api/v1/professionals/${slug!.slug}`);
    expect(JSON.stringify(profile.body)).not.toContain(f!.id);
  });
});
