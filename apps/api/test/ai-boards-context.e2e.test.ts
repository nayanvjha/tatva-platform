import { randomUUID } from 'node:crypto';
import { FakeAdapter, OUTPUT_HOOKS, validateOutput, type JsonSchema } from '@tatva/ai';
import { BoardDetail, MOODBOARD_JSON_SCHEMA, SharedBoardDetail } from '@tatva/contracts';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { CONV, conversationKit, errorOf } from './conversations';
import { createHarness, type Harness } from './harness';
import { bearer } from './member';

/**
 * TB-6 boards as AI context (TB6.1; D-TB-39 to D-TB-41; connect phase exit criterion
 * 21/13:259 "a shared-in board cannot be used as AI context"). A moodboard reads one of the
 * person's own boards; a board someone shared with them is refused for the brief and the moodboard;
 * the person a board is shared with sees that it was made by the AI.
 */

let h: Harness;
let k: ReturnType<typeof conversationKit>;
let ho: { token: string; userId: string };
let pro: { token: string; userId: string; proId: string };
let conversationId: string;
let sharedIn: string;

const server = () => h.app.getHttpServer();
const setting = (key: string, value: unknown) =>
  h.db
    .sql`INSERT INTO settings (key, value, description) VALUES (${key}, ${JSON.stringify(value)}::jsonb, 'test')
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`;
const post = (token: string, path: string, body: object) =>
  request(server())
    .post(`/api/v1${path}`)
    .set(bearer(token))
    .set('Idempotency-Key', randomUUID())
    .send(body);

async function finishMoodboard(runId: string): Promise<string> {
  const [run] = await h.db.sql<{ params: Record<string, unknown> }[]>`
    SELECT params FROM ai_runs WHERE id = ${runId}`;
  const schema = MOODBOARD_JSON_SCHEMA as unknown as JsonSchema;
  const res = await new FakeAdapter().generateText({
    capability: 'moodboard',
    model_id: 'fake-text-1',
    prompt_version: 'p',
    system: 's',
    user_text: typeof run!.params.user_text === 'string' ? run!.params.user_text : '',
    images: [],
    schema,
    max_output_tokens: 600,
  });
  const verdict = validateOutput(res.output, schema);
  const blocked = OUTPUT_HOOKS.moodboard!(res.output, run!.params).length > 0;
  const status = verdict.ok && !blocked ? 'done' : 'failed';
  await h.db.sql`UPDATE ai_runs SET status = ${status}::ai_run_status,
                 output = ${verdict.ok ? JSON.stringify(verdict.output) : null}::jsonb, finished_at = now()
                 WHERE id = ${runId}`;
  return status;
}

beforeAll(async () => {
  h = await createHarness({ valkeyDb: 13 });
  k = conversationKit(h, '9884');
  ho = await k.homeowner('Priya Malhotra', 'homeowner');
  pro = await k.verifiedPro('Ananya Sethi');
  await setting('features.boards', { enabled: true });
  await setting('features.ai', { enabled: true });
  await setting('ai.capabilities', {
    room_analysis: true,
    design_brief: true,
    room_redesign: false,
    moodboard: true,
  });
  const created = await k.enquire(ho.token, pro.proId);
  conversationId = created.conversation.id;
  await request(server())
    .post(`${CONV}/${conversationId}/messages`)
    .set(bearer(pro.token))
    .send({ body: 'Happy to help.', client_msg_id: randomUUID() })
    .expect(201);
  const [n] = await h.db.sql<
    { id: string }[]
  >`SELECT id FROM legal_notices WHERE kind = 'ai_processing'`;
  await post(ho.token, '/me/consents', {
    action: 'given',
    consents: [{ notice_id: n!.id, purposes: ['ai_processing'] }],
  }).expect(201);
  // The professional shares one of their boards into the conversation: for the homeowner it is a
  // shared-in board, never theirs.
  const proBoard = await post(pro.token, '/boards', { name: 'Kitchen references' }).expect(201);
  sharedIn = proBoard.body.id as string;
  await post(pro.token, `/boards/${sharedIn}/shares`, {
    kind: 'conversation',
    conversation_id: conversationId,
  }).expect(201);
});

afterAll(async () => {
  await h?.close();
});

