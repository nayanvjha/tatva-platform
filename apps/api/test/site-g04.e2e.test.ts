import {
  AppLimits,
  HomeownerProfile,
  LocalityList,
  Me,
  MEMBER_SESSION_COOKIE,
  SitemapEntries,
  WebRoleAddResult,
} from '@tatva/contracts';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from './harness';
import {
  cookiesFrom,
  setCookieList,
  setWebSignin,
  webGet,
  webSignIn,
  webWrite,
} from './web-member';

/**
 * G-04 website: `GET /app/limits` (the pricing page's honest limit), the `pages` and `guides`
 * sitemap kinds, and web onboarding on the existing routes with the session cookie (name, role,
 * homeowner area), including the session rotation on a role add answered as cookies.
 */
let h: Harness;
const server = () => h.app.getHttpServer();
let seq = 0;
const phone = () => `97104${String(seq++).padStart(5, '0')}`;
const setEditorial = (enabled: boolean) =>
  h.db
    .sql`UPDATE settings SET value = ${JSON.stringify({ enabled })}::jsonb WHERE key = 'features.site_editorial'`;

beforeAll(async () => {
  h = await createHarness({ valkeyDb: 11 });
  await setWebSignin(h, true);
});
afterAll(async () => {
  await h?.close();
});

describe('GET /app/limits', () => {
  it('reads the stored ai.limits counts and periods without a session, and nothing else', async () => {
    const res = await request(server()).get('/api/v1/app/limits').expect(200);
    const body = AppLimits.parse(res.body);
    const [row] = await h.db.sql<
      { value: Record<string, { count: number; period_days: number }> }[]
    >`
      SELECT value FROM settings WHERE key = 'ai.limits'`;
    const stored = row!.value.room_redesign;
    expect(body.ai_designs).toEqual(
      stored ? { count: stored.count, period_days: stored.period_days } : null,
    );
    expect(res.headers['cache-control']).toBe('public, max-age=60');
    expect(JSON.stringify(res.body)).not.toMatch(/price|paise|warn_at/);
  });
});

describe('GET /seo/sitemap/{pages,guides}', () => {
  it('lists the editorial pages only while the switch is on, with the words date', async () => {
    await setEditorial(false);
    const off = SitemapEntries.parse(
      (await request(server()).get('/api/v1/seo/sitemap/pages').expect(200)).body,
    );
    expect(off.entries.map((e) => e.path)).toEqual(['/', '/professionals']);
    await setEditorial(true);
    const on = SitemapEntries.parse(
      (await request(server()).get('/api/v1/seo/sitemap/pages').expect(200)).body,
    );
    expect(on.entries.map((e) => e.path)).toEqual([
      '/',
      '/product',
      '/studio',
      '/ai',
      '/pricing',
      '/professionals',
    ]);
    expect(on.entries.every((e) => e.lastmod === '2026-11-24T00:00:00.000Z')).toBe(true);
    const guides = SitemapEntries.parse(
      (await request(server()).get('/api/v1/seo/sitemap/guides').expect(200)).body,
    );
    expect(guides.entries.map((e) => e.path)).toEqual(['/help']);
    await setEditorial(false);
  });
});

describe('web onboarding with the cookie (/welcome)', () => {
  it('name, role and area save with the cookie; the role add rotates the session into cookies', async () => {
    const m = await webSignIn(h, phone());
    const named = await webWrite(h, m, 'patch', '/api/v1/me')
      .send({ name: 'Asha Verma' })
      .expect(200);
    expect(Me.parse(named.body).onboarding.name_done).toBe(true);

    const added = await webWrite(h, m, 'patch', '/api/v1/me/roles')
      .send({ add: 'homeowner' })
      .expect(200);
    const result = WebRoleAddResult.parse(added.body);
    expect(result.user.onboarding.role_done).toBe(true);
    expect(JSON.stringify(added.body)).not.toContain(m.token);
    const jar = cookiesFrom(setCookieList(added.headers));
    const token = jar[MEMBER_SESSION_COOKIE];
    expect(token && token !== m.token).toBe(true);
    // The old cookie was rotated away; the new one works.
    await webGet(h, m, '/api/v1/me').expect(401);
    const rotated = { ...m, token: token!, cookie: m.cookie.replace(m.token, token!) };
    await webGet(h, rotated, '/api/v1/me').expect(200);

    const places = LocalityList.parse(
      (await request(server()).get('/api/v1/locations').expect(200)).body,
    );
    const place = places.data[0];
    expect(place).toBeTruthy();
    const saved = await webWrite(h, rotated, 'patch', '/api/v1/me/homeowner-profile')
      .send({ locality_id: place!.id, mark_onboarded: true })
      .expect(200);
    expect(HomeownerProfile.parse(saved.body).locality?.id).toBe(place!.id);
    const read = await webGet(h, rotated, '/api/v1/me/homeowner-profile').expect(200);
    expect(HomeownerProfile.parse(read.body).onboarded_at).not.toBeNull();
  });

  it('the phone bearer path keeps the token in the body', async () => {
    const m = await webSignIn(h, phone());
    await request(server())
      .patch('/api/v1/me')
      .set('Authorization', `Bearer ${m.token}`)
      .send({ name: 'Ravi Kumar' })
      .expect(200);
    const res = await request(server())
      .patch('/api/v1/me/roles')
      .set('Authorization', `Bearer ${m.token}`)
      .send({ add: 'homeowner' })
      .expect(200);
    expect(typeof res.body.session.token).toBe('string');
  });

  it('a cookie write without the CSRF header is refused', async () => {
    const m = await webSignIn(h, phone());
    await request(server())
      .patch('/api/v1/me')
      .set('Cookie', m.cookie)
      .send({ name: 'No Csrf' })
      .expect(403);
  });
});
