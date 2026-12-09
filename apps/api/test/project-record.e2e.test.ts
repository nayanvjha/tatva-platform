import { randomUUID } from 'node:crypto';
import {
  computeTotals,
  ConversationList,
  Estimate,
  EstimateDiff,
  EstimateList,
  HEADER,
  MessageList,
  Project,
  ProjectEventCardPayload,
  ProjectList,
  projectEventFallbackText,
  EstimateStaleness,
  FillFromPlanResult,
  PlanDetail,
  type PlanScene,
} from '@tatva/contracts';
import request from 'supertest';
import { applyPlanCommands, createBlankPlan } from '@tatva/design';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { CONV, conversationKit, errorOf } from './conversations';
import { createHarness, type Harness } from './harness';
import { bearer } from './member';
import { setWebSignin, webSignIn, webWrite, WEB_ORIGIN } from './web-member';

/**
 * Project record, Part 1 (PR1.2; D-PR1-03 to D-PR1-35). A professional starts a project in an active
 * conversation, writes a versioned estimate and sends it as a `project_event` card; the homeowner accepts
 * or declines the newest sent version with the total they saw. Every route is tried by the homeowner, the
 * professional and a stranger (IDOR: NOT_FOUND), with the switch off (NOT_FOUND), and under a block (reads
 * stay, writes refused).
 */

let h: Harness;
let k: ReturnType<typeof conversationKit>;
type Member = { token: string; userId: string };
let ho: Member;
let ho2: Member;
let pro: Member & { proId: string };
let pro2: Member & { proId: string };
let strangerHo: Member;
let strangerPro: Member & { proId: string };
let conv: string;
let convHo2: string;
let convPro2: string;
let boardId: string;

const server = () => h.app.getHttpServer();
const err = (res: { body: unknown }) => errorOf(res.body);
const DRAWS = { [HEADER.messageKinds]: 'brief,document,project_event' };
const API = '/api/v1';

const setting = (key: string, value: unknown) =>
  h.db
    .sql`INSERT INTO settings (key, value, description) VALUES (${key}, ${JSON.stringify(value)}::jsonb, 'test')
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`;
const switchOn = (on: boolean) => setting('features.project_record', { enabled: on });
const limits = (patch: Record<string, number>) =>
  h.db
    .sql`UPDATE settings SET value = value || ${JSON.stringify(patch)}::jsonb WHERE key = 'limits.rate'`;

const call = (
  method: 'get' | 'post' | 'put' | 'patch',
  path: string,
  token: string,
  body?: object,
) => {
  const r = request(server())[method](`${API}${path}`).set(bearer(token)).set(DRAWS);
  return body === undefined ? r : r.send(body);
};

const create = (token: string, c = conv, body: object = { title: 'Kitchen and living room' }) =>
  call('post', `/conversations/${c}/projects`, token, body);

async function newProject(c = conv, token = pro.token): Promise<Project> {
  const res = await create(token, c);
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return Project.parse(res.body);
}

const line = (over: object = {}) => ({
  room: 'Kitchen',
  kind: 'item',
  label: 'Base cabinets',
  quantity: 1.15,
  unit: 'running_ft',
  rate_paise: 10,
  spec: null,
  source: null,
  ...over,
});

const draftBody = (lines: object[], over: object = {}) => ({
  lines,
  payment_terms: 'Half before work starts, half at handover.',
  gst_mode: null,
  gst_rate_percent: null,
  ...over,
});

const putDraft = (id: string, body: object, token = pro.token) =>
  call('put', `/projects/${id}/estimates/draft`, token, body);
const send = (id: string, body: object = {}, token = pro.token) =>
  call('post', `/projects/${id}/estimates/draft/send`, token, body);
const accept = (id: string, v: number, total: number, token = ho.token, version = v) =>
  call('post', `/projects/${id}/estimates/${v}/accept`, token, { version, total_paise: total });
const decline = (id: string, v: number, total: number, token = ho.token) =>
  call('post', `/projects/${id}/estimates/${v}/decline`, token, { version: v, total_paise: total });

/** A priced project with version 1 sent; answers the sent estimate. */
async function sentProject(c = conv): Promise<{ project: Project; v1: Estimate }> {
  const project = await newProject(c);
  await putDraft(project.id, draftBody([line({ rate_paise: 50_000, quantity: 2 })])).expect(200);
  const v1 = Estimate.parse((await send(project.id).expect(200)).body);
  return { project, v1 };
}

/** MVP-T16: a web member session for an existing test member (same user, signed in on the web). */
async function webOf(m: { userId: string }) {
  const [u] = await h.db.sql<{ phone: string }[]>`SELECT phone FROM users WHERE id = ${m.userId}`;
  return webSignIn(h, u!.phone.slice(3));
}

async function messages(token: string, c = conv, draws = true) {
  const r = request(server()).get(`${CONV}/${c}/messages`).set(bearer(token));
  const res = await (draws ? r.set(DRAWS) : r).expect(200);
  return MessageList.parse(res.body).data;
}

async function notices(userId: string, code: string, projectId: string) {
  return h.db.sql<{ title: string; deep_link: string; event_group: string }[]>`
    SELECT title, deep_link, event_group::text FROM notifications
     WHERE user_id = ${userId} AND event_code = ${code} AND entity_id = ${projectId}`;
}

async function analytics(name: string, projectId: string) {
  return h.db.sql<{ props: Record<string, unknown> }[]>`
    SELECT props FROM analytics_events WHERE name = ${name} AND entity_id = ${projectId}`;
}

async function activeConversation(
  homeowner: Member,
  professional: { token: string; proId: string },
) {
  const id = (await k.enquire(homeowner.token, professional.proId)).conversation.id;
  await request(server())
    .post(`${CONV}/${id}/messages`)
    .set(bearer(professional.token))
    .send({ body: 'Happy to help with this.', client_msg_id: randomUUID() })
    .expect(201);
  return id;
}

async function closeOpen() {
  await h.db
    .sql`UPDATE projects SET status = 'cancelled', cancelled_at = now(), cancel_code = 'by_professional'
                  WHERE status IN ('proposed', 'active')`;
}

/** A design of the homeowner with one stored version holding two objects. */
async function design(owner: string): Promise<string> {
  const [d] = await h.db.sql<{ id: string }[]>`
    INSERT INTO design_projects (owner_user_id, title, room_type, current_version)
    VALUES (${owner}, 'Kitchen plan', 'kitchen', 1) RETURNING id`;
  const scene = {
    schema_version: 1,
    units: 'mm',
    room: { id: 'r1', name: 'Kitchen' },
    objects: [
      {
        id: 'o1',
        catalog_id: 'cat-wardrobe',
        label: 'Tall unit',
        width_mm: 600,
        depth_mm: 580,
        height_mm: 2100,
        material_id: null,
      },
      {
        id: 'o2',
        catalog_id: 'cat-base',
        label: 'Base cabinet',
        width_mm: 1200.4,
        depth_mm: 560,
        height_mm: 850,
        material_id: 'not-a-library-material',
      },
    ],
  };
  await h.db.sql`
    INSERT INTO design_versions (project_id, version, scene, validation, errors, warnings, readiness, created_by)
    VALUES (${d!.id}, 1, ${JSON.stringify(scene)}::jsonb, '{}'::jsonb, 0, 0, 'concept_only', ${owner})`;
  return d!.id;
}

/** A quotation document of `author` in `conversationId`, sent unless `sent` is false. */
async function quotation(author: string, conversationId: string, sent = true): Promise<string> {
  const body = {
    groups: [
      {
        name: 'Kitchen',
        lines: [
          {
            description: 'Quartz top',
            unit: 'running_ft',
            qty: 12,
            rate_paise: 250_000,
            to_be_confirmed: false,
          },
          {
            description: 'Chimney point',
            unit: 'point',
            qty: null,
            rate_paise: null,
            to_be_confirmed: true,
          },
        ],
      },
    ],
    gst_mode: 'exclusive',
    gst_rate_percent: 18,
    inclusions: '',
    exclusions: '',
    terms: 'Quoted terms from the document.',
    valid_until: null,
  };
  const [d] = await h.db.sql<{ id: string }[]>`
    INSERT INTO pro_documents (conversation_id, author_user_id, tool, title, body, made_with_ai, sent_at)
    VALUES (${conversationId}, ${author}, 'quotation', 'Quotation', ${JSON.stringify(body)}::jsonb, true,
            CASE WHEN ${sent} THEN now() END)
    RETURNING id`;
  return d!.id;
}

