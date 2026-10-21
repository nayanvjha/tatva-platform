import { randomBytes } from 'node:crypto';
import { ErrorEnvelope, ProfessionalCount, ProfessionalList } from '@tatva/contracts';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { forwardSignature, minuteOf } from '../src/common/http/client-ip';
import { createHarness, type Harness } from './harness';
import { bearer } from './member';
import { portfolioKit } from './portfolio';

/**
 * P8 phase 3.2: `GET /professionals` and `POST /professionals/search` (08 §2.5, DISCOVERY-001
 * to 008, 016, 018). Verified only, structured filters, text in the body only, signed cursors,
 * suggestions at zero, L-13 shared by both routes, search events without the text.
 */

const LIST = '/api/v1/professionals';
const SEARCH = '/api/v1/professionals/search';
const errorOf = (body: unknown) => ErrorEnvelope.parse(body).error;

let h: Harness;
let kit: ReturnType<typeof portfolioKit>;
const pro: Record<string, { token: string; userId: string; proId: string }> = {};
const locality: Record<string, string> = {};

async function verify(proId: string) {
  await h.db.sql`UPDATE professionals SET verification_status = 'verified', verified_at = now()
                 WHERE id = ${proId}`;
}

beforeAll(async () => {
  h = await createHarness({ valkeyDb: 4 });
  kit = portfolioKit(h, '98123');
  for (const slug of ['dlf-phase-1', 'sector-56', 'golf-course-road']) {
    const [row] = await h.db.sql<{ id: string }[]>`SELECT id FROM localities WHERE slug = ${slug}`;
    locality[slug] = row!.id;
  }
  // a: verified carpenter in DLF Phase 1 with a published project (the newest work).
  // b: verified interior designer who also does carpentry, in Sector 56.
  // c: unverified carpenter. d: verified, account suspended. e: verified, deletion pending.
  // f: verification revoked (status suspended). g: verified, profile deleted.
  const shapes: [string, string, string, string[]][] = [
    ['a', 'Sharma Interiors', 'carpenters', ['dlf-phase-1']],
    ['b', 'Kavya Rao', 'interior-designers', ['sector-56']],
    ['c', 'Ravi Singh', 'carpenters', ['dlf-phase-1']],
    ['d', 'Meera Joshi', 'carpenters', ['dlf-phase-1']],
    ['e', 'Arjun Mehta', 'carpenters', ['dlf-phase-1']],
    ['f', 'Neha Bhatia', 'carpenters', ['dlf-phase-1']],
    ['g', 'Ishaan Kapoor', 'carpenters', ['dlf-phase-1']],
  ];
  for (const [key, name, category, localities] of shapes) {
    pro[key] = await kit.professional(name, category);
    for (const l of localities) {
      await h.db.sql`INSERT INTO professional_localities (professional_id, locality_id)
                     VALUES (${pro[key].proId}, ${locality[l]!})`;
    }
  }
  await kit.published(pro.a!.token, 1, '3 BHK living room');
  await h.db
    .sql`UPDATE professionals SET last_portfolio_published_at = now() WHERE id = ${pro.a!.proId}`;
  await h.db.sql`INSERT INTO professional_categories (professional_id, category_id)
                 SELECT ${pro.b!.proId}, id FROM categories WHERE slug = 'carpenters'`;
  for (const k of ['a', 'b', 'd', 'e', 'g']) await verify(pro[k]!.proId);
  await h.db.sql`UPDATE users SET status = 'suspended', suspended_at = now(),
                 suspension_reason_code = 'other' WHERE id = ${pro.d!.userId}`;
  await h.db.sql`UPDATE users SET status = 'deletion_pending' WHERE id = ${pro.e!.userId}`;
  // Revocation needs the deciding staff member (professionals_vsuspension_ck).
  const [staff] = await h.db.sql<{ id: string }[]>`
    INSERT INTO staff (email, name, role) VALUES ('p8-ops@example.test', 'Ops', 'ops') RETURNING id`;
  await h.db.sql`UPDATE professionals SET verification_status = 'suspended',
                   verification_suspended_at = now(), verification_suspension_reason_code = 'other',
                   verification_suspended_by_staff_id = ${staff!.id}
                 WHERE id = ${pro.f!.proId}`;
  await h.db.sql`UPDATE professionals SET deleted_at = now() WHERE id = ${pro.g!.proId}`;
});

