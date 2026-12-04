import { randomUUID } from 'node:crypto';
import { Badges, ErrorEnvelope, NotificationList, NotificationPreferences } from '@tatva/contracts';
import type { DbHandle } from '@tatva/db';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { DB } from '../src/infra/infra.module';
import { NotificationService } from '../src/modules/notifications/notification.service';
import { conversationKit, CONV } from './conversations';
import { createHarness, type Harness } from './harness';
import { bearer } from './member';
import { ADMIN_ORIGIN, staffSession } from './staff-session';

/**
 * Preferences, badges and stale rows (P11-PLAN §5, D-P11-06, D-P11-11, D-P11-15, NOTIF-008,
 * NOTIF-010). Only `messages` can be turned off; the counts follow the active role.
 */
let h: Harness;
let k: ReturnType<typeof conversationKit>;
const server = () => h.app.getHttpServer();
const errorCode = (body: unknown) => ErrorEnvelope.parse(body).error.code;
const PREFS = '/api/v1/me/notification-preferences';

beforeAll(async () => {
  h = await createHarness({ valkeyDb: 7 });
  k = conversationKit(h, '9772');
});
afterAll(async () => {
  await h?.close();
});
beforeEach(async () => {
  await h.valkey.flushdb();
});

const prefs = async (token: string, query = '') =>
  NotificationPreferences.parse(
    (await request(server()).get(`${PREFS}${query}`).set(bearer(token)).expect(200)).body,
  );
const put = (token: string, groups: object[]) =>
  request(server()).put(PREFS).set(bearer(token)).send({ groups });
const badges = async (token: string) =>
  Badges.parse(
    (await request(server()).get('/api/v1/me/badges').set(bearer(token)).expect(200)).body,
  );

describe('notification preferences', () => {
  it('a homeowner has four groups, a professional five; only messages is off-able', async () => {
    const ho = await k.homeowner('Asha Rao', 'homeowner');
    const p = await prefs(ho.token);
    expect(p.groups.map((g) => [g.group, g.enabled, g.locked])).toEqual([
      ['messages', true, false],
      ['security', true, true],
      ['account', true, true],
      ['safety', true, true],
    ]);
    expect(p).toMatchObject({ push_available: false, device: null });

    const pro = await k.verifiedPro('Bala Iyer');
    expect((await prefs(pro.token)).groups.map((g) => g.group)).toEqual([
      'messages',
      'security',
      'account',
      'verification',
      'safety',
    ]);
  });

  it('turns messages off and on with one event per change; locked groups answer 422', async () => {
    const ho = await k.homeowner('Asha Rao', 'homeowner');
    const off = NotificationPreferences.parse(
      (await put(ho.token, [{ group: 'messages', enabled: false }]).expect(200)).body,
    );
    expect(off.groups[0]).toMatchObject({ group: 'messages', enabled: false });
    await put(ho.token, [{ group: 'messages', enabled: false }]).expect(200);
    await put(ho.token, [{ group: 'messages', enabled: true }]).expect(200);
    const events = await h.db.sql<{ props: { enabled: boolean } }[]>`
      SELECT props FROM analytics_events WHERE name = 'notification_pref_changed' AND user_id = ${ho.userId}
      ORDER BY occurred_at`;
    expect(events.map((e) => e.props.enabled)).toEqual([false, true]);

    for (const group of ['security', 'account', 'safety', 'verification']) {
      const res = await put(ho.token, [{ group, enabled: false }]).expect(422);
      const env = ErrorEnvelope.parse(res.body);
      expect(env.error.code).toBe('LOCKED_PREFERENCE');
      expect(env.error.details).toMatchObject({ group });
    }
    // A locked group in the same request stops the whole change.
    await put(ho.token, [
      { group: 'messages', enabled: false },
      { group: 'security', enabled: false },
    ]).expect(422);
    expect((await prefs(ho.token)).groups[0]!.enabled).toBe(true);

    for (const bad of [
      [{ group: 'updates', enabled: false }],
      [{ group: 'marketing', enabled: false }],
      [{ group: 'messages', enabled: false, channel: 'email' }],
      [],
    ]) {
      expect(errorCode((await put(ho.token, bad).expect(400)).body)).toBe('VALIDATION_FAILED');
    }
  });

  it('push_available and the asking device follow the registered devices', async () => {
    const ho = await k.homeowner('Asha Rao', 'homeowner');
    const reg = (installation: string, token: string | null, permission: string) =>
      request(server()).post('/api/v1/me/devices').set(bearer(ho.token)).send({
        installation_id: installation,
        platform: 'ios',
        push_token: token,
        os_permission: permission,
        app_version: '0.2.0',
        build_number: null,
        os_version: null,
        locale: null,
      });
    await reg('install-a-0001', null, 'denied').expect(201);
    let p = await prefs(ho.token, '?installation_id=install-a-0001');
    expect(p).toMatchObject({
      push_available: false,
      device: { os_permission: 'denied', has_push_token: false },
    });
    await reg('install-b-0001', 'ExponentPushToken[test-b]', 'granted').expect(201);
    p = await prefs(ho.token, '?installation_id=install-a-0001');
    expect(p.push_available).toBe(true);
    expect(p.device).toEqual({ os_permission: 'denied', has_push_token: false });
    expect((await prefs(ho.token, '?installation_id=install-z-0001')).device).toBeNull();
  });

  it('access: signed out 401, staff 401, suspended reads only, deletion pending refused', async () => {
    await request(server()).get(PREFS).expect(401);
    await request(server()).get('/api/v1/me/badges').expect(401);
    const cookie = await staffSession(h, 'p11-prefs@tatva.test', 'ops');
    await request(server())
      .get(PREFS)
      .set('Cookie', cookie)
      .set('Origin', ADMIN_ORIGIN)
      .expect(401);

    const ho = await k.homeowner('Chitra Nair', 'homeowner');
    await h.db.sql`UPDATE users SET status = 'suspended', suspended_at = now(),
                   suspension_reason_code = 'other' WHERE id = ${ho.userId}`;
    await prefs(ho.token);
    await badges(ho.token);
    expect(
      errorCode((await put(ho.token, [{ group: 'messages', enabled: false }]).expect(403)).body),
    ).toBe('ACCOUNT_SUSPENDED');
    await h.db.sql`UPDATE users SET status = 'deletion_pending' WHERE id = ${ho.userId}`;
    expect(
      errorCode((await request(server()).get(PREFS).set(bearer(ho.token)).expect(403)).body),
    ).toBe('DELETION_PENDING');
    await badges(ho.token);
  });
});

