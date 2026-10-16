import { randomUUID } from 'node:crypto';
import {
  CategoryList,
  ErrorEnvelope,
  HomeownerProfile,
  LegalNoticeList,
  LocalitiesResult,
  LocalityList,
  Me,
  OtpVerifyResult,
  ProfessionalSelf,
  ProfessionalUpdateResult,
  RoleAddResult,
  ServiceList,
  ServicesResult,
  VerificationRequirements,
} from '@tatva/contracts';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { type DevLogSmsSender } from '../src/modules/auth/sms/dev-log.sender';
import { SMS_SENDER } from '../src/modules/auth/sms/sms-sender';
import { createHarness, type Harness } from './harness';

let h: Harness;
let sms: DevLogSmsSender;
const server = () => h.app.getHttpServer();

beforeAll(async () => {
  h = await createHarness({ valkeyDb: 5 });
  sms = h.app.get(SMS_SENDER);
});
afterAll(async () => {
  await h?.close();
});
beforeEach(async () => {
  await h.valkey.flushdb();
});

let phoneSeq = 100;
const newPhone = () => `98769${String(phoneSeq++).padStart(5, '0')}`;
const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });
const errorCode = (body: unknown) => ErrorEnvelope.parse(body).error.code;

let categories: CategoryList['data'];
const category = (slug: string) => categories.find((c) => c.slug === slug)!;

/** A consented member with a name and the given first role; returns the rotated token. */
async function member(name: string, role: 'professional' | 'homeowner' = 'professional') {
  const phone = newPhone();
  await request(server()).post('/api/v1/auth/otp/request').send({ phone }).expect(202);
  const first = OtpVerifyResult.parse(
    (
      await request(server())
        .post('/api/v1/auth/otp/verify')
        .send({ phone, code: sms.sent.at(-1)!.code })
        .expect(200)
    ).body,
  );
  const token = first.session.token;
  const notices = LegalNoticeList.parse(
    (await request(server()).get('/api/v1/legal/notices/current').expect(200)).body,
  );
  await request(server())
    .post('/api/v1/me/consents')
    .set(bearer(token))
    .set('Idempotency-Key', randomUUID())
    .send({
      action: 'given',
      consents: notices.data.map((n) => ({ notice_id: n.id, purposes: n.purposes })),
    })
    .expect(201);
  await request(server()).patch('/api/v1/me').set(bearer(token)).send({ name }).expect(200);
  const added = RoleAddResult.parse(
    (
      await request(server())
        .patch('/api/v1/me/roles')
        .set(bearer(token))
        .send({ add: role })
        .expect(200)
    ).body,
  );
  return { token: added.session.token, userId: first.user.id };
}

const create = (token: string, body: object) =>
  request(server()).post('/api/v1/professionals/me').set(bearer(token)).send(body);

describe('taxonomy (08 §2.4)', () => {
  it('lists the 15 active seeded categories, never Furniture or target counts', async () => {
    const res = await request(server()).get('/api/v1/taxonomy/categories').expect(200);
    categories = CategoryList.parse(res.body).data;
    expect(categories).toHaveLength(15);
    expect(categories.map((c) => c.slug)).not.toContain('furniture');
    expect(category('architects').requires_registration).toBe('coa');
    expect(JSON.stringify(res.body)).not.toContain('target_count');
    expect(res.headers['cache-control']).toBe('public, max-age=60');
    await request(server())
      .get('/api/v1/taxonomy/categories')
      .set('If-None-Match', res.headers.etag as string)
      .expect(304);
  });

  it('serves services of active categories only, and the 26 Gurugram localities', async () => {
    const res = await request(server())
      .get(`/api/v1/taxonomy/categories/${category('carpenters').id}/services`)
      .expect(200);
    expect(ServiceList.parse(res.body).data).toEqual([]); // services are [MISSING] (07 G-08)
    const [furniture] = await h.db.sql<{ id: string }[]>`
      SELECT id FROM categories WHERE slug = 'furniture'`;
    await request(server())
      .get(`/api/v1/taxonomy/categories/${furniture!.id}/services`)
      .expect(404);
    await request(server()).get('/api/v1/taxonomy/categories/not-a-uuid/services').expect(404);
    const localities = LocalityList.parse(
      (await request(server()).get('/api/v1/locations').expect(200)).body,
    ).data;
    expect(localities).toHaveLength(26);
    expect(localities[0]).toMatchObject({ slug: 'dlf-phase-1', zone: 'Old Gurugram and DLF' });
    await request(server()).get('/api/v1/locations?city=delhi').expect(400);
  });

  it('a newly published category is live on the next request', async () => {
    await h.db
      .sql`UPDATE categories SET status = 'active', published_at = now() WHERE slug = 'furniture'`;
    const live = CategoryList.parse(
      (await request(server()).get('/api/v1/taxonomy/categories').expect(200)).body,
    ).data;
    expect(live.map((c) => c.slug)).toContain('furniture');
    await h.db
      .sql`UPDATE categories SET status = 'inactive', published_at = NULL WHERE slug = 'furniture'`;
  });
});

