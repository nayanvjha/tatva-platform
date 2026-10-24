import { randomUUID } from 'node:crypto';
import { ConversationDetail, Message, MessageList } from '@tatva/contracts';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createHarness, type Harness } from './harness';
import { CONV, conversationKit, errorOf } from './conversations';
import { bearer } from './member';

/**
 * P9 phase 4.3: send, decline and call links (08 §2.11; ENQUIRY-005, 006, 008; MSG-003, 009,
 * 011, 018; CONSULT-006; E2E-21 and E2E-22 at the API level; SEC-07, SEC-08, SEC-12).
 */

let h: Harness;
let k: ReturnType<typeof conversationKit>;
let pro: { token: string; userId: string; proId: string };
/** Names are letters and spaces only (users_name rule). */
const NAMES = [
  'Anil Kumar',
  'Bina Paul',
  'Chetan Rao',
  'Divya Shah',
  'Esha Gill',
  'Gopal Das',
  'Hema Iyer',
  'Irfan Ali',
  'Jaya Sen',
  'Kabir Bose',
  'Leela Nair',
  'Mohan Lal',
  'Nisha Roy',
];

beforeAll(async () => {
  h = await createHarness({ valkeyDb: 5 });
  k = conversationKit(h, '9879');
  pro = await k.verifiedPro('Meera Shah');
});

afterAll(async () => {
  await h?.close();
});

const send = (token: string, id: string, body: object) =>
  request(k.server()).post(`${CONV}/${id}/messages`).set(bearer(token)).send(body);
const text = (body: string, client = randomUUID()) => ({ body, client_msg_id: client });
const callLink = (url: string, client = randomUUID()) => ({
  kind: 'call_link',
  url,
  client_msg_id: client,
});
const decline = (token: string, id: string, body: object) =>
  request(k.server()).post(`${CONV}/${id}/decline`).set(bearer(token)).send(body);

/** A fresh homeowner with a new enquiry to `pro`. */
async function thread(name: string) {
  const ho = await k.homeowner(name, 'homeowner');
  const created = await k.enquire(ho.token, pro.proId);
  return { ho, id: created.conversation.id, first: created.message.id };
}

