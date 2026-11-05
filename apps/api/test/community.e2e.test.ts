import { CommunityStatus, LibraryStatus } from '@tatva/contracts';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from './harness';
import { bearer, memberFactory } from './member';
import { staffSession, type StaffRole } from './staff-session';

/**
 * Design Studio community, Phase 1 skeleton (community run order step 11; D-TC-30, D-TC-31): the
 * member status route answers guests and members with the three switches and never 404s; the staff
 * library status route answers every staff role and refuses a member bearer and a guest.
 */

let h: Harness;
const cookies: Partial<Record<StaffRole, string>> = {};
let memberToken: string;
const server = () => h.app.getHttpServer();

const flag = (key: string, enabled: boolean) =>
  h.db.sql`UPDATE settings SET value = ${JSON.stringify({ enabled })}::jsonb WHERE key = ${key}`;

beforeAll(async () => {
  h = await createHarness({ valkeyDb: 10 });
  cookies.super_admin = await staffSession(h, 'founder@tatva.test', 'super_admin');
  cookies.ops = await staffSession(h, 'ops@tatva.test', 'ops');
  cookies.support = await staffSession(h, 'support@tatva.test', 'support');
  await h.valkey.flushdb();
  memberToken = (await memberFactory(h, '98892')('Asha Community', 'homeowner')).token;
});

afterAll(async () => {
  await h?.close();
});

describe('GET /community/status', () => {
  it('answers a guest and a member with every switch off from seed 022', async () => {
    const guest = await request(server()).get('/api/v1/community/status').expect(200);
    expect(CommunityStatus.parse(guest.body)).toEqual({
      enabled: false,
      foryou: false,
      web: false,
    });
    const member = await request(server())
      .get('/api/v1/community/status')
      .set(bearer(memberToken))
      .expect(200);
    expect(member.body).toEqual({ enabled: false, foryou: false, web: false });
  });

  it('reads each switch on its own and never 404s', async () => {
    try {
      await flag('features.community', true);
      expect((await request(server()).get('/api/v1/community/status').expect(200)).body).toEqual({
        enabled: true,
        foryou: false,
        web: false,
      });
      await flag('features.studio_foryou', true);
      await flag('features.studio_web', true);
      expect((await request(server()).get('/api/v1/community/status').expect(200)).body).toEqual({
        enabled: true,
        foryou: true,
        web: true,
      });
    } finally {
      await flag('features.community', false);
      await flag('features.studio_foryou', false);
      await flag('features.studio_web', false);
    }
    expect((await request(server()).get('/api/v1/community/status').expect(200)).body).toEqual({
      enabled: false,
      foryou: false,
      web: false,
    });
  });
});

describe('GET /admin/studio/library/status', () => {
  it('answers every staff role with booleans only', async () => {
    for (const role of ['super_admin', 'ops', 'support'] as const) {
      const res = await request(server())
        .get('/api/v1/admin/studio/library/status')
        .set('Cookie', cookies[role]!)
        .expect(200);
      const body = LibraryStatus.parse(res.body);
      expect(Object.values(body).every((v) => typeof v === 'boolean')).toBe(true);
      expect(body.community).toBe(false);
    }
  });

  it('follows the switches', async () => {
    try {
      await flag('features.studio', true);
      await flag('features.community', true);
      const res = await request(server())
        .get('/api/v1/admin/studio/library/status')
        .set('Cookie', cookies.ops!)
        .expect(200);
      expect(res.body).toMatchObject({ studio: true, community: true });
    } finally {
      await flag('features.studio', false);
      await flag('features.community', false);
    }
  });

  it('refuses a guest and a member bearer', async () => {
    expect((await request(server()).get('/api/v1/admin/studio/library/status')).status).toBe(401);
    const member = await request(server())
      .get('/api/v1/admin/studio/library/status')
      .set(bearer(memberToken));
    expect(member.status).toBe(401);
  });
});
