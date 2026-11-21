import { randomUUID } from 'node:crypto';
import {
  AdminCatalogueIngestJob,
  AdminCatalogueIngestJobList,
  AdminCatalogueIngestReport,
  AdminCatalogueProductDetail,
  AdminCatalogueSource,
  AdminCatalogueSupplier,
  AdminCatalogueSupplierList,
  AdminSupplierMember,
  AdminSupplierMemberList,
  AdminSupplierProfile,
  CatalogueItemPage,
  CatalogueSupplierPage,
  SUPPLIER_ENQUIRY_CONSENT_VERSION,
  SupplierEnquiryList,
  SupplierEnquiryThread,
  SupplierHome,
  SupplierMe,
  SupplierProductList,
  SupplierProfile,
  SupplierSourceList,
  SupplierTeam,
} from '@tatva/contracts';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { errorOf } from './conversations';
import { createHarness, type Harness } from './harness';
import { ADMIN_ORIGIN, staffSession } from './staff-session';
import { setWebSignin, webGet, webSignIn, webWrite, type WebMember } from './web-member';

/**
 * EC-017 (TATVA-DOCS/36 Prompt 017; D-EC-06, D-EC-05, D-EC-10, D-EC-14): supplier members added by
 * staff, web sign-in into the supplier area, isolation between two organisations (spec 12.10 rule
 * 1), uploads through the EC-005 pipeline into review (rule 2), profile changes published by staff,
 * "Ask the supplier" with consent, the public supplier page, and no reviews, ratings or prices
 * (rule 3). Every name and number is a TEST FIXTURE; no real supplier, product or price.
 */

let h: Harness;
let ops: string;
let support: string;
const server = () => h.app.getHttpServer();
const REASON = 'EC-017 supplier portal e2e';
const A = '/api/v1/admin/studio/catalogue';

const send = (
  method: 'post' | 'patch' | 'put' | 'delete',
  path: string,
  body?: object,
  who = ops,
) => {
  const agent = request(server());
  const r = agent[method](`${A}${path}`)
    .set('Cookie', who)
    .set('Origin', ADMIN_ORIGIN)
    .set('X-Action-Reason', encodeURIComponent(REASON));
  return body ? r.send(body) : r;
};
const read = (path: string, who = ops) => request(server()).get(`${A}${path}`).set('Cookie', who);
const b64 = (text: string) => Buffer.from(text, 'utf8').toString('base64');
const setting = (key: string, value: unknown) =>
  h.db.sql`UPDATE settings SET value = ${JSON.stringify(value)}::jsonb WHERE key = ${key}`;
const actions = async (entityId: string) =>
  (
    await h.db.sql<{ action: string }[]>`
      SELECT action FROM audit_log WHERE entity_id = ${entityId} ORDER BY created_at`
  ).map((r) => r.action);

const CSV = [
  'Brand,Product Name,Category,Width (cm),Depth (cm),Height (cm)',
  'TEST FIXTURE Woods,TEST FIXTURE Queen Bed,Bed,165,210,90',
].join('\n');

const permission = {
  granted_by_name: 'TEST FIXTURE owner',
  granted_by_role: 'Proprietor',
  granted_on: '2026-11-01',
  evidence_ref: 'TEST FIXTURE signed letter, staff drive',
  allow_display: true,
  allow_download: false,
  allow_transform: false,
  allow_commercial: true,
  allow_ai_training: false,
  removal_terms: 'Remove within 7 days of a written request.',
};

interface Org {
  id: string;
  slug: string;
  sourceId: string;
}

async function onboard(slug: string, name: string, withPermission: boolean): Promise<Org> {
  const s = AdminCatalogueSupplier.parse(
    (await send('post', '/suppliers', { slug, name, city: 'gurugram' }).expect(201)).body,
  );
  await send('patch', `/suppliers/${s.id}`, { status: 'active' }).expect(200);
  const src = AdminCatalogueSource.parse(
    (
      await send('post', '/sources', {
        kind: 'supplier_sheet',
        name: `${name} sheet`,
        supplier_id: s.id,
      }).expect(201)
    ).body,
  );
  if (withPermission) await send('post', `/sources/${src.id}/permissions`, permission).expect(201);
  return { id: s.id, slug, sourceId: src.id };
}