beforeAll(async () => {
  h = await createHarness({ valkeyDb: 4 });
  k = conversationKit(h, '9874');
  ho = await k.homeowner('Priya Kapoor', 'homeowner');
  ho2 = await k.homeowner('Rahul Verma', 'homeowner');
  strangerHo = await k.homeowner('Sanjana Iyer', 'homeowner');
  pro = await k.verifiedPro('Ankit Sharma');
  pro2 = await k.verifiedPro('Meera Pillai');
  strangerPro = await k.verifiedPro('Arjun Nair');
  await setting('features.boards', { enabled: true });
  conv = await activeConversation(ho, pro);
  convHo2 = await activeConversation(ho2, pro);
  convPro2 = await activeConversation(ho, pro2);
  // The homeowner shares a board into the main conversation as a board card.
  const b = await request(server())
    .post(`${API}/boards`)
    .set(bearer(ho.token))
    .set('Idempotency-Key', randomUUID())
    .send({ name: 'Kitchen ideas' })
    .expect(201);
  boardId = b.body.id;
  await request(server())
    .post(`${API}/boards/${boardId}/shares`)
    .set(bearer(ho.token))
    .set('Idempotency-Key', randomUUID())
    .send({ kind: 'conversation', conversation_id: conv })
    .expect(201);
  await limits({ project_create_per_day: 1000, estimate_send_per_hour: 100 });
});

afterAll(async () => {
  await h?.close();
});

beforeEach(async () => {
  const rl = await h.valkey.keys('rl:*');
  if (rl.length) await h.valkey.del(...rl);
  await switchOn(true);
  await closeOpen();
  await h.db.sql`DELETE FROM blocks`;
});

describe('the switch (D-PR1-21)', () => {
  it('answers NOT_FOUND on every route for both seats while off', async () => {
    const { project } = await sentProject();
    await switchOn(false);
    const id = project.id;
    const tries: [string, () => request.Test][] = [
      ['create', () => create(pro.token)],
      ['list ho', () => call('get', '/projects', ho.token)],
      ['list pro', () => call('get', '/projects', pro.token)],
      ['get', () => call('get', `/projects/${id}`, ho.token)],
      ['patch', () => call('patch', `/projects/${id}`, pro.token, { title: 'New' })],
      [
        'design',
        () => call('put', `/projects/${id}/design`, ho.token, { design_project_id: null }),
      ],
      ['cancel', () => call('post', `/projects/${id}/cancel`, ho.token, {})],
      ['estimates', () => call('get', `/projects/${id}/estimates`, pro.token)],
      ['estimate', () => call('get', `/projects/${id}/estimates/1`, ho.token)],
      ['draft', () => putDraft(id, draftBody([]))],
      [
        'fill design',
        () => call('post', `/projects/${id}/estimates/draft/fill-from-design`, pro.token, {}),
      ],
      ['send', () => send(id)],
      ['diff', () => call('get', `/projects/${id}/estimates/1/diff?against=1`, ho.token)],
      ['accept', () => accept(id, 1, 100_000)],
      ['decline', () => decline(id, 1, 100_000)],
      ['nudge', () => call('post', `/projects/${id}/nudge`, pro.token)],
    ];
    for (const [name, run] of tries) {
      const res = await run();
      expect(res.status, name).toBe(404);
      expect(err(res).code, name).toBe('NOT_FOUND');
    }
  });
});

describe('POST /conversations/{id}/projects', () => {
  it('lets the professional start one open project with an empty draft', async () => {
    const p = await newProject();
    expect(p).toMatchObject({
      status: 'proposed',
      my_side: 'professional',
      professional_name: null,
      homeowner: { display_name: 'Priya Kapoor', is_former_member: false },
      current_estimate: { version: 1, status: 'draft', total_paise: 0, line_count: 0 },
      needs_me: ['send_estimate'],
      frozen: false,
      board_id: null,
    });
    expect(err(await create(pro.token).expect(409))).toMatchObject({
      code: 'PROJECT_STATE',
      details: { reason: 'open_project' },
    });
    expect((await analytics('project_created', p.id))[0]?.props).toEqual({
      project_id: p.id,
      conversation_id: conv,
    });
    const [ev] = await h.db.sql<{ kind: string; message_id: string | null }[]>`
      SELECT kind::text, message_id FROM project_events WHERE project_id = ${p.id}`;
    expect(ev).toEqual({ kind: 'project_updated', message_id: null });
  });

  it('refuses the homeowner (role), a stranger (404) and an unknown conversation (404)', async () => {
    expect(err(await create(ho.token).expect(403)).code).toBe('ROLE_REQUIRED');
    expect(err(await create(strangerPro.token).expect(404)).code).toBe('NOT_FOUND');
    expect(err(await create(pro.token, randomUUID()).expect(404)).code).toBe('NOT_FOUND');
  });

  it('needs an active conversation, a shared board and clean text', async () => {
    const fresh = await k.homeowner('Kavya Rao', 'homeowner');
    const waiting = (await k.enquire(fresh.token, pro.proId)).conversation.id;
    expect(err(await create(pro.token, waiting).expect(409))).toMatchObject({
      code: 'PROJECT_STATE',
      details: { reason: 'conversation_not_active' },
    });
    expect(
      err(await create(pro.token, conv, { title: 'Kitchen', board_id: randomUUID() }).expect(404))
        .code,
    ).toBe('NOT_FOUND');
    expect(
      err(await create(pro.token, conv, { title: 'Call 98765 43210 for the kitchen' }).expect(422))
        .code,
    ).toBe('BLOCKED_TEXT');
    expect(
      err(await create(pro.token, conv, { title: 'See https://tatva-kitchens.com' }).expect(422))
        .code,
    ).toBe('BLOCKED_TEXT');
    const withBoard = Project.parse(
      (await create(pro.token, conv, { title: 'Kitchen', board_id: boardId }).expect(201)).body,
    );
    expect(withBoard.board_id).toBe(boardId);
  });

  it('holds project_create_per_day from limits.rate', async () => {
    await limits({ project_create_per_day: 1 });
    try {
      await h.db
        .sql`DELETE FROM project_events WHERE project_id IN (SELECT id FROM projects WHERE created_by_user_id = ${pro.userId})`;
      await h.db
        .sql`UPDATE projects SET created_at = now() - interval '2 days' WHERE created_by_user_id = ${pro.userId}`;
      await newProject();
      await closeOpen();
      const res = await create(pro.token).expect(429);
      expect(err(res).code).toBe('RATE_LIMITED');
      expect(res.headers['retry-after']).toBeDefined();
    } finally {
      await limits({ project_create_per_day: 1000 });
    }
  });
});

describe('GET /projects and GET /projects/{id}', () => {
  it('shows each side its own view, and a stranger nothing', async () => {
    const p = await newProject();
    const proList = ProjectList.parse((await call('get', '/projects', pro.token).expect(200)).body);
    expect(proList.data.find((s) => s.id === p.id)).toMatchObject({
      my_side: 'professional',
      counterpart_name: 'Priya Kapoor',
      current_version: 1,
      current_total_paise: 0,
      needs_me: ['send_estimate'],
    });
    const hoList = ProjectList.parse((await call('get', '/projects', ho.token).expect(200)).body);
    // The homeowner never sees the draft.
    expect(hoList.data.find((s) => s.id === p.id)).toMatchObject({
      my_side: 'homeowner',
      counterpart_name: 'Ankit Sharma',
      current_version: null,
      current_total_paise: null,
      needs_me: [],
    });
    const none = ProjectList.parse(
      (await call('get', '/projects', strangerHo.token).expect(200)).body,
    );
    expect(none.data).toEqual([]);

    const asHo = Project.parse((await call('get', `/projects/${p.id}`, ho.token).expect(200)).body);
    expect(asHo).toMatchObject({ my_side: 'homeowner', current_estimate: null, needs_me: [] });
    Project.parse((await call('get', `/projects/${p.id}`, pro.token).expect(200)).body);
    for (const token of [strangerHo.token, strangerPro.token]) {
      expect(err(await call('get', `/projects/${p.id}`, token).expect(404)).code).toBe('NOT_FOUND');
    }
    expect(err(await call('get', '/projects/not-a-uuid', ho.token).expect(404)).code).toBe(
      'NOT_FOUND',
    );
  });

  it('pages newest activity first with a cursor', async () => {
    await newProject();
    await closeOpen();
    await newProject();
    const first = ProjectList.parse(
      (await call('get', '/projects?limit=1', pro.token).expect(200)).body,
    );
    expect(first.data).toHaveLength(1);
    expect(first.next_cursor).not.toBeNull();
    const second = ProjectList.parse(
      (
        await call(
          'get',
          `/projects?limit=1&cursor=${encodeURIComponent(first.next_cursor!)}`,
          pro.token,
        ).expect(200)
      ).body,
    );
    expect(second.data[0]!.id).not.toBe(first.data[0]!.id);
    expect(second.data[0]!.updated_at <= first.data[0]!.updated_at).toBe(true);
  });
});

