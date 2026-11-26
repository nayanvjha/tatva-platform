import { randomUUID } from 'node:crypto';
import {
  FakeAdapter,
  OUTPUT_COPIES,
  OUTPUT_HOOKS,
  validateOutput,
  type JsonSchema,
} from '@tatva/ai';
import {
  AiRun,
  type AiCapability,
  BoardCanvasView,
  BoardDetail,
  DESIGN_BRIEF_JSON_SCHEMA,
  ErrorEnvelope,
  MOODBOARD_JSON_SCHEMA,
  Moodboard,
} from '@tatva/contracts';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from './harness';
import { bearer, memberFactory } from './member';

/**
 * TB-3 AI moodboard (TB3.3; MB-9 T13, D-TB-26 to D-TB-28). `POST /ai/moodboards` makes a moodboard
 * from one of the person's briefs or room readings; a swap is a child run; "save as board" creates a
 * private `made_with_ai` board through the boards service, under its limits. J-30 is stood in for by
 * `finishAsJ30` (fake, copy step, schema, generic rules, hook), as in the brief suite.
 */

let h: Harness;
let ho: { token: string; userId: string };
let other: { token: string; userId: string };

const server = () => h.app.getHttpServer();
const code = (body: unknown) => ErrorEnvelope.parse(body).error;
const setting = (key: string, value: unknown) =>
  h.db
    .sql`INSERT INTO settings (key, value, description) VALUES (${key}, ${JSON.stringify(value)}::jsonb, 'test')
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`;
const switches = async (ai: boolean, mood: boolean) => {
  await setting('features.ai', { enabled: ai });
  await setting('ai.capabilities', {
    room_analysis: true,
    design_brief: true,
    room_redesign: false,
    moodboard: mood,
  });
};
const SCHEMAS: Partial<Record<AiCapability, unknown>> = {
  design_brief: DESIGN_BRIEF_JSON_SCHEMA,
  moodboard: MOODBOARD_JSON_SCHEMA,
};

const postJson = (path: string, token: string, body: object, key = randomUUID()) =>
  request(server())
    .post(`/api/v1${path}`)
    .set(bearer(token))
    .set('Idempotency-Key', key)
    .send(body);
const getRun = (token: string, runId: string) =>
  request(server()).get(`/api/v1/ai/runs/${runId}`).set(bearer(token));

/** What J-30 does for a text capability on the fake. */
async function finishAsJ30(runId: string, modelOutput?: unknown): Promise<string> {
  const [run] = await h.db.sql<{ capability: AiCapability; params: Record<string, unknown> }[]>`
    SELECT capability::text AS capability, params FROM ai_runs WHERE id = ${runId}`;
  const { capability, params } = run!;
  const schema = SCHEMAS[capability] as JsonSchema;
  const res = await new FakeAdapter().generateText({
    capability,
    model_id: 'fake-text-1',
    prompt_version: '0.0.0-skeleton',
    system: 'sys',
    user_text:
      modelOutput === undefined
        ? typeof params.user_text === 'string'
          ? params.user_text
          : ''
        : `[[fake:output]]${JSON.stringify(modelOutput)}`,
    images: [],
    schema,
    max_output_tokens: 1200,
  });
  const copy = OUTPUT_COPIES[capability];
  const output = copy ? copy(res.output, params) : res.output;
  const verdict = validateOutput(output, schema);
  const hook = OUTPUT_HOOKS[capability];
  const blocked =
    (verdict.ok || verdict.error_code === 'VALIDATION_REMOVED_CONTENT') &&
    !!hook &&
    hook(output, params).length > 0;
  const status = blocked ? 'blocked_policy' : verdict.ok ? 'done' : 'failed';
  await h.db.sql`
    UPDATE ai_runs SET status = ${status}::ai_run_status,
           output = ${verdict.ok && !blocked ? JSON.stringify(verdict.output) : null}::jsonb,
           finished_at = now()
     WHERE id = ${runId}`;
  return status;
}

let briefId: string;
/** The seeded board limits, read once and restored before every test. */
let LIMITS: Record<string, unknown>;

async function doneMoodboard(from: Record<string, string> = { brief_run_id: briefId }) {
  const res = await postJson('/ai/moodboards', ho.token, { from }).expect(202);
  expect(await finishAsJ30(res.body.id)).toBe('done');
  return res.body.id as string;
}

