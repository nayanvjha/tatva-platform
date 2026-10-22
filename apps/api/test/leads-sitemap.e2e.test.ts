import { ErrorEnvelope, LeadCreated, SitemapEntries } from '@tatva/contracts';
import { sitemapCacheKey } from '@tatva/db';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from './harness';
import { portfolioKit } from './portfolio';

/**
 * P8 phase 3.4: `POST /leads` (08 §2.16, SEO-011, MVP-D-037) and `GET /seo/sitemap/{kind}`
 * (SEO-007, SEO-009).
 */

const WEBSITE = 'http://website.localhost:3001';
const errorOf = (body: unknown) => ErrorEnvelope.parse(body).error;
let h: Harness;
let notice = '';
let category = '';

beforeAll(async () => {
  h = await createHarness({ valkeyDb: 6 });
  const [n] = await h.db.sql<
    { id: string }[]
  >`SELECT id FROM legal_notices WHERE kind = 'privacy' LIMIT 1`;
  notice = n!.id;
  const [c] = await h.db.sql<{ id: string }[]>`SELECT id FROM categories WHERE slug = 'carpenters'`;
  category = c!.id;
  // L-25 is 5 per hour per IP; this suite sends many leads from one address.
  await h.db
    .sql`UPDATE settings SET value = jsonb_set(value, '{leads_per_ip_hour}', '1000') WHERE key = 'limits.rate'`;
});

afterAll(async () => {
  await h?.close();
});

const server = () => h.app.getHttpServer();
const lead = (body: object, origin: string | null = WEBSITE) => {
  const r = request(server()).post('/api/v1/leads');
  return (origin ? r.set('Origin', origin) : r).send(body);
};

