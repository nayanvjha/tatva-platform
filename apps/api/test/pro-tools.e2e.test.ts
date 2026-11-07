import { randomUUID } from 'node:crypto';
import {
  FakeAdapter,
  OUTPUT_COPIES,
  OUTPUT_HOOKS,
  validateOutput,
  type JsonSchema,
} from '@tatva/ai';
import {
  BUDGET_NOT_STATED,
  type AiCapability,
  CLIENT_UPDATE_JSON_SCHEMA,
  DOCUMENT_FALLBACK_TEXT,
  HEADER,
  Message,
  MessageList,
  PRO_BRIEF_JSON_SCHEMA,
  ProDocument,
  ProToolsStatus,
  QUOTATION_JSON_SCHEMA,
} from '@tatva/contracts';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { CONV, conversationKit, errorOf } from './conversations';
import { createHarness, type Harness } from './harness';
import { bearer } from './member';

/**
 * TB-11 professional tools (TB11.2; D-TB-97 to D-TB-114). A verified professional drafts a client brief,
 * a quotation and a client update in one conversation on the fake adapter. The AI reads only the notes and
 * the boards shared in the conversation (option 2, D-TB-98). Documents are sent as `document` cards only
 * with the review tick; a quotation needs every line priced or "To be confirmed", a GST choice and a
 * valid-until date, and its totals come only from the professional's figures.
 */

let h: Harness;
let k: ReturnType<typeof conversationKit>;
let ho: { token: string; userId: string };
let pro: { token: string; userId: string; proId: string };
let unverified: { token: string; userId: string };
let conversationId: string;
let otherConversation: string;
let boardId: string;

const server = () => h.app.getHttpServer();
const err = (res: { body: unknown }) => errorOf(res.body);
const DRAWS = { [HEADER.messageKinds]: 'brief,document' };
const BOARDS = '/api/v1/boards';
const setting = (key: string, value: unknown) =>
  h.db
    .sql`INSERT INTO settings (key, value, description) VALUES (${key}, ${JSON.stringify(value)}::jsonb, 'test')
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`;
const switches = async (on: boolean) => {
  await setting('features.ai', { enabled: true });
  await setting('ai.capabilities', {
    room_analysis: false,
    design_brief: false,
    room_redesign: false,
    moodboard: false,
    pro_brief: on,
    boq_draft: on,
    client_update: on,
  });
};

const SCHEMAS: Record<string, unknown> = {
  pro_brief: PRO_BRIEF_JSON_SCHEMA,
  boq_draft: QUOTATION_JSON_SCHEMA,
  client_update: CLIENT_UPDATE_JSON_SCHEMA,
};

const tools = (token: string, conv = conversationId) =>
  request(server()).get(`${CONV}/${conv}/pro-tools`).set(bearer(token));
const draft = (token: string, tool: string, body: object, conv = conversationId) =>
  request(server())
    .post(`${CONV}/${conv}/pro-tools/${tool}/drafts`)
    .set(bearer(token))
    .set('Idempotency-Key', randomUUID())
    .send(body);
const createDoc = (token: string, body: object, conv = conversationId) =>
  request(server())
    .post(`${CONV}/${conv}/pro-documents`)
    .set(bearer(token))
    .set('Idempotency-Key', randomUUID())
    .send(body);
const patchDoc = (token: string, id: string, body: object) =>
  request(server())
    .patch(`/api/v1/pro-documents/${id}`)
    .set(bearer(token))
    .set('Idempotency-Key', randomUUID())
    .send(body);
const send = (token: string, id: string, body: object = { reviewed: true }, key = randomUUID()) =>
  request(server())
    .post(`/api/v1/pro-documents/${id}/send`)
    .set(bearer(token))
    .set('Idempotency-Key', key)
    .set(DRAWS)
    .send(body);