describe('sending (E2E-21, MSG-003, ENQUIRY-005)', () => {
  it('lets both sides talk; the first professional reply accepts the enquiry', async () => {
    const { ho, id } = await thread('Ritu Sharma');
    // The homeowner may add while the enquiry is new.
    const more = Message.parse(
      (await send(ho.token, id, text('Also the balcony.')).expect(201)).body,
    );
    expect(more).toMatchObject({ kind: 'text', sender: 'me', body: 'Also the balcony.' });
    expect((await k.detail(ho.token, id)).status).toBe('new');

    const reply = Message.parse(
      (await send(pro.token, id, text('Thursday works for a visit.')).expect(201)).body,
    );
    expect(reply.sender).toBe('me');
    const detail = await k.detail(pro.token, id);
    expect(detail).toMatchObject({ status: 'active', can_decline: false });
    const [conv] = await h.db.sql<{ first_reply_at: string | null }[]>`
      SELECT first_reply_at FROM conversations WHERE id = ${id}`;
    expect(conv!.first_reply_at).not.toBeNull();

    const events = await h.db.sql<{ props: Record<string, unknown> }[]>`
      SELECT props FROM analytics_events WHERE name = 'message_sent' AND entity_id = ${id}
      ORDER BY occurred_at`;
    expect(events.map((e) => e.props)).toEqual([
      expect.objectContaining({
        sender_role: 'homeowner',
        is_first_reply: false,
        seconds_since_enquiry: null,
      }),
      expect.objectContaining({ sender_role: 'professional', is_first_reply: true }),
    ]);
    expect(typeof events[1]!.props.seconds_since_enquiry).toBe('number');

    // The homeowner polls and gets the reply as the counterpart's message.
    const poll = MessageList.parse(
      (
        await request(k.server())
          .get(`${CONV}/${id}/messages?since=2000-01-01T00:00:00.000Z`)
          .set(bearer(ho.token))
          .expect(200)
      ).body,
    );
    expect(poll.data.at(-1)).toMatchObject({
      sender: 'counterpart',
      body: 'Thursday works for a visit.',
      client_msg_id: null,
    });
  });

  it('replays the same client_msg_id once: one row, one event, one notification (UT-15, SEC-15)', async () => {
    const { ho, id } = await thread('Asha Verma');
    const body = text('Can you share a rough timeline?');
    const first = Message.parse((await send(ho.token, id, body).expect(201)).body);
    const again = await send(ho.token, id, body).expect(201);
    expect(again.headers['idempotent-replayed']).toBe('true');
    expect(Message.parse(again.body).id).toBe(first.id);
    const [n] = await h.db.sql<{ msgs: number; events: number }[]>`
      SELECT (SELECT count(*)::int FROM messages WHERE client_msg_id = ${body.client_msg_id}) AS msgs,
             (SELECT count(*)::int FROM analytics_events
               WHERE name = 'message_sent' AND entity_id = ${id}) AS events`;
    expect(n).toEqual({ msgs: 1, events: 1 });
    // The same id from the same sender in another conversation is refused.
    const second = await k.verifiedPro('Omar Sheikh');
    const other = await k.enquire(ho.token, second.proId);
    const reused = await send(ho.token, other.conversation.id, body).expect(400);
    expect(errorOf(reused.body).details).toMatchObject({ rule: 'reused' });
  });

  it('keeps one unread NTF-17 row per burst, and a new one after reading (D-P9-18)', async () => {
    const { ho, id } = await thread('Kiran Rao');
    await send(pro.token, id, text('Hello Kiran.')).expect(201);
    await send(pro.token, id, text('When can we visit?')).expect(201);
    const rows = async () =>
      h.db.sql<{ title: string; read_at: string | null }[]>`
        SELECT title, read_at FROM notifications
         WHERE user_id = ${ho.userId} AND event_code = 'NTF-17' ORDER BY created_at`;
    expect(await rows()).toEqual([{ title: 'Meera Shah sent you a message.', read_at: null }]);
    const list = MessageList.parse(
      (await request(k.server()).get(`${CONV}/${id}/messages`).set(bearer(ho.token)).expect(200))
        .body,
    );
    await request(k.server())
      .post(`${CONV}/${id}/read`)
      .set(bearer(ho.token))
      .send({ last_read_message_id: list.data.at(-1)!.id })
      .expect(204);
    expect((await rows()).every((r) => r.read_at !== null)).toBe(true);
    await send(pro.token, id, text('Saturday then?')).expect(201);
    expect(await rows()).toHaveLength(2);
  });

  it('limits messages per hour from settings (L-20, SEC-08)', async () => {
    const { ho, id } = await thread('Vikram Chauhan');
    await h.db.sql`UPDATE settings SET value = jsonb_set(value, '{messages_per_hour}', '3')
                   WHERE key = 'limits.messaging'`;
    h.settings.invalidate();
    try {
      // The enquiry's first message counts: two more pass, the next is refused.
      await send(ho.token, id, text('Second.')).expect(201);
      await send(ho.token, id, text('Third.')).expect(201);
      const res = await send(ho.token, id, text('Fourth.')).expect(429);
      const err = errorOf(res.body);
      expect(err.code).toBe('RATE_LIMITED');
      const retry = (err.details as { retry_after_s: number }).retry_after_s;
      expect(retry).toBeGreaterThan(3000);
      expect(res.headers['retry-after']).toBe(String(retry));
    } finally {
      await h.db.sql`UPDATE settings SET value = jsonb_set(value, '{messages_per_hour}', '60')
                     WHERE key = 'limits.messaging'`;
      h.settings.invalidate();
    }
  });
});

