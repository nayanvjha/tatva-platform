import type { DbHandle } from '@tatva/db';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { notifyUpdate } from '../src/cli/notify-update';
import { DB } from '../src/infra/infra.module';
import type { InAppCopy } from '../src/modules/notifications/catalogue';
import {
  NotificationService,
  type EmitInput,
} from '../src/modules/notifications/notification.service';
import { createHarness, type Harness } from './harness';
import { bearer, memberFactory } from './member';
import { staffSession } from './staff-session';

/**
 * The outbox (P11.2-1): `emit` writes one queued push row per device that can take the push, in
 * the notice's transaction, with the copy fixed at write time. Android and iPhone alike.
 */
let h: Harness;
let makeMember: ReturnType<typeof memberFactory>;
let notifications: NotificationService;
let db: DbHandle;

beforeAll(async () => {
  h = await createHarness({ valkeyDb: 8 });
  makeMember = memberFactory(h, '97730');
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
const register = (
  token: string,
  platform: 'android' | 'ios',
  push: string | null,
  permission: string,
) =>
  request(h.app.getHttpServer())
    .post('/api/v1/me/devices')
    .set(bearer(token))
    .send({
      installation_id: `install-out-${seq++}`,
      platform,
      push_token: push,
      os_permission: permission,
      app_version: '0.2.0',
      build_number: null,
      os_version: null,
      locale: null,
    })
    .expect(201);

const copy = (code: string, group: InAppCopy['group']): InAppCopy => ({
  code,
  group,
  priority: 'high',
  title: 'In-app title',
  body: null,
  deepLink: '/notifications',
});

const emit = (input: EmitInput) => db.db.transaction((tx) => notifications.emit(tx, input));

const deliveries = (notificationId: string) =>
  h.db.sql<
    {
      platform: string;
      push_title: string;
      push_body: string;
      status: string;
      template_version: number;
    }[]
  >`
    SELECT dv.platform::text AS platform, d.push_title, d.push_body, d.status::text AS status, d.template_version
      FROM notification_deliveries d JOIN devices dv ON dv.id = d.device_id
     WHERE d.notification_id = ${notificationId} ORDER BY dv.platform`;

describe('outbox at write', () => {
  it('one row per ready device on each platform, none for a device without a token or permission', async () => {
    const m = await makeMember('Meera Shah', 'professional');
    await register(m.token, 'android', `ExponentPushToken[test-out-a${seq}]`, 'granted');
    await register(m.token, 'ios', `ExponentPushToken[test-out-i${seq}]`, 'provisional');
    await register(m.token, 'ios', null, 'undetermined');
    await register(m.token, 'android', `ExponentPushToken[test-out-d${seq}]`, 'denied');
    const id = await emit({
      userId: m.userId,
      copy: copy('NTF-10', 'verification'),
      dedupeKey: `t:${seq++}`,
    });
    const rows = await deliveries(id!);
    expect(rows).toEqual([
      expect.objectContaining({
        platform: 'android',
        push_title: 'You are verified',
        status: 'queued',
      }),
      expect.objectContaining({
        platform: 'ios',
        push_title: 'You are verified',
        status: 'queued',
      }),
    ]);
    expect(rows[0]!.template_version).toBe(1);
  });

  it('a code with blanks needs its push input; with it the copy names who, never what', async () => {
    const m = await makeMember('Asha Rao', 'homeowner');
    await register(m.token, 'ios', `ExponentPushToken[test-out-b${seq}]`, 'granted');
    const without = await emit({
      userId: m.userId,
      copy: copy('NTF-17', 'messages'),
      dedupeKey: `t:${seq++}`,
    });
    expect(await deliveries(without!)).toEqual([]);
    const withPush = await emit({
      userId: m.userId,
      copy: copy('NTF-17', 'messages'),
      dedupeKey: `t:${seq++}`,
      push: { code: 'NTF-17', senderLabel: 'Meera Shah', unread: 3 },
    });
    expect(await deliveries(withPush!)).toEqual([
      expect.objectContaining({ push_title: 'Meera Shah', push_body: 'Sent you 3 new messages.' }),
    ]);
  });

  it('messages off writes no message rows; locked groups still write; in-app only codes never', async () => {
    const m = await makeMember('Asha Rao', 'homeowner');
    await register(m.token, 'android', `ExponentPushToken[test-out-c${seq}]`, 'granted');
    await request(h.app.getHttpServer())
      .put('/api/v1/me/notification-preferences')
      .set(bearer(m.token))
      .send({ groups: [{ group: 'messages', enabled: false }] })
      .expect(200);
    const msg = await emit({
      userId: m.userId,
      copy: copy('NTF-17', 'messages'),
      dedupeKey: `t:${seq++}`,
      push: { code: 'NTF-17', senderLabel: 'Meera Shah', unread: 1 },
    });
    expect(await deliveries(msg!)).toEqual([]);
    const safety = await emit({
      userId: m.userId,
      copy: copy('NTF-33', 'safety'),
      dedupeKey: `t:${seq++}`,
    });
    expect(await deliveries(safety!)).toHaveLength(1);
    const inApp = await emit({
      userId: m.userId,
      copy: copy('NTF-37', 'security'),
      dedupeKey: `t:${seq++}`,
    });
    expect(await deliveries(inApp!)).toEqual([]);
  });

  it('a rolled-back action leaves no notice and no row', async () => {
    const m = await makeMember('Asha Rao', 'homeowner');
    await register(m.token, 'android', `ExponentPushToken[test-out-r${seq}]`, 'granted');
    await expect(
      db.db.transaction(async (tx) => {
        await notifications.emit(tx, {
          userId: m.userId,
          copy: copy('NTF-33', 'safety'),
          dedupeKey: `t:${seq++}`,
        });
        throw new Error('business step failed');
      }),
    ).rejects.toThrow('business step failed');
    const rows = await h.db.sql`
      SELECT 1 FROM notification_deliveries d JOIN notifications n ON n.id = d.notification_id
       WHERE n.user_id = ${m.userId}`;
    expect(rows).toHaveLength(0);
  });
});

describe('notify-update CLI (NTF-70, D-P11-20)', () => {
  it('dry run counts devices below a version; --send notifies each member once; support is refused', async () => {
    await staffSession(h, 'p11-update@tatva.test', 'ops');
    await staffSession(h, 'p11-support@tatva.test', 'support');
    const old = await makeMember('Asha Rao', 'homeowner');
    const fresh = await makeMember('Bala Iyer', 'homeowner');
    await register(old.token, 'android', `ExponentPushToken[test-upd-o${seq}]`, 'granted');
    await register(fresh.token, 'android', `ExponentPushToken[test-upd-f${seq}]`, 'granted');
    await h.db.sql`UPDATE devices SET app_version = '0.1.9' WHERE user_id = ${old.userId}`;

    expect(
      await notifyUpdate(db, {
        by: 'p11-support@tatva.test',
        platform: 'all',
        below: '0.2.0',
        send: false,
      }),
    ).toMatchObject({ ok: false, code: 'STAFF_ROLE_REQUIRED' });
    const dry = await notifyUpdate(db, {
      by: 'p11-update@tatva.test',
      platform: 'android',
      below: '0.2.0',
      send: false,
    });
    expect(dry).toMatchObject({ ok: true, members: 1, devices: 1, sent: 0 });
    expect(await h.db.sql`SELECT 1 FROM notifications WHERE event_code = 'NTF-70'`).toHaveLength(0);
    expect(
      await notifyUpdate(db, {
        by: 'p11-update@tatva.test',
        platform: 'ios',
        below: '0.2.0',
        send: false,
      }),
    ).toMatchObject({ members: 0 });

    const sent = await notifyUpdate(db, {
      by: 'p11-update@tatva.test',
      platform: 'android',
      below: '0.2.0',
      send: true,
    });
    expect(sent).toMatchObject({ ok: true, members: 1, sent: 1 });
    const [n] = await h.db.sql<{ id: string; user_id: string }[]>`
      SELECT id, user_id FROM notifications WHERE event_code = 'NTF-70'`;
    expect(n!.user_id).toBe(old.userId);
    expect(await deliveries(n!.id)).toEqual([
      expect.objectContaining({ platform: 'android', push_title: 'Update Tatva' }),
    ]);
    expect(
      await notifyUpdate(db, {
        by: 'p11-update@tatva.test',
        platform: 'android',
        below: '0.2.0',
        send: true,
      }),
    ).toMatchObject({ sent: 0 });
    const audit = await h.db
      .sql`SELECT 1 FROM audit_log WHERE action = 'notification.update_notice'`;
    expect(audit).toHaveLength(2);
  });
});

describe('NTF-17 collapse (C-7)', () => {
  it('a newer message push for a conversation replaces one still waiting', async () => {
    const m = await makeMember('Asha Rao', 'homeowner');
    await register(m.token, 'android', `ExponentPushToken[test-col-${seq}]`, 'granted');
    const conversation = '0b5e8a52-7c1d-4f7e-9d4a-2a1b3c4d5e6f';
    const ntf17 = (key: string) =>
      emit({
        userId: m.userId,
        copy: copy('NTF-17', 'messages'),
        entity: { type: 'conversation', id: conversation },
        dedupeKey: key,
        push: { code: 'NTF-17', senderLabel: 'Meera Shah', unread: 1 },
      });
    const first = await ntf17(`col:${seq++}`);
    const second = await ntf17(`col:${seq++}`);
    expect((await deliveries(first!))[0]).toMatchObject({ status: 'suppressed' });
    expect((await deliveries(second!))[0]).toMatchObject({ status: 'queued' });
  });
});