/** Finishes a queued run as J-30 would on the fake: copy step, schema and business checks, hook. */
async function finish(runId: string, output?: unknown) {
  const [run] = await h.db.sql<{ capability: string; params: Record<string, unknown> }[]>`
    SELECT capability::text, params FROM ai_runs WHERE id = ${runId}`;
  const schema = SCHEMAS[run!.capability] as JsonSchema;
  const raw =
    output ??
    (
      await new FakeAdapter().generateText({
        capability: run!.capability as AiCapability,
        model_id: 'fake-text-1',
        prompt_version: 'p1',
        system: 's',
        user_text: typeof run!.params.user_text === 'string' ? run!.params.user_text : '',
        images: [],
        schema,
        max_output_tokens: 1200,
      })
    ).output;
  const copied = OUTPUT_COPIES[run!.capability as 'pro_brief']!(raw, run!.params);
  const verdict = validateOutput(copied, schema);
  if (!verdict.ok) throw new Error(`fake output failed: ${JSON.stringify(verdict.issues)}`);
  expect(OUTPUT_HOOKS[run!.capability as 'pro_brief']!(verdict.output, run!.params)).toEqual([]);
  await h.db
    .sql`UPDATE ai_runs SET status = 'done', output = ${JSON.stringify(verdict.output)}::jsonb,
                 finished_at = now() WHERE id = ${runId}`;
  return run!;
}

async function consent(token: string) {
  const [n] = await h.db.sql<
    { id: string }[]
  >`SELECT id FROM legal_notices WHERE kind = 'ai_processing'`;
  await request(server())
    .post('/api/v1/me/consents')
    .set(bearer(token))
    .set('Idempotency-Key', randomUUID())
    .send({ action: 'given', consents: [{ notice_id: n!.id, purposes: ['ai_processing'] }] })
    .expect(201);
}

