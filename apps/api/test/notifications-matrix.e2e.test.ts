import { randomUUID } from 'node:crypto';
import {
  ntf10Verified,
  ntf11NeedsMore,
  ntf12Rejected,
  ntf13Revoked,
  ntf33MessageUnderReview,
  ntf49ChangeApproved,
  ntf50ChangeNotApproved,
  ntf51Reinstated,
  PUSH_CODES,
  pushCopy,
  pushCopyProblems,
} from '@tatva/core';
import type { DbHandle } from '@tatva/db';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { DB } from '../src/infra/infra.module';
import { NTF, type InAppCopy } from '../src/modules/notifications/catalogue';
import { NotificationService } from '../src/modules/notifications/notification.service';
import { CONV, conversationKit } from './conversations';
import { createHarness, type Harness } from './harness';
import { bearer } from './member';

/**
 * NOTIF-007 matrix, NQA-09 privacy and NQA-06 blocks across codes (P11.3-2, phase 6.4). The message
 * codes run through the real routes; the staff and system codes through `emit` with the same copy
 * builders their emitters use (their triggers are proved in the verification, reports and files
 * suites). Every member has an Android and an iPhone device, so every row is checked on both.
 */
let h: Harness;
let k: ReturnType<typeof conversationKit>;
let notifications: NotificationService;
let db: DbHandle;
const CANARY = 'CANARY-7f3a';

beforeAll(async () => {
  h = await createHarness({ valkeyDb: 9 });
  k = conversationKit(h, '9774');
  notifications = h.app.get(NotificationService);
  db = h.app.get<DbHandle>(DB);
});
afterAll(async () => {
  await h?.close();
});
beforeEach(async () => {
  await h.valkey.flushdb();
});

let seq = 0;
async function phones(token: string) {
  for (const platform of ['android', 'ios'] as const) {
    await request(h.app.getHttpServer())
      .post('/api/v1/me/devices')
      .set(bearer(token))
      .send({
        installation_id: `install-mx-${seq++}`,
        platform,
        push_token: `ExponentPushToken[test-mx-${seq++}]`,
        os_permission: 'granted',
        app_version: '0.2.0',
        build_number: null,
        os_version: null,
        locale: null,
      })
      .expect(201);
  }
}

interface Row {
  code: string;
  event_group: string;
  priority: string;
  deep_link: string | null;
  dedupe_key: string | null;
  platform: string | null;
  push_title: string | null;
  push_body: string | null;
}
const rowsFor = (userId: string, code: string) =>
  h.db.sql<Row[]>`
    SELECT n.event_code AS code, n.event_group::text AS event_group, n.priority::text AS priority,
           n.deep_link, n.dedupe_key, dv.platform::text AS platform, d.push_title, d.push_body
      FROM notifications n
      LEFT JOIN notification_deliveries d ON d.notification_id = n.id
      LEFT JOIN devices dv ON dv.id = d.device_id
     WHERE n.user_id = ${userId} AND n.event_code = ${code}
     ORDER BY n.created_at, dv.platform`;

/** Every push row of a member: title, body and the payload's data, as text to search. */
const pushText = async (userId: string) =>
  JSON.stringify(
    await h.db.sql`
      SELECT d.push_title, d.push_body, n.deep_link, n.event_code FROM notification_deliveries d
        JOIN notifications n ON n.id = d.notification_id WHERE n.user_id = ${userId}`,
  );