describe('PATCH /projects/{id} and PUT /projects/{id}/design', () => {
  it('lets the professional retitle and link a shared board while proposed', async () => {
    const p = await newProject();
    const res = await call('patch', `/projects/${p.id}`, pro.token, {
      title: 'Kitchen only',
      board_id: boardId,
    }).expect(200);
    expect(Project.parse(res.body)).toMatchObject({ title: 'Kitchen only', board_id: boardId });
    expect(
      err(await call('patch', `/projects/${p.id}`, ho.token, { title: 'X' }).expect(403)).code,
    ).toBe('ROLE_REQUIRED');
    expect(
      err(await call('patch', `/projects/${p.id}`, strangerPro.token, { title: 'X' }).expect(404))
        .code,
    ).toBe('NOT_FOUND');
    expect(
      err(
        await call('patch', `/projects/${p.id}`, pro.token, { board_id: randomUUID() }).expect(404),
      ).code,
    ).toBe('NOT_FOUND');
    expect(
      err(
        await call('patch', `/projects/${p.id}`, pro.token, { title: 'wa.me/919876543210' }).expect(
          422,
        ),
      ).code,
    ).toBe('BLOCKED_TEXT');
  });

  it('refuses a retitle once the project is active', async () => {
    const { project, v1 } = await sentProject();
    await accept(project.id, 1, v1.total_paise).expect(200);
    expect(
      err(await call('patch', `/projects/${project.id}`, pro.token, { title: 'Y' }).expect(409)),
    ).toMatchObject({ code: 'PROJECT_STATE', details: { reason: 'active' } });
  });

  it('lets only the homeowner link one of their own designs, at its newest version', async () => {
    const p = await newProject();
    const mine = await design(ho.userId);
    const theirs = await design(strangerHo.userId);
    const linked = Project.parse(
      (
        await call('put', `/projects/${p.id}/design`, ho.token, { design_project_id: mine }).expect(
          200,
        )
      ).body,
    );
    expect(linked.design).toEqual({ design_project_id: mine, version: 1 });
    expect(
      err(
        await call('put', `/projects/${p.id}/design`, ho.token, {
          design_project_id: theirs,
        }).expect(404),
      ).code,
    ).toBe('NOT_FOUND');
    expect(
      err(
        await call('put', `/projects/${p.id}/design`, pro.token, {
          design_project_id: null,
        }).expect(403),
      ).code,
    ).toBe('ROLE_REQUIRED');
    expect(
      err(
        await call('put', `/projects/${p.id}/design`, strangerHo.token, {
          design_project_id: theirs,
        }).expect(404),
      ).code,
    ).toBe('NOT_FOUND');
    const cleared = Project.parse(
      (
        await call('put', `/projects/${p.id}/design`, ho.token, { design_project_id: null }).expect(
          200,
        )
      ).body,
    );
    expect(cleared.design).toBeNull();
  });
});

describe('PUT /projects/{id}/estimates/draft', () => {
  it('replaces the draft and keeps totals equal to the lines, with and without GST', async () => {
    const p = await newProject();
    const lines = [
      line(),
      line({ label: 'Wall units', quantity: 3.5, rate_paise: 123_457, kind: 'material' }),
      line({ room: null, label: 'Labour', quantity: 0.01, rate_paise: 49, kind: 'labour' }),
    ];
    for (const gst of [
      { gst_mode: null, gst_rate_percent: null },
      { gst_mode: 'exclusive', gst_rate_percent: 18 },
      { gst_mode: 'inclusive', gst_rate_percent: 12.5 },
    ] as const) {
      const e = Estimate.parse((await putDraft(p.id, draftBody(lines, gst)).expect(200)).body);
      expect(e).toMatchObject({ version: 1, status: 'draft', ...gst });
      expect({
        subtotal_paise: e.subtotal_paise,
        gst_paise: e.gst_paise,
        total_paise: e.total_paise,
      }).toEqual(computeTotals(e.lines, gst));
      // Stored totals agree with the stored lines.
      const [row] = await h.db.sql<{ sum: string; total: string; subtotal: string }[]>`
        SELECT (SELECT sum(amount_paise) FROM project_estimate_lines WHERE project_id = ${p.id} AND version = 1)::text AS sum,
               total_paise::text AS total, subtotal_paise::text AS subtotal
          FROM project_estimates WHERE project_id = ${p.id} AND version = 1`;
      expect(Number(row!.sum)).toBe(e.subtotal_paise);
      expect(Number(row!.total)).toBe(e.total_paise);
    }
    // 1.15 x 10 is 11.5 exactly and rounds up, as the database does.
    const again = Estimate.parse((await putDraft(p.id, draftBody([line()])).expect(200)).body);
    expect(again.lines[0]!.amount_paise).toBe(12);
    // Idempotent: the same body twice gives the same draft.
    const keyed = { ...line(), line_key: randomUUID() };
    const a = Estimate.parse((await putDraft(p.id, draftBody([keyed])).expect(200)).body);
    const b = Estimate.parse((await putDraft(p.id, draftBody([keyed])).expect(200)).body);
    expect(b.lines).toEqual(a.lines);
    expect(b.lines[0]!.line_key).toBe(keyed.line_key);
  });

  it('refuses the homeowner, a stranger, repeated keys and blocked text', async () => {
    const p = await newProject();
    expect(err(await putDraft(p.id, draftBody([]), ho.token).expect(403)).code).toBe(
      'ROLE_REQUIRED',
    );
    expect(err(await putDraft(p.id, draftBody([]), strangerPro.token).expect(404)).code).toBe(
      'NOT_FOUND',
    );
    const key = randomUUID();
    expect(
      err(
        await putDraft(
          p.id,
          draftBody([
            { ...line(), line_key: key },
            { ...line(), line_key: key },
          ]),
        ).expect(400),
      ).code,
    ).toBe('VALIDATION_FAILED');
    for (const bad of [
      draftBody([line({ label: 'Call me on 9876543210' })]),
      draftBody([line({ room: 'www.example.com' })]),
      draftBody([line({ spec: { note: 'whatsapp +91 98765 43210' } })]),
      draftBody([line()], { payment_terms: 'Pay at https://pay.example.com' }),
    ]) {
      expect(err(await putDraft(p.id, bad).expect(422)).code).toBe('BLOCKED_TEXT');
    }
  });

  it('shows the draft only to the professional', async () => {
    const p = await newProject();
    const proList = EstimateList.parse(
      (await call('get', `/projects/${p.id}/estimates`, pro.token).expect(200)).body,
    );
    expect(proList.data.map((e) => e.status)).toEqual(['draft']);
    const hoList = EstimateList.parse(
      (await call('get', `/projects/${p.id}/estimates`, ho.token).expect(200)).body,
    );
    expect(hoList.data).toEqual([]);
    expect(err(await call('get', `/projects/${p.id}/estimates/1`, ho.token).expect(404)).code).toBe(
      'NOT_FOUND',
    );
    Estimate.parse(
      (await call('get', `/projects/${p.id}/estimates/1`, pro.token).expect(200)).body,
    );
    for (const token of [strangerHo.token, strangerPro.token]) {
      expect(err(await call('get', `/projects/${p.id}/estimates`, token).expect(404)).code).toBe(
        'NOT_FOUND',
      );
      expect(err(await call('get', `/projects/${p.id}/estimates/1`, token).expect(404)).code).toBe(
        'NOT_FOUND',
      );
    }
  });
});

