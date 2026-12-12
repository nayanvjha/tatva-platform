import { randomUUID } from 'node:crypto';
import {
  ConversationCreated,
  EnquiryProjectShare,
  ErrorEnvelope,
  HomeProjectDetail,
  Message,
  MessageList,
  PlanDetail,
  type PlanScene,
} from '@tatva/contracts';
import { applyPlanCommand, createBlankPlan, DEFAULT_BRIEF } from '@tatva/design';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CONV, conversationKit } from './conversations';
import { createHarness, type Harness } from './harness';
import { bearer } from './member';

/**
 * P2.5 design parity (screens 083 to 087): a homeowner shares parts of a home project with the
 * enquiry that starts a conversation. The security property under test: the professional reads
 * exactly what was ticked (the brief snapshot, the ticked board through B-06, the ticked plan
 * through /plans/by-conversation) and nothing else of the project; a board or plan of the same
 * project that was not ticked answers 404, and so does the project itself. Behind
 * `features.enquiry_project_share` (seed 141, off): off answers 404 and starts no enquiry.
 */
let h: Harness;
let k: ReturnType<typeof conversationKit>;
let ho: { token: string; userId: string };
let other: { token: string; userId: string };
let pro: { token: string; userId: string; proId: string };
let pro2: { token: string; userId: string; proId: string };
let outsider: { token: string; userId: string; proId: string };
let projectId: string;
let sharedBoard: string;
let unsharedBoard: string;
let sharedPlan: string;
let unsharedPlan: string;
const server = () => h.app.getHttpServer();
const codeOf = (body: unknown) => ErrorEnvelope.parse(body).error.code;
const setFlag = (key: string, enabled: boolean) =>
  h.db.sql`UPDATE settings SET value = ${JSON.stringify({ enabled })}::jsonb WHERE key = ${key}`;

function scene(name: string): PlanScene {
  return applyPlanCommand(createBlankPlan(name), {
    type: 'add_rect_room',
    x_mm: 0,
    y_mm: 0,
    w_mm: 3_000,
    h_mm: 3_000,
    name: 'Room 1',
    room_type: 'bedroom',
  });
}

const get = (token: string, path: string) =>
  request(server()).get(`/api/v1${path}`).set(bearer(token));

async function newBoard(token: string, name: string) {
  return (
    await request(server())
      .post('/api/v1/boards')
      .set(bearer(token))
      .set('Idempotency-Key', randomUUID())
      .send({ name })
      .expect(201)
  ).body as { id: string };
}

async function attach(token: string, project: string, boardId: string) {
  await request(server())
    .post(`/api/v1/home-projects/${project}/assets`)
    .set(bearer(token))
    .set('Idempotency-Key', randomUUID())
    .send({ kind: 'board', board_id: boardId })
    .expect(201);
}

async function newPlan(token: string, project: string, name: string) {
  return PlanDetail.parse(
    (
      await request(server())
        .post('/api/v1/plans')
        .set(bearer(token))
        .send({ scene: scene(name), project_id: project })
        .expect(201)
    ).body,
  );
}

const share = (extra: object = {}) => ({
  project_id: projectId,
  brief: true,
  board_ids: [sharedBoard],
  plan_ids: [sharedPlan],
  ...extra,
});

const enquire = (token: string, proId: string, projectShare: object, kinds = 'project_share') =>
  request(server())
    .post(CONV)
    .set(bearer(token))
    .set('Idempotency-Key', randomUUID())
    .set('x-tatva-message-kinds', kinds)
    .send({ ...k.enquiryBody(proId), project_share: projectShare });

beforeAll(async () => {
  h = await createHarness({ valkeyDb: 9 });
  k = conversationKit(h, '9431');
  ho = await k.homeowner('Ananya Rao', 'homeowner');
  other = await k.homeowner('Kabir Das', 'homeowner');
  pro = await k.verifiedPro('Meera Nair');
  pro2 = await k.verifiedPro('Second Studio');
  outsider = await k.verifiedPro('Other Studio');
  await h.valkey.flushdb();
  await setFlag('features.plan_studio', true);
  await setFlag('features.project_spine', true);
  await setFlag('features.boards', true);
  projectId = HomeProjectDetail.parse(
    (
      await request(server())
        .post('/api/v1/home-projects')
        .set(bearer(ho.token))
        .send({ name: 'Rao residence, Sector 54' })
        .expect(201)
    ).body,
  ).id;
  await h.db.sql`UPDATE home_projects SET brief = ${JSON.stringify(DEFAULT_BRIEF)}::jsonb
                  WHERE id = ${projectId}`;
  sharedBoard = (await newBoard(ho.token, 'Living room warm neutrals')).id;
  unsharedBoard = (await newBoard(ho.token, 'Kitchen, not shared')).id;
  await attach(ho.token, projectId, sharedBoard);
  await attach(ho.token, projectId, unsharedBoard);
  sharedPlan = (await newPlan(ho.token, projectId, 'Ground floor')).id;
  unsharedPlan = (await newPlan(ho.token, projectId, 'First floor')).id;
});
afterAll(async () => {
  await h?.close();
});