describe('matrix: message codes through the real routes', () => {
  it('NTF-16, 17 and 18 write the notice and one push per device with the catalogue copy', async () => {
    const pro = await k.verifiedPro('Meera Shah');
    await phones(pro.token);
    const ho = await k.homeowner('Asha Rao Kapoor', 'homeowner');
    await phones(ho.token);
    const [loc] = await h.db.sql<
      { id: string; name: string }[]
    >`SELECT id, name FROM localities LIMIT 1`;
    const [cat] = await h.db.sql<{ id: string; name: string }[]>`
      SELECT c.id, c.name FROM categories c JOIN professionals p ON p.primary_category_id = c.id
       WHERE p.id = ${pro.proId}`;
    const created = await k.start(
      ho.token,
      k.enquiryBody(pro.proId, `Hello ${CANARY}, call me on 98765 43210`, {
        category_id: cat!.id,
        locality_id: loc!.id,
      }),
    );
    // W0.07 (AC-07): was [200, 201]; a new enquiry answers 201 (200 is only an idempotent replay).
    expect(created.status).toBe(201);
    const id = (created.body as { conversation: { id: string } }).conversation.id;

    const n16 = await rowsFor(pro.userId, 'NTF-16');
    expect(n16.map((r) => r.platform)).toEqual(['android', 'ios']);
    expect(n16[0]).toMatchObject({
      event_group: 'messages',
      deep_link: `/messages/${id}`,
      push_title: 'New enquiry from Asha',
      push_body: `About ${cat!.name} in ${loc!.name}. Open Messages to reply.`,
    });

    // The professional replies twice: one NTF-17 for the homeowner, one push row per device.
    for (const body of [`Sure ${CANARY}`, 'Thursday works.']) {
      await request(h.app.getHttpServer())
        .post(`${CONV}/${id}/messages`)
        .set(bearer(pro.token))
        .send({ body, client_msg_id: randomUUID() })
        // W0.07 (AC-07): was [200, 201]; POST messages is @HttpCode(201).
        .expect(201);
    }
    const n17 = await rowsFor(ho.userId, 'NTF-17');
    expect(n17.map((r) => r.platform)).toEqual(['android', 'ios']);
    expect(n17[0]).toMatchObject({ push_title: 'Meera Shah', push_body: 'Sent you a message.' });

    // A second enquiry, declined: NTF-18 names the professional and the reason only.
    const ho2 = await k.homeowner('Bina Das', 'homeowner');
    await phones(ho2.token);
    const second = await k.enquire(ho2.token, pro.proId);
    await request(h.app.getHttpServer())
      .post(`${CONV}/${second.conversation.id}/decline`)
      .set(bearer(pro.token))
      .send({ reason_code: 'other', note: `Busy ${CANARY}` })
      .expect(200);
    const n18 = await rowsFor(ho2.userId, 'NTF-18');
    expect(n18.map((r) => r.platform)).toEqual(['android', 'ios']);
    expect(n18[0]!.push_title).toBe('Meera Shah cannot take this on');

    // NQA-09: no message text, note or number reaches a push row.
    for (const userId of [pro.userId, ho.userId, ho2.userId]) {
      const text = await pushText(userId);
      expect(text).not.toContain(CANARY);
      expect(text).not.toMatch(/98765|43210/);
      expect(text).not.toContain('Kapoor');
    }
  });

  it('messages off stops message pushes but keeps the notice; a locked code still delivers', async () => {
    const pro = await k.verifiedPro('Kiran Rao');
    await phones(pro.token);
    await request(h.app.getHttpServer())
      .put('/api/v1/me/notification-preferences')
      .set(bearer(pro.token))
      .send({ groups: [{ group: 'messages', enabled: false }] })
      .expect(200);
    const ho = await k.homeowner('Dev Mehta', 'homeowner');
    await k.enquire(ho.token, pro.proId);
    const n16 = await rowsFor(pro.userId, 'NTF-16');
    expect(n16).toHaveLength(1);
    expect(n16[0]!.platform).toBeNull();

    await db.db.transaction((tx) =>
      notifications.emit(tx, {
        userId: pro.userId,
        copy: copyOf(ntf10Verified()),
        dedupeKey: 'mx:locked',
      }),
    );
    expect((await rowsFor(pro.userId, 'NTF-10')).map((r) => r.platform)).toEqual([
      'android',
      'ios',
    ]);
  });
});