beforeEach(async () => {
  const rl = await h.valkey.keys('rl:*');
  if (rl.length) await h.valkey.del(...rl);
  await h.db
    .sql`UPDATE ai_runs SET status = 'cancelled' WHERE status IN ('queued', 'running', 'partial')`;
});

describe('a board shared with you is never AI context (D-TB-40, 21/13:259)', () => {
  it('the homeowner can open it, but neither a brief nor a moodboard may read it', async () => {
    await request(server())
      .get(`/api/v1/shared-boards/by-conversation/${conversationId}/${sharedIn}`)
      .set(bearer(ho.token))
      .expect(200);
    const brief = await post(ho.token, '/ai/briefs', {
      room_type: 'kitchen',
      style_ids: [],
      needs: 'Easy to clean.',
      must_keep: '',
      board_id: sharedIn,
    }).expect(404);
    expect(errorOf(brief.body).code).toBe('NOT_FOUND');
    const mood = await post(ho.token, '/ai/moodboards', { from: { board_id: sharedIn } }).expect(
      404,
    );
    expect(errorOf(mood.body).code).toBe('NOT_FOUND');
    const [count] = await h.db.sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM ai_runs WHERE user_id = ${ho.userId} AND params->>'board_id' = ${sharedIn}`;
    expect(count!.n).toBe(0);
  });
});

describe('a moodboard from your own board (D-TB-39)', () => {
  it('reads the board, takes its room, keeps notes out unless ticked, and ends done', async () => {
    const board = await post(ho.token, '/boards', {
      name: 'Calm hall',
      room_type: 'living',
    }).expect(201);
    const boardId = board.body.id as string;
    await post(ho.token, `/boards/${boardId}/items`, {
      kind: 'note',
      note_text: 'Keep it bright for my mother.',
    }).expect(201);
    const res = await post(ho.token, '/ai/moodboards', { from: { board_id: boardId } }).expect(202);
    const [row] = await h.db.sql<{ params: Record<string, unknown> }[]>`
      SELECT params FROM ai_runs WHERE id = ${res.body.id}`;
    expect(row!.params).toMatchObject({ board_id: boardId, room_type: 'living' });
    expect(String(row!.params.user_text)).toContain('From a board for: Living room');
    expect(String(row!.params.user_text)).not.toContain('Keep it bright');
    expect(await finishMoodboard(res.body.id)).toBe('done');
    const withNotes = await post(ho.token, '/ai/moodboards', {
      from: { board_id: boardId, include_notes: true },
    }).expect(202);
    const [row2] = await h.db.sql<{ params: Record<string, unknown> }[]>`
      SELECT params FROM ai_runs WHERE id = ${withNotes.body.id}`;
    expect(String(row2!.params.user_text)).toContain('Keep it bright');
  });
});

describe('the AI mark for the person a board is shared with (D-TB-41)', () => {
  it('the recipient sees made_with_ai; the owner still sees shared', async () => {
    const own = await post(ho.token, '/boards', { name: 'For the AI', room_type: 'living' }).expect(
      201,
    );
    const res = await post(ho.token, '/ai/moodboards', { from: { board_id: own.body.id } }).expect(
      202,
    );
    expect(await finishMoodboard(res.body.id)).toBe('done');
    const saved = await post(ho.token, `/ai/moodboards/${res.body.id}/save-as-board`, {}).expect(
      201,
    );
    const aiBoard = saved.body.board_id as string;
    await post(ho.token, `/boards/${aiBoard}/shares`, {
      kind: 'conversation',
      conversation_id: conversationId,
    }).expect(201);
    const theirs = SharedBoardDetail.parse(
      (
        await request(server())
          .get(`/api/v1/shared-boards/by-conversation/${conversationId}/${aiBoard}`)
          .set(bearer(pro.token))
          .expect(200)
      ).body,
    );
    expect(theirs.tag).toBe('made_with_ai');
    const mine = BoardDetail.parse(
      (await request(server()).get(`/api/v1/boards/${aiBoard}`).set(bearer(ho.token)).expect(200))
        .body,
    );
    expect(mine.tag).toBe('shared');
    // A board that is not AI-made still reads "shared" for the recipient.
    const plain = SharedBoardDetail.parse(
      (
        await request(server())
          .get(`/api/v1/shared-boards/by-conversation/${conversationId}/${sharedIn}`)
          .set(bearer(ho.token))
          .expect(200)
      ).body,
    );
    expect(plain.tag).toBe('shared');
  });
});