describe('GET /me/badges', () => {
  it('counts unread notices, messages and conversations for the active role, and drops after reading', async () => {
    const pro = await k.verifiedPro('Bala Iyer');
    const ho = await k.homeowner('Asha Rao', 'homeowner');
    const created = await k.enquire(ho.token, pro.proId);
    const id = created.conversation.id;
    await k.insertMessage(id, ho.userId, 'Also the wardrobe.');

    const before = await badges(pro.token);
    expect(before).toEqual({ notifications: 1, messages: 2, conversations_with_unread: 1 });
    expect(await badges(ho.token)).toEqual({
      notifications: 0,
      messages: 0,
      conversations_with_unread: 0,
    });

    const [last] = await h.db.sql<{ id: string }[]>`
      SELECT id FROM messages WHERE conversation_id = ${id} ORDER BY created_at DESC, id DESC LIMIT 1`;
    await request(server())
      .post(`${CONV}/${id}/read`)
      .set(bearer(pro.token))
      .send({ last_read_message_id: last!.id })
      // W0.07 (AC-07): was 200 or 204; mark-read is @HttpCode(204).
      .expect(204);
    await request(server())
      .post('/api/v1/notifications/read')
      .set(bearer(pro.token))
      .send({ all: true })
      .expect(204);
    expect(await badges(pro.token)).toEqual({
      notifications: 0,
      messages: 0,
      conversations_with_unread: 0,
    });
  });
});

describe('stale rows (NOTIF-010)', () => {
  it('marks a row stale when its target is gone or no longer the reader’s', async () => {
    const pro = await k.verifiedPro('Bala Iyer');
    const ho = await k.homeowner('Asha Rao', 'homeowner');
    const created = await k.enquire(ho.token, pro.proId);
    const insert = (entityType: string, entityId: string) => h.db.sql`
      INSERT INTO notifications (user_id, event_code, event_group, title, entity_type, entity_id)
      VALUES (${pro.userId}, 'NTF-33', 'safety', ${'row ' + entityType}, ${entityType}, ${entityId})`;
    const [project] = await h.db.sql<{ id: string }[]>`
      INSERT INTO portfolio_projects (professional_id, title, category_id, deleted_at)
      SELECT id, 'Old kitchen', primary_category_id, now() FROM professionals WHERE id = ${pro.proId}
      RETURNING id`;
    const [othersConversation] = await h.db.sql<{ id: string }[]>`
      SELECT id FROM conversations WHERE id <> ${created.conversation.id} LIMIT 1`;
    await insert('conversation', randomUUID());
    await insert('portfolio_project', project!.id);
    await insert('verification_case', randomUUID());
    await insert('professional', randomUUID());
    await insert('data_request', randomUUID());
    if (othersConversation) await insert('conversation', othersConversation.id);

    const list = NotificationList.parse(
      (
        await request(server())
          .get('/api/v1/notifications?limit=50')
          .set(bearer(pro.token))
          .expect(200)
      ).body,
    );
    const live = list.data.filter((n) => n.entity_id === created.conversation.id);
    expect(live.length).toBeGreaterThan(0);
    expect(live.every((n) => !n.stale)).toBe(true);
    const made = list.data.filter((n) => n.title.startsWith('row '));
    expect(made.length).toBeGreaterThanOrEqual(5);
    expect(made.every((n) => n.stale)).toBe(true);
    // A professional who still exists is not stale.
    await h.db.sql`
      INSERT INTO notifications (user_id, event_code, event_group, title, entity_type, entity_id)
      VALUES (${pro.userId}, 'NTF-10', 'verification', 'You are verified', 'professional', ${pro.proId})`;
    const again = NotificationList.parse(
      (
        await request(server())
          .get('/api/v1/notifications?limit=1')
          .set(bearer(pro.token))
          .expect(200)
      ).body,
    );
    expect(again.data[0]).toMatchObject({ entity_id: pro.proId, stale: false });
  });
});