afterAll(async () => {
  await h?.close();
});

const server = () => h.app.getHttpServer();
const slugsOf = (list: ProfessionalList) => list.data.map((c) => c.display_name);

describe('GET /professionals (DISCOVERY-001, 003, 005, 007)', () => {
  it('lists verified, visible professionals only, in the published order, with page-one meta', async () => {
    const res = await request(server()).get(LIST).expect(200);
    expect(res.headers['x-robots-tag']).toBe('noindex');
    const list = ProfessionalList.parse(res.body);
    expect(slugsOf(list)).toEqual(['Sharma Interiors', 'Kavya Rao']);
    expect(list.meta).toMatchObject({
      result_count: 2,
      match: { matched_kind: 'none' },
      suggestions: null,
    });
    expect(list.meta!.ordering_explained).toContain('No one pays to appear higher.');
    expect(list.next_cursor).toBeNull();
    const card = list.data[0]!;
    expect(card.primary_category.slug).toBe('carpenters');
    expect(card.localities.map((l) => l.slug)).toEqual(['dlf-phase-1']);
    expect(card.cover?.url).toContain('display.jpg');
    expect(card.cover?.alt).toBe('Work by Sharma Interiors: 3 BHK living room');
    // No private field anywhere (PROFILE-017).
    const text = JSON.stringify(res.body);
    for (const leak of [
      '+91',
      'phone',
      'gstin',
      'coa_registration',
      'email',
      'Ravi Singh',
      'Meera',
      'Arjun',
      'Neha',
      'Ishaan',
    ]) {
      expect(text).not.toContain(leak);
    }
  });

  it('filters by category (slug or id; primary holders first), locality and experience', async () => {
    const bySlug = ProfessionalList.parse(
      (await request(server()).get(LIST).query({ category: 'carpenters' }).expect(200)).body,
    );
    expect(slugsOf(bySlug)).toEqual(['Sharma Interiors', 'Kavya Rao']);
    expect(bySlug.meta!.match.matched_kind).toBe('category');
    const id = bySlug.meta!.match.matched_category_id!;
    const byId = ProfessionalList.parse(
      (await request(server()).get(LIST).query({ category: id }).expect(200)).body,
    );
    expect(slugsOf(byId)).toEqual(slugsOf(bySlug));
    const inSector = ProfessionalList.parse(
      (
        await request(server())
          .get(`${LIST}?locality=sector-56&locality=golf-course-road`)
          .expect(200)
      ).body,
    );
    expect(slugsOf(inSector)).toEqual(['Kavya Rao']);
    expect(inSector.meta!.match).toMatchObject({
      matched_kind: 'locality',
      matched_locality_id: locality['sector-56'],
    });
    await h.db.sql`UPDATE professionals SET years_experience = 12 WHERE id = ${pro.a!.proId}`;
    const senior = ProfessionalList.parse(
      (await request(server()).get(LIST).query({ years_min: '10' }).expect(200)).body,
    );
    expect(slugsOf(senior)).toEqual(['Sharma Interiors']);
  });

  it('answers the live count without cards (count_only)', async () => {
    const res = await request(server())
      .get(LIST)
      .query({ category: 'carpenters', count_only: 'true' });
    expect(ProfessionalCount.parse(res.body)).toEqual({ count: 2 });
  });

  it('refuses free text, availability, unknown filters, six localities and big pages (MVP-D-077)', async () => {
    for (const [query, rule] of [
      ['q=wardrobe', 'unrecognized_keys'],
      ['availability=now', 'unrecognized_keys'],
      ['category=plumbing-wizards', 'unknown_category'],
      ['locality=atlantis', 'unknown_locality'],
      ['locality=a&locality=b&locality=c&locality=d&locality=e&locality=f', 'too_big'],
      ['years_min=2', 'invalid_value'],
      ['limit=51', 'too_big'],
    ] as const) {
      const res = await request(server()).get(`${LIST}?${query}`).expect(400);
      const error = errorOf(res.body);
      expect(error.code).toBe('VALIDATION_FAILED');
      expect(JSON.stringify(error.details), query).toContain(rule);
    }
  });

  it('pages with a signed cursor that refuses tampering and other filters (DISCOVERY-006)', async () => {
    const first = ProfessionalList.parse(
      (await request(server()).get(LIST).query({ limit: '1' }).expect(200)).body,
    );
    expect(slugsOf(first)).toEqual(['Sharma Interiors']);
    expect(first.next_cursor).toBeTruthy();
    const second = ProfessionalList.parse(
      (
        await request(server())
          .get(LIST)
          .query({ limit: '1', cursor: first.next_cursor! })
          .expect(200)
      ).body,
    );
    expect(slugsOf(second)).toEqual(['Kavya Rao']);
    expect(second.meta).toBeNull();
    expect(second.next_cursor).toBeNull();
    const [body, tag] = first.next_cursor!.split('.');
    for (const cursor of [`${body}x.${tag}`, `${body}.${tag}x`, 'nonsense']) {
      const res = await request(server()).get(LIST).query({ limit: '1', cursor }).expect(400);
      expect(errorOf(res.body).code).toBe('INVALID_CURSOR');
    }
    const other = await request(server())
      .get(LIST)
      .query({ limit: '1', cursor: first.next_cursor!, category: 'carpenters' })
      .expect(400);
    expect(errorOf(other.body).code).toBe('INVALID_CURSOR');
  });

  it('suggests related categories and all of Gurugram at zero (DISCOVERY-008)', async () => {
    const res = await request(server())
      .get(LIST)
      .query({ category: 'interior-designers', locality: 'dlf-phase-1' })
      .expect(200);
    const list = ProfessionalList.parse(res.body);
    expect(list.data).toEqual([]);
    expect(list.meta!.result_count).toBe(0);
    expect(list.meta!.suggestions!.related_categories.map((c) => [c.slug, c.count])).toEqual([
      ['carpenters', 1],
    ]);
    expect(list.meta!.suggestions!.all_gurugram).toEqual({ count: 1 });
  });

  it('shows Discover to professionals, their own card included (DISCOVERY-016)', async () => {
    const list = ProfessionalList.parse(
      (await request(server()).get(LIST).set(bearer(pro.a!.token)).expect(200)).body,
    );
    expect(slugsOf(list)).toContain('Sharma Interiors');
  });
});

