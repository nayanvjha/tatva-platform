import { randomUUID } from 'node:crypto';
import {
  ConversationDetail,
  ConversationList,
  HomeFeed,
  PortfolioProjectPublic,
  ProfessionalList,
  ProfessionalProfile,
} from '@tatva/contracts';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { NotificationService } from '../src/modules/notifications/notification.service';
import { createHarness, type Harness } from './harness';
import { CONV, conversationKit, errorOf } from './conversations';
import { bearer } from './member';

/**
 * P10 phase 5.3 blocked-pair sweep (SAFETY-003, MSG-009, MVP-D-041, NQA-06, SAFETY-013; P10-PLAN
 * §5 block effects table): for a homeowner and a professional in a block, either way or both,
 * every member route that lets one reach or find the other answers as documented, the same for
 * both people, and everything returns after the unblock.
 */

let h: Harness;
let k: ReturnType<typeof conversationKit>;
const NOW = '2026-08-12T05:00:00.000Z';

interface Pro {
  token: string;
  userId: string;
  proId: string;
  slug: string;
  projectId: string;
}
let pro: Pro;
let control: Pro;
let other: { token: string; userId: string };

async function publicPro(name: string): Promise<Pro> {
  await h.valkey.flushdb();
  const p = await k.kit.professional(name);
  const project = await k.kit.published(p.token, 1, `${name} kitchen`);
  await h.db.sql`UPDATE professionals SET verification_status = 'verified', verified_at = ${NOW}
                 WHERE id = ${p.proId}`;
  const [loc] = await h.db.sql<
    { id: string }[]
  >`SELECT id FROM localities WHERE slug = 'sector-56'`;
  await h.db.sql`INSERT INTO professional_localities (professional_id, locality_id)
                 VALUES (${p.proId}, ${loc!.id})`;
  const [row] = await h.db.sql<
    { slug: string }[]
  >`SELECT slug FROM professionals WHERE id = ${p.proId}`;
  return { ...p, slug: row!.slug, projectId: project.id };
}

async function homeownerInSector56(name: string) {
  const ho = await k.homeowner(name, 'homeowner');
  const [loc] = await h.db.sql<
    { id: string }[]
  >`SELECT id FROM localities WHERE slug = 'sector-56'`;
  await h.db
    .sql`INSERT INTO homeowner_profiles (user_id, locality_id) VALUES (${ho.userId}, ${loc!.id})
                 ON CONFLICT (user_id) DO UPDATE SET locality_id = EXCLUDED.locality_id`;
  return ho;
}

beforeAll(async () => {
  h = await createHarness({ valkeyDb: 9 });
  k = conversationKit(h, '9884');
  pro = await publicPro('Meera Shah');
  control = await publicPro('Kavya Rao');
  other = await homeownerInSector56('Ritu Sharma');
});

afterAll(async () => {
  await h?.close();
});

const s = () => request(k.server());
const as = (token: string) => (r: request.Test) => r.set(bearer(token));
const block = (token: string, body: object) =>
  s().post('/api/v1/blocks').set(bearer(token)).send(body).expect(201);
const unblock = (token: string, userId: string) =>
  s().delete(`/api/v1/blocks/${userId}`).set(bearer(token)).expect(204);

const listIds = async (token?: string) => {
  const r = s().get('/api/v1/professionals?limit=50');
  const res = await (token ? as(token)(r) : r).expect(200);
  const list = ProfessionalList.parse(res.body);
  return { ids: list.data.map((c) => c.id), total: list.meta!.result_count };
};
const searchIds = async (token: string, q: string) =>
  ProfessionalList.parse(
    (await as(token)(s().post('/api/v1/professionals/search')).send({ q }).expect(200)).body,
  ).data.map((c) => c.id);
const homeIds = async (token: string) =>
  HomeFeed.parse(
    (await as(token)(s().get('/api/v1/home')).expect(200)).body,
  ).near_you.professionals.map((c) => c.id);
const profile = async (token: string) =>
  ProfessionalProfile.parse(
    (await as(token)(s().get(`/api/v1/professionals/${pro.slug}`)).expect(200)).body,
  );
const project = async (token: string) =>
  PortfolioProjectPublic.parse(
    (await as(token)(s().get(`/api/v1/portfolio-projects/${pro.projectId}`)).expect(200)).body,
  );

/** A homeowner in Sector 56 with an open enquiry to `pro`. */
async function pair(name: string) {
  const ho = await homeownerInSector56(name);
  const created = await k.enquire(ho.token, pro.proId);
  return { ho, id: created.conversation.id };
}