describe('verification requirements (P-01)', () => {
  it('lists the configured documents, references and photos without a session', async () => {
    const res = await request(server()).get('/api/v1/professionals/requirements').expect(200);
    const body = VerificationRequirements.parse(res.body);
    expect(body).toEqual({
      documents: [
        { doc_type: 'government_photo_id', required: true },
        // FD-1 default (D-P7-05): business proof only when a business name is shown.
        { doc_type: 'business_proof', one_of: ['gst', 'trade_licence', 'udyam'], required: false },
      ],
      references_required: 2,
      min_portfolio_images: 3,
    });
    expect(res.headers['cache-control']).toBe('public, max-age=60');
  });
});

describe('professional self-service (08 §2.6)', () => {
  it('creates the profile on first save with a slug and named missing items', async () => {
    const pro = await member('Asha Rao');
    const none = await request(server())
      .get('/api/v1/professionals/me')
      .set(bearer(pro.token))
      .expect(404);
    expect(ErrorEnvelope.parse(none.body).error.details).toEqual({ reason: 'not_started' });
    const me0 = Me.parse((await request(server()).get('/api/v1/me').set(bearer(pro.token))).body);
    expect(me0.onboarding).toMatchObject({ professional_step: 'P-01', professional_done: false });

    const created = ProfessionalSelf.parse(
      (
        await create(pro.token, {
          primary_category_id: category('interior-designers').id,
          additional_category_ids: [category('carpenters').id],
          years_experience: 8,
        }).expect(201)
      ).body,
    );
    expect(created).toMatchObject({
      slug: 'asha-rao',
      display_name: 'Asha Rao',
      onboarding_step: 'P-02',
      verification_status: 'not_started',
      public: false,
      public_reason: 'not_verified',
    });
    expect(created.categories.map((c) => c.slug)).toEqual(['interior-designers', 'carpenters']);
    expect(created.profile_missing_items).toEqual([
      'business_name',
      'bio',
      'localities',
      'portfolio_images',
      'verification_documents',
    ]);
    const me = Me.parse((await request(server()).get('/api/v1/me').set(bearer(pro.token))).body);
    expect(me.professional).toEqual({
      id: created.id,
      slug: 'asha-rao',
      verification_status: 'not_started',
    });
    expect(me.onboarding.professional_step).toBe('P-02');

    expect(
      errorCode(
        (await create(pro.token, { primary_category_id: category('painters').id }).expect(409))
          .body,
      ),
    ).toBe('PROFESSIONAL_PROFILE_EXISTS');
    const twin = await member('Asha Rao');
    const second = ProfessionalSelf.parse(
      (await create(twin.token, { primary_category_id: category('painters').id }).expect(201)).body,
    );
    expect(second.slug).toMatch(/^asha-rao-[0-9a-f]{4}$/);
  });

  it('enforces active categories, distinct choices and the COA number for architects', async () => {
    const pro = await member('Ravi Kumar');
    const [furniture] = await h.db.sql<
      { id: string }[]
    >`SELECT id FROM categories WHERE slug = 'furniture'`;
    expect(
      errorCode((await create(pro.token, { primary_category_id: furniture!.id }).expect(422)).body),
    ).toBe('CATEGORY_INACTIVE');
    const dup = await create(pro.token, {
      primary_category_id: category('painters').id,
      additional_category_ids: [category('painters').id],
    }).expect(400);
    expect(errorCode(dup.body)).toBe('VALIDATION_FAILED');
    expect(
      errorCode(
        (await create(pro.token, { primary_category_id: category('architects').id }).expect(422))
          .body,
      ),
    ).toBe('COA_REQUIRED');
    await create(pro.token, {
      primary_category_id: category('architects').id,
      coa_registration_no: 'CA/2015/12345',
    }).expect(201);
    const removing = await request(server())
      .patch('/api/v1/professionals/me')
      .set(bearer(pro.token))
      .send({ coa_registration_no: null })
      .expect(422);
    expect(errorCode(removing.body)).toBe('COA_REQUIRED');
  });

  it('service area: all of Gurugram or chosen localities, at least one', async () => {
    const pro = await member('Meera Iyer');
    await create(pro.token, { primary_category_id: category('painters').id }).expect(201);
    const all = LocalitiesResult.parse(
      (
        await request(server())
          .put('/api/v1/professionals/me/localities')
          .set(bearer(pro.token))
          .send({ all_gurugram: true })
          .expect(200)
      ).body,
    );
    expect(all.localities).toHaveLength(26);
    const two = all.localities.slice(0, 2).map((l) => l.id);
    const chosen = LocalitiesResult.parse(
      (
        await request(server())
          .put('/api/v1/professionals/me/localities')
          .set(bearer(pro.token))
          .send({ locality_ids: two })
          .expect(200)
      ).body,
    );
    expect(chosen.localities.map((l) => l.id)).toEqual(two);
    await request(server())
      .put('/api/v1/professionals/me/localities')
      .set(bearer(pro.token))
      .send({ locality_ids: [] })
      .expect(400);
    const self = ProfessionalSelf.parse(
      (await request(server()).get('/api/v1/professionals/me').set(bearer(pro.token)).expect(200))
        .body,
    );
    expect(self.profile_missing_items).not.toContain('localities');
  });

  it('services must belong to a held category; changing categories drops the others', async () => {
    const pro = await member('Kabir Singh');
    const [service] = await h.db.sql<{ id: string }[]>`
      INSERT INTO services (category_id, slug, name)
      VALUES (${category('electricians').id}, 'wiring-test', 'Wiring') RETURNING id`;
    const [other] = await h.db.sql<{ id: string }[]>`
      INSERT INTO services (category_id, slug, name)
      VALUES (${category('plumbers').id}, 'pipes-test', 'Pipes') RETURNING id`;
    const created = ProfessionalSelf.parse(
      (await create(pro.token, { primary_category_id: category('electricians').id }).expect(201))
        .body,
    );
    expect(created.profile_missing_items).toContain('services');
    const wrong = await request(server())
      .put('/api/v1/professionals/me/services')
      .set(bearer(pro.token))
      .send({ service_ids: [other!.id] })
      .expect(422);
    expect(errorCode(wrong.body)).toBe('SERVICE_NOT_IN_CATEGORY');
    const set = ServicesResult.parse(
      (
        await request(server())
          .put('/api/v1/professionals/me/services')
          .set(bearer(pro.token))
          .send({ service_ids: [service!.id] })
          .expect(200)
      ).body,
    );
    expect(set.services.map((s) => s.name)).toEqual(['Wiring']);
    const switched = ProfessionalUpdateResult.parse(
      (
        await request(server())
          .post('/api/v1/professionals/me/categories')
          .set(bearer(pro.token))
          .send({ primary_category_id: category('plumbers').id, additional_category_ids: [] })
          .expect(200)
      ).body,
    );
    expect(switched.review_required).toBe(false);
    expect(switched.professional.services).toEqual([]);
    expect(switched.professional.primary_category.slug).toBe('plumbers');
  });

  it('edits clear named items, onboarding completes, and the profile stays private', async () => {
    const pro = await member('Nisha Verma');
    await create(pro.token, { primary_category_id: category('flooring').id }).expect(201);
    const res = ProfessionalUpdateResult.parse(
      (
        await request(server())
          .patch('/api/v1/professionals/me')
          .set(bearer(pro.token))
          .send({
            business_name: 'Verma Floors',
            bio: 'Wood and stone floors across Gurugram.',
            onboarding_step: 'P-07',
            onboarding_completed: true,
          })
          .expect(200)
      ).body,
    );
    expect(res.professional.profile_missing_items).toEqual([
      'localities',
      'portfolio_images',
      'verification_documents',
    ]);
    expect(res.professional.onboarding_completed_at).not.toBeNull();
    expect(res.professional.public).toBe(false);
    const me = Me.parse((await request(server()).get('/api/v1/me').set(bearer(pro.token))).body);
    expect(me.onboarding.professional_done).toBe(true);
    const audit = await h.db.sql`
      SELECT 1 FROM audit_log WHERE action = 'professional.update' AND actor_id = ${pro.userId}`;
    expect(audit.length).toBe(1);
    expect(
      JSON.stringify(await h.db.sql`SELECT after FROM audit_log WHERE actor_id = ${pro.userId}`),
    ).not.toContain('Verma Floors');
  });

  it('needs the professional role to be active', async () => {
    const homeowner = await member('Tara Shah', 'homeowner');
    const res = await request(server())
      .get('/api/v1/professionals/me')
      .set(bearer(homeowner.token))
      .expect(403);
    expect(errorCode(res.body)).toBe('ROLE_REQUIRED');
    await request(server()).get('/api/v1/professionals/me').expect(401);
  });
});