describe('POST /professionals/search (DISCOVERY-002)', () => {
  it('matches names, categories and localities, never echoing the text', async () => {
    const byName = await request(server())
      .post(SEARCH)
      .send({ q: '  SHARMA  interiors ' })
      .expect(200);
    const list = ProfessionalList.parse(byName.body);
    expect(slugsOf(list)[0]).toBe('Sharma Interiors');
    expect(list.meta!.match.matched_kind).toBe('professional_name');
    expect(JSON.stringify(byName.body)).not.toContain('sharma interiors');
    const byCategory = ProfessionalList.parse(
      (await request(server()).post(SEARCH).send({ q: 'carpenters' }).expect(200)).body,
    );
    expect(new Set(slugsOf(byCategory))).toEqual(new Set(['Sharma Interiors', 'Kavya Rao']));
    expect(byCategory.meta!.match.matched_kind).toBe('category');
    const byPlace = ProfessionalList.parse(
      (await request(server()).post(SEARCH).send({ q: 'sector 56' }).expect(200)).body,
    );
    expect(slugsOf(byPlace)).toEqual(['Kavya Rao']);
    expect(byPlace.meta!.match.matched_kind).toBe('locality');
  });

  it('refuses phone numbers, short text and unknown fields', async () => {
    for (const [body, rule] of [
      [{ q: 'call 9876543210' }, 'digits_not_allowed'],
      [{ q: 'a' }, 'too_small'],
      [{ q: 'kitchen', sort: 'rating' }, 'unrecognized_keys'],
    ] as const) {
      const res = await request(server()).post(SEARCH).send(body).expect(400);
      expect(JSON.stringify(errorOf(res.body).details)).toContain(rule);
      expect(JSON.stringify(res.body)).not.toContain('9876543210');
    }
  });

  it('binds the cursor to the text (INVALID_CURSOR on other input)', async () => {
    const first = ProfessionalList.parse(
      (await request(server()).post(SEARCH).send({ q: 'carpenters', limit: 1 }).expect(200)).body,
    );
    expect(first.next_cursor).toBeTruthy();
    await request(server())
      .post(SEARCH)
      .send({ q: 'carpenters', limit: 1, cursor: first.next_cursor })
      .expect(200);
    const other = await request(server())
      .post(SEARCH)
      .send({ q: 'carpentry', limit: 1, cursor: first.next_cursor })
      .expect(400);
    expect(errorOf(other.body).code).toBe('INVALID_CURSOR');
  });

  it('refuses a browser origin that is not allowed (D-P8-12)', async () => {
    const res = await request(server())
      .post(SEARCH)
      .set('Origin', 'https://evil.example')
      .send({ q: 'carpenters' })
      .expect(403);
    expect(errorOf(res.body).code).toBe('CSRF_REJECTED');
    await request(server())
      .post(SEARCH)
      .set('Origin', 'http://admin.localhost:3000')
      .send({ q: 'carpenters' })
      .expect(200);
  });

  it('writes search events with the text length only (13 §1.3)', async () => {
    await h.db.sql`DELETE FROM analytics_events`;
    await request(server()).post(SEARCH).send({ q: 'zebra stripes' }).expect(200);
    await request(server()).get(LIST).query({ count_only: 'true' }).expect(200);
    const rows = await h.db.sql<
      { name: string; actor_type: string; props: Record<string, unknown> }[]
    >`
      SELECT name, actor_type, props FROM analytics_events ORDER BY name`;
    expect(rows.map((r) => r.name)).toEqual(['search_no_results', 'search_performed']);
    for (const r of rows) {
      expect(r.actor_type).toBe('guest');
      expect(r.props.query_length).toBe('zebra stripes'.length);
      expect(JSON.stringify(r.props)).not.toContain('zebra');
    }
  });
});