/** Every route of the effects table while the pair is blocked (either way or both). */
async function expectBlocked(ho: { token: string; userId: string }, id: string) {
  const send = (token: string, body: object) =>
    s()
      .post(`${CONV}/${id}/messages`)
      .set(bearer(token))
      .send({ client_msg_id: randomUUID(), ...body });
  const code = (res: request.Response) => ({ status: res.status, code: errorOf(res.body).code });
  const blocked = { status: 403, code: 'BLOCKED' };

  // Contact: the enquiry, both sides' messages, the call link and the decline (MSG-009).
  expect(code(await k.start(ho.token, k.enquiryBody(pro.proId)))).toEqual(blocked);
  expect(code(await send(ho.token, { body: 'Are you there?' }))).toEqual(blocked);
  expect(code(await send(pro.token, { body: 'Hello again.' }))).toEqual(blocked);
  expect(
    code(await send(pro.token, { kind: 'call_link', url: 'https://meet.google.com/abc-defg-hij' })),
  ).toEqual(blocked);
  expect(
    code(
      await s()
        .post(`${CONV}/${id}/decline`)
        .set(bearer(pro.token))
        .send({ reason_code: 'fully_booked' }),
    ),
  ).toEqual(blocked);

  // The thread stays readable for both, closed with the same reason (no direction, §21.9).
  for (const token of [ho.token, pro.token]) {
    const detail = ConversationDetail.parse(
      (await s().get(`${CONV}/${id}`).set(bearer(token)).expect(200)).body,
    );
    expect(detail).toMatchObject({
      read_only_reason: 'blocked',
      can_send: false,
      can_decline: false,
    });
    await s().get(`${CONV}/${id}/messages`).set(bearer(token)).expect(200);
    const row = ConversationList.parse(
      (await s().get(CONV).set(bearer(token)).expect(200)).body,
    ).data.find((c) => c.id === id);
    expect(row).toMatchObject({ read_only_reason: 'blocked', can_send: false });
  }

  // Discovery and home leave the professional out for this homeowner, totals included.
  const mine = await listIds(ho.token);
  expect(mine.ids).not.toContain(pro.proId);
  expect(mine.ids).toContain(control.proId);
  expect(mine.total).toBe(mine.ids.length);
  expect(await searchIds(ho.token, 'meera shah')).not.toContain(pro.proId);
  expect(await homeIds(ho.token)).not.toContain(pro.proId);
  // Guests and other members still see them (a block is between two people only).
  expect((await listIds()).ids).toContain(pro.proId);
  expect((await listIds(other.token)).ids).toContain(pro.proId);

  // A direct link still opens, with contact off and the same reason either way (MVP-D-041).
  expect((await profile(ho.token)).viewer).toMatchObject({
    can_contact: false,
    contact_disabled_reason: 'blocked',
  });
  expect((await project(ho.token)).viewer).toMatchObject({
    is_self: false,
    can_contact: false,
    contact_disabled_reason: 'blocked',
  });
}

async function expectRestored(ho: { token: string; userId: string }, id: string) {
  await s()
    .post(`${CONV}/${id}/messages`)
    .set(bearer(ho.token))
    .send({ body: 'Back again, is Thursday still fine?', client_msg_id: randomUUID() })
    .expect(201);
  const detail = ConversationDetail.parse(
    (await s().get(`${CONV}/${id}`).set(bearer(pro.token)).expect(200)).body,
  );
  expect(detail.read_only_reason).toBeNull();
  expect((await listIds(ho.token)).ids).toContain(pro.proId);
  expect(await homeIds(ho.token)).toContain(pro.proId);
  expect((await profile(ho.token)).viewer).toMatchObject({ contact_disabled_reason: null });
  expect((await project(ho.token)).viewer).toMatchObject({ can_contact: true });
}

describe('blocked-pair sweep (SAFETY-003)', () => {
  it('the homeowner blocks the professional', async () => {
    const { ho, id } = await pair('Asha Verma');
    await block(ho.token, { professional_id: pro.proId });
    await expectBlocked(ho, id);
    await unblock(ho.token, pro.userId);
    await expectRestored(ho, id);
  });

  it('the professional blocks the homeowner: the homeowner sees exactly the same', async () => {
    const { ho, id } = await pair('Bharat Joshi');
    await block(pro.token, { user_id: ho.userId });
    await expectBlocked(ho, id);
    await unblock(pro.token, ho.userId);
    await expectRestored(ho, id);
  });

  it('a mutual block needs both unblocks', async () => {
    const { ho, id } = await pair('Chitra Menon');
    await block(ho.token, { professional_id: pro.proId });
    await block(pro.token, { user_id: ho.userId });
    await unblock(ho.token, pro.userId);
    await expectBlocked(ho, id);
    await unblock(pro.token, ho.userId);
    await expectRestored(ho, id);
  });

  it('no notification crosses a block; system notices still go (NQA-06, D-P10-13)', async () => {
    const { ho } = await pair('Deepa Nair');
    await block(pro.token, { user_id: ho.userId });
    const notifications = h.app.get(NotificationService);
    const copy = {
      code: 'NTF-17',
      group: 'messages',
      priority: 'normal',
      title: 'New message',
      body: null,
      deepLink: '/messages',
    } as const;
    const [fromMember, fromSystem] = await h.db.db.transaction(async (tx) => [
      await notifications.emit(tx, {
        userId: ho.userId,
        copy,
        dedupeKey: `p10-sweep:${randomUUID()}`,
        actorUserId: pro.userId,
      }),
      await notifications.emit(tx, {
        userId: ho.userId,
        copy,
        dedupeKey: `p10-sweep:${randomUUID()}`,
      }),
    ]);
    expect(fromMember).toBeNull();
    expect(fromSystem).not.toBeNull();
    await unblock(pro.token, ho.userId);
    const after = await h.db.db.transaction((tx) =>
      notifications.emit(tx, {
        userId: ho.userId,
        copy,
        dedupeKey: `p10-sweep:${randomUUID()}`,
        actorUserId: pro.userId,
      }),
    );
    expect(after).not.toBeNull();
  });

  it('blocks and open reports never change the order anyone else sees (SAFETY-013)', async () => {
    const before = await listIds(other.token);
    const { ho } = await pair('Eshan Gupta');
    await block(ho.token, { professional_id: control.proId });
    for (const reporter of [ho.userId, pro.userId]) {
      await h.db
        .sql`INSERT INTO reports (reporter_user_id, subject_user_id, target_type, target_id, reason)
                     VALUES (${reporter}, ${control.userId}, 'user', ${control.userId}, 'spam')`;
    }
    expect(await listIds(other.token)).toEqual(before);
    expect((await listIds()).ids).toEqual(before.ids);
  });
});