describe('fill the draft (D-PR1-10)', () => {
  const fillDesign = (id: string, token = pro.token) =>
    call('post', `/projects/${id}/estimates/draft/fill-from-design`, token, {});
  const fillQuote = (id: string, documentId: string, token = pro.token) =>
    call('post', `/projects/${id}/estimates/draft/fill-from-quotation`, token, {
      document_id: documentId,
    });

  it('appends one unpriced line per object of the linked design only', async () => {
    const p = await newProject();
    expect(err(await fillDesign(p.id).expect(404)).code).toBe('NOT_FOUND');
    const d = await design(ho.userId);
    await call('put', `/projects/${p.id}/design`, ho.token, { design_project_id: d }).expect(200);
    await putDraft(p.id, draftBody([line()])).expect(200);
    const e = Estimate.parse((await fillDesign(p.id).expect(200)).body);
    expect(e.lines).toHaveLength(3);
    expect(e.lines[1]).toMatchObject({
      line_no: 2,
      room: 'Kitchen',
      kind: 'item',
      label: 'Tall unit',
      quantity: 1,
      unit: 'nos',
      rate_paise: 0,
      amount_paise: 0,
      spec: {
        width_mm: 600,
        depth_mm: 580,
        height_mm: 2100,
        material_id: null,
        material_label: null,
      },
      source: {
        kind: 'design',
        design_project_id: d,
        version: 1,
        scene_object_id: 'o1',
        catalog_id: 'cat-wardrobe',
      },
    });
    expect(e.lines[2]!.spec).toMatchObject({
      width_mm: 1200,
      material_id: 'not-a-library-material',
    });
    expect(e.total_paise).toBe(e.lines[0]!.amount_paise);
    expect(err(await fillDesign(p.id, ho.token).expect(403)).code).toBe('ROLE_REQUIRED');
    expect(err(await fillDesign(p.id, strangerPro.token).expect(404)).code).toBe('NOT_FOUND');
    // A design deleted since reads as not found.
    await h.db.sql`UPDATE design_projects SET deleted_at = now() WHERE id = ${d}`;
    expect(err(await fillDesign(p.id).expect(404)).code).toBe('NOT_FOUND');
  });

  it('appends a sent quotation of this professional in this conversation only', async () => {
    const p = await newProject();
    const own = await quotation(pro.userId, conv);
    const otherConversation = await quotation(pro.userId, convHo2);
    const otherPro = await quotation(pro2.userId, convPro2);
    const unsent = await quotation(pro.userId, conv, false);
    const e = Estimate.parse((await fillQuote(p.id, own).expect(200)).body);
    expect(e.lines).toHaveLength(2);
    expect(e.lines[0]).toMatchObject({
      room: 'Kitchen',
      label: 'Quartz top',
      quantity: 12,
      unit: 'running_ft',
      rate_paise: 250_000,
      amount_paise: 3_000_000,
      spec: null,
      source: { kind: 'quotation', document_id: own },
    });
    expect(e.lines[1]).toMatchObject({
      label: 'Chimney point',
      quantity: 1,
      rate_paise: 0,
      spec: { note: 'To be confirmed' },
    });
    expect(e).toMatchObject({
      payment_terms: 'Quoted terms from the document.',
      gst_mode: 'exclusive',
      gst_rate_percent: 18,
      subtotal_paise: 3_000_000,
      gst_paise: 540_000,
      total_paise: 3_540_000,
    });
    for (const doc of [otherConversation, otherPro, unsent, randomUUID()]) {
      expect(err(await fillQuote(p.id, doc).expect(404)).code).toBe('NOT_FOUND');
    }
    expect(err(await fillQuote(p.id, own, ho.token).expect(403)).code).toBe('ROLE_REQUIRED');
    expect(err(await fillQuote(p.id, own, strangerPro.token).expect(404)).code).toBe('NOT_FOUND');
    // Terms already written stay.
    await putDraft(p.id, draftBody([line()], { payment_terms: 'Our own terms.' })).expect(200);
    const kept = Estimate.parse((await fillQuote(p.id, own).expect(200)).body);
    expect(kept.payment_terms).toBe('Our own terms.');
    expect(kept.gst_mode).toBe('exclusive');
  });
});

describe('POST /projects/{id}/estimates/draft/send', () => {
  it('refuses an empty draft, unpriced lines, the homeowner and a stranger', async () => {
    const p = await newProject();
    expect(err(await send(p.id).expect(422))).toMatchObject({
      code: 'ESTIMATE_INCOMPLETE',
      details: { reason: 'empty' },
    });
    await putDraft(
      p.id,
      draftBody([line({ rate_paise: 100 }), line({ rate_paise: 0 }), line({ rate_paise: 0 })]),
    ).expect(200);
    expect(err(await send(p.id).expect(422))).toMatchObject({
      code: 'ESTIMATE_INCOMPLETE',
      details: { reason: 'unpriced', line_nos: [2, 3] },
    });
    expect(err(await send(p.id, {}, ho.token).expect(403)).code).toBe('ROLE_REQUIRED');
    expect(err(await send(p.id, {}, strangerPro.token).expect(404)).code).toBe('NOT_FOUND');
  });

  it('sends version 1 as the proposal card with a notice, and freezes it', async () => {
    const { project, v1 } = await sentProject();
    expect(v1).toMatchObject({ version: 1, status: 'sent', change_reason: null });
    expect(v1.sent_at).not.toBeNull();

    const asHo = Project.parse(
      (await call('get', `/projects/${project.id}`, ho.token).expect(200)).body,
    );
    expect(asHo).toMatchObject({
      professional_name: 'Ankit Sharma',
      needs_me: ['review_estimate'],
      current_estimate: { version: 1, status: 'sent', total_paise: v1.total_paise },
    });
    const asPro = Project.parse(
      (await call('get', `/projects/${project.id}`, pro.token).expect(200)).body,
    );
    expect(asPro.needs_me).toEqual([]);

    // The card for a build that draws it, and the plain line for one that does not.
    const card = (await messages(ho.token)).filter((m) => m.kind === 'project_event').at(-1);
    expect(card).toBeDefined();
    const payload = ProjectEventCardPayload.parse(card!.project_event);
    expect(payload).toMatchObject({
      type: 'project_event',
      project_id: project.id,
      kind: 'project_proposed',
      title: 'Kitchen and living room',
      version: 1,
      total_paise: v1.total_paise,
      professional_name: 'Ankit Sharma',
    });
    expect(card).toMatchObject({ sender: 'counterpart', body: null });
    const [event] = await h.db.sql<{ kind: string; message_id: string }[]>`
      SELECT kind::text, message_id FROM project_events WHERE id = ${payload.event_id}`;
    expect(event).toEqual({ kind: 'project_proposed', message_id: card!.id });
    const old = (await messages(ho.token, conv, false)).find((m) => m.id === card!.id);
    expect(old).toMatchObject({
      kind: 'text',
      body: projectEventFallbackText('project_proposed', {
        actor: 'Ankit Sharma',
        title: 'Kitchen and living room',
      }),
    });
    expect(old).not.toHaveProperty('project_event');
    // The inbox previews it the same two ways.
    const inbox = await request(server()).get(CONV).set(bearer(ho.token)).set(DRAWS).expect(200);
    const summary = ConversationList.parse(inbox.body).data.find((c) => c.id === conv);
    expect(summary?.last_message).toMatchObject({
      kind: 'project_event',
      snippet: 'Project: Kitchen and living room',
    });
    const oldInbox = await request(server()).get(CONV).set(bearer(ho.token)).expect(200);
    const oldSummary = ConversationList.parse(oldInbox.body).data.find((c) => c.id === conv);
    expect(oldSummary?.last_message?.kind).toBe('text');

    const n = await notices(ho.userId, 'NTF-71', project.id);
    expect(n).toHaveLength(1);
    expect(n[0]).toMatchObject({
      event_group: 'messages',
      deep_link: `/record/${project.id}`,
      title: 'Ankit Sharma proposed a project: Kitchen and living room',
    });
    expect(n[0]!.title).not.toMatch(/\d/);
    expect((await analytics('estimate_sent', project.id))[0]?.props).toEqual({
      project_id: project.id,
      version: 1,
      line_count: 1,
    });

    // A sent version never changes: a new PUT makes version 2, and the database refuses an edit.
    const v2 = Estimate.parse(
      (await putDraft(project.id, draftBody([line({ rate_paise: 70_000 })])).expect(200)).body,
    );
    expect(v2).toMatchObject({ version: 2, status: 'draft' });
    const still = Estimate.parse(
      (await call('get', `/projects/${project.id}/estimates/1`, pro.token).expect(200)).body,
    );
    expect(still).toEqual(v1);
    await expect(
      h.db.sql`UPDATE project_estimate_lines SET rate_paise = 1, amount_paise = 2
                WHERE project_id = ${project.id} AND version = 1`,
    ).rejects.toThrow(/project_estimate_lines_frozen/);
    await expect(
      h.db
        .sql`UPDATE project_estimates SET total_paise = 1 WHERE project_id = ${project.id} AND version = 1`,
    ).rejects.toThrow(/project_estimates_frozen/);
  });

  it('needs a change reason from version 2 and withdraws the unanswered version', async () => {
    const { project, v1 } = await sentProject();
    // The professional keeps the line key of version 1, so the change reads as one changed line.
    const draft = Estimate.parse(
      (await call('get', `/projects/${project.id}/estimates/1`, pro.token).expect(200)).body,
    );
    await putDraft(
      project.id,
      draftBody([
        { ...line({ rate_paise: 80_000, quantity: 2 }), line_key: draft.lines[0]!.line_key },
      ]),
    ).expect(200);
    expect(err(await send(project.id).expect(422))).toMatchObject({
      code: 'ESTIMATE_INCOMPLETE',
      details: { reason: 'change_reason' },
    });
    expect(
      err(await send(project.id, { change_reason: 'Call 98765 43210 first' }).expect(422)).code,
    ).toBe('BLOCKED_TEXT');
    const v2 = Estimate.parse(
      (await send(project.id, { change_reason: 'Better hinges throughout' }).expect(200)).body,
    );
    expect(v2).toMatchObject({
      version: 2,
      status: 'sent',
      change_reason: 'Better hinges throughout',
    });
    const list = EstimateList.parse(
      (await call('get', `/projects/${project.id}/estimates`, ho.token).expect(200)).body,
    );
    expect(list.data.map((e) => [e.version, e.status])).toEqual([
      [1, 'withdrawn'],
      [2, 'sent'],
    ]);
    // The old version can no longer be answered.
    expect(err(await accept(project.id, 1, v1.total_paise).expect(409)).code).toBe(
      'ESTIMATE_STALE',
    );
    const card = (await messages(pro.token)).filter((m) => m.kind === 'project_event').at(-1)!;
    expect(card.project_event).toMatchObject({
      kind: 'estimate_sent',
      version: 2,
      reason: 'Better hinges throughout',
    });
    expect(await notices(ho.userId, 'NTF-72', project.id)).toHaveLength(1);
    expect((await analytics('estimate_change_sent', project.id))[0]?.props).toEqual({
      project_id: project.id,
      version: 2,
      lines_added: 0,
      lines_removed: 0,
      lines_changed: 1,
    });
  });

  it('holds estimate_send_per_hour per project', async () => {
    await limits({ estimate_send_per_hour: 1 });
    try {
      const { project } = await sentProject();
      await putDraft(project.id, draftBody([line({ rate_paise: 100 })])).expect(200);
      const res = await send(project.id, { change_reason: 'A second try' }).expect(429);
      expect(err(res).code).toBe('RATE_LIMITED');
    } finally {
      await limits({ estimate_send_per_hour: 100 });
    }
  });
});