let woodline: Org;
let lumen: Org;
let ownerA: WebMember;
let memberB: WebMember;
let homeowner: WebMember;
let stranger: WebMember;
let productId: string;
let memberAId: string;

beforeAll(async () => {
  h = await createHarness({ valkeyDb: 12 });
  ops = await staffSession(h, 'ec017-ops@tatva.test', 'ops');
  support = await staffSession(h, 'ec017-support@tatva.test', 'support');
  await setting('features.plan_catalogue', { enabled: true });
  await setWebSignin(h, true);
  woodline = await onboard('test-fixture-woodline', 'TEST FIXTURE Woodline', true);
  lumen = await onboard('test-fixture-lumen', 'TEST FIXTURE Lumen', false);
  // An approved product of Woodline's, entered and approved by staff.
  const [maker] = (
    await h.db.sql<{ id: string }[]>`
      INSERT INTO catalogue_makers (slug, name) VALUES ('test-fixture-woods', 'TEST FIXTURE Woods')
      RETURNING id`
  ).map((r) => r.id);
  const d = AdminCatalogueProductDetail.parse(
    (
      await send('post', '/products', {
        maker_id: maker,
        supplier_id: woodline.id,
        source_id: woodline.sourceId,
        slug: 'fixture-ec017-bed',
        name: 'TEST FIXTURE EC017 bed',
        category: 'bed',
        variants: [
          {
            code: 'q-1600',
            label: 'TEST FIXTURE queen',
            width_mm: 1620,
            depth_mm: 2100,
            height_mm: 900,
            front_access: 'none',
            size_provenance: 'manufacturer_confirmed',
            size_evidence_ref: 'TEST FIXTURE spec sheet',
          },
        ],
      }).expect(201)
    ).body,
  );
  productId = d.id;
  await send('post', `/products/${productId}/approve`).expect(200);
});

afterAll(async () => {
  await h?.close();
});

describe('staff add members (EC-A-06, D-EC-1702)', () => {
  it('adds a member by phone number, refuses a number already in use and support staff', async () => {
    const m = AdminSupplierMember.parse(
      (
        await send('post', `/suppliers/${woodline.id}/members`, {
          phone: '+919000170001',
          role: 'owner',
        }).expect(201)
      ).body,
    );
    expect(m).toMatchObject({ status: 'invited', role: 'owner', linked_at: null });
    memberAId = m.id;
    const again = await send('post', `/suppliers/${lumen.id}/members`, {
      phone: '+919000170001',
    }).expect(409);
    expect(errorOf(again.body).code).toBe('SUPPLIER_MEMBER_TAKEN');
    await send(
      'post',
      `/suppliers/${lumen.id}/members`,
      { phone: '+919000170002' },
      support,
    ).expect(403);
    await send('post', `/suppliers/${lumen.id}/members`, { phone: '+919000170002' }).expect(201);
    await send('post', `/suppliers/${lumen.id}/members`, { phone: '9000170003' }).expect(400);
    const list = AdminSupplierMemberList.parse(
      (await read(`/suppliers/${woodline.id}/members`, support).expect(200)).body,
    );
    expect(list.data).toHaveLength(1);
    // The audit row never carries the phone number.
    const [a] = await h.db.sql<{ after: unknown }[]>`
      SELECT after FROM audit_log WHERE entity_id = ${memberAId} AND action = 'supplier.member_add'`;
    expect(JSON.stringify(a!.after)).not.toContain('9000170001');
    const sup = AdminCatalogueSupplierList.parse(
      (await read('/suppliers').expect(200)).body,
    ).data.find((s) => s.id === woodline.id)!;
    expect(sup.member_count).toBe(1);
  });
});

