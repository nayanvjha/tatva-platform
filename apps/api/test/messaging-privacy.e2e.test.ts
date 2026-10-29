import { randomUUID } from 'node:crypto';
import { CLIENT_EVENT_PROPS, EventsResult, SERVER_EVENT_PROPS } from '@tatva/contracts';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from './harness';
import { CONV, conversationKit } from './conversations';
import { bearer } from './member';

/**
 * P9.12-3 and SEC-12 (phase 4.9): the four messaging events carry exactly their documented
 * props, and canary strings written into message bodies, decline notes and call links never
 * reach notifications, audit rows or server events (14 line 88 canary pattern); idempotency
 * records keep a request hash only. The request log and Sentry payloads are covered by `logger.test.ts` and
 * `sentry-scrub.test.ts` with the same canaries.
 */

let h: Harness;
let k: ReturnType<typeof conversationKit>;

beforeAll(async () => {
  h = await createHarness({ valkeyDb: 7 });
  k = conversationKit(h, '9882');
});

afterAll(async () => {
  await h?.close();
});

const CANARY = {
  enquiry: 'canary-enquiry-body please call 9876543210',
  reply: 'canary-reply-body see you then',
  note: 'canary-decline-note we are moving',
  link: 'https://us02web.zoom.us/j/84512067733?pwd=canarylinkpwd',
};
const MARKS = ['canary-', 'canarylinkpwd', '9876543210'];

const keys = (o: object) => Object.keys(o).sort();
/** Every required prop; an optional one (e.g. `enquiry_created.origin`, D-A2-05) only when sent. */
const shapeKeys = (schema: { shape: object }, sent: object) =>
  keys(
    Object.fromEntries(
      Object.entries(schema.shape as Record<string, { isOptional: () => boolean }>).filter(
        ([k, v]) => !v.isOptional() || k in sent,
      ),
    ),
  );

describe('messaging privacy (P9.12-3, SEC-12)', () => {
  it('server events carry exactly their documented props and no text', async () => {
    const pro = await k.verifiedPro('Meera Shah');
    const ho = await k.homeowner('Ritu Sharma', 'homeowner');
    const created = await k.enquire(ho.token, pro.proId, CANARY.enquiry);
    const id = created.conversation.id;
    const send = (token: string, body: object) =>
      request(k.server()).post(`${CONV}/${id}/messages`).set(bearer(token)).send(body);
    await send(pro.token, { body: CANARY.reply, client_msg_id: randomUUID() }).expect(201);
    await send(pro.token, {
      kind: 'call_link',
      url: CANARY.link,
      client_msg_id: randomUUID(),
    }).expect(201);

    const other = await k.homeowner('Asha Verma', 'homeowner');
    const second = await k.enquire(other.token, pro.proId);
    await request(k.server())
      .post(`${CONV}/${second.conversation.id}/decline`)
      .set(bearer(pro.token))
      .send({ reason_code: 'other', note: CANARY.note })
      .expect(200);

    const rows = await h.db.sql<{ name: string; props: Record<string, unknown> }[]>`
      SELECT name, props FROM analytics_events
       WHERE name IN ('enquiry_created', 'message_sent', 'enquiry_declined')`;
    const names = new Set(rows.map((r) => r.name));
    expect([...names].sort()).toEqual(['enquiry_created', 'enquiry_declined', 'message_sent']);
    for (const row of rows) {
      const schema = SERVER_EVENT_PROPS[row.name as keyof typeof SERVER_EVENT_PROPS];
      expect({ name: row.name, keys: keys(row.props) }).toEqual({
        name: row.name,
        keys: shapeKeys(schema, row.props),
      });
    }

    // No canary anywhere a message could leak (MSG-018).
    const leaks = await h.db.sql<{ source: string }[]>`
      SELECT 'notifications' AS source FROM notifications
       WHERE concat(title, ' ', body, ' ', deep_link) ~ ${MARKS.join('|')}
      UNION ALL SELECT 'audit_log' FROM audit_log
       WHERE concat(before::text, ' ', after::text) ~ ${MARKS.join('|')}
      UNION ALL SELECT 'analytics_events' FROM analytics_events
       WHERE props::text ~ ${MARKS.join('|')}`;
    expect(leaks).toEqual([]);
    // The text itself is stored where it belongs.
    const [stored] = await h.db.sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM messages WHERE body LIKE 'canary-%'`;
    expect(stored!.n).toBe(2);
  });

  it('conversation_opened is accepted with its documented props and refused with anything more', async () => {
    const ho = await k.homeowner('Kiran Rao', 'homeowner');
    const props = {
      conversation_id: randomUUID(),
      source_screen_id: 'M-01',
      unread_count: 2,
      viewer_role: 'homeowner',
      is_read_only: false,
    };
    expect(keys(props)).toEqual(shapeKeys(CLIENT_EVENT_PROPS.conversation_opened, props));
    const event = (p: object) => ({
      event_id: randomUUID(),
      name: 'conversation_opened',
      schema_version: 1,
      occurred_at: new Date().toISOString(),
      screen_id: 'M-02',
      platform: 'ios',
      props: p,
    });
    const res = EventsResult.parse(
      (
        await request(k.server())
          .post('/api/v1/events')
          .set(bearer(ho.token))
          .send({
            anonymous_id: randomUUID(),
            events: [event(props), event({ ...props, body: 'canary-opened-body' })],
          })
          .expect(200)
      ).body,
    );
    expect(res.results.map((r) => r.error_code)).toEqual([null, 'EVENT_INVALID']);
    const leak = await h.db.sql`
      SELECT 1 FROM analytics_events WHERE props::text LIKE '%canary-opened-body%'`;
    expect(leak).toHaveLength(0);
  });
});