beforeAll(async () => {
  h = await createHarness({ valkeyDb: 12 });
  const member = memberFactory(h, '9882');
  ho = await member('Priya Malhotra', 'homeowner');
  other = await member('Kabir Rao', 'homeowner');
  const [n] = await h.db.sql<
    { id: string }[]
  >`SELECT id FROM legal_notices WHERE kind = 'ai_processing'`;
  await switches(true, true);
  await setting('features.boards', { enabled: true });
  const [lim] = await h.db.sql<{ value: Record<string, unknown> }[]>`
    SELECT value FROM settings WHERE key = 'limits.boards'`;
  LIMITS = lim!.value;
  for (const p of [ho, other]) {
    await request(server())
      .post('/api/v1/me/consents')
      .set(bearer(p.token))
      .set('Idempotency-Key', randomUUID())
      .send({ action: 'given', consents: [{ notice_id: n!.id, purposes: ['ai_processing'] }] })
      .expect(201);
  }
  const brief = await postJson('/ai/briefs', ho.token, {
    room_type: 'living',
    style_ids: [],
    needs: 'More storage.',
    must_keep: 'The sofa.',
  }).expect(202);
  expect(await finishAsJ30(brief.body.id)).toBe('done');
  briefId = brief.body.id;
});

afterAll(async () => {
  await h?.close();
});

beforeEach(async () => {
  const rl = await h.valkey.keys('rl:*');
  if (rl.length) await h.valkey.del(...rl);
  await switches(true, true);
  await setting('features.boards', { enabled: true });
  await setting('limits.boards', LIMITS);
  await h.db
    .sql`UPDATE ai_runs SET status = 'cancelled' WHERE status IN ('queued', 'running', 'partial')`;
});

describe('POST /ai/moodboards (MB-9 T13, 22/10:337)', () => {
  it('makes a moodboard from a brief, with the active vocabulary in params, and replays a repeat', async () => {
    const res = await postJson('/ai/moodboards', ho.token, {
      from: { brief_run_id: briefId },
    }).expect(202);
    const run = AiRun.parse(res.body);
    expect(run.capability).toBe('moodboard');
    const [row] = await h.db.sql<{ params: Record<string, unknown> }[]>`
      SELECT params FROM ai_runs WHERE id = ${run.id}`;
    expect(row!.params).toMatchObject({ brief_run_id: briefId, room_type: 'living' });
    const allowed = row!.params.allowed_slugs as { material: string[]; furniture: string[] };
    expect(allowed.material).toContain('oak');
    expect(allowed.furniture).toContain('sofa');
    // A real model is shown the same vocabulary the output hook checks.
    expect(row!.params.user_text).toContain('Allowed materials (use only these slugs): [');
    expect(row!.params.user_text).toContain('"oak"');
    expect(row!.params.user_text).toContain('"sofa"');
    const again = await postJson('/ai/moodboards', ho.token, {
      from: { brief_run_id: briefId },
    }).expect(202);
    expect(again.body.id).toBe(run.id);
    expect(await finishAsJ30(run.id)).toBe('done');
    const out = Moodboard.parse(
      AiRun.parse((await getRun(ho.token, run.id).expect(200)).body).output,
    );
    expect(out.colours.length).toBeGreaterThanOrEqual(4);
  });

  it('a slug outside the vocabulary ends blocked_policy', async () => {
    const res = await postJson(
      '/ai/moodboards',
      ho.token,
      { from: { brief_run_id: briefId } },
      randomUUID(),
    );
    const id = res.body.id as string;
    const out = Moodboard.parse(
      (
        await new FakeAdapter().generateText({
          capability: 'moodboard',
          model_id: 'm',
          prompt_version: 'p',
          system: 's',
          user_text: '',
          images: [],
          schema: MOODBOARD_JSON_SCHEMA,
          max_output_tokens: 10,
        })
      ).output,
    );
    // The repeat replays the done run above; make a fresh run to block.
    await h.db.sql`UPDATE ai_runs SET status = 'queued', output = NULL WHERE id = ${id}`;
    expect(await finishAsJ30(id, { ...out, materials: ['oak', 'gold-leaf'] })).toBe(
      'blocked_policy',
    );
  });

  it('refuses two sources, a redesign source, another person run and switched-off states', async () => {
    await postJson('/ai/moodboards', ho.token, {
      from: { brief_run_id: briefId, analysis_run_id: briefId },
    }).expect(400);
    await postJson('/ai/moodboards', ho.token, { from: { redesign_run_id: briefId } }).expect(400);
    expect(
      code(
        (
          await postJson('/ai/moodboards', other.token, { from: { brief_run_id: briefId } }).expect(
            404,
          )
        ).body,
      ).code,
    ).toBe('AI_RUN_NOT_FOUND');
    // A brief id named as a room reading is not a room reading.
    await postJson('/ai/moodboards', ho.token, { from: { analysis_run_id: briefId } }).expect(404);
    await switches(true, false);
    expect(
      code(
        (
          await postJson('/ai/moodboards', ho.token, { from: { brief_run_id: briefId } }).expect(
            503,
          )
        ).body,
      ).code,
    ).toBe('AI_DISABLED');
  });
});