describe('the supplier area (EC-SU, D-EC-1703, spec 12.10 rule 1)', () => {
  it('signs members in on the web and links the membership once', async () => {
    ownerA = await webSignIn(h, '+919000170001');
    memberB = await webSignIn(h, '+919000170002');
    stranger = await webSignIn(h, '+919000170009');
    const me = SupplierMe.parse((await webGet(h, ownerA, '/api/v1/supplier/me').expect(200)).body);
    expect(me).toMatchObject({ role: 'owner', organisation: { slug: woodline.slug } });
    await webGet(h, ownerA, '/api/v1/supplier/me').expect(200);
    expect(await actions(memberAId)).toEqual(['supplier.member_add', 'supplier.member_link']);
    const no = await webGet(h, stranger, '/api/v1/supplier/home').expect(403);
    expect(errorOf(no.body).code).toBe('SUPPLIER_NOT_MEMBER');
    await request(server()).get('/api/v1/supplier/home').expect(401);
  });

  it('shows each organisation only its own products, sources and team', async () => {
    const home = SupplierHome.parse(
      (await webGet(h, ownerA, '/api/v1/supplier/home').expect(200)).body,
    );
    expect(home).toMatchObject({
      products: { approved: 1, in_review: 0 },
      can_upload: true,
      usage_counts: 'not_counted_yet',
    });
    const homeB = SupplierHome.parse(
      (await webGet(h, memberB, '/api/v1/supplier/home').expect(200)).body,
    );
    expect(homeB).toMatchObject({ products: { approved: 0 }, can_upload: false });
    const pa = SupplierProductList.parse(
      (await webGet(h, ownerA, '/api/v1/supplier/products').expect(200)).body,
    );
    expect(pa.data.map((p) => p.id)).toEqual([productId]);
    const pb = SupplierProductList.parse(
      (await webGet(h, memberB, '/api/v1/supplier/products').expect(200)).body,
    );
    expect(pb.data).toEqual([]);
    const sb = SupplierSourceList.parse(
      (await webGet(h, memberB, '/api/v1/supplier/sources').expect(200)).body,
    );
    expect(sb.data).toEqual([expect.objectContaining({ id: lumen.sourceId, permitted: false })]);
    const team = SupplierTeam.parse(
      (await webGet(h, ownerA, '/api/v1/supplier/team').expect(200)).body,
    );
    expect(team.data).toEqual([
      expect.objectContaining({ phone_last4: '0001', you: true, role: 'owner' }),
    ]);
    expect(JSON.stringify(team)).not.toContain('+91');
  });

  it('uploads a sheet into review through the 005 pipeline, only to its own permitted source', async () => {
    const pre = await webWrite(h, ownerA, 'post', '/api/v1/supplier/imports/preview')
      .send({ file_name: 'fixture.csv', content_base64: b64(CSV) })
      .expect(200);
    expect(pre.body.rows_total).toBe(1);
    const body = {
      source_id: woodline.sourceId,
      file_name: 'fixture.csv',
      content_base64: b64(CSV),
      rights_confirmed: true,
    };
    await webWrite(h, ownerA, 'post', '/api/v1/supplier/imports')
      .send({ ...body, rights_confirmed: false })
      .expect(400);
    const job = AdminCatalogueIngestJob.parse(
      (await webWrite(h, ownerA, 'post', '/api/v1/supplier/imports').send(body).expect(201)).body,
    );
    expect(job).toMatchObject({ status: 'queued', dry_run: true, can_cancel: false });
    expect(job.reason).toContain('Rights confirmed');
    const [row] = await h.db.sql<{ created_by_member: string | null; created_by_staff: null }[]>`
      SELECT created_by_member, created_by_staff FROM catalogue_ingest_jobs WHERE id = ${job.id}`;
    expect(row).toEqual({ created_by_member: memberAId, created_by_staff: null });
    // Another organisation's source is 404; a source with no permission is refused.
    await webWrite(h, memberB, 'post', '/api/v1/supplier/imports')
      .send({ ...body, source_id: woodline.sourceId })
      .expect(404);
    const refused = await webWrite(h, memberB, 'post', '/api/v1/supplier/imports')
      .send({ ...body, source_id: lumen.sourceId })
      .expect(409);
    expect(errorOf(refused.body).code).toBe('CATALOGUE_INGEST_NOT_PERMITTED');
    // Only its own imports; another organisation's report is 404.
    const mine = AdminCatalogueIngestJobList.parse(
      (await webGet(h, ownerA, '/api/v1/supplier/imports').expect(200)).body,
    );
    expect(mine.data.map((j) => j.id)).toEqual([job.id]);
    const theirs = AdminCatalogueIngestJobList.parse(
      (await webGet(h, memberB, '/api/v1/supplier/imports').expect(200)).body,
    );
    expect(theirs.data).toEqual([]);
    await webGet(h, memberB, `/api/v1/supplier/imports/${job.id}`).expect(404);
    AdminCatalogueIngestReport.parse(
      (await webGet(h, ownerA, `/api/v1/supplier/imports/${job.id}`).expect(200)).body,
    );
    // "Upload for real" only after a completed check.
    await webWrite(h, ownerA, 'post', `/api/v1/supplier/imports/${job.id}/run`).expect(409);
    await h.db.sql`
      UPDATE catalogue_ingest_jobs SET status = 'completed', finished_at = now() WHERE id = ${job.id}`;
    await webWrite(h, memberB, 'post', `/api/v1/supplier/imports/${job.id}/run`).expect(404);
    const run = AdminCatalogueIngestJob.parse(
      (await webWrite(h, ownerA, 'post', `/api/v1/supplier/imports/${job.id}/run`).expect(200))
        .body,
    );
    expect(run).toMatchObject({ status: 'queued', dry_run: false });
    expect(await actions(job.id)).toEqual(['supplier.import_start', 'supplier.import_run']);
  });

  it('keeps a proposed profile private until staff publish it', async () => {
    const proposed = SupplierProfile.parse(
      (
        await webWrite(h, ownerA, 'put', '/api/v1/supplier/profile')
          .send({
            about: 'TEST FIXTURE makers of beds.',
            service_areas: ['gurugram', 'delhi'],
            delivery_notes: 'TEST FIXTURE delivery note.',
          })
          .expect(200)
      ).body,
    );
    expect(proposed.published.about).toBeNull();
    expect(proposed.waiting?.service_areas).toEqual(['gurugram', 'delhi']);
    let page = CatalogueSupplierPage.parse(
      (await request(server()).get(`/api/v1/catalogue/suppliers/${woodline.slug}`).expect(200))
        .body,
    );
    expect(page.about).toBeNull();
    // Send back with a note, propose again, publish.
    const back = AdminSupplierProfile.parse(
      (
        await send('post', `/suppliers/${woodline.id}/profile/send-back`, {
          note: 'TEST FIXTURE please name the cities you deliver to.',
        }).expect(200)
      ).body,
    );
    expect(back).toMatchObject({ waiting: null, staff_note: expect.stringContaining('cities') });
    await send('post', `/suppliers/${woodline.id}/profile/publish`).expect(409);
    await webWrite(h, ownerA, 'put', '/api/v1/supplier/profile')
      .send({
        about: 'TEST FIXTURE makers of beds.',
        service_areas: ['gurugram'],
        delivery_notes: null,
      })
      .expect(200);
    const pub = AdminSupplierProfile.parse(
      (await send('post', `/suppliers/${woodline.id}/profile/publish`).expect(200)).body,
    );
    expect(pub.published).toEqual({
      about: 'TEST FIXTURE makers of beds.',
      service_areas: ['gurugram'],
      delivery_notes: null,
    });
    expect(await actions(woodline.id)).toEqual(
      expect.arrayContaining([
        'supplier.profile_propose',
        'supplier.profile_send_back',
        'supplier.profile_publish',
      ]),
    );
    page = CatalogueSupplierPage.parse(
      (await request(server()).get(`/api/v1/catalogue/suppliers/${woodline.slug}`).expect(200))
        .body,
    );
    expect(page).toMatchObject({
      about: 'TEST FIXTURE makers of beds.',
      service_areas: ['gurugram'],
      product_total: 1,
      brands: ['TEST FIXTURE Woods'],
      takes_enquiries: true,
      public_url: null,
    });
    // No contact details, reviews, ratings or prices on the public page.
    const raw = JSON.stringify(page);
    for (const word of ['contact', 'phone', 'rating', 'review', 'price', 'mrp'])
      expect(raw.toLowerCase()).not.toContain(word);
    await request(server()).get(`/api/v1/catalogue/suppliers/${lumen.slug}`).expect(200);
    await request(server()).get('/api/v1/catalogue/suppliers/no-such-supplier').expect(404);
  });

  it("shows the supplier's own page only once staff record it", async () => {
    await send('patch', `/suppliers/${woodline.id}`, {
      public_url: 'https://www.instagram.com/x',
    }).expect(400);
    await send('patch', `/suppliers/${woodline.id}`, {
      public_url: 'https://woodline.example.test/catalogue',
    }).expect(200);
    const item = CatalogueItemPage.parse(
      (await request(server()).get(`/api/v1/catalogue/items/${productId}`).expect(200)).body,
    );
    expect(item.supplier).toMatchObject({
      slug: woodline.slug,
      public_url: 'https://woodline.example.test/catalogue',
      takes_enquiries: true,
    });
    const [s] = await h.db.sql<{ public_url_set_by_staff: string | null }[]>`
      SELECT public_url_set_by_staff FROM catalogue_suppliers WHERE id = ${woodline.id}`;
    expect(s!.public_url_set_by_staff).not.toBeNull();
  });
});

