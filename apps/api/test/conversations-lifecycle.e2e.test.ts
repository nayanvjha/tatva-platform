import { randomUUID } from 'node:crypto';
import { DeletionPreview, HomeFeed, MessageList, ProfessionalProfile } from '@tatva/contracts';
import { FIRST_REPLY_STATS_JOB, firstReplyStatsJobId, MAINTENANCE_QUEUE } from '@tatva/storage';
import { Queue } from 'bullmq';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { reinstateVerification, revokeVerification } from '../src/cli/verification';
import { createHarness, type Harness } from './harness';
import { CONV, conversationKit } from './conversations';
import { bearer } from './member';
import { staffSession } from './staff-session';

/**
 * P9 phase 4.4: lifecycle and wiring (ENQUIRY-007, 008; MSG-008; DISCOVERY-007; D-P8-19,
 * D-P8-40, D-P9-06, D-P9-14, D-P9-23, D-P9-36). The J-10 conversation step and J-19 itself are
 * tested in the worker (`apps/worker/test/p9-jobs.test.ts`).
 */

let h: Harness;
let k: ReturnType<typeof conversationKit>;
let pro: { token: string; userId: string; proId: string; slug: string };
const VALKEY_DB = 6;

beforeAll(async () => {
  h = await createHarness({ valkeyDb: VALKEY_DB });
  k = conversationKit(h, '9880');
  const p = await k.verifiedPro('Meera Shah');
  const [row] = await h.db.sql<
    { slug: string }[]
  >`SELECT slug FROM professionals WHERE id = ${p.proId}`;
  pro = { ...p, slug: row!.slug };
});

afterAll(async () => {
  await h?.close();
});

const profile = async (token: string) =>
  ProfessionalProfile.parse(
    (
      await request(k.server())
        .get(`/api/v1/professionals/${pro.slug}`)
        .set(bearer(token))
        .expect(200)
    ).body,
  );
const home = async (token: string) =>
  HomeFeed.parse(
    (await request(k.server()).get('/api/v1/home').set(bearer(token)).expect(200)).body,
  );
const send = (token: string, id: string, body: string) =>
  request(k.server())
    .post(`${CONV}/${id}/messages`)
    .set(bearer(token))
    .send({ body, client_msg_id: randomUUID() });

describe('the profile knows the viewer’s conversation (D-P8-19)', () => {
  it('fills the conversation fields and the declined wait for a homeowner', async () => {
    const ho = await k.homeowner('Ritu Sharma', 'homeowner');
    expect((await profile(ho.token)).viewer).toMatchObject({
      conversation_id: null,
      conversation_status: null,
      can_contact: true,
    });
    const created = await k.enquire(ho.token, pro.proId);
    const id = created.conversation.id;
    expect((await profile(ho.token)).viewer).toMatchObject({
      conversation_id: id,
      conversation_status: 'new',
      can_contact: true,
      contact_disabled_reason: null,
    });
    await request(k.server())
      .post(`${CONV}/${id}/decline`)
      .set(bearer(pro.token))
      .send({ reason_code: 'fully_booked' })
      .expect(200);
    const waiting = (await profile(ho.token)).viewer!;
    expect(waiting).toMatchObject({
      conversation_status: 'declined',
      can_contact: false,
      contact_disabled_reason: 'declined_wait',
    });
    expect(new Date(waiting.reenquiry_after!).getTime()).toBeGreaterThan(Date.now());
    await h.db
      .sql`UPDATE conversations SET declined_at = now() - interval '31 days' WHERE id = ${id}`;
    expect((await profile(ho.token)).viewer).toMatchObject({
      can_contact: true,
      contact_disabled_reason: null,
      reenquiry_after: null,
    });
    // The professional viewing their own profile is unchanged.
    expect((await profile(pro.token)).viewer).toMatchObject({
      is_self: true,
      conversation_id: null,
    });
  });
});