describe('emit allow-list (P11.3-5)', () => {
  it('refuses a group that is not a member group, and writes nothing', async () => {
    const ho = await k.homeowner('Asha Rao', 'homeowner');
    const notifications = h.app.get(NotificationService);
    const db = h.app.get<DbHandle>(DB);
    for (const group of ['updates', 'ops', 'consultations'] as const) {
      await expect(
        db.db.transaction((tx) =>
          notifications.emit(tx, {
            userId: ho.userId,
            dedupeKey: `allow:${group}`,
            copy: {
              code: 'NTF-99',
              group,
              priority: 'low',
              title: 'Offer',
              body: null,
              deepLink: null,
            },
          }),
        ),
      ).rejects.toThrow(/not allowed/);
    }
    expect(await h.db.sql`SELECT 1 FROM notifications WHERE user_id = ${ho.userId}`).toHaveLength(
      0,
    );
  });
});

describe('email notices while EMAIL_PROVIDER is disabled (W4.05, the default)', () => {
  it('hides email, refuses the email routes with 404, and writes no email row', async () => {
    const ho = await k.homeowner('Asha Rao', 'homeowner');
    await h.db.sql`UPDATE users SET email = 'asha@example.test', email_verified_at = now()
                    WHERE id = ${ho.userId}`;
    const p = await prefs(ho.token, '?channels=email');
    expect(p.groups.every((g) => g.channel === 'push')).toBe(true);
    expect(p).toMatchObject({ email_available: false, email: null });
    const plain = (await request(server()).get(PREFS).set(bearer(ho.token)).expect(200)).body;
    expect(plain).not.toHaveProperty('email');

    await request(server())
      .put('/api/v1/me/email')
      .set(bearer(ho.token))
      .send({ email: 'asha@example.test' })
      .expect(404);
    await request(server())
      .post('/api/v1/me/email/verify')
      .set(bearer(ho.token))
      .send({ token: 'ABCD2345' })
      .expect(404);
    expect(
      errorCode(
        (await put(ho.token, [{ group: 'messages', channel: 'email', enabled: false }]).expect(400))
          .body,
      ),
    ).toBe('VALIDATION_FAILED');

    const notifications = h.app.get(NotificationService);
    const projectId = randomUUID();
    const id = await h.db.db.transaction((tx) =>
      notifications.emit(tx as never, {
        userId: ho.userId,
        copy: {
          code: 'NTF-72',
          group: 'messages',
          priority: 'high',
          title: 'Ankit sent a new estimate for Kitchen',
          body: null,
          deepLink: `/record/${projectId}`,
        },
        entity: { type: 'project', id: projectId },
        dedupeKey: randomUUID(),
      }),
    );
    const rows = await h.db.sql`
      SELECT 1 FROM notification_deliveries WHERE notification_id = ${id} AND channel = 'email'`;
    expect(rows).toHaveLength(0);
  });
});

describe('SMS notices while SMS_NOTICE_PROVIDER is disabled (W4.06, the default)', () => {
  it('hides SMS, refuses an SMS change and every delivery report, and writes no SMS row', async () => {
    const ho = await k.homeowner('Kiran Rao', 'homeowner');
    const p = await prefs(ho.token, '?channels=email,sms');
    expect(p.groups.every((g) => g.channel === 'push')).toBe(true);
    expect(p).toMatchObject({ sms_available: false, sms: null });
    const plain = (await request(server()).get(PREFS).set(bearer(ho.token)).expect(200)).body;
    expect(plain).not.toHaveProperty('sms');
    expect(
      errorCode(
        (await put(ho.token, [{ group: 'messages', channel: 'sms', enabled: false }]).expect(400))
          .body,
      ),
    ).toBe('VALIDATION_FAILED');
    // No secret is configured and SMS is off: every report is 401.
    await request(server())
      .post('/api/v1/webhooks/msg91/sms-status')
      .set('x-tatva-webhook-secret', 'w'.repeat(40))
      .send({ data: [{ requestId: 'req-000001', report: [{ status: '1', desc: 'DELIVERED' }] }] })
      .expect(401);

    const notifications = h.app.get(NotificationService);
    const projectId = randomUUID();
    const id = await h.db.db.transaction((tx) =>
      notifications.emit(tx as never, {
        userId: ho.userId,
        copy: {
          code: 'NTF-99',
          group: 'messages',
          priority: 'high',
          title: 'Ankit requested handover for Kitchen',
          body: null,
          deepLink: `/record/${projectId}/handover`,
        },
        entity: { type: 'project', id: projectId },
        dedupeKey: randomUUID(),
      }),
    );
    const rows = await h.db.sql`
      SELECT 1 FROM notification_deliveries WHERE notification_id = ${id} AND channel = 'sms'`;
    expect(rows).toHaveLength(0);
  });
});