describe('Ask the supplier (EC-P-06, D-EC-1707)', () => {
  let enquiryId: string;
  const ask = (who: WebMember, body: object) =>
    webWrite(h, who, 'post', `/api/v1/catalogue/items/${productId}/enquiries`).send(body);
  const question = (text: string) => ({
    body: text,
    client_msg_id: randomUUID(),
    consent: true,
    consent_version: SUPPLIER_ENQUIRY_CONSENT_VERSION,
  });

  it('needs sign-in and consent, then opens one enquiry per product', async () => {
    homeowner = await webSignIn(h, '+919000170010');
    await request(server())
      .post(`/api/v1/catalogue/items/${productId}/enquiries`)
      .send(question('Hi'))
      .expect(401);
    await ask(homeowner, { ...question('Hi'), consent: false }).expect(400);
    const first = question('TEST FIXTURE Is it available in teak?');
    const t = SupplierEnquiryThread.parse((await ask(homeowner, first).expect(201)).body);
    enquiryId = t.enquiry.id;
    expect(t.enquiry).toMatchObject({ status: 'open', other_party: 'TEST FIXTURE Woodline' });
    // The same message twice is stored once; asking again adds to the open enquiry.
    await ask(homeowner, first).expect(201);
    const again = SupplierEnquiryThread.parse(
      (await ask(homeowner, question('TEST FIXTURE And in walnut?')).expect(201)).body,
    );
    expect(again.enquiry.id).toBe(enquiryId);
    expect(again.messages.map((m) => m.body)).toEqual([
      'TEST FIXTURE Is it available in teak?',
      'TEST FIXTURE And in walnut?',
    ]);
    const [e] = await h.db.sql<{ consent_version: string }[]>`
      SELECT consent_version FROM catalogue_supplier_enquiries WHERE id = ${enquiryId}`;
    expect(e!.consent_version).toBe(SUPPLIER_ENQUIRY_CONSENT_VERSION);
  });

  it('reaches only the supplier it was asked of, which answers and closes it', async () => {
    const listA = SupplierEnquiryList.parse(
      (await webGet(h, ownerA, '/api/v1/supplier/enquiries').expect(200)).body,
    );
    expect(listA.data).toEqual([
      expect.objectContaining({ id: enquiryId, unread: true, status: 'open' }),
    ]);
    // The supplier sees the first name the member agreed to share, never a phone number.
    expect(JSON.stringify(listA)).not.toContain('9000170010');
    const listB = SupplierEnquiryList.parse(
      (await webGet(h, memberB, '/api/v1/supplier/enquiries').expect(200)).body,
    );
    expect(listB.data).toEqual([]);
    await webGet(h, memberB, `/api/v1/supplier/enquiries/${enquiryId}`).expect(404);
    await webWrite(h, memberB, 'post', `/api/v1/supplier/enquiries/${enquiryId}/replies`)
      .send({ body: 'x', client_msg_id: randomUUID() })
      .expect(404);
    const answered = SupplierEnquiryThread.parse(
      (
        await webWrite(h, ownerA, 'post', `/api/v1/supplier/enquiries/${enquiryId}/replies`)
          .send({ body: 'TEST FIXTURE Yes, teak and walnut.', client_msg_id: randomUUID() })
          .expect(201)
      ).body,
    );
    expect(answered.enquiry.status).toBe('answered');
    const mine = SupplierEnquiryList.parse(
      (await webGet(h, homeowner, '/api/v1/me/supplier-enquiries').expect(200)).body,
    );
    expect(mine.data).toEqual([expect.objectContaining({ id: enquiryId, unread: true })]);
    await webGet(h, stranger, `/api/v1/me/supplier-enquiries/${enquiryId}`).expect(404);
    await webWrite(h, ownerA, 'post', `/api/v1/supplier/enquiries/${enquiryId}/close`).expect(200);
    const closed = await webWrite(
      h,
      homeowner,
      'post',
      `/api/v1/me/supplier-enquiries/${enquiryId}/replies`,
    )
      .send({ body: 'Thanks', client_msg_id: randomUUID() })
      .expect(409);
    expect(errorOf(closed.body).code).toBe('SUPPLIER_ENQUIRY_CLOSED');
  });

  it('refuses a product whose supplier has nobody to answer', async () => {
    await send('post', `/supplier-members/${memberAId}/remove`, {
      reason: 'TEST FIXTURE left the company',
    }).expect(200);
    // Removal is immediate.
    const gone = await webGet(h, ownerA, '/api/v1/supplier/home').expect(403);
    expect(errorOf(gone.body).code).toBe('SUPPLIER_NOT_MEMBER');
    const no = await ask(homeowner, question('TEST FIXTURE Still there?')).expect(409);
    expect(errorOf(no.body).code).toBe('SUPPLIER_NOT_ENQUIRABLE');
    const [m] = await h.db.sql<{ phone: string | null; status: string }[]>`
      SELECT phone, status FROM catalogue_supplier_members WHERE id = ${memberAId}`;
    expect(m).toEqual({ phone: null, status: 'removed' });
    expect(await actions(memberAId)).toEqual([
      'supplier.member_add',
      'supplier.member_link',
      'supplier.member_remove',
    ]);
  });

  it('holds no reviews, ratings or fake enquiries (D-EC-10)', async () => {
    const tables = await h.db.sql<{ table_name: string }[]>`
      SELECT table_name FROM information_schema.tables
       WHERE table_schema = 'public' AND (table_name LIKE '%review%' OR table_name LIKE '%rating%')
         AND table_name LIKE '%supplier%'`;
    expect(tables).toEqual([]);
    const [n] = await h.db.sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM catalogue_supplier_enquiries`;
    expect(n!.n).toBe(1);
  });
});

describe('the switch (supplier_onboarding)', () => {
  it('answers 404 everywhere when off', async () => {
    await setting('features.flags', { overrides: { supplier_onboarding: false } });
    await webGet(h, memberB, '/api/v1/supplier/me').expect(404);
    await webWrite(h, homeowner, 'post', `/api/v1/catalogue/items/${productId}/enquiries`)
      .send({
        body: 'x',
        client_msg_id: randomUUID(),
        consent: true,
        consent_version: SUPPLIER_ENQUIRY_CONSENT_VERSION,
      })
      .expect(404);
    await webGet(h, homeowner, '/api/v1/me/supplier-enquiries').expect(404);
    await setting('features.flags', { overrides: {} });
    await webGet(h, memberB, '/api/v1/supplier/me').expect(200);
  });
});