describe('POST /leads (08 §2.16)', () => {
  it('stores a lead with a normalised phone, an audit row and a guest event without personal data', async () => {
    const res = await lead({
      kind: 'contact',
      name: 'Ravi Kumar',
      phone: '98765 43210',
      message: 'Please call about a kitchen.',
      category_id: category,
      source: 'website_contact',
      utm: { source: 'whatsapp', medium: 'Bad Value!', campaign: null },
      consent_notice_id: notice,
    }).expect(201);
    expect(res.headers['access-control-allow-origin']).toBe(WEBSITE);
    const { lead_id } = LeadCreated.parse(res.body);
    const [row] = await h.db.sql<
      Record<string, unknown>[]
    >`SELECT * FROM leads WHERE id = ${lead_id}`;
    expect(row).toMatchObject({
      kind: 'contact',
      phone: '+919876543210',
      status: 'new',
      source: 'website_contact',
      utm: { source: 'whatsapp', medium: null, campaign: null },
    });
    const audit = await h.db.sql<{ actor_type: string; after: Record<string, unknown> }[]>`
      SELECT actor_type, after FROM audit_log WHERE action = 'lead.create' AND entity_id = ${lead_id}`;
    expect(audit).toHaveLength(1);
    expect(audit[0]!.actor_type).toBe('system');
    const [event] = await h.db.sql<
      { actor_type: string; forward_state: string; props: Record<string, unknown> }[]
    >`
      SELECT actor_type, forward_state, props FROM analytics_events WHERE name = 'lead_submitted'`;
    expect(event).toMatchObject({ actor_type: 'guest', forward_state: 'never' });
    const stored = JSON.stringify([audit[0]!.after, event!.props]);
    for (const personal of ['Ravi', '98765', 'kitchen']) expect(stored).not.toContain(personal);
  });

  it('answers 202 and stores nothing when the honeypot is filled, even with a bad body', async () => {
    const before = (await h.db.sql<{ n: number }[]>`SELECT count(*)::int AS n FROM leads`)[0]!.n;
    await lead({ kind: 'contact', website_url: 'http://spam.example' }).expect(202);
    await lead({ kind: 'nonsense', website_url: 'x', consent_notice_id: notice }).expect(202);
    const after = (await h.db.sql<{ n: number }[]>`SELECT count(*)::int AS n FROM leads`)[0]!.n;
    expect(after).toBe(before);
  });

  it('applies the per-kind rules and refuses unknown references', async () => {
    for (const [body, rule] of [
      [{ kind: 'pro_interest', name: 'Ravi' }, 'contact_required'],
      [{ kind: 'contact', email: 'a@b.in' }, 'message_required'],
      [{ kind: 'category_waitlist', email: 'a@b.in' }, 'category_required'],
      [{ kind: 'pro_interest', phone: '12345 67890' }, 'phone_invalid'],
      [
        {
          kind: 'pro_interest',
          email: 'a@b.in',
          category_id: '00000000-0000-4000-8000-000000000000',
        },
        'unknown_category',
      ],
      [{ kind: 'pro_interest', email: 'a@b.in', city: 'Delhi' }, 'unrecognized_keys'],
    ] as const) {
      const res = await lead({ ...body, consent_notice_id: notice }).expect(400);
      expect(JSON.stringify(errorOf(res.body).details), rule).toContain(rule);
    }
    const res = await lead({
      kind: 'pro_interest',
      email: 'a@b.in',
      consent_notice_id: '00000000-0000-4000-8000-000000000000',
    }).expect(400);
    expect(JSON.stringify(errorOf(res.body).details)).toContain('unknown_notice');
  });

  it('accepts the website origin only, and answers its preflight (D-P8-25, D-P8-70)', async () => {
    const body = { kind: 'homeowner_interest', email: 'a@b.in', consent_notice_id: notice };
    expect(errorOf((await lead(body, 'https://evil.example').expect(403)).body).code).toBe(
      'CSRF_REJECTED',
    );
    expect(errorOf((await lead(body, null).expect(403)).body).code).toBe('CSRF_REJECTED');
    const preflight = await request(server())
      .options('/api/v1/leads')
      .set('Origin', WEBSITE)
      .set('Access-Control-Request-Method', 'POST')
      .expect(204);
    expect(preflight.headers).toMatchObject({
      'access-control-allow-origin': WEBSITE,
      'access-control-allow-methods': 'POST',
      'access-control-max-age': '600',
    });
    await request(server())
      .options('/api/v1/leads')
      .set('Origin', 'https://evil.example')
      .expect(403);
    // Other routes carry no CORS header for the website.
    const other = await request(server())
      .get('/api/v1/app/status')
      .set('Origin', WEBSITE)
      .expect(200);
    expect(other.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('limits leads to the settings value per hour (L-25)', async () => {
    await h.valkey.flushdb();
    await h.db
      .sql`UPDATE settings SET value = jsonb_set(value, '{leads_per_ip_hour}', '1') WHERE key = 'limits.rate'`;
    try {
      const body = { kind: 'homeowner_interest', email: 'a@b.in', consent_notice_id: notice };
      await lead(body).expect(201);
      expect(errorOf((await lead(body).expect(429)).body).code).toBe('RATE_LIMITED');
    } finally {
      await h.db
        .sql`UPDATE settings SET value = jsonb_set(value, '{leads_per_ip_hour}', '5') WHERE key = 'limits.rate'`;
    }
  });
});

describe('GET /seo/sitemap/{kind} (SEO-007)', () => {
  it('lists public profiles and projects, caches them, and lists nothing for listings', async () => {
    const kit = portfolioKit(h, '98125');
    const shown = await kit.professional('Sharma Interiors');
    const hidden = await kit.professional('Ravi Singh');
    const project = await kit.published(shown.token, 1, 'Kitchen');
    await kit.published(hidden.token, 1, 'Hidden kitchen');
    await h.db.sql`UPDATE professionals SET verification_status = 'verified', verified_at = now()
                   WHERE id = ${shown.proId}`;
    const [{ slug } = { slug: '' }] = await h.db.sql<{ slug: string }[]>`
      SELECT slug FROM professionals WHERE id = ${shown.proId}`;
    await h.valkey.del(sitemapCacheKey('professionals'), sitemapCacheKey('projects'));

    const pros = SitemapEntries.parse(
      (await request(server()).get('/api/v1/seo/sitemap/professionals').expect(200)).body,
    );
    expect(pros.entries.map((e) => e.path)).toEqual([`/professionals/${slug}`]);
    const projects = SitemapEntries.parse(
      (await request(server()).get('/api/v1/seo/sitemap/projects').expect(200)).body,
    );
    expect(projects.entries.map((e) => e.path)).toEqual([
      `/professionals/${slug}/work/${project.id}`,
    ]);
    expect(await h.valkey.ttl(sitemapCacheKey('professionals'))).toBeGreaterThan(3_500);
    const listings = SitemapEntries.parse(
      (await request(server()).get('/api/v1/seo/sitemap/listings').expect(200)).body,
    );
    expect(listings.entries).toEqual([]);

    // Served from the cache until the hour is up or the worker refreshes it (D-P8-69).
    await h.db
      .sql`UPDATE users SET status = 'suspended', suspended_at = now(), suspension_reason_code = 'other'
                   WHERE id = ${shown.userId}`;
    const cached = SitemapEntries.parse(
      (await request(server()).get('/api/v1/seo/sitemap/professionals').expect(200)).body,
    );
    expect(cached.entries).toHaveLength(1);
    await h.valkey.del(sitemapCacheKey('professionals'));
    const fresh = SitemapEntries.parse(
      (await request(server()).get('/api/v1/seo/sitemap/professionals').expect(200)).body,
    );
    expect(fresh.entries).toEqual([]);
  });

  it('refuses an unknown kind', async () => {
    await request(server()).get('/api/v1/seo/sitemap/everything').expect(400);
  });
});