describe('NQA-06: blocks across the actor codes', () => {
  it('a block either way writes no notice and no push for NTF-16, 17 and 18', async () => {
    const pro = await k.verifiedPro('Ravi Sen');
    await phones(pro.token);
    const ho = await k.homeowner('Gita Roy', 'homeowner');
    await phones(ho.token);
    const created = await k.enquire(ho.token, pro.proId);
    const id = created.conversation.id;
    const before = (await rowsFor(pro.userId, 'NTF-16')).length;
    // The homeowner blocks the professional; the thread is closed to both, and anything the
    // emitter is asked to write between them is dropped.
    await h.db
      .sql`INSERT INTO blocks (blocker_user_id, blocked_user_id) VALUES (${ho.userId}, ${pro.userId})`;
    for (const [userId, actor, copy] of [
      [pro.userId, ho.userId, 'NTF-16'],
      [ho.userId, pro.userId, 'NTF-17'],
      [ho.userId, pro.userId, 'NTF-18'],
    ] as const) {
      const written = await db.db.transaction((tx) =>
        notifications.emit(tx, {
          userId,
          actorUserId: actor,
          copy: {
            code: copy,
            group: 'messages',
            priority: 'high',
            title: 'x',
            body: null,
            deepLink: `/messages/${id}`,
          },
          dedupeKey: `mx:block:${copy}`,
          push:
            copy === 'NTF-16'
              ? { code: copy, homeownerFirstName: 'Gita', category: null, locality: null }
              : copy === 'NTF-17'
                ? { code: copy, senderLabel: 'Ravi Sen', unread: 1 }
                : { code: copy, professionalLabel: 'Ravi Sen', reason: 'fully_booked' },
        }),
      );
      expect(written, copy).toBeNull();
    }
    expect((await rowsFor(pro.userId, 'NTF-16')).length).toBe(before);
    // A system notice still reaches a member in a block.
    await db.db.transaction((tx) =>
      notifications.emit(tx, {
        userId: ho.userId,
        copy: copyOf(ntf33MessageUnderReview(id)),
        dedupeKey: 'mx:sys',
      }),
    );
    expect((await rowsFor(ho.userId, 'NTF-33')).map((r) => r.platform)).toEqual(['android', 'ios']);
  });
});

/** The core builders return the shared in-app shape; the API's InAppCopy is the same fields. */
const copyOf = (c: {
  code: string;
  group: string;
  priority: string;
  title: string;
  body: string | null;
  deepLink: string;
}) => c as unknown as InAppCopy;

describe('matrix: staff and system codes through emit', () => {
  const cases: [string, () => InAppCopy][] = [
    ['NTF-10', () => copyOf(ntf10Verified())],
    ['NTF-11', () => copyOf(ntf11NeedsMore(2))],
    ['NTF-12', () => copyOf(ntf12Rejected(`The ID photo was unclear ${CANARY}`))],
    ['NTF-13', () => copyOf(ntf13Revoked('documents_invalid'))],
    ['NTF-33', () => copyOf(ntf33MessageUnderReview(randomUUID()))],
    ['NTF-49', () => copyOf(ntf49ChangeApproved('bio'))],
    ['NTF-50', () => copyOf(ntf50ChangeNotApproved('bio', `Not allowed ${CANARY}`))],
    ['NTF-51', () => copyOf(ntf51Reinstated())],
    ['NTF-70', () => NTF.updateTatva()],
    // Scenario 2 W3.02: a sample to approve and its decision.
    ['NTF-91', () => NTF.sampleToApprove(`Our flat ${CANARY}`, randomUUID())],
    ['NTF-92', () => NTF.sampleDecided(`Our flat ${CANARY}`, randomUUID(), false)],
  ];

  it.each(cases)(
    '%s: one row per device, the catalogue copy, no free text',
    async (code, build) => {
      const pro = await k.verifiedPro(
        `Asha ${code.slice(4)}`.replace(/\d/g, (d) => 'abcdefghij'[Number(d)]!),
      );
      await phones(pro.token);
      const copy = build();
      expect(copy.code).toBe(code);
      await db.db.transaction((tx) =>
        notifications.emit(tx, { userId: pro.userId, copy, dedupeKey: `mx:${code}` }),
      );
      const rows = await rowsFor(pro.userId, code);
      expect(rows.map((r) => r.platform)).toEqual(['android', 'ios']);
      const expected = pushCopy({ code })!;
      expect(pushCopyProblems(expected)).toEqual([]);
      for (const r of rows) {
        expect(r).toMatchObject({
          event_group: copy.group,
          dedupe_key: `mx:${code}`,
          push_title: expected.title,
          push_body: expected.body,
        });
        expect(r.deep_link).toMatch(/^\//);
      }
      expect(PUSH_CODES[code]).toBeDefined();
      expect(await pushText(pro.userId)).not.toContain(CANARY);
    },
  );
});