describe('Home shows recent conversations (H-11, D-P8-40, D-P9-36)', () => {
  it('is first run without conversations and lists up to three after', async () => {
    const ho = await k.homeowner('Asha Verma', 'homeowner');
    expect(await home(ho.token)).toMatchObject({ conversations: [], is_first_run: true });
    const others = [
      await k.verifiedPro('Kavya Rao'),
      await k.verifiedPro('Imran Qureshi'),
      await k.verifiedPro('Farah Siddiqui'),
    ];
    await k.enquire(ho.token, pro.proId);
    for (const o of others) await k.enquire(ho.token, o.proId);
    const feed = await home(ho.token);
    expect(feed.is_first_run).toBe(false);
    expect(feed.conversations).toHaveLength(3);
    expect(feed.conversations[0]!.counterpart).toMatchObject({
      kind: 'professional',
      display_name: 'Farah Siddiqui',
    });
  });
});

describe('first reply statistics are queued (J-19, D-P9-14)', () => {
  it('adds one job per professional after the first reply commits', async () => {
    const ho = await k.homeowner('Neha Bhatia', 'homeowner');
    const created = await k.enquire(ho.token, pro.proId);
    const queue = new Queue(MAINTENANCE_QUEUE, {
      connection: {
        url: `${process.env.TEST_VALKEY_URL ?? 'redis://127.0.0.1:6380'}/${VALKEY_DB}`,
      },
    });
    try {
      await queue.remove(firstReplyStatsJobId(pro.proId));
      await send(ho.token, created.conversation.id, 'One more detail.').expect(201);
      expect(await queue.getJob(firstReplyStatsJobId(pro.proId))).toBeUndefined();
      await send(pro.token, created.conversation.id, 'Happy to help.').expect(201);
      const job = await queue.getJob(firstReplyStatsJobId(pro.proId));
      expect(job).toMatchObject({
        name: FIRST_REPLY_STATS_JOB,
        data: { professionalId: pro.proId },
      });
    } finally {
      await queue.close();
    }
  });
});

describe('verification changes write system lines (ENQUIRY-008, D-P9-06)', () => {
  it('adds professional_unavailable on revoke and professional_available on reinstate', async () => {
    await h.valkey.flushdb();
    await staffSession(h, 'p9-ops@tatva.test', 'ops');
    await staffSession(h, 'p9-ops2@tatva.test', 'ops');
    const other = await k.verifiedPro('Vikram Chauhan');
    const ho = await k.homeowner('Kiran Rao', 'homeowner');
    const created = await k.enquire(ho.token, other.proId);
    const id = created.conversation.id;

    expect(
      await revokeVerification(h.db, {
        professional: other.proId,
        by: 'p9-ops@tatva.test',
        reasonCode: 'fraud_suspected',
        reason: 'Reported for fake reviews',
      }),
    ).toMatchObject({ ok: true });
    // The thread continues for both (MVP-D-056).
    await send(ho.token, id, 'Are you still available?').expect(201);
    await send(other.token, id, 'Yes, still here.').expect(201);
    expect(
      await reinstateVerification(h.db, {
        professional: other.proId,
        by: 'p9-ops2@tatva.test',
        reason: 'Review found nothing wrong',
      }),
    ).toMatchObject({ ok: true });

    const thread = MessageList.parse(
      (await request(k.server()).get(`${CONV}/${id}/messages`).set(bearer(ho.token)).expect(200))
        .body,
    );
    expect(thread.data.map((m) => m.system_event?.type ?? m.kind)).toEqual([
      'text',
      'professional_unavailable',
      'text',
      'text',
      'professional_available',
    ]);
  });
});

describe('the deletion preview counts open conversations', () => {
  it('counts new and active conversations on either side', async () => {
    const ho = await k.homeowner('Dev Malhotra', 'homeowner');
    await k.enquire(ho.token, pro.proId);
    const preview = DeletionPreview.parse(
      (
        await request(k.server())
          .get('/api/v1/me/deletion-preview')
          .set(bearer(ho.token))
          .expect(200)
      ).body,
    );
    expect(preview.open_conversations).toBe(1);
  });
});