describe('L-13 rate limit (DISCOVERY-018)', () => {
  it('shares one bucket between list and search, from settings, keyed by the visitor IP', async () => {
    await h.db.sql`UPDATE settings SET value = jsonb_set(value, '{search_per_ip_min}', '2')
                   WHERE key = 'limits.rate'`;
    try {
      const secret = Buffer.from(process.env.WEB_FORWARD_SECRET!, 'base64');
      const visitor = (ip: string, sig = forwardSignature(secret, ip, minuteOf(Date.now()))) => ({
        'X-Tatva-Client-IP': ip,
        'X-Tatva-Forward-Sig': sig,
      });
      await request(server()).get(LIST).set(visitor('203.0.113.1')).expect(200);
      await request(server())
        .post(SEARCH)
        .set(visitor('203.0.113.1'))
        .send({ q: 'carpenters' })
        .expect(200);
      const limited = await request(server()).get(LIST).set(visitor('203.0.113.1')).expect(429);
      expect(errorOf(limited.body).code).toBe('RATE_LIMITED');
      expect(Number(limited.headers['retry-after'])).toBeGreaterThan(0);
      // Another visitor forwarded by the web server has its own bucket.
      await request(server()).get(LIST).set(visitor('203.0.113.2')).expect(200);
      // A forged signature falls back to the connecting address, a fresh bucket here.
      const forged = visitor(
        '203.0.113.1',
        forwardSignature(randomBytes(32), '203.0.113.1', minuteOf(Date.now())),
      );
      await request(server()).get(LIST).set(forged).expect(200);
    } finally {
      await h.db.sql`UPDATE settings SET value = jsonb_set(value, '{search_per_ip_min}', '60')
                     WHERE key = 'limits.rate'`;
    }
  });
});