describe('homeowner preferences (08 §2.2, H-04)', () => {
  const profile = (token: string) =>
    request(server()).get('/api/v1/me/homeowner-profile').set(bearer(token));
  const patch = (token: string, body: object) =>
    request(server()).patch('/api/v1/me/homeowner-profile').set(bearer(token)).send(body);

  it('reads all nulls before anything is saved; bands are not offered yet', async () => {
    const ho = await member('Meera Iyer', 'homeowner');
    const empty = HomeownerProfile.parse((await profile(ho.token).expect(200)).body);
    expect(empty).toEqual({
      locality: null,
      interest_category_ids: [],
      stage: null,
      home_type: null,
      budget_band: null,
      onboarded_at: null,
      budget_bands_available: false,
    });
  });

  it('saves an active Gurugram locality, marks onboarding done and clears with null', async () => {
    const ho = await member('Kabir Shah', 'homeowner');
    const localities = LocalityList.parse(
      (await request(server()).get('/api/v1/locations').expect(200)).body,
    ).data;
    const saved = HomeownerProfile.parse(
      (await patch(ho.token, { locality_id: localities[3]!.id, mark_onboarded: true }).expect(200))
        .body,
    );
    expect(saved.locality).toEqual({
      id: localities[3]!.id,
      slug: localities[3]!.slug,
      name: localities[3]!.name,
    });
    expect(saved.onboarded_at).not.toBeNull();
    const me = Me.parse((await request(server()).get('/api/v1/me').set(bearer(ho.token))).body);
    expect(me.onboarding.homeowner_done).toBe(true);

    // Marking again keeps the first time; null clears the locality.
    const again = HomeownerProfile.parse(
      (await patch(ho.token, { locality_id: null, mark_onboarded: true }).expect(200)).body,
    );
    expect(again.locality).toBeNull();
    expect(again.onboarded_at).toBe(saved.onboarded_at);
  });

  it('refuses unknown or inactive localities, budget bands while none exist, and addresses', async () => {
    const ho = await member('Ira Bose', 'homeowner');
    const [off] = await h.db.sql<{ id: string }[]>`
      INSERT INTO localities (slug, name, active) VALUES ('closed-area', 'Closed Area', false) RETURNING id`;
    const bad = await patch(ho.token, { locality_id: off!.id }).expect(400);
    expect(ErrorEnvelope.parse(bad.body).error.details).toMatchObject({
      fields: [{ field: 'locality_id' }],
    });
    await patch(ho.token, { locality_id: randomUUID() }).expect(400);
    const band = await patch(ho.token, { budget_band: 'under_5l' }).expect(400);
    expect(ErrorEnvelope.parse(band.body).error.details).toMatchObject({
      fields: [{ field: 'budget_band', rule: 'unknown_band' }],
    });
    await patch(ho.token, { address: 'House 12' }).expect(400);
  });

  it('checks interests against active categories', async () => {
    const ho = await member('Tara Sen', 'homeowner');
    const [furniture] = await h.db.sql<{ id: string }[]>`
      SELECT id FROM categories WHERE slug = 'furniture'`;
    const res = await patch(ho.token, { interest_category_ids: [furniture!.id] }).expect(422);
    expect(errorCode(res.body)).toBe('CATEGORY_INACTIVE');
    const ok = HomeownerProfile.parse(
      (
        await patch(ho.token, {
          interest_category_ids: [category('carpenters').id, category('carpenters').id],
        }).expect(200)
      ).body,
    );
    expect(ok.interest_category_ids).toEqual([category('carpenters').id]);
  });

  it('needs the homeowner role: a professional cannot read or write it', async () => {
    const pro = await member('Dev Malik');
    expect(errorCode((await profile(pro.token).expect(403)).body)).toBe('ROLE_NOT_HELD');
    expect(errorCode((await patch(pro.token, {}).expect(403)).body)).toBe('ROLE_REQUIRED');
  });
});