describe('accept and decline (D-PR1-12)', () => {
  it('accepts only the newest sent version with the total the homeowner saw', async () => {
    const { project, v1 } = await sentProject();
    expect(err(await accept(project.id, 1, v1.total_paise + 1).expect(409)).code).toBe(
      'ESTIMATE_STALE',
    );
    expect(err(await accept(project.id, 1, v1.total_paise, ho.token, 2).expect(409)).code).toBe(
      'ESTIMATE_STALE',
    );
    expect(err(await accept(project.id, 1, v1.total_paise, pro.token).expect(403)).code).toBe(
      'ROLE_REQUIRED',
    );
    expect(
      err(await accept(project.id, 1, v1.total_paise, strangerHo.token).expect(404)).code,
    ).toBe('NOT_FOUND');
    expect(err(await accept(project.id, 9, v1.total_paise, ho.token).expect(404)).code).toBe(
      'NOT_FOUND',
    );

    const active = Project.parse((await accept(project.id, 1, v1.total_paise).expect(200)).body);
    expect(active).toMatchObject({
      status: 'active',
      accepted_estimate_version: 1,
      needs_me: [],
      current_estimate: { version: 1, status: 'accepted' },
    });
    expect(active.accepted_at).not.toBeNull();
    expect(err(await accept(project.id, 1, v1.total_paise).expect(409)).code).toBe(
      'ESTIMATE_STALE',
    );
    const card = (await messages(pro.token)).filter((m) => m.kind === 'project_event').at(-1)!;
    expect(card).toMatchObject({ sender: 'counterpart' });
    expect(card.project_event).toMatchObject({
      kind: 'estimate_accepted',
      version: 1,
      total_paise: v1.total_paise,
    });
    expect((await notices(pro.userId, 'NTF-73', project.id))[0]?.title).toBe(
      'Priya Kapoor accepted the estimate for Kitchen and living room',
    );
    expect(await analytics('estimate_accepted', project.id)).toHaveLength(1);

    // A change to the agreed estimate: review_change, change_sent, change_accepted, superseded.
    await putDraft(project.id, draftBody([line({ rate_paise: 60_000, quantity: 2 })])).expect(200);
    const v2 = Estimate.parse(
      (await send(project.id, { change_reason: 'Client asked for a tall unit' }).expect(200)).body,
    );
    const review = Project.parse(
      (await call('get', `/projects/${project.id}`, ho.token).expect(200)).body,
    );
    expect(review.needs_me).toEqual(['review_change']);
    expect(
      (await messages(ho.token)).filter((m) => m.kind === 'project_event').at(-1)!.project_event,
    ).toMatchObject({ kind: 'change_sent', version: 2 });
    const diff = EstimateDiff.parse(
      (await call('get', `/projects/${project.id}/estimates/2/diff`, ho.token).expect(200)).body,
    );
    expect(diff).toMatchObject({
      from_version: 1,
      to_version: 2,
      old_total_paise: v1.total_paise,
      new_total_paise: v2.total_paise,
    });
    expect(diff.added.length + diff.removed.length + diff.changed.length).toBeGreaterThan(0);
    await accept(project.id, 2, v2.total_paise).expect(200);
    expect(
      (await messages(ho.token)).filter((m) => m.kind === 'project_event').at(-1)!.project_event,
    ).toMatchObject({ kind: 'change_accepted', version: 2 });
    const list = EstimateList.parse(
      (await call('get', `/projects/${project.id}/estimates`, ho.token).expect(200)).body,
    );
    expect(list.data.map((e) => e.status)).toEqual(['superseded', 'accepted']);
    expect((await notices(pro.userId, 'NTF-73', project.id)).map((n) => n.title)).toContain(
      'Priya Kapoor accepted the changes for Kitchen and living room',
    );
  });

  it('declines, and hands the project back to the professional', async () => {
    const { project, v1 } = await sentProject();
    expect(err(await decline(project.id, 1, v1.total_paise, pro.token).expect(403)).code).toBe(
      'ROLE_REQUIRED',
    );
    expect(
      err(await decline(project.id, 1, v1.total_paise, strangerHo.token).expect(404)).code,
    ).toBe('NOT_FOUND');
    expect(err(await decline(project.id, 1, 1).expect(409)).code).toBe('ESTIMATE_STALE');
    const p = Project.parse((await decline(project.id, 1, v1.total_paise).expect(200)).body);
    expect(p).toMatchObject({ status: 'proposed', current_estimate: { status: 'declined' } });
    const asPro = Project.parse(
      (await call('get', `/projects/${project.id}`, pro.token).expect(200)).body,
    );
    expect(asPro.needs_me).toEqual(['send_estimate']);
    expect(
      (await messages(pro.token)).filter((m) => m.kind === 'project_event').at(-1)!.project_event,
    ).toMatchObject({ kind: 'estimate_declined', version: 1 });
    expect(await notices(pro.userId, 'NTF-74', project.id)).toHaveLength(1);
    expect(await analytics('estimate_declined', project.id)).toHaveLength(1);
    // The next draft is version 2.
    const draft = Estimate.parse(
      (await putDraft(project.id, draftBody([line({ rate_paise: 5 })])).expect(200)).body,
    );
    expect(draft.version).toBe(2);
  });
});

describe('GET /projects/{id}/estimates/{v}/diff', () => {
  it('compares two versions the viewer may see, and nothing else', async () => {
    const { project } = await sentProject();
    await putDraft(project.id, draftBody([line({ rate_paise: 1 })])).expect(200);
    const forPro = EstimateDiff.parse(
      (await call('get', `/projects/${project.id}/estimates/2/diff`, pro.token).expect(200)).body,
    );
    expect(forPro).toMatchObject({ from_version: 1, to_version: 2 });
    expect(forPro.added).toHaveLength(1);
    expect(forPro.removed).toHaveLength(1);
    expect(
      err(await call('get', `/projects/${project.id}/estimates/2/diff`, ho.token).expect(404)).code,
    ).toBe('NOT_FOUND');
    expect(
      err(await call('get', `/projects/${project.id}/estimates/1/diff`, ho.token).expect(404)).code,
    ).toBe('NOT_FOUND');
    expect(
      err(
        await call(
          'get',
          `/projects/${project.id}/estimates/1/diff?against=1`,
          strangerHo.token,
        ).expect(404),
      ).code,
    ).toBe('NOT_FOUND');
    EstimateDiff.parse(
      (
        await call('get', `/projects/${project.id}/estimates/1/diff?against=1`, ho.token).expect(
          200,
        )
      ).body,
    );
  });
});