describe('send rules (MSG-009, ENQUIRY-008, P9-PLAN §5.2)', () => {
  it('closes the thread when the counterpart is suspended, leaves or the conversation closes', async () => {
    const a = await thread('Lakshmi Iyer');
    await h.db.sql`UPDATE users SET status = 'suspended', suspended_at = now(),
                   suspension_reason_code = 'other' WHERE id = ${a.ho.userId}`;
    const unavailable = await send(pro.token, a.id, text('Hello?')).expect(409);
    expect(errorOf(unavailable.body).details).toMatchObject({ reason: 'counterpart_unavailable' });

    const b = await thread('Sana Khan');
    await h.db
      .sql`UPDATE users SET status = 'deleted', deleted_at = now(), phone = NULL, name = NULL,
                   email = NULL WHERE id = ${b.ho.userId}`;
    const gone = await send(pro.token, b.id, text('Hello?')).expect(409);
    expect(errorOf(gone.body).details).toMatchObject({ reason: 'closed' });
    const formerMember = await k.detail(pro.token, b.id);
    expect(formerMember.counterpart).toMatchObject({
      kind: 'homeowner',
      name: null,
      is_former_member: true,
    });

    const c = await thread('Farah Siddiqui');
    await h.db
      .sql`UPDATE conversations SET status = 'closed', closed_at = now() WHERE id = ${c.id}`;
    const closed = await send(c.ho.token, c.id, text('Hello?')).expect(409);
    expect(errorOf(closed.body).details).toMatchObject({ reason: 'closed' });
  });

  it('lets a professional whose verification is suspended keep messaging (MVP-D-056)', async () => {
    const other = await k.verifiedPro('Imran Qureshi');
    const ho = await k.homeowner('Rohit Yadav', 'homeowner');
    const created = await k.enquire(ho.token, other.proId);
    const [staff] = await h.db.sql<{ id: string }[]>`
      INSERT INTO staff (email, name, role) VALUES ('p9-send-ops@example.test', 'Ops', 'ops') RETURNING id`;
    await h.db.sql`UPDATE professionals SET verification_status = 'suspended',
                     verification_suspended_at = now(), verification_suspension_reason_code = 'other',
                     verification_suspended_by_staff_id = ${staff!.id}
                   WHERE id = ${other.proId}`;
    await send(other.token, created.conversation.id, text('Still happy to help.')).expect(201);
    await send(ho.token, created.conversation.id, text('Thank you, see you Saturday.')).expect(201);
    const fromHo = await k.detail(ho.token, created.conversation.id);
    expect(fromHo.counterpart).toMatchObject({ kind: 'professional', available: false });
    expect(fromHo.read_only_reason).toBeNull();
    // A new enquiry is refused (D-P9-06).
    const fresh = await k.homeowner('Dev Malhotra', 'homeowner');
    const res = await k.start(fresh.token, k.enquiryBody(other.proId)).expect(422);
    expect(errorOf(res.body).code).toBe('PRO_NOT_ACCEPTING');
  });

  it('refuses non-participants with 404 and a suspended sender at the gate', async () => {
    const { ho, id } = await thread('Kavya Rao');
    const stranger = await k.homeowner('Arjun Mehta', 'homeowner');
    await send(stranger.token, id, text('Hello')).expect(404);
    await h.db.sql`UPDATE users SET status = 'suspended', suspended_at = now(),
                   suspension_reason_code = 'other' WHERE id = ${ho.userId}`;
    const res = await send(ho.token, id, text('Hello')).expect(403);
    expect(errorOf(res.body).code).toBe('ACCOUNT_SUSPENDED');
  });
});

