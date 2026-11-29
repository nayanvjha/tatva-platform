import { randomUUID } from 'node:crypto';
import {
  ConversationCreated,
  ConversationList,
  MessageList,
  RoleAddResult,
} from '@tatva/contracts';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from './harness';
import { CONV, conversationKit, errorOf, FIRST } from './conversations';
import { bearer } from './member';

/**
 * P9 phase 4.2: start an enquiry and read conversations (08 §2.11; ENQUIRY-001 to 004, 007;
 * MSG-001, 002, 005, 006; E2E-20 at the API level). Sending, declining and call links are 4.3.
 */

let h: Harness;
let k: ReturnType<typeof conversationKit>;
let ho: { token: string; userId: string };
let pro: { token: string; userId: string; proId: string };

beforeAll(async () => {
  h = await createHarness({ valkeyDb: 2 });
  k = conversationKit(h, '9877');
  ho = await k.homeowner('Ritu Sharma', 'homeowner');
  pro = await k.verifiedPro('Meera Shah');
});

afterAll(async () => {
  await h?.close();
});

const list = async (token: string, query = '') =>
  ConversationList.parse(
    (await request(k.server()).get(`${CONV}${query}`).set(bearer(token)).expect(200)).body,
  );

describe('POST /conversations (ENQUIRY-002, 003, E2E-20)', () => {
  let conversationId: string;

  it('starts an enquiry: 201, status new, the first message, NTF-16, audit and event without text', async () => {
    const key = randomUUID();
    const body = k.enquiryBody(pro.proId);
    const res = await k.start(ho.token, body, key).expect(201);
    const created = ConversationCreated.parse(res.body);
    conversationId = created.conversation.id;
    expect(created.conversation).toMatchObject({
      status: 'new',
      origin: 'enquiry',
      unread_count: 0,
      can_send: true,
      can_decline: false,
      read_only_reason: null,
      counterpart: {
        kind: 'professional',
        professional_id: pro.proId,
        display_name: 'Meera Shah',
        available: true,
      },
    });
    expect(created.message).toMatchObject({ kind: 'text', sender: 'me', body: FIRST });
    expect(created.message.client_msg_id).toBe(body.first_message.client_msg_id);

    // A replay of the same key returns the same answer and writes nothing twice.
    const again = await k.start(ho.token, body, key).expect(201);
    expect(again.headers['idempotent-replayed']).toBe('true');
    expect(ConversationCreated.parse(again.body).message.id).toBe(created.message.id);
    const reused = await k
      .start(
        ho.token,
        { ...body, first_message: { ...body.first_message, body: `${FIRST} More.` } },
        key,
      )
      .expect(422);
    expect(errorOf(reused.body).code).toBe('IDEMPOTENCY_KEY_REUSED');

    const [counts] = await h.db.sql<{ conv: number; msgs: number }[]>`
      SELECT (SELECT count(*)::int FROM conversations WHERE homeowner_user_id = ${ho.userId}) AS conv,
             (SELECT count(*)::int FROM messages WHERE conversation_id = ${conversationId}) AS msgs`;
    expect(counts).toEqual({ conv: 1, msgs: 1 });

    const notes = await h.db.sql<
      { event_code: string; title: string; deep_link: string; entity_id: string }[]
    >`
      SELECT event_code, title, deep_link, entity_id FROM notifications WHERE user_id = ${pro.userId}`;
    expect(notes).toEqual([
      {
        event_code: 'NTF-16',
        title: 'New enquiry from Ritu.',
        deep_link: `/messages/${conversationId}`,
        entity_id: conversationId,
      },
    ]);
    const audit = await h.db.sql<{ action: string; after: unknown }[]>`
      SELECT action, after FROM audit_log WHERE entity_id = ${conversationId}`;
    expect(audit.map((a) => a.action)).toEqual(['conversation.enquiry_created']);
    const events = await h.db.sql<{ event_name: string; props: Record<string, unknown> }[]>`
      SELECT name AS event_name, props FROM analytics_events WHERE entity_id = ${conversationId}`;
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      event_name: 'enquiry_created',
      props: { is_new_conversation: true, attachment_count: 0, professional_id: pro.proId },
    });
    // No message text anywhere outside the messages table (MSG-018).
    const leaked = JSON.stringify({ notes, audit, events });
    expect(leaked).not.toContain('3 BHK');
  });

  it('appends to the open conversation with 200, NTF-17 and no new audit row (ENQUIRY-003)', async () => {
    const res = await k
      .start(ho.token, k.enquiryBody(pro.proId, 'One more detail: two bedrooms too.'))
      .expect(200);
    const appended = ConversationCreated.parse(res.body);
    expect(appended.conversation.id).toBe(conversationId);
    const [n] = await h.db.sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM conversations WHERE homeowner_user_id = ${ho.userId}`;
    expect(n!.n).toBe(1);
    const notes = await h.db.sql<{ event_code: string; title: string }[]>`
      SELECT event_code, title FROM notifications WHERE user_id = ${pro.userId} ORDER BY created_at`;
    expect(notes.map((x) => x.event_code)).toEqual(['NTF-16', 'NTF-17']);
    expect(notes[1]!.title).toBe('Ritu Sharma sent you a message.');
    const audit = await h.db.sql`SELECT 1 FROM audit_log WHERE entity_id = ${conversationId}`;
    expect(audit).toHaveLength(1);
    const events = await h.db.sql<{ props: { is_new_conversation: boolean } }[]>`
      SELECT props FROM analytics_events WHERE entity_id = ${conversationId} ORDER BY occurred_at`;
    expect(events.map((e) => e.props.is_new_conversation)).toEqual([true, false]);
  });

  it('records an enquiry started from an idea as origin idea on the event only (D-A2-05)', async () => {
    await k
      .start(ho.token, {
        ...k.enquiryBody(pro.proId, 'Saw this kitchen in Ideas, can you do something similar?'),
        origin: 'idea',
      })
      .expect(200);
    const events = await h.db.sql<{ props: Record<string, unknown>; schema_version: number }[]>`
      SELECT props, schema_version FROM analytics_events
       WHERE entity_id = ${conversationId} AND name = 'enquiry_created' ORDER BY occurred_at`;
    expect(events.map((e) => e.props.origin ?? null)).toEqual([null, null, 'idea']);
    expect(events.at(-1)!.schema_version).toBe(2);
    const bad = await k
      .start(ho.token, {
        ...k.enquiryBody(pro.proId, 'Another detail for the same room.'),
        origin: 'ad',
      })
      .expect(400);
    expect(errorOf(bad.body).code).toBe('VALIDATION_FAILED');
  });

  it('records an enquiry started from a Studio design as origin studio_design (D-TC-16)', async () => {
    await k
      .start(ho.token, {
        ...k.enquiryBody(pro.proId, 'Saw this design in the Studio, can you do this for us?'),
        origin: 'studio_design',
      })
      .expect(200);
    const events = await h.db.sql<{ props: Record<string, unknown> }[]>`
      SELECT props FROM analytics_events
       WHERE entity_id = ${conversationId} AND name = 'enquiry_created' ORDER BY occurred_at`;
    expect(events.map((e) => e.props.origin ?? null)).toEqual([
      null,
      null,
      'idea',
      'studio_design',
    ]);
  });

  it('checks the first message and the target (D-P9-05, D-P9-10)', async () => {
    const short = await k.start(ho.token, k.enquiryBody(pro.proId, 'Too short')).expect(400);
    expect(errorOf(short.body)).toMatchObject({ code: 'VALIDATION_FAILED', details: { min: 20 } });
    const files = await k
      .start(ho.token, {
        professional_id: pro.proId,
        first_message: { body: FIRST, client_msg_id: randomUUID(), file_ids: [randomUUID()] },
      })
      .expect(400);
    expect(errorOf(files.body).code).toBe('VALIDATION_FAILED');
    const unknown = await k.start(ho.token, k.enquiryBody(randomUUID())).expect(404);
    expect(errorOf(unknown.body).code).toBe('NOT_FOUND');

    await h.valkey.flushdb();
    const unverified = await k.kit.professional('Arjun Mehta');
    const notAccepting = await k.start(ho.token, k.enquiryBody(unverified.proId)).expect(422);
    expect(errorOf(notAccepting.body).code).toBe('PRO_NOT_ACCEPTING');

    // A member with both roles cannot enquire with their own professional profile.
    const dual = await k.verifiedPro('Dev Malhotra');
    const added = RoleAddResult.parse(
      (
        await request(k.server())
          .patch('/api/v1/me/roles')
          .set(bearer(dual.token))
          .send({ add: 'homeowner' })
          .expect(200)
      ).body,
    );
    await request(k.server())
      .patch('/api/v1/me/active-role')
      .set(bearer(added.session.token))
      .send({ role: 'homeowner' })
      .expect(200);
    const self = await k.start(added.session.token, k.enquiryBody(dual.proId)).expect(422);
    expect(errorOf(self.body).code).toBe('SELF_TARGET');
  });

  it('answers ROLE_REQUIRED to a professional and 401 signed out', async () => {
    const asPro = await k.start(pro.token, k.enquiryBody(pro.proId));
    // W0.07 (AC-07): was [401, 403]; a signed-in professional is refused by role, 403 exactly.
    expect(asPro.status).toBe(403);
    expect(errorOf(asPro.body).code).toBe('ROLE_REQUIRED');
    await request(k.server()).post(CONV).send(k.enquiryBody(pro.proId)).expect(401);
  });
});

describe('re-enquiry after a decline (ENQUIRY-007, D-P9-01)', () => {
  it('refuses inside the wait with the date and reopens after it', async () => {
    const other = await k.verifiedPro('Kavya Rao');
    const created = await k.enquire(ho.token, other.proId);
    const id = created.conversation.id;
    await h.db
      .sql`UPDATE conversations SET status = 'declined', declined_at = now() - interval '2 days',
                   declined_reason_code = 'fully_booked' WHERE id = ${id}`;
    const refused = await k.start(ho.token, k.enquiryBody(other.proId)).expect(409);
    const err = errorOf(refused.body);
    expect(err.code).toBe('CONVERSATION_CLOSED');
    expect(err.details).toMatchObject({ reason: 'declined' });
    const after = new Date(String((err.details as { reenquiry_after: string }).reenquiry_after));
    expect(Math.round((after.getTime() - Date.now()) / 86_400_000)).toBe(28);

    const detail = await k.detail(ho.token, id);
    expect(detail).toMatchObject({ read_only_reason: 'declined', can_send: false });
    expect(detail.declined).toMatchObject({ reason_code: 'fully_booked' });
    expect(detail.reenquiry_after).not.toBeNull();

    await h.db
      .sql`UPDATE conversations SET declined_at = now() - interval '31 days' WHERE id = ${id}`;
    const reopened = ConversationCreated.parse(
      (
        await k
          .start(ho.token, k.enquiryBody(other.proId, 'Hello again, are you free in December?'))
          .expect(201)
      ).body,
    );
    expect(reopened.conversation).toMatchObject({
      id,
      status: 'new',
      declined: null,
      read_only_reason: null,
    });
    // "Waiting" counts from the reopening, not the first enquiry (M-01 New enquiries, P-10).
    expect(Date.parse(reopened.conversation.enquiry_at)).toBeGreaterThan(
      Date.parse(reopened.conversation.created_at),
    );
    const kinds = await h.db.sql<{ kind: string; system_event: { type: string } | null }[]>`
      SELECT kind, system_event FROM messages WHERE conversation_id = ${id} ORDER BY created_at, id`;
    expect(kinds.map((m) => m.system_event?.type ?? m.kind)).toEqual([
      'text',
      'enquiry_reopened',
      'text',
    ]);
    const audit = await h.db.sql<{ action: string }[]>`
      SELECT action FROM audit_log WHERE entity_id = ${id} ORDER BY created_at`;
    expect(audit.map((a) => a.action)).toEqual([
      'conversation.enquiry_created',
      'conversation.reopened',
    ]);
  });

  it('refuses a closed pair for good', async () => {
    const third = await k.verifiedPro('Imran Qureshi');
    const created = await k.enquire(ho.token, third.proId);
    await h.db
      .sql`UPDATE conversations SET status = 'closed', closed_at = now() WHERE id = ${created.conversation.id}`;
    const res = await k.start(ho.token, k.enquiryBody(third.proId)).expect(409);
    expect(errorOf(res.body).details).toMatchObject({ reason: 'closed', reenquiry_after: null });
  });
});

describe('the rolling 24-hour enquiry limit (ENQUIRY-004, L-18, D-P9-15)', () => {
  it('counts new and reopened enquiries, not appends, and says when it resets', async () => {
    const limited = await k.homeowner('Asha Verma', 'homeowner');
    await h.db.sql`UPDATE settings SET value = jsonb_set(value, '{enquiries_per_24h}', '2')
                   WHERE key = 'limits.messaging'`;
    h.settings.invalidate();
    try {
      const a = await k.verifiedPro('Farah Siddiqui');
      const b = await k.verifiedPro('Vikram Chauhan');
      const c = await k.verifiedPro('Lakshmi Iyer');
      await k.enquire(limited.token, a.proId);
      await k.enquire(limited.token, b.proId);
      // Appending to an open conversation is not a new enquiry.
      await k.start(limited.token, k.enquiryBody(a.proId)).expect(200);
      const res = await k.start(limited.token, k.enquiryBody(c.proId)).expect(429);
      const err = errorOf(res.body);
      expect(err.code).toBe('ENQUIRY_LIMIT');
      const details = err.details as { retry_after_s: number; resets_at: string; limit: number };
      expect(details.limit).toBe(2);
      expect(details.retry_after_s).toBeGreaterThan(23 * 3600);
      expect(res.headers['retry-after']).toBe(String(details.retry_after_s));
      expect(new Date(details.resets_at).getTime()).toBeGreaterThan(Date.now());
    } finally {
      await h.db.sql`UPDATE settings SET value = jsonb_set(value, '{enquiries_per_24h}', '10')
                     WHERE key = 'limits.messaging'`;
      h.settings.invalidate();
    }
  });
});

describe('reading conversations (MSG-001, 002, 005, 006)', () => {
  it('lists per active role with unread counts, the New filter and the badge total', async () => {
    const reader = await k.homeowner('Neha Bhatia', 'homeowner');
    const p = await k.verifiedPro('Rohit Yadav');
    const created = await k.enquire(reader.token, p.proId);
    const id = created.conversation.id;

    const proList = await list(p.token);
    expect(proList.data.map((c) => c.id)).toEqual([id]);
    expect(proList.data[0]).toMatchObject({
      status: 'new',
      locality: null,
      enquiry_at: created.conversation.created_at,
      unread_count: 1,
      counterpart: { kind: 'homeowner', name: 'Neha Bhatia', is_former_member: false },
      last_message: { kind: 'text', sender_is_me: false },
    });
    expect(proList.meta).toEqual({ unread_conversations: 1, new_total: 1 });
    expect((await list(p.token, '?filter=new')).data.map((c) => c.id)).toEqual([id]);

    const hoList = await list(reader.token);
    expect(hoList.data[0]).toMatchObject({
      id,
      unread_count: 0,
      last_message: { sender_is_me: true },
    });
    expect(hoList.meta).toEqual({ unread_conversations: 0, new_total: null });
    const bad = await request(k.server())
      .get(`${CONV}?filter=new`)
      .set(bearer(reader.token))
      .expect(400);
    expect(errorOf(bad.body).code).toBe('VALIDATION_FAILED');
    await request(k.server()).get(`${CONV}?filter=consultations`).set(bearer(p.token)).expect(400);

    // The professional reads: the unread count and the NTF-16 row clear; the marker never moves back.
    const first = created.message.id;
    const reply = await k.insertMessage(id, p.userId, 'Thursday works for a visit.');
    await request(k.server())
      .post(`${CONV}/${id}/read`)
      .set(bearer(p.token))
      .send({ last_read_message_id: first })
      .expect(204);
    expect((await list(p.token)).meta.unread_conversations).toBe(0);
    const [unreadNote] = await h.db.sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM notifications WHERE user_id = ${p.userId} AND read_at IS NULL`;
    expect(unreadNote!.n).toBe(0);
    expect((await list(reader.token)).meta.unread_conversations).toBe(1);
    await request(k.server())
      .post(`${CONV}/${id}/read`)
      .set(bearer(reader.token))
      .send({ last_read_message_id: reply })
      .expect(204);
    await request(k.server())
      .post(`${CONV}/${id}/read`)
      .set(bearer(reader.token))
      .send({ last_read_message_id: first })
      .expect(204);
    const [marker] = await h.db.sql<{ m: string }[]>`
      SELECT homeowner_last_read_message_id AS m FROM conversations WHERE id = ${id}`;
    expect(marker!.m).toBe(reply);
    const foreign = await request(k.server())
      .post(`${CONV}/${id}/read`)
      .set(bearer(reader.token))
      .send({ last_read_message_id: randomUUID() })
      .expect(400);
    expect(errorOf(foreign.body).code).toBe('VALIDATION_FAILED');
  });

  it('pages history by cursor and polls by since with server_time (D-P9-11)', async () => {
    const reader = await k.homeowner('Kiran Rao', 'homeowner');
    const p = await k.verifiedPro('Sana Khan');
    const created = await k.enquire(reader.token, p.proId);
    const id = created.conversation.id;
    for (let i = 0; i < 34; i += 1)
      await k.insertMessage(id, i % 2 ? reader.userId : p.userId, `Message ${i}`);

    const page1 = MessageList.parse(
      (
        await request(k.server())
          .get(`${CONV}/${id}/messages`)
          .set(bearer(reader.token))
          .expect(200)
      ).body,
    );
    expect(page1.data).toHaveLength(30);
    expect(page1.data.at(-1)!.body).toBe('Message 33');
    expect(page1.data.map((m) => m.created_at)).toEqual(
      [...page1.data.map((m) => m.created_at)].sort(),
    );
    expect(page1.next_cursor).not.toBeNull();
    const page2 = MessageList.parse(
      (
        await request(k.server())
          .get(`${CONV}/${id}/messages?cursor=${page1.next_cursor}`)
          .set(bearer(reader.token))
          .expect(200)
      ).body,
    );
    expect(page2.data).toHaveLength(5);
    expect(page2.data[0]!.body).toBe(FIRST);
    expect(page2.next_cursor).toBeNull();
    // Own messages carry client_msg_id; the other side's never do.
    expect(page2.data[0]!.client_msg_id).not.toBeNull();
    expect(page1.data.find((m) => m.sender === 'counterpart')!.client_msg_id).toBeNull();

    const since = page1.server_time;
    await k.insertMessage(id, p.userId, 'A new one');
    const poll = MessageList.parse(
      (
        await request(k.server())
          .get(`${CONV}/${id}/messages?since=${since}`)
          .set(bearer(reader.token))
          .expect(200)
      ).body,
    );
    expect(poll.data.map((m) => m.body)).toContain('A new one');
    expect(poll.next_cursor).toBeNull();
    const both = await request(k.server())
      .get(`${CONV}/${id}/messages?since=${since}&cursor=${page1.next_cursor}`)
      .set(bearer(reader.token))
      .expect(400);
    expect(errorOf(both.body).code).toBe('VALIDATION_FAILED');
    const tampered = await request(k.server())
      .get(`${CONV}/${id}/messages?cursor=${page1.next_cursor!.slice(0, -2)}xx`)
      .set(bearer(reader.token))
      .expect(400);
    expect(errorOf(tampered.body).code).toBe('INVALID_CURSOR');
  });
});

describe('no leaks (MSG-018, SEC-12)', () => {
  it('never returns a phone number or the counterpart user id', async () => {
    const res = await request(k.server()).get(CONV).set(bearer(ho.token)).expect(200);
    const text = JSON.stringify(res.body);
    expect(text).not.toMatch(/\+91\d{10}/);
    expect(text).not.toContain(pro.userId);
  });
});