describe('POST /projects/{id}/cancel (D-PR1-22)', () => {
  it('lets either side cancel a proposed project without a reason', async () => {
    const p = await newProject();
    expect(
      err(await call('post', `/projects/${p.id}/cancel`, strangerHo.token, {}).expect(404)).code,
    ).toBe('NOT_FOUND');
    expect(
      err(await call('post', `/projects/${p.id}/cancel`, strangerPro.token, {}).expect(404)).code,
    ).toBe('NOT_FOUND');
    const done = Project.parse(
      (await call('post', `/projects/${p.id}/cancel`, ho.token, {}).expect(200)).body,
    );
    expect(done).toMatchObject({
      status: 'cancelled',
      cancel_code: 'by_homeowner',
      cancel_reason: null,
      needs_me: [],
    });
    const card = (await messages(pro.token)).filter((m) => m.kind === 'project_event').at(-1)!;
    expect(card.project_event).toMatchObject({
      kind: 'project_cancelled',
      cancel_code: 'by_homeowner',
    });
    expect(card.project_event).not.toHaveProperty('total_paise');
    expect(await notices(pro.userId, 'NTF-75', p.id)).toHaveLength(1);
    expect((await analytics('project_cancelled', p.id))[0]?.props).toEqual({
      project_id: p.id,
      cancel_code: 'by_homeowner',
      from_status: 'proposed',
    });
    // A cancelled project takes no more writes.
    expect(err(await putDraft(p.id, draftBody([line()])).expect(409))).toMatchObject({
      code: 'PROJECT_STATE',
      details: { reason: 'cancelled' },
    });
    expect(
      err(await call('post', `/projects/${p.id}/cancel`, pro.token, {}).expect(409)).code,
    ).toBe('PROJECT_STATE');
  });

  it('needs a clean reason to cancel an active project', async () => {
    const { project, v1 } = await sentProject();
    await accept(project.id, 1, v1.total_paise).expect(200);
    expect(
      err(await call('post', `/projects/${project.id}/cancel`, pro.token, {}).expect(400)).code,
    ).toBe('VALIDATION_FAILED');
    expect(
      err(
        await call('post', `/projects/${project.id}/cancel`, pro.token, {
          reason: 'Ring 98765 43210 instead',
        }).expect(422),
      ).code,
    ).toBe('BLOCKED_TEXT');
    const done = Project.parse(
      (
        await call('post', `/projects/${project.id}/cancel`, pro.token, {
          reason: 'We have decided to wait until March.',
        }).expect(200)
      ).body,
    );
    expect(done).toMatchObject({
      status: 'cancelled',
      cancel_code: 'by_professional',
      cancel_reason: 'We have decided to wait until March.',
    });
    expect(
      (await messages(ho.token)).filter((m) => m.kind === 'project_event').at(-1)!.project_event,
    ).toMatchObject({ kind: 'project_cancelled', reason: 'We have decided to wait until March.' });
    expect(await notices(ho.userId, 'NTF-75', project.id)).toHaveLength(1);
  });
});

describe('a block between the pair freezes the project (F-23)', () => {
  it('keeps reads and refuses every write', async () => {
    const { project, v1 } = await sentProject();
    await h.db
      .sql`INSERT INTO blocks (blocker_user_id, blocked_user_id) VALUES (${ho.userId}, ${pro.userId})`;
    const read = Project.parse(
      (await call('get', `/projects/${project.id}`, ho.token).expect(200)).body,
    );
    expect(read).toMatchObject({ frozen: true, needs_me: [] });
    await call('get', `/projects/${project.id}/estimates/1`, ho.token).expect(200);
    const writes: [string, () => request.Test][] = [
      ['draft', () => putDraft(project.id, draftBody([line()]))],
      ['send', () => send(project.id, { change_reason: 'Another try' })],
      ['patch', () => call('patch', `/projects/${project.id}`, pro.token, { title: 'X' })],
      [
        'design',
        () => call('put', `/projects/${project.id}/design`, ho.token, { design_project_id: null }),
      ],
      ['accept', () => accept(project.id, 1, v1.total_paise)],
      ['decline', () => decline(project.id, 1, v1.total_paise)],
      ['cancel', () => call('post', `/projects/${project.id}/cancel`, ho.token, {})],
      ['nudge', () => call('post', `/projects/${project.id}/nudge`, pro.token)],
    ];
    for (const [name, run] of writes) {
      const res = await run();
      expect(res.status, name).toBe(409);
      expect(err(res), name).toMatchObject({
        code: 'PROJECT_STATE',
        details: { reason: 'frozen' },
      });
    }
    expect(err(await create(pro.token).expect(409)).code).toBe('PROJECT_STATE');
  });
});

describe('a professional who is not verified now (MVP brief 7.4, MVP-D-132)', () => {
  const setStatus = (status: 'verified' | 'suspended') =>
    h.db.sql`UPDATE professionals SET verification_status = ${status} WHERE id = ${pro.proId}`;
  const notVerified = (res: { status: number; body: unknown }, name: string) => {
    expect(res.status, name).toBe(409);
    expect(err(res), name).toMatchObject({
      code: 'PROJECT_STATE',
      details: { reason: 'professional_not_verified' },
    });
  };

  it('refuses a new project, a sent estimate and an acceptance, and keeps the rest', async () => {
    try {
      // Start: refused while revoked, allowed again once verified.
      await setStatus('suspended');
      notVerified(await create(pro.token), 'create');
      await setStatus('verified');
      const project = await newProject();
      await putDraft(project.id, draftBody([line({ rate_paise: 50_000, quantity: 2 })])).expect(
        200,
      );

      // Send: refused while revoked; the draft itself can still be edited.
      await setStatus('suspended');
      notVerified(await send(project.id), 'send');
      await putDraft(project.id, draftBody([line({ rate_paise: 60_000, quantity: 2 })])).expect(
        200,
      );
      await setStatus('verified');
      const v1 = Estimate.parse((await send(project.id).expect(200)).body);

      // Accept: refused while revoked; the homeowner can still decline.
      await setStatus('suspended');
      notVerified(await accept(project.id, 1, v1.total_paise), 'accept');
      await decline(project.id, 1, v1.total_paise).expect(200);
    } finally {
      await setStatus('verified');
    }
  });

  it('lets an active project carry on: a change estimate is sent and accepted (MVP-D-056)', async () => {
    try {
      const { project, v1 } = await sentProject();
      await accept(project.id, 1, v1.total_paise).expect(200);
      await setStatus('suspended');
      await putDraft(project.id, draftBody([line({ rate_paise: 70_000, quantity: 2 })])).expect(
        200,
      );
      const v2 = Estimate.parse(
        (await send(project.id, { change_reason: 'Extra shelf' }).expect(200)).body,
      );
      await accept(project.id, 2, v2.total_paise).expect(200);
    } finally {
      await setStatus('verified');
    }
  });
});

describe('POST /projects/{id}/nudge', () => {
  it('reminds the homeowner once a day of a version waiting for them', async () => {
    const p = await newProject();
    expect(err(await call('post', `/projects/${p.id}/nudge`, pro.token).expect(409))).toMatchObject(
      { code: 'PROJECT_STATE', details: { reason: 'nothing_waiting' } },
    );
    await closeOpen();
    const { project } = await sentProject();
    expect(
      err(await call('post', `/projects/${project.id}/nudge`, ho.token).expect(403)).code,
    ).toBe('ROLE_REQUIRED');
    expect(
      err(await call('post', `/projects/${project.id}/nudge`, strangerPro.token).expect(404)).code,
    ).toBe('NOT_FOUND');
    const before = (await messages(ho.token)).length;
    await call('post', `/projects/${project.id}/nudge`, pro.token).expect(204);
    expect((await messages(ho.token)).length).toBe(before);
    const n = await notices(ho.userId, 'NTF-76', project.id);
    expect(n.map((x) => x.title)).toEqual([
      'Ankit Sharma is waiting for your reply on the estimate for Kitchen and living room',
    ]);
    expect(
      err(await call('post', `/projects/${project.id}/nudge`, pro.token).expect(429)).code,
    ).toBe('RATE_LIMITED');
  });
});