describe('declining (E2E-22, ENQUIRY-006, D-P9-04)', () => {
  it.each([
    ['not_my_service', "I don't offer this service"],
    ['outside_service_area', 'Outside my service area'],
    ['fully_booked', 'Fully booked right now'],
    ['project_size_mismatch', "The project size isn't a fit for me"],
    ['other', 'Other reason'],
  ])('declines with %s: closed, system line, NTF-18 with the label only', async (reason, label) => {
    const { ho, id } = await thread(NAMES.shift()!);
    const note = reason === 'other' ? 'canary-decline-note: too far away' : undefined;
    const res = await decline(pro.token, id, { reason_code: reason, note }).expect(200);
    const detail = ConversationDetail.parse(res.body);
    expect(detail).toMatchObject({
      status: 'declined',
      read_only_reason: 'declined',
      can_decline: false,
    });
    expect(detail.declined).toMatchObject({ reason_code: reason, note: note ?? null });

    const homeowner = await k.detail(ho.token, id);
    expect(homeowner.declined?.note ?? null).toBe(note ?? null);
    expect(homeowner.reenquiry_after).not.toBeNull();
    const refused = await send(ho.token, id, text('Can you reconsider?')).expect(409);
    expect(errorOf(refused.body).details).toMatchObject({ reason: 'declined' });
    expect(
      (errorOf(refused.body).details as { reenquiry_after: string | null }).reenquiry_after,
    ).not.toBeNull();
    const proRefused = await send(pro.token, id, text('Sorry.')).expect(409);
    expect(errorOf(proRefused.body).details).toMatchObject({
      reason: 'declined',
      reenquiry_after: null,
    });

    const [note18] = await h.db.sql<{ title: string }[]>`
      SELECT title FROM notifications WHERE user_id = ${ho.userId} AND event_code = 'NTF-18'`;
    expect(note18!.title).toBe(`Meera Shah declined your enquiry. Reason: ${label}.`);
    const lines = await h.db.sql<{ system_event: { type: string; reason_code: string } }[]>`
      SELECT system_event FROM messages WHERE conversation_id = ${id} AND kind = 'system'`;
    expect(lines.map((l) => l.system_event)).toEqual([
      { type: 'enquiry_declined', reason_code: reason },
    ]);
    const [audit] = await h.db.sql<{ after: Record<string, unknown> }[]>`
      SELECT after FROM audit_log WHERE entity_id = ${id} AND action = 'conversation.declined'`;
    expect(audit!.after).toEqual({ reason_code: reason, has_note: note !== undefined });
    const [event] = await h.db.sql<{ props: Record<string, unknown> }[]>`
      SELECT props FROM analytics_events WHERE name = 'enquiry_declined' AND entity_id = ${id}`;
    expect(event!.props).toMatchObject({ reason_code: reason, has_note: note !== undefined });
    if (note) {
      const leak = await h.db.sql`
        SELECT 1 FROM notifications WHERE title LIKE '%canary-decline-note%' OR body LIKE '%canary-decline-note%'
        UNION ALL SELECT 1 FROM audit_log WHERE after::text LIKE '%canary-decline-note%'
        UNION ALL SELECT 1 FROM analytics_events WHERE props::text LIKE '%canary-decline-note%'`;
      expect(leak).toHaveLength(0);
    }
    const again = await decline(pro.token, id, { reason_code: 'fully_booked' }).expect(409);
    expect(errorOf(again.body)).toMatchObject({
      code: 'DECLINE_NOT_ALLOWED',
      details: { current_status: 'declined' },
    });
  });

  it('needs a note for other, only declines new enquiries, and only by the professional', async () => {
    const { ho, id } = await thread('Ishaan Kapoor');
    const noNote = await decline(pro.token, id, { reason_code: 'other' }).expect(400);
    expect(errorOf(noNote.body).code).toBe('VALIDATION_FAILED');
    const asHo = await decline(ho.token, id, { reason_code: 'fully_booked' }).expect(403);
    expect(errorOf(asHo.body).code).toBe('ROLE_REQUIRED');
    await send(pro.token, id, text('Happy to help.')).expect(201);
    const active = await decline(pro.token, id, { reason_code: 'fully_booked' }).expect(409);
    expect(errorOf(active.body).details).toMatchObject({ current_status: 'active' });
  });
});