beforeAll(async () => {
  h = await createHarness({ valkeyDb: 12 });
  k = conversationKit(h, '9886');
  ho = await k.homeowner('Arjun Mehta', 'homeowner');
  const ho2 = await k.homeowner('Ritu Sharma', 'homeowner');
  pro = await k.verifiedPro('Meera Khanna');
  // A professional who takes no part in the conversation.
  unverified = await k.homeowner('Kabir Das', 'professional');
  await h.db
    .sql`UPDATE settings SET value = '{"enabled":true}'::jsonb WHERE key = 'features.boards'`;
  await switches(true);
  conversationId = (await k.enquire(ho.token, pro.proId)).conversation.id;
  otherConversation = (await k.enquire(ho2.token, pro.proId)).conversation.id;
  await request(server())
    .post(`${CONV}/${conversationId}/messages`)
    .set(bearer(pro.token))
    .send({ body: 'Happy to help with the kitchen.', client_msg_id: randomUUID() })
    .expect(201);
  // The homeowner shares a board with notes into the conversation.
  const b = await request(server())
    .post(BOARDS)
    .set(bearer(ho.token))
    .set('Idempotency-Key', randomUUID())
    .send({ name: 'Kitchen ideas' })
    .expect(201);
  boardId = b.body.id;
  await request(server())
    .post(`${BOARDS}/${boardId}/items`)
    .set(bearer(ho.token))
    .set('Idempotency-Key', randomUUID())
    .send({ kind: 'note', note_text: 'Matte finishes and open shelves' })
    .expect(201);
  await request(server())
    .post(`${BOARDS}/${boardId}/shares`)
    .set(bearer(ho.token))
    .set('Idempotency-Key', randomUUID())
    .send({ kind: 'conversation', conversation_id: conversationId })
    .expect(201);
  await consent(pro.token);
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

describe('GET /conversations/{id}/pro-tools (D-TB-99)', () => {
  it('offers the three tools and the shared board to the verified professional', async () => {
    const res = await tools(pro.token).expect(200);
    const s = ProToolsStatus.parse(res.body);
    expect(s).toMatchObject({ available: true, reason: null, client_name: 'Arjun Mehta' });
    expect(s.tools.client_brief).toMatchObject({ enabled: true, remaining: 10 });
    expect(s.tools.quotation).toMatchObject({ enabled: true, remaining: 5 });
    expect(s.shared_boards).toEqual([{ board_id: boardId, name: 'Kitchen ideas', item_count: 1 }]);
  });

  it('turns every tool off with its switch, and refuses a homeowner and a stranger', async () => {
    await switches(false);
    const off = ProToolsStatus.parse((await tools(pro.token).expect(200)).body);
    expect(Object.values(off.tools).every((t) => !t.enabled)).toBe(true);
    expect(err(await tools(ho.token).expect(403)).code).toBe('ROLE_REQUIRED');
    expect(err(await tools(unverified.token).expect(404)).code).toBe('NOT_FOUND');
    expect(err(await tools(pro.token, randomUUID()).expect(404)).code).toBe('NOT_FOUND');
  });

  it('hides the tools from a professional who is not verified', async () => {
    await h.db
      .sql`UPDATE professionals SET verification_status = 'suspended' WHERE id = ${pro.proId}`;
    try {
      const s = ProToolsStatus.parse((await tools(pro.token).expect(200)).body);
      expect(s).toMatchObject({ available: false, reason: 'not_verified', shared_boards: [] });
      expect(s.tools.client_brief.enabled).toBe(false);
      const res = await draft(pro.token, 'client_update', { notes: 'Frames fixed.' }).expect(422);
      expect(err(res)).toMatchObject({
        code: 'PRO_TOOLS_UNAVAILABLE',
        details: { reason: 'not_verified' },
      });
    } finally {
      await h.db
        .sql`UPDATE professionals SET verification_status = 'verified' WHERE id = ${pro.proId}`;
    }
  });
});

describe('client brief (AI-07, option 2)', () => {
  it('reads the notes and the shared board, never a message, and leaves the budget empty', async () => {
    const res = await draft(pro.token, 'client_brief', {
      notes: 'Arjun wants tall storage in the kitchen. Keep the marble flooring.',
      board_ids: [boardId],
    }).expect(202);
    const run = await finish(res.body.id);
    const text = String(run.params.user_text);
    expect(text).toContain('Board "Kitchen ideas": Matte finishes and open shelves');
    expect(text).not.toContain('Happy to help with the kitchen.');
    const doc = ProDocument.parse(
      (await createDoc(pro.token, { tool: 'client_brief', run_id: res.body.id }).expect(201)).body,
    );
    if (doc.tool !== 'client_brief') throw new Error('tool');
    expect(doc).toMatchObject({
      made_with_ai: true,
      figures_removed: false,
      title: 'Brief for Arjun Mehta',
    });
    expect(doc.body.sections.rooms).toEqual(['Kitchen']);
    expect(doc.body.sections.budget_as_stated).toBe('');
    // One document per run: asking again answers the same document.
    const again = await createDoc(pro.token, { tool: 'client_brief', run_id: res.body.id }).expect(
      200,
    );
    expect(again.body.id).toBe(doc.id);

    // Send without the tick is refused; with it, a document card whose budget reads the fixed line.
    expect((await send(pro.token, doc.id, {}).expect(400)).body.error.code).toBe(
      'VALIDATION_FAILED',
    );
    const sent = Message.parse((await send(pro.token, doc.id).expect(201)).body);
    expect(sent.kind).toBe('document');
    expect(sent.document).toMatchObject({
      type: 'document',
      tool: 'client_brief',
      author_name: 'Meera Khanna',
      made_with_ai: true,
    });
    if (sent.document?.tool !== 'client_brief') throw new Error('card');
    expect(sent.document.body.sections.budget_as_stated).toBe(BUDGET_NOT_STATED);
    // Locked once sent.
    const locked = await patchDoc(pro.token, doc.id, { title: 'Changed' }).expect(409);
    expect(err(locked).code).toBe('PRO_DOCUMENT_LOCKED');
  });

  it('refuses a board from another conversation and an empty choice', async () => {
    const res = await draft(
      pro.token,
      'client_brief',
      { notes: 'Bathroom.', board_ids: [boardId] },
      otherConversation,
    ).expect(404);
    expect(err(res).code).toBe('BOARD_SHARE_NOT_FOUND');
    const empty = await draft(pro.token, 'client_brief', { notes: '  ' }).expect(400);
    expect(err(empty).code).toBe('VALIDATION_FAILED');
  });

  it('needs AI consent to draft, but not to write it myself', async () => {
    const fresh = await k.verifiedPro('Nisha Verma');
    const conv = (await k.enquire(ho.token, fresh.proId)).conversation.id;
    await request(server())
      .post(`${CONV}/${conv}/messages`)
      .set(bearer(fresh.token))
      .send({ body: 'Hello.', client_msg_id: randomUUID() })
      .expect(201);
    const res = await draft(fresh.token, 'client_brief', { notes: 'Kitchen.' }, conv).expect(403);
    expect(err(res).code).toBe('AI_CONSENT_REQUIRED');
    const blank = ProDocument.parse(
      (await createDoc(fresh.token, { tool: 'client_brief' }, conv).expect(201)).body,
    );
    expect(blank).toMatchObject({ made_with_ai: false, ai_run_id: null });
  });
});

describe('quotation (AI-08)', () => {
  it('removes injected rates, leaves every figure to the professional and sends a priced document', async () => {
    const injected = {
      title: 'Quotation for kitchen',
      groups: [
        {
          name: 'Kitchen',
          lines: [
            {
              description: 'Base units with shutters',
              unit: 'running_ft',
              qty: 14,
              rate_paise: 950000,
            },
            { description: 'Countertop at ₹450 per sq ft', unit: 'sq_ft' },
            { description: 'Wall units', unit: 'running_ft' },
          ],
        },
      ],
      flags: { injection_suspected: false },
    };
    const res = await draft(pro.token, 'quotation', { notes: 'Kitchen only.' }).expect(202);
    await finish(res.body.id, injected);
    const doc = ProDocument.parse(
      (await createDoc(pro.token, { tool: 'quotation', run_id: res.body.id }).expect(201)).body,
    );
    if (doc.tool !== 'quotation') throw new Error('tool');
    expect(doc.figures_removed).toBe(true);
    const lines = doc.body.groups[0]!.lines;
    expect(lines.map((l) => l.description)).toEqual(['Base units with shutters', 'Wall units']);
    expect(lines.every((l) => l.qty === null && l.rate_paise === null)).toBe(true);
    expect(doc.totals).toMatchObject({ subtotal_paise: 0, total_paise: 0, unpriced_lines: 2 });
    expect(doc.gaps).toEqual(['unpriced_lines', 'gst_mode', 'valid_until']);

    const incomplete = await send(pro.token, doc.id).expect(422);
    expect(err(incomplete)).toMatchObject({
      code: 'PRO_DOCUMENT_INCOMPLETE',
      details: { gaps: ['unpriced_lines', 'gst_mode', 'valid_until'] },
    });

    const body = {
      ...doc.body,
      groups: [
        {
          name: 'Kitchen',
          lines: [
            { ...lines[0]!, qty: 14, rate_paise: 950_000 },
            { ...lines[1]!, to_be_confirmed: true },
          ],
        },
      ],
      gst_mode: 'exclusive',
      gst_rate_percent: 18,
      valid_until: '2026-11-30',
    };
    const priced = ProDocument.parse(
      (await patchDoc(pro.token, doc.id, { body }).expect(200)).body,
    );
    if (priced.tool !== 'quotation') throw new Error('tool');
    // ₹9,500 x 14 = ₹1,33,000; GST 18% = ₹23,940; total ₹1,56,940 (in paise).
    expect(priced.totals).toEqual({
      subtotal_paise: 13_300_000,
      gst_paise: 2_394_000,
      total_paise: 15_694_000,
      priced_lines: 1,
      unpriced_lines: 0,
      to_be_confirmed_lines: 1,
    });
    expect(priced.gaps).toEqual([]);
    const sent = Message.parse((await send(pro.token, doc.id).expect(201)).body);
    if (sent.document?.tool !== 'quotation') throw new Error('card');
    expect(sent.document.totals.total_paise).toBe(15_694_000);

    // The homeowner reads the card; an older app reads a plain line.
    const theirs = MessageList.parse(
      (
        await request(server())
          .get(`${CONV}/${conversationId}/messages`)
          .set(bearer(ho.token))
          .set(DRAWS)
          .expect(200)
      ).body,
    );
    const card = theirs.data.find((m) => m.id === sent.id)!;
    expect(card.kind).toBe('document');
    expect(card.document?.title).toBe('Quotation for kitchen');
    const old = MessageList.parse(
      (
        await request(server())
          .get(`${CONV}/${conversationId}/messages`)
          .set(bearer(ho.token))
          .expect(200)
      ).body,
    );
    const plain = old.data.find((m) => m.id === sent.id)!;
    expect(plain).toMatchObject({ kind: 'text', body: DOCUMENT_FALLBACK_TEXT });
    expect(plain.document).toBeUndefined();

    // A new version copies the sent document into a draft.
    const v2 = ProDocument.parse(
      (
        await request(server())
          .post(`/api/v1/pro-documents/${doc.id}/new-version`)
          .set(bearer(pro.token))
          .set('Idempotency-Key', randomUUID())
          .expect(201)
      ).body,
    );
    expect(v2).toMatchObject({
      version: 2,
      title: 'Quotation for kitchen, version 2',
      replaces_document_id: doc.id,
      sent_at: null,
    });
  });

  it('rejects a body of another tool and a rate with a fraction of a paisa', async () => {
    const doc = ProDocument.parse(
      (await createDoc(pro.token, { tool: 'quotation' }).expect(201)).body,
    );
    await patchDoc(pro.token, doc.id, { body: { text: 'Hello' } }).expect(400);
    const bad = {
      ...doc.body,
      groups: [
        {
          name: 'Items',
          lines: [
            { description: 'Door', unit: 'nos', qty: 1, rate_paise: 1.5, to_be_confirmed: false },
          ],
        },
      ],
    };
    await patchDoc(pro.token, doc.id, { body: bad }).expect(400);
  });
});

describe('client update (AI-09)', () => {
  it('drafts from the notes only and sends an update card', async () => {
    const res = await draft(pro.token, 'client_update', {
      notes: 'cabinet frames fixed on both walls. slab delayed, supplier says monday',
      tone: 'clear',
    }).expect(202);
    await finish(res.body.id);
    const doc = ProDocument.parse(
      (await createDoc(pro.token, { tool: 'client_update', run_id: res.body.id }).expect(201)).body,
    );
    if (doc.tool !== 'client_update') throw new Error('tool');
    expect(doc.title).toMatch(/^Site update, [A-Z][a-z]{2} \d{1,2} [A-Z][a-z]{2} \d{4}$/);
    expect(doc.body.text).toContain('Hello Arjun, a quick update from today');
    const sent = Message.parse((await send(pro.token, doc.id).expect(201)).body);
    expect(sent.document?.tool).toBe('client_update');
  });

  it('a homeowner cannot reach a professional document', async () => {
    const doc = ProDocument.parse(
      (await createDoc(pro.token, { tool: 'client_update', notes: 'Frames fixed.' }).expect(201))
        .body,
    );
    const res = await request(server())
      .get(`/api/v1/pro-documents/${doc.id}`)
      .set(bearer(ho.token));
    expect(res.status).toBe(403);
    await request(server())
      .delete(`/api/v1/pro-documents/${doc.id}`)
      .set(bearer(pro.token))
      .set('Idempotency-Key', randomUUID())
      .expect(204);
    await request(server())
      .get(`/api/v1/pro-documents/${doc.id}`)
      .set(bearer(pro.token))
      .expect(404);
  });
});