describe('fill the draft from the plan (Scenario 2 W3.06)', () => {
  const fillPlan = (id: string, body: object = {}, token = pro.token) =>
    call('post', `/projects/${id}/estimates/draft/fill-from-plan`, token, body);

  /** A measured 4 by 3 m living room plan in a home project linked to a new job. */
  async function linked(): Promise<{ id: string; planId: string }> {
    await setting('features.plan_studio', { enabled: true });
    await setting('features.estimate_fill_from_plan', { enabled: true });
    const p = await newProject();
    const scene = applyPlanCommands(createBlankPlan('Fill flat'), [
      {
        type: 'add_rect_room',
        x_mm: 0,
        y_mm: 0,
        w_mm: 4_000,
        h_mm: 3_000,
        name: 'Living',
        room_type: 'living',
      },
    ]);
    const plan = PlanDetail.parse((await call('post', '/plans', ho.token, { scene })).body);
    const [home] = await h.db.sql<{ id: string }[]>`
      INSERT INTO home_projects (owner_user_id, name) VALUES (${ho.userId}, 'Fill home') RETURNING id`;
    await h.db.sql`UPDATE home_plans SET project_id = ${home!.id} WHERE id = ${plan.id}`;
    await h.db.sql`UPDATE projects SET home_project_id = ${home!.id} WHERE id = ${p.id}`;
    return { id: p.id, planId: plan.id };
  }

  it('AC-08: a job without a plan answers NOT_FOUND with reason no_plan', async () => {
    await setting('features.estimate_fill_from_plan', { enabled: true });
    const p = await newProject();
    const res = await fillPlan(p.id).expect(404);
    expect(JSON.stringify(res.body)).toMatch(/no_plan/);
  });

  it('AC-01, AC-06: the floor line carries the BOQ quantity and line id; a second fill adds nothing', async () => {
    const { id, planId } = await linked();
    const res = await fillPlan(id).expect(200);
    const out = FillFromPlanResult.parse(res.body);
    expect(out.plan_id).toBe(planId);
    const floor = out.estimate.lines.find(
      (l) => l.source?.kind === 'plan' && l.source.boq_line_id.endsWith(':flooring'),
    )!;
    expect(floor.unit).toBe('sq_m');
    expect(floor.room).toBe('Living');
    const boq = (await call('get', `/plans/${planId}/boq`, ho.token).expect(200)).body as {
      rooms: { lines: { id: string; quantity: number }[] }[];
    };
    const boqFloor = boq.rooms.flatMap((r) => r.lines).find((l) => l.id.endsWith(':flooring'))!;
    expect(floor.quantity).toBe(boqFloor.quantity);
    expect(floor.source?.kind === 'plan' && floor.source.boq_line_id).toBe(boqFloor.id);
    expect(floor.rate_paise).toBe(0);
    const [row] = await h.db.sql<{ source_ref: string; source_plan_version: number }[]>`
      SELECT source_ref, source_plan_version FROM project_estimate_lines
       WHERE project_id = ${id} AND source_ref = ${boqFloor.id}`;
    expect(row!.source_plan_version).toBe(1);
    const again = FillFromPlanResult.parse((await fillPlan(id).expect(200)).body);
    expect(again.added).toBe(0);
    expect(again.estimate.lines).toHaveLength(out.estimate.lines.length);
    expect(again.skipped.filter((s) => s.reason === 'already_filled')).toHaveLength(out.added);
    const [event] = await h.db.sql<{ payload: { change: string } }[]>`
      SELECT payload FROM project_events WHERE project_id = ${id} AND payload->>'change' = 'estimate_filled_from_plan' LIMIT 1`;
    expect(event?.payload.change).toBe('estimate_filled_from_plan');
  });

  it('AC-03: a fill that would pass 300 lines is refused and the draft is unchanged', async () => {
    const { id } = await linked();
    await putDraft(
      id,
      draftBody(Array.from({ length: 298 }, (_, i) => line({ label: `Line ${i + 1}` }))),
    ).expect(200);
    const res = await fillPlan(id);
    expect(res.status).toBe(422);
    expect(err(res).code).toBe('ESTIMATE_INCOMPLETE');
    expect(JSON.stringify(res.body)).toMatch(/too_many_lines/);
    const [n] = await h.db.sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM project_estimate_lines WHERE project_id = ${id}`;
    expect(n!.n).toBe(298);
  });

  it('AC-04: the homeowner cannot fill', async () => {
    const { id } = await linked();
    const res = await fillPlan(id, {}, ho.token);
    expect([403]).toContain(res.status);
  });

  it('AC-05: a published card with band low prices matching lines at its low rate', async () => {
    const { id } = await linked();
    const [card] = await h.db.sql<{ id: string }[]>`
      INSERT INTO rate_cards (title, source_kind, source_name, source_url, edition, city_slug,
                              effective_date, retrieved_on, review_by, band_method, licence_note,
                              status, published_at)
      VALUES ('W3.06 card', 'public_works_schedule', 'Fixture schedule', 'https://example.org/sor',
              '2026', 'pune', '2026-04-01', '2026-04-02', '2027-04-01', 'Fixture low and high',
              'Fixture only', 'draft', null)
      RETURNING id`;
    await h.db.sql`
      INSERT INTO rate_card_items (card_id, item_code, category, description, unit, low_paise, high_paise)
      VALUES (${card!.id}, 'FL-1', 'flooring', 'Vitrified tile flooring', 'sq_m', 90000, 140000)`;
    await h.db
      .sql`UPDATE rate_cards SET status = 'published', published_at = now() WHERE id = ${card!.id}`;
    const out = FillFromPlanResult.parse(
      (await fillPlan(id, { rate_card_id: card!.id, band: 'low' }).expect(200)).body,
    );
    const floor = out.estimate.lines.find(
      (l) => l.source?.kind === 'plan' && l.source.boq_line_id.endsWith(':flooring'),
    )!;
    expect(floor.rate_paise).toBe(90_000);
    expect(floor.source?.kind === 'plan' && floor.source.rate_card_id).toBe(card!.id);
  });

  it('answers NOT_FOUND while the switch is off', async () => {
    const { id } = await linked();
    await setting('features.estimate_fill_from_plan', { enabled: false });
    expect(err(await fillPlan(id).expect(404)).code).toBe('NOT_FOUND');
  });
});

describe('estimate staleness after a plan change (Scenario 2 W3.07)', () => {
  const fillPlan = (id: string, token = pro.token) =>
    call('post', `/projects/${id}/estimates/draft/fill-from-plan`, token, {});
  const report = (id: string, v: number, token = ho.token) =>
    call('get', `/projects/${id}/estimates/${v}/staleness`, token);
  const recalc = (id: string, token = pro.token) =>
    call('post', `/projects/${id}/estimates/draft/recalculate-from-plan`, token, {});

  /** A job linked to a 4 by 3 m living room plan, filled, priced and sent as version 1. */
  async function sentFromPlan(): Promise<{
    id: string;
    planId: string;
    scene: PlanScene;
    total: number;
  }> {
    await setting('features.plan_studio', { enabled: true });
    await setting('features.estimate_fill_from_plan', { enabled: true });
    const p = await newProject();
    const scene = applyPlanCommands(createBlankPlan('Stale flat'), [
      {
        type: 'add_rect_room',
        x_mm: 0,
        y_mm: 0,
        w_mm: 4_000,
        h_mm: 3_000,
        name: 'Living',
        room_type: 'living',
      },
    ]);
    const plan = PlanDetail.parse((await call('post', '/plans', ho.token, { scene })).body);
    const [home] = await h.db.sql<{ id: string }[]>`
      INSERT INTO home_projects (owner_user_id, name) VALUES (${ho.userId}, 'Stale home') RETURNING id`;
    await h.db.sql`UPDATE home_plans SET project_id = ${home!.id} WHERE id = ${plan.id}`;
    await h.db.sql`UPDATE projects SET home_project_id = ${home!.id} WHERE id = ${p.id}`;
    const filled = FillFromPlanResult.parse((await fillPlan(p.id).expect(200)).body).estimate;
    const priced = filled.lines.map(({ line_no: _n, amount_paise: _a, ...l }) => ({
      ...l,
      rate_paise: 50_000,
    }));
    await putDraft(
      p.id,
      draftBody([...priced, line({ label: 'Manual line', rate_paise: 10_000 })]),
    ).expect(200);
    const sent = Estimate.parse((await send(p.id).expect(200)).body);
    return { id: p.id, planId: plan.id, scene, total: sent.total_paise };
  }
  const saveScene = (planId: string, base: number, scene: PlanScene) =>
    call('put', `/plans/${planId}`, ho.token, { base_version: base, scene }).expect(200);

  it('AC-02: a plan change that touches no filled line leaves the estimate current', async () => {
    const s = await sentFromPlan();
    await saveScene(s.planId, 1, { ...s.scene, name: 'Stale flat renamed' });
    const r = EstimateStaleness.parse((await report(s.id, 1).expect(200)).body);
    expect(r.stale).toBe(false);
    expect(r.to_plan_version).toBe(2);
  });

  it('AC-01, AC-03: a smaller room makes the estimate stale and blocks accepting it', async () => {
    const s = await sentFromPlan();
    const shrunk = {
      ...s.scene,
      nodes: s.scene.nodes.map((n) => (n.x_mm === 4_000 ? { ...n, x_mm: 3_500 } : n)),
    };
    await saveScene(s.planId, 1, shrunk);
    const r = EstimateStaleness.parse((await report(s.id, 1).expect(200)).body);
    expect(r.stale).toBe(true);
    expect(r.reason).toBe('plan_changed');
    const floor = r.changed.find((c) => c.boq_line_id.endsWith(':flooring'))!;
    expect(floor.new_quantity!).toBeLessThan(floor.old_quantity!);
    const acc = await accept(s.id, 1, s.total);
    expect(acc.status).toBe(409);
    expect(JSON.stringify(acc.body)).toMatch(/plan_changed/);
    const [st] = await h.db.sql<{ status: string }[]>`
      SELECT status FROM project_estimates WHERE project_id = ${s.id} AND version = 1`;
    expect(st!.status).toBe('sent');
  });

  it('AC-04, AC-05: only the professional recalculates; quantities move, rates and manual lines stay', async () => {
    const s = await sentFromPlan();
    const shrunk = {
      ...s.scene,
      nodes: s.scene.nodes.map((n) => (n.x_mm === 4_000 ? { ...n, x_mm: 3_500 } : n)),
    };
    await saveScene(s.planId, 1, shrunk);
    expect((await recalc(s.id, ho.token)).status).toBe(403);
    const e = Estimate.parse((await recalc(s.id).expect(200)).body);
    expect(e.version).toBe(2);
    const planLines = e.lines.filter((l) => l.source?.kind === 'plan');
    expect(planLines.every((l) => l.source?.kind === 'plan' && l.source.plan_version === 2)).toBe(
      true,
    );
    expect(planLines.every((l) => l.rate_paise === 50_000)).toBe(true);
    expect(e.lines.find((l) => l.label === 'Manual line')?.rate_paise).toBe(10_000);
    const r = EstimateStaleness.parse((await report(s.id, 2, pro.token).expect(200)).body);
    expect(r.stale).toBe(false);
  });

  it('AC-06: accepting an older version when a newer one was sent says newer_version', async () => {
    const s = await sentFromPlan();
    await putDraft(s.id, draftBody([line({ rate_paise: 70_000 })])).expect(200);
    await send(s.id, { change_reason: 'Rates updated' }).expect(200);
    const acc = await accept(s.id, 1, s.total);
    expect(acc.status).toBe(409);
    expect(JSON.stringify(acc.body)).toMatch(/newer_version/);
  });

  it('AC-08: a deleted plan gives plan_unavailable and leaves the estimate untouched', async () => {
    const s = await sentFromPlan();
    await h.db.sql`UPDATE home_plans SET deleted_at = now() WHERE id = ${s.planId}`;
    const r = EstimateStaleness.parse((await report(s.id, 1).expect(200)).body);
    expect(r.reason).toBe('plan_unavailable');
    expect(r.stale).toBe(false);
  });
});

describe('MVP-T16: the homeowner decides an estimate from the web session', () => {
  it('reads and accepts with the cookie and the CSRF header; the phone sees it accepted', async () => {
    await setWebSignin(h, true);
    const { project, v1 } = await sentProject();
    const web = await webOf(ho);
    const got = Project.parse(
      (
        await request(server())
          .get(`${API}/projects/${project.id}`)
          .set('Cookie', web.cookie)
          .expect(200)
      ).body,
    );
    expect(got.current_estimate).toMatchObject({ version: 1, status: 'sent' });
    // Without the CSRF header a cookie write is refused and nothing changes.
    await request(server())
      .post(`${API}/projects/${project.id}/estimates/1/accept`)
      .set('Cookie', web.cookie)
      .set('Origin', WEB_ORIGIN)
      .send({ version: 1, total_paise: v1.total_paise })
      .expect(403);
    // A stale total is refused on the web exactly as on the phone.
    expect(
      err(
        await webWrite(h, web, 'post', `${API}/projects/${project.id}/estimates/1/accept`)
          .send({ version: 1, total_paise: v1.total_paise + 1 })
          .expect(409),
      ).code,
    ).toBe('ESTIMATE_STALE');
    const active = Project.parse(
      (
        await webWrite(h, web, 'post', `${API}/projects/${project.id}/estimates/1/accept`)
          .send({ version: 1, total_paise: v1.total_paise })
          .expect(200)
      ).body,
    );
    expect(active).toMatchObject({ status: 'active', accepted_estimate_version: 1 });
    // The phone (bearer) reads the same record as accepted, and the approvals record has one row.
    const phone = Project.parse(
      (await call('get', `/projects/${project.id}`, ho.token).expect(200)).body,
    );
    expect(phone.current_estimate).toMatchObject({ version: 1, status: 'accepted' });
    const rows = await h.db.sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM approvals WHERE subject_kind = 'estimate' AND subject_id = ${project.id}`;
    expect(rows[0]!.n).toBeGreaterThanOrEqual(1);
    await setWebSignin(h, false);
  });

  it('declines from the web; a stranger and the professional on the web are refused', async () => {
    await setWebSignin(h, true);
    const { project, v1 } = await sentProject();
    const stranger = await webOf(strangerHo);
    expect(
      err(
        await webWrite(h, stranger, 'post', `${API}/projects/${project.id}/estimates/1/decline`)
          .send({ version: 1, total_paise: v1.total_paise })
          .expect(404),
      ).code,
    ).toBe('NOT_FOUND');
    await request(server())
      .get(`${API}/projects/${project.id}`)
      .set('Cookie', stranger.cookie)
      .expect(404);
    const proWeb = await webOf(pro);
    expect(
      err(
        await webWrite(h, proWeb, 'post', `${API}/projects/${project.id}/estimates/1/accept`)
          .send({ version: 1, total_paise: v1.total_paise })
          .expect(403),
      ).code,
    ).toBe('ROLE_REQUIRED');
    // Drafting stays phone-only: the cookie alone is not a session on that route.
    await webWrite(h, proWeb, 'put', `${API}/projects/${project.id}/estimates/draft`)
      .send(draftBody([line()]))
      .expect(401);
    const web = await webOf(ho);
    const declined = Project.parse(
      (
        await webWrite(h, web, 'post', `${API}/projects/${project.id}/estimates/1/decline`)
          .send({ version: 1, total_paise: v1.total_paise })
          .expect(200)
      ).body,
    );
    expect(declined.current_estimate).toMatchObject({ version: 1, status: 'declined' });
    await setWebSignin(h, false);
  });

  it('with the web switch off the cookie reaches nothing', async () => {
    await setWebSignin(h, true);
    const { project } = await sentProject();
    const web = await webOf(ho);
    await setWebSignin(h, false);
    await request(server())
      .get(`${API}/projects/${project.id}`)
      .set('Cookie', web.cookie)
      .expect(401);
  });
});

