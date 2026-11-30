import { randomUUID } from 'node:crypto';
import {
  ConversationPlan,
  ErrorEnvelope,
  Message,
  PlanDetail,
  PlanMember,
  PlanShareList,
  type PlanScene,
} from '@tatva/contracts';
import { applyPlanCommand, createBlankPlan } from '@tatva/design';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CONV, conversationKit } from './conversations';
import { createHarness, type Harness } from './harness';
import { bearer } from './member';

/**
 * BF-140 running DS-061: a homeowner sends a saved plan into a conversation with a professional.
 * A `plan` card for clients that draw it, a plain line for the rest; the professional reads the
 * current version through the conversation share only. No lead, quote, payment or contract.
 */
let h: Harness;
let k: ReturnType<typeof conversationKit>;
let ho: { token: string; userId: string };
let editor: { token: string; userId: string };
let pro: { token: string; userId: string; proId: string };
let outsider: { token: string; userId: string; proId: string };
let conversationId: string;
const server = () => h.app.getHttpServer();
const codeOf = (body: unknown) => ErrorEnvelope.parse(body).error.code;

function scene(name: string, rooms = 2): PlanScene {
  let p = createBlankPlan(name);
  for (let i = 0; i < rooms; i++)
    p = applyPlanCommand(p, {
      type: 'add_rect_room',
      x_mm: i * 3_000,
      y_mm: 0,
      w_mm: 3_000,
      h_mm: 3_000,
      name: `Room ${i + 1}`,
      room_type: 'bedroom',
    });
  return p;
}

const send = (token: string, planId: string, body: object, key = randomUUID(), kinds = 'plan') =>
  request(server())
    .post(`/api/v1/plans/${planId}/send`)
    .set(bearer(token))
    .set('Idempotency-Key', key)
    .set('x-tatva-message-kinds', kinds)
    .send(body);

async function newPlan(name = 'Send home'): Promise<PlanDetail> {
  return PlanDetail.parse(
    (
      await request(server())
        .post('/api/v1/plans')
        .set(bearer(ho.token))
        .send({ scene: scene(name) })
        .expect(201)
    ).body,
  );
}

beforeAll(async () => {
  h = await createHarness({ valkeyDb: 8 });
  k = conversationKit(h, '9753');
  ho = await k.homeowner('Asha Rao', 'homeowner');
  editor = await k.homeowner('Ravi Kumar', 'homeowner');
  pro = await k.verifiedPro('Studio Pro');
  outsider = await k.verifiedPro('Other Pro');
  await h.valkey.flushdb();
  await h.db
    .sql`UPDATE settings SET value = '{"enabled":true}'::jsonb WHERE key = 'features.plan_studio'`;
  conversationId = (await k.enquire(ho.token, pro.proId)).conversation.id;
});
afterAll(async () => {
  await h?.close();
});