describe('POST /ai/moodboards/{id}/swap (D-TB-27, 22/10:338)', () => {
  it('makes a child run that replaces one item and keeps the rest', async () => {
    const parent = await doneMoodboard();
    const before = Moodboard.parse(
      AiRun.parse((await getRun(ho.token, parent).expect(200)).body).output,
    );
    const res = await postJson(`/ai/moodboards/${parent}/swap`, ho.token, {
      facet: 'colour',
      index: 1,
    }).expect(202);
    const [row] = await h.db.sql<{ parent_run_id: string | null }[]>`
      SELECT parent_run_id FROM ai_runs WHERE id = ${res.body.id}`;
    expect(row!.parent_run_id).toBe(parent);
    expect(await finishAsJ30(res.body.id)).toBe('done');
    const after = Moodboard.parse(
      AiRun.parse((await getRun(ho.token, res.body.id).expect(200)).body).output,
    );
    expect(after.colours[1]).not.toEqual(before.colours[1]);
    expect(after.colours[0]).toEqual(before.colours[0]);
    expect(after.materials).toEqual(before.materials);
  });

  it('refuses an index out of range and a run that is not a moodboard', async () => {
    const parent = await doneMoodboard();
    await postJson(`/ai/moodboards/${parent}/swap`, ho.token, {
      facet: 'material',
      index: 5,
    }).expect(400);
    await postJson(`/ai/moodboards/${briefId}/swap`, ho.token, {
      facet: 'colour',
      index: 0,
    }).expect(404);
  });
});