describe('MVP-T28: the homeowner reads the estimate on the web', () => {
  it('reads every version and its plan staleness with the cookie; others are refused', async () => {
    await setWebSignin(h, true);
    const { project } = await sentProject();
    const web = await webOf(ho);
    const get = (path: string, cookie: string) =>
      request(server()).get(`${API}/projects/${project.id}${path}`).set('Cookie', cookie);
    const list = EstimateList.parse((await get('/estimates', web.cookie).expect(200)).body);
    expect(list.data.map((e) => [e.version, e.status])).toEqual([[1, 'sent']]);
    const v1 = Estimate.parse((await get('/estimates/1', web.cookie).expect(200)).body);
    expect(v1.lines).toHaveLength(1);
    // Not filled from a plan: never stale, so the web page leaves Accept on.
    const st = EstimateStaleness.parse(
      (await get('/estimates/1/staleness', web.cookie).expect(200)).body,
    );
    expect(st).toMatchObject({ stale: false, reason: null });
    // A stranger on the web reads nothing of it (the module's own 404).
    const stranger = await webOf(strangerHo);
    expect(err(await get('/estimates/1/staleness', stranger.cookie).expect(404)).code).toBe(
      'NOT_FOUND',
    );
    await get('/estimates', stranger.cookie).expect(404);
    // With the web switch off the cookie is not a session on the staleness read either.
    await setWebSignin(h, false);
    await get('/estimates/1/staleness', web.cookie).expect(401);
  });
});