describe('send a plan to a professional (DS-061)', () => {
  it('posts a plan card with a snapshot, idempotently, and no lead', async () => {
    const plan = await newPlan();
    const key = randomUUID();
    const [leadsBefore] = await h.db.sql<{ n: number }[]>`SELECT count(*)::int AS n FROM leads`;
    const first = await send(
      ho.token,
      plan.id,
      { conversation_id: conversationId, note: 'Our plan' },
      key,
    );
    expect(first.status).toBe(201);
    const card = Message.parse(first.body);
    expect(card.kind).toBe('plan');
    expect(card.plan).toMatchObject({
      plan_id: plan.id,
      title: 'Send home',
      version: 1,
      rooms_count: 2,
      shared: true,
      current_version: 1,
    });
    expect(JSON.stringify(card.plan)).not.toContain('walls');
    const replay = await send(
      ho.token,
      plan.id,
      { conversation_id: conversationId, note: 'Our plan' },
      key,
    );
    expect(replay.status).toBe(201);
    expect(replay.headers['idempotent-replayed']).toBe('true');
    expect(Message.parse(replay.body).id).toBe(card.id);
    const [leadsAfter] = await h.db.sql<{ n: number }[]>`SELECT count(*)::int AS n FROM leads`;
    expect(leadsAfter!.n).toBe(leadsBefore!.n);
    const [quotes] = await h.db.sql<{ n: number }[]>`SELECT count(*)::int AS n FROM projects`;
    expect(quotes!.n).toBe(0);

    // An app that does not draw plans reads the plain line with a web link.
    const plain = await request(server())
      .get(`${CONV}/${conversationId}/messages`)
      .set(bearer(pro.token))
      .expect(200);
    const line = (plain.body.data as Message[]).find((m) => m.id === card.id)!;
    expect(line.kind).toBe('text');
    expect(line.body).toMatch(
      /^Asha sent a plan: Send home\. Open it on the web: .*\/studio\/plan\/received\//,
    );
    // The note followed as text.
    expect((plain.body.data as Message[]).some((m) => m.body === 'Our plan')).toBe(true);

    const read = ConversationPlan.parse(
      (
        await request(server())
          .get(`/api/v1/plans/by-conversation/${conversationId}/${plan.id}`)
          .set(bearer(pro.token))
          .expect(200)
      ).body,
    );
    expect(read).toMatchObject({ homeowner_first_name: 'Asha', sent_version: 1, version: 1 });
    expect(JSON.stringify(read)).not.toMatch(/\+91|phone/);
    await request(server())
      .get(`/api/v1/plans/by-conversation/${conversationId}/${plan.id}`)
      .set(bearer(outsider.token))
      .expect(404);

    // Revoke ends access, and the card says so.
    const shares = PlanShareList.parse(
      (
        await request(server())
          .get(`/api/v1/plans/${plan.id}/shares`)
          .set(bearer(ho.token))
          .expect(200)
      ).body,
    );
    expect(shares.conversations).toHaveLength(1);
    await request(server())
      .delete(`/api/v1/plans/${plan.id}/shares/${shares.conversations[0]!.id}`)
      .set(bearer(ho.token))
      .expect(204);
    await request(server())
      .get(`/api/v1/plans/by-conversation/${conversationId}/${plan.id}`)
      .set(bearer(pro.token))
      .expect(404);
    const drawn = await request(server())
      .get(`${CONV}/${conversationId}/messages`)
      .set(bearer(pro.token))
      .set('x-tatva-message-kinds', 'plan')
      .expect(200);
    const stopped = (drawn.body.data as Message[]).find((m) => m.id === card.id)!;
    expect(stopped.plan).toMatchObject({ shared: false, current_version: null });
  });

  it('shows the newer version to the professional with the version that was sent', async () => {
    const plan = await newPlan('Growing');
    await send(ho.token, plan.id, { conversation_id: conversationId }).expect(201);
    await request(server())
      .put(`/api/v1/plans/${plan.id}`)
      .set(bearer(ho.token))
      .send({ base_version: 1, scene: scene('Growing', 3) })
      .expect(200);
    const read = ConversationPlan.parse(
      (
        await request(server())
          .get(`/api/v1/plans/by-conversation/${conversationId}/${plan.id}`)
          .set(bearer(pro.token))
          .expect(200)
      ).body,
    );
    expect(read).toMatchObject({ sent_version: 1, version: 2 });
    await request(server()).delete(`/api/v1/plans/${plan.id}`).set(bearer(ho.token)).expect(204);
    await request(server())
      .get(`/api/v1/plans/by-conversation/${conversationId}/${plan.id}`)
      .set(bearer(pro.token))
      .expect(404);
  });

  it('is owner only: a non-owner and an editor get 404', async () => {
    const plan = await newPlan('Owner only');
    const m = PlanMember.parse(
      (
        await request(server())
          .post(`/api/v1/plans/${plan.id}/members`)
          .set(bearer(ho.token))
          .send({ phone: '9753200001', role: 'editor' })
          .expect(201)
      ).body,
    );
    await request(server())
      .post(`/api/v1/plan-invites/${m.id}/accept`)
      .set(bearer(editor.token))
      .expect(200);
    await send(editor.token, plan.id, { conversation_id: conversationId }).expect(404);
  });

  it('refuses screened notes, a conversation that is not theirs, and a declined one', async () => {
    const plan = await newPlan('Refusals');
    const screened = await send(ho.token, plan.id, {
      conversation_id: conversationId,
      note: 'Call 9812345670',
    }).expect(422);
    expect(codeOf(screened.body)).toBe('BLOCKED_TEXT');
    const notMine = await send(ho.token, plan.id, { conversation_id: randomUUID() }).expect(422);
    expect(codeOf(notMine.body)).toBe('PLAN_SEND_TARGET_INVALID');
    const other = (await k.enquire(ho.token, outsider.proId)).conversation.id;
    await request(server())
      .post(`${CONV}/${other}/decline`)
      .set(bearer(outsider.token))
      .send({ reason_code: 'fully_booked' })
      .expect(200);
    const declined = await send(ho.token, plan.id, { conversation_id: other }).expect(422);
    expect(codeOf(declined.body)).toBe('PLAN_SEND_TARGET_INVALID');
  });

  it('accepts studio_plan as an enquiry origin', async () => {
    const third = await k.verifiedPro('Third Pro');
    const res = await k.start(
      ho.token,
      k.enquiryBody(third.proId, undefined, { origin: 'studio_plan' }),
    );
    // W0.07 (AC-07): was [200, 201]; a new enquiry answers 201 (200 is only an idempotent replay).
    expect(res.status).toBe(201);
  });
});