describe('call links (P12, CONSULT-006, SEC-07)', () => {
  it('accepts Meet and Zoom from the professional, never fetches them, and marks older cards replaced', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const { ho, id } = await thread('Pooja Nair');
    const meet = Message.parse(
      (await send(pro.token, id, callLink('https://meet.google.com/abc-defg-hij')).expect(201))
        .body,
    );
    expect(meet).toMatchObject({
      kind: 'call_link',
      body: null,
      call_link: {
        url: 'https://meet.google.com/abc-defg-hij',
        host_label: 'Google Meet',
        replaced: false,
      },
    });
    // A call link does not accept the enquiry (D-P12-03).
    expect((await k.detail(pro.token, id)).status).toBe('new');
    await send(pro.token, id, callLink('https://us02web.zoom.us/j/8812345678?pwd=Xy')).expect(201);
    const seen = MessageList.parse(
      (await request(k.server()).get(`${CONV}/${id}/messages`).set(bearer(ho.token)).expect(200))
        .body,
    );
    const cards = seen.data.filter((m) => m.kind === 'call_link');
    expect(cards.map((c) => [c.call_link!.host_label, c.call_link!.replaced])).toEqual([
      ['Google Meet', true],
      ['Zoom', false],
    ]);
    expect(cards.every((c) => c.sender === 'counterpart')).toBe(true);
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();

    const leak = await h.db.sql`
      SELECT 1 FROM notifications WHERE title LIKE '%abc-defg-hij%'
      UNION ALL SELECT 1 FROM audit_log WHERE after::text LIKE '%abc-defg-hij%'
      UNION ALL SELECT 1 FROM analytics_events WHERE props::text LIKE '%abc-defg-hij%'`;
    expect(leak).toHaveLength(0);
  });

  it.each([
    ['http://meet.google.com/abc', 'https_only'],
    ['https://user:pw@meet.google.com/abc', 'userinfo'],
    ['https://meet.google.com:8443/abc', 'port'],
    ['https://142.250.183.14/abc', 'ip_literal'],
    ['https://meet.google.com./abc', 'trailing_dot'],
    ['https://zoom.us.evil.com/j/1', 'host_not_allowed'],
    ['https://wa.me/919876543210', 'host_not_allowed'],
    ['not a link', 'not_a_url'],
  ])('refuses %s with rule %s', async (url, rule) => {
    const { id } = await thread(NAMES.shift()!);
    const res = await send(pro.token, id, callLink(url)).expect(422);
    expect(errorOf(res.body)).toMatchObject({ code: 'CALL_LINK_INVALID', details: { rule } });
  });

  it('refuses a call link from the homeowner (D-P12-03)', async () => {
    const { ho, id } = await thread('Meghna Das');
    const res = await send(ho.token, id, callLink('https://meet.google.com/abc-defg-hij')).expect(
      403,
    );
    expect(errorOf(res.body)).toMatchObject({
      code: 'ROLE_REQUIRED',
      details: { required_role: 'professional' },
    });
  });
});

describe('message text stays in the thread (MSG-018, SEC-12)', () => {
  it('writes no message text to notifications, audit or analytics', async () => {
    const { ho, id } = await thread('Tara Menon');
    await send(ho.token, id, text('canary-body-text please call 9876543210')).expect(201);
    await send(pro.token, id, text('canary-reply-text sure')).expect(201);
    const leak = await h.db.sql`
      SELECT 1 FROM notifications WHERE title LIKE '%canary-%' OR body LIKE '%canary-%'
      UNION ALL SELECT 1 FROM audit_log WHERE after::text LIKE '%canary-%' OR before::text LIKE '%canary-%'
      UNION ALL SELECT 1 FROM analytics_events WHERE props::text LIKE '%canary-%'`;
    expect(leak).toHaveLength(0);
  });
});