describe('POST /ai/moodboards/{id}/save-as-board (D-TB-28, 22/10:339)', () => {
  it('creates one private made_with_ai board of swatches and notes, idempotent on the key', async () => {
    const id = await doneMoodboard();
    const mood = Moodboard.parse(AiRun.parse((await getRun(ho.token, id).expect(200)).body).output);
    const key = randomUUID();
    const res = await postJson(`/ai/moodboards/${id}/save-as-board`, ho.token, {}, key).expect(201);
    const again = await postJson(`/ai/moodboards/${id}/save-as-board`, ho.token, {}, key).expect(
      201,
    );
    expect(again.body.board_id).toBe(res.body.board_id);
    const board = BoardDetail.parse(
      (
        await request(server())
          .get(`/api/v1/boards/${res.body.board_id}`)
          .set(bearer(ho.token))
          .expect(200)
      ).body,
    );
    expect(board.name).toBe('Living room moodboard');
    const [row] = await h.db.sql<{ made_with_ai: boolean; privacy: string }[]>`
      SELECT made_with_ai, privacy::text AS privacy FROM boards WHERE id = ${res.body.board_id}`;
    expect(row).toEqual({ made_with_ai: true, privacy: 'private' });
    const items = await h.db.sql<{ kind: string; note_text: string | null }[]>`
      SELECT kind::text AS kind, note_text FROM board_items WHERE board_id = ${res.body.board_id} ORDER BY sort_order`;
    expect(items.filter((i) => i.kind === 'colour_swatch')).toHaveLength(mood.colours.length);
    // T2-2: why the palette works, a card per material, then the direction with the one line.
    expect(items.map((i) => i.note_text).filter(Boolean)).toEqual([
      expect.stringMatching(/^Why this palette: .*about 60, 30 and 10/),
      expect.stringMatching(/^Oak, .* Where: .* Local option: .* Budget: Mid\.$/),
      expect.stringMatching(/^Cane, .* Budget: Economy\.$/),
      expect.stringMatching(/^Brass, .* Budget: Mid\.$/),
      expect.stringMatching(new RegExp(`^Furniture direction: .*${mood.one_line.slice(0, 20)}`)),
    ]);
    const sections = await h.db.sql<{ section: string | null }[]>`
      SELECT snapshot->>'section' AS section FROM board_items
       WHERE board_id = ${res.body.board_id} AND kind = 'note' ORDER BY sort_order`;
    expect(sections.map((s) => s.section)).toEqual([
      'palette',
      'material',
      'material',
      'material',
      'direction',
    ]);

    // T2-2: the board is composed and stored as version 1, so the canvas, Present and the PDF
    // export all start from the same laid-out page.
    const canvasOf = async () =>
      BoardCanvasView.parse(
        (
          await request(server())
            .get(`/api/v1/boards/${res.body.board_id}/canvas`)
            .set(bearer(ho.token))
            .expect(200)
        ).body,
      );
    const canvas = await canvasOf();
    expect(canvas.canvas.version).toBe(1);
    expect(canvas.canvas.orientation).toBe('portrait');
    const placed = new Set(
      canvas.canvas.placements.flatMap((p) => (p.kind === 'item' ? [p.item_id] : [])),
    );
    expect(placed.size).toBe(canvas.items.length);
    expect(
      canvas.canvas.placements.some(
        (p) => p.kind === 'label' && p.text === 'Living room moodboard',
      ),
    ).toBe(true);
    const [stored] = await h.db.sql<{ version: number; n: number }[]>`
      SELECT version, jsonb_array_length(placements)::int AS n FROM board_canvases
       WHERE board_id = ${res.body.board_id}`;
    expect(stored).toEqual({ version: 1, n: canvas.canvas.placements.length });
    // A member who clears the page gets an empty page back, now and on the next open.
    const cleared = await request(server())
      .put(`/api/v1/boards/${res.body.board_id}/canvas`)
      .set(bearer(ho.token))
      .send({ base_version: 1, orientation: 'portrait', background: 'ivory', placements: [] })
      .expect(200);
    expect(BoardCanvasView.parse(cleared.body).canvas.placements).toEqual([]);
    expect((await canvasOf()).canvas.placements).toEqual([]);

    // An older AI board (saved before T2-2: no canvas row) opens composed, without a write.
    await h.db.sql`DELETE FROM board_canvases WHERE board_id = ${res.body.board_id}`;
    const older = await canvasOf();
    expect(older.canvas.version).toBe(0);
    expect(older.canvas.placements.length).toBeGreaterThan(older.items.length);
    const [none] = await h.db.sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM board_canvases WHERE board_id = ${res.body.board_id}`;
    expect(none!.n).toBe(0);
    const [count] = await h.db.sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM boards WHERE owner_user_id = ${ho.userId} AND made_with_ai`;
    expect(count!.n).toBeGreaterThanOrEqual(1);
  });

  it('T2-2: a board the member made (not AI) still opens as an empty landscape page', async () => {
    const made = await postJson('/boards', ho.token, { name: 'My own board' }).expect(201);
    const boardId = (made.body as { id: string }).id;
    await postJson(`/boards/${boardId}/items`, ho.token, {
      kind: 'note',
      note_text: 'Keep it calm',
    }).expect(201);
    const view = BoardCanvasView.parse(
      (
        await request(server())
          .get(`/api/v1/boards/${boardId}/canvas`)
          .set(bearer(ho.token))
          .expect(200)
      ).body,
    );
    expect(view.canvas.orientation).toBe('landscape');
    expect(view.canvas.placements).toEqual([]);
  });

  it('keeps a custom name, respects the board limit, and is 404 for another person', async () => {
    const id = await doneMoodboard();
    const named = await postJson(`/ai/moodboards/${id}/save-as-board`, ho.token, {
      name: 'Calm hall',
    }).expect(201);
    const [b] = await h.db.sql<
      { name: string }[]
    >`SELECT name FROM boards WHERE id = ${named.body.board_id}`;
    expect(b!.name).toBe('Calm hall');
    await postJson(`/ai/moodboards/${id}/save-as-board`, other.token, {}).expect(404);
    await setting('limits.boards', { ...LIMITS, boards_per_user: 1 });
    expect(
      code((await postJson(`/ai/moodboards/${id}/save-as-board`, ho.token, {}).expect(422)).body)
        .code,
    ).toBe('BOARD_LIMIT_REACHED');
  });

  it('a saved board stays when its moodboard run is deleted, and never shows in Ideas', async () => {
    const id = await doneMoodboard();
    const saved = await postJson(`/ai/moodboards/${id}/save-as-board`, ho.token, {}).expect(201);
    await request(server()).delete(`/api/v1/ai/runs/${id}`).set(bearer(ho.token)).expect(204);
    await request(server())
      .get(`/api/v1/boards/${saved.body.board_id}`)
      .set(bearer(ho.token))
      .expect(200);
    const ideas = await request(server()).get('/api/v1/ideas').set(bearer(ho.token));
    expect(JSON.stringify(ideas.body)).not.toContain(saved.body.board_id);
  });
});