describe('switched off (seed 141)', () => {
  it('refuses a project share with 404 and starts no enquiry', async () => {
    const [before] = await h.db.sql<{ n: number }[]>`SELECT count(*)::int AS n FROM conversations`;
    const res = await enquire(ho.token, pro.proId, share());
    expect(res.status).toBe(404);
    const [after] = await h.db.sql<{ n: number }[]>`SELECT count(*)::int AS n FROM conversations`;
    expect(after!.n).toBe(before!.n);
  });
});

describe('sharing a project with an enquiry (083 to 087)', () => {
  let conversationId: string;
  let shareId: string;

  beforeAll(async () => {
    await setFlag('features.enquiry_project_share', true);
  });

  it('starts the enquiry and posts one project card, in the ticked order', async () => {
    const res = await enquire(ho.token, pro.proId, share());
    expect(res.status).toBe(201);
    conversationId = ConversationCreated.parse(res.body).conversation.id;
    const list = MessageList.parse(
      (
        await get(pro.token, `/conversations/${conversationId}/messages`)
          .set('x-tatva-message-kinds', 'project_share')
          .expect(200)
      ).body,
    );
    const card = list.data.find((m) => m.kind === 'project_share')!;
    expect(card.project_share).toMatchObject({
      type: 'project_share',
      project_name: 'Rao residence, Sector 54',
      items: [
        { kind: 'brief' },
        { kind: 'board', board_id: sharedBoard, title: 'Living room warm neutrals' },
        { kind: 'plan', plan_id: sharedPlan, title: 'Ground floor', version: 1 },
      ],
    });
    shareId = card.project_share!.share_id;
    // No phone number or email travels in the card.
    expect(JSON.stringify(card)).not.toMatch(/\+91|@|9431/);
  });

  it('an app that does not draw the card reads the plain line', async () => {
    const list = MessageList.parse(
      (await get(pro.token, `/conversations/${conversationId}/messages`).expect(200)).body,
    );
    const line = list.data.find((m) => m.body?.includes('shared a project'));
    expect(line?.kind).toBe('text');
    expect(line?.body).toBe(
      'Ananya shared a project: Rao residence, Sector 54 (the brief; board Living room warm neutrals; plan Ground floor, version 1).',
    );
  });

  it('the professional reads the shared list with the brief snapshot', async () => {
    const read = EnquiryProjectShare.parse(
      (
        await get(pro.token, `/conversations/${conversationId}/project-shares/${shareId}`).expect(
          200,
        )
      ).body,
    );
    expect(read).toMatchObject({
      project_name: 'Rao residence, Sector 54',
      homeowner_first_name: 'Ananya',
    });
    expect(read.items.map((i) => i.kind)).toEqual(['brief', 'board', 'plan']);
    expect(read.items[0]).toMatchObject({
      kind: 'brief',
      brief: { bedrooms: DEFAULT_BRIEF.bedrooms },
    });
    expect(
      read.items.filter((i) => i.kind !== 'brief').every((i) => 'available' in i && i.available),
    ).toBe(true);
  });

  it('SECURITY: the professional opens only the ticked board and plan, never the rest of the project', async () => {
    // Ticked: open through the existing conversation grants.
    await get(pro.token, `/shared-boards/by-conversation/${conversationId}/${sharedBoard}`).expect(
      200,
    );
    await get(pro.token, `/plans/by-conversation/${conversationId}/${sharedPlan}`).expect(200);
    // Not ticked, same project: 404.
    await get(
      pro.token,
      `/shared-boards/by-conversation/${conversationId}/${unsharedBoard}`,
    ).expect(404);
    await get(pro.token, `/plans/by-conversation/${conversationId}/${unsharedPlan}`).expect(404);
    // The project itself, its assets, its members and the plans directly: 404 (not a member).
    await get(pro.token, `/home-projects/${projectId}`).expect(404);
    await get(pro.token, `/home-projects/${projectId}/assets`).expect(404);
    await get(pro.token, `/home-projects/${projectId}/members`).expect(404);
    await get(pro.token, `/plans/${sharedPlan}`).expect(404);
    await get(pro.token, `/plans/${unsharedPlan}`).expect(404);
    // No project membership was created.
    const [m] = await h.db.sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM project_members WHERE project_id = ${projectId}`;
    expect(m!.n).toBe(0);
  });

  it('SECURITY: anyone outside the conversation gets 404 for the share', async () => {
    await get(outsider.token, `/conversations/${conversationId}/project-shares/${shareId}`).expect(
      404,
    );
    await get(
      outsider.token,
      `/shared-boards/by-conversation/${conversationId}/${sharedBoard}`,
    ).expect(404);
    await get(outsider.token, `/plans/by-conversation/${conversationId}/${sharedPlan}`).expect(404);
    // A real conversation with a wrong share id is 404 too.
    await get(pro.token, `/conversations/${conversationId}/project-shares/${randomUUID()}`).expect(
      404,
    );
  });

  it('a board share revoked on its own route shows as no longer available, and B-06 closes', async () => {
    const [bs] = await h.db.sql<{ id: string }[]>`
      SELECT id FROM board_shares WHERE board_id = ${sharedBoard} AND conversation_id = ${conversationId}`;
    await request(server())
      .delete(`/api/v1/boards/${sharedBoard}/shares/${bs!.id}`)
      .set(bearer(ho.token))
      .expect(204);
    const read = EnquiryProjectShare.parse(
      (
        await get(pro.token, `/conversations/${conversationId}/project-shares/${shareId}`).expect(
          200,
        )
      ).body,
    );
    expect(read.items.find((i) => i.kind === 'board')).toMatchObject({ available: false });
    await get(pro.token, `/shared-boards/by-conversation/${conversationId}/${sharedBoard}`).expect(
      404,
    );
  });

  it('refuses items that are not on the project, and anyone else`s project, without starting an enquiry', async () => {
    const loose = await newBoard(ho.token, 'Not on any project');
    const [before] = await h.db.sql<{ n: number }[]>`SELECT count(*)::int AS n FROM conversations`;
    const notOn = await enquire(ho.token, pro2.proId, share({ board_ids: [loose.id] }));
    expect(notOn.status).toBe(400);
    expect(codeOf(notOn.body)).toBe('VALIDATION_FAILED');
    const theirs = await enquire(other.token, pro2.proId, share());
    expect(theirs.status).toBe(404);
    expect(codeOf(theirs.body)).toBe('PROJECT_NOT_FOUND');
    const [after] = await h.db.sql<{ n: number }[]>`SELECT count(*)::int AS n FROM conversations`;
    expect(after!.n).toBe(before!.n);
  });

  it('refuses the brief when the project has none, and an empty share', async () => {
    const bare = HomeProjectDetail.parse(
      (
        await request(server())
          .post('/api/v1/home-projects')
          .set(bearer(ho.token))
          .send({ name: 'No brief yet' })
          .expect(201)
      ).body,
    ).id;
    const res = await enquire(ho.token, pro2.proId, {
      project_id: bare,
      brief: true,
      board_ids: [],
      plan_ids: [],
    });
    expect(res.status).toBe(400);
    expect(ErrorEnvelope.parse(res.body).error.details).toMatchObject({
      field: 'project_share.brief',
      rule: 'missing',
    });
    const empty = await enquire(ho.token, pro2.proId, {
      project_id: bare,
      brief: false,
      board_ids: [],
      plan_ids: [],
    });
    expect(empty.status).toBe(400);
  });

  it('the share read answers 404 once the switch is off again', async () => {
    await setFlag('features.enquiry_project_share', false);
    await get(pro.token, `/conversations/${conversationId}/project-shares/${shareId}`).expect(404);
    await setFlag('features.enquiry_project_share', true);
    // The card message stays a valid Message for strict parsers.
    const list = (
      await get(ho.token, `/conversations/${conversationId}/messages`)
        .set('x-tatva-message-kinds', 'project_share')
        .expect(200)
    ).body as { data: unknown[] };
    for (const m of list.data) Message.parse(m);
  });
});
