import { randomUUID } from 'node:crypto';
import {
  ProfessionalDashboard,
  VerificationRequirementsDetail,
  VerificationStatusView,
} from '@tatva/contracts';
import { verificationSlaJobId } from '@tatva/storage';
import type { Queue } from 'bullmq';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { FIELD_CRYPTO, type FieldCrypto } from '../src/common/field-crypto';
import { MAINTENANCE_JOBS } from '../src/infra/infra.module';
import { VerificationViews } from '../src/modules/verification/verification-views';
import { createHarness, type Harness } from './harness';
import { bearer } from './member';
import { errorOf } from './portfolio';
import {
  DASHBOARD,
  GSTIN,
  REF_A,
  REF_B,
  REF_C,
  REQUIREMENTS,
  SUBMIT,
  verificationKit,
} from './verification';

/**
 * P7 phase 2.2: the professional verification API and the dashboard (P7-PLAN §5 routes 1 to 5,
 * T07 to T11; E2E-13 steps; SEC-11 and SEC-13 for numbers and phones). Uploads are real
 * presigned posts to the S3 stand-in. Staff decisions are written to the database here; the
 * decision route is phase 2.3.
 */
let h: Harness;
let kit: ReturnType<typeof verificationKit>;
const server = () => h.app.getHttpServer();

beforeAll(async () => {
  h = await createHarness({ valkeyDb: 2 });
  kit = verificationKit(h, '98762');
  await h.db.sql`UPDATE settings SET value = jsonb_set(value, '{per_ip_hour}', '1000')
    WHERE key = 'auth.otp'`;
});
afterAll(async () => {
  await h?.close();
});
beforeEach(async () => {
  const keys = await h.valkey.keys('rl:*');
  if (keys.length) await h.valkey.del(...keys);
});

const SECRETS = [REF_A.phone, REF_B.phone, REF_C.phone, GSTIN, '7000000101', '7000000102'];
/** Neither an ID number nor a reference phone may appear in a text, in any form. */
function expectNoSecrets(text: string) {
  for (const s of SECRETS) expect(text).not.toContain(s);
}

async function caseRow(proId: string) {
  const [row] = await h.db.sql<
    {
      id: string;
      status: string;
      kind: string;
      submitted_at: string;
      sla_due_at: string;
      sla_alerted_at: string | null;
      requirements_version: string;
      references_data: object[];
    }[]
  >`SELECT * FROM verification_cases WHERE professional_id = ${proId}
     ORDER BY created_at DESC LIMIT 1`;
  // The test client returns timestamps as text.
  return {
    ...row!,
    submitted_at: new Date(row!.submitted_at),
    sla_due_at: new Date(row!.sla_due_at),
  };
}

async function proStatus(proId: string) {
  const [row] = await h.db.sql<{ verification_status: string; profile_missing_items: string[] }[]>`
    SELECT verification_status, profile_missing_items FROM professionals WHERE id = ${proId}`;
  return row!;
}

describe('GET /verification/requirements (route 1, VERIFY-001)', () => {
  it('resolves the FD-1 standard for the caller: business proof only with a business name', async () => {
    const pro = await kit.professional('Req Carpenter', { photos: 0 });
    const res = await request(server()).get(REQUIREMENTS).set(bearer(pro.token)).expect(200);
    const req = VerificationRequirementsDetail.parse(res.body);
    expect(req).toMatchObject({
      version: 'fd1-default-1',
      is_placeholder: true,
      max_photos_per_document: 2,
      references: { required: 2 },
      first_project: { required: true, min_attached_photos: 3 },
      coa: { required_for_me: false, number_on_profile: false },
    });
    expect(req.coa.required_for_category_ids).toHaveLength(1);
    expect(req.slots.map((s) => [s.slot, s.required_for_me])).toEqual([
      ['photo_id', true],
      ['business_proof', false],
    ]);
    await request(server())
      .patch('/api/v1/professionals/me')
      .set(bearer(pro.token))
      .send({ business_name: 'Req Interiors' })
      .expect(200);
    const after = VerificationRequirementsDetail.parse(
      (await request(server()).get(REQUIREMENTS).set(bearer(pro.token)).expect(200)).body,
    );
    expect(after.slots.find((s) => s.slot === 'business_proof')!.required_for_me).toBe(true);
  });

  it('names the COA requirement for an architect, and answers any role', async () => {
    const arch = await kit.professional('Req Architect', { photos: 0, primary: 'architects' });
    const req = VerificationRequirementsDetail.parse(
      (await request(server()).get(REQUIREMENTS).set(bearer(arch.token)).expect(200)).body,
    );
    expect(req.coa).toMatchObject({ required_for_me: true });
    const ho = await kit.member('Req Homeowner', 'homeowner');
    const asHomeowner = VerificationRequirementsDetail.parse(
      (await request(server()).get(REQUIREMENTS).set(bearer(ho.token)).expect(200)).body,
    );
    expect(asHomeowner.coa.required_for_me).toBe(false);
    await request(server()).get(REQUIREMENTS).expect(401);
  });
});

describe('POST /professionals/me/verification (route 2, E2E-13)', () => {
  it('opens a case, seals what is personal, and records audit, history, event and J-08', async () => {
    const pro = await kit.professional('Submit Happy');
    await request(server())
      .patch('/api/v1/professionals/me')
      .set(bearer(pro.token))
      .send({ business_name: 'Happy Works' })
      .expect(200);
    expect((await proStatus(pro.proId)).profile_missing_items).toContain('verification_documents');
    const payload = await kit.body(pro.token, { business: true, gstin: GSTIN.toLowerCase() });
    const res = await kit.submit(pro.token, payload).expect(201);
    expectNoSecrets(JSON.stringify(res.body));
    const view = VerificationStatusView.parse(res.body);
    expect(view.verification_status).toBe('pending');
    expect(view.current_case).toMatchObject({
      kind: 'initial',
      status: 'pending',
      decided_at: null,
    });
    expect(view.current_case!.documents.map((d) => [d.slot, d.doc_type, d.status])).toEqual([
      ['photo_id', 'gov_photo_id', 'pending'],
      ['business_proof', 'gst_certificate', 'pending'],
    ]);
    // The owner sees the names they gave, never the phones.
    expect(view.current_case!.references).toEqual([
      {
        index: 0,
        name: REF_A.name,
        relation: REF_A.relation,
        status: 'pending',
        needs_replacement: false,
      },
      {
        index: 1,
        name: REF_B.name,
        relation: REF_B.relation,
        status: 'pending',
        needs_replacement: false,
      },
    ]);
    expect(view.history.map((e) => e.kind)).toEqual(['submitted']);

    const c = await caseRow(pro.proId);
    expect(c.requirements_version).toBe('fd1-default-1');
    expect(c.sla_due_at.getTime() - c.submitted_at.getTime()).toBe(24 * 3_600_000);
    expectNoSecrets(JSON.stringify(c.references_data));
    expect(c.references_data).toMatchObject([
      { phone_last4: '0101', enc_key_version: 1, outcome: 'pending', erased_at: null },
      { phone_last4: '0102', enc_key_version: 1, outcome: 'pending', erased_at: null },
    ]);
    // SEC-13: the column holds ciphertext; the index is 32 bytes; only the last 4 are in clear.
    const [doc] = await h.db.sql<
      {
        id_number_enc: Buffer;
        id_number_hmac: Buffer;
        id_number_last4: string;
        enc_key_version: number;
      }[]
    >`SELECT id_number_enc, id_number_hmac, id_number_last4, enc_key_version
        FROM verification_documents WHERE case_id = ${c.id} AND slot = 'business_proof'`;
    expect(doc!.id_number_enc.toString('latin1')).not.toContain(GSTIN);
    expect(doc!.id_number_hmac).toHaveLength(32);
    expect(doc!).toMatchObject({ id_number_last4: 'F1Z5', enc_key_version: 1 });
    const crypto = h.app.get<FieldCrypto>(FIELD_CRYPTO);
    expect(crypto.open('vdoc.id_number', doc!.id_number_enc, 1)).toBe(GSTIN);

    expect(await proStatus(pro.proId)).toMatchObject({ verification_status: 'pending' });
    expect((await proStatus(pro.proId)).profile_missing_items).not.toContain(
      'verification_documents',
    );
    // SEC-11: the audit row lists document types only.
    const audit = await h.db.sql<{ action: string; after: object }[]>`
      SELECT action, after FROM audit_log WHERE entity_id = ${c.id}`;
    expect(audit.map((a) => a.action)).toEqual(['verification.submit']);
    expect(audit[0]!.after).toMatchObject({ doc_types: ['gov_photo_id', 'gst_certificate'] });
    expectNoSecrets(JSON.stringify(audit));
    const events = await h.db.sql<{ props: object; actor_type: string }[]>`
      SELECT props, actor_type FROM analytics_events WHERE name = 'verification_submitted'
        AND entity_id = ${c.id}`;
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      actor_type: 'user',
      props: { case_id: c.id, is_resubmission: false, requires_registration: false },
    });
    const job = await h.app
      .get<Queue>(MAINTENANCE_JOBS)
      .getJob(verificationSlaJobId(c.id, c.sla_due_at));
    expect(job?.name).toBe('j08-sla');
    expect(job?.data).toEqual({ caseId: c.id, dueAt: c.sla_due_at.toISOString() });
    expect(job!.opts.delay).toBeGreaterThan(23 * 3_600_000);
    await job!.remove();

    // A submitted photo stays with its case.
    const fileId = (payload.documents[0] as { file_id: string }).file_id;
    const del = await request(server()).delete(`/api/v1/files/${fileId}`).set(bearer(pro.token));
    expect(del.status).toBe(409);
    expect(errorOf(del.body)).toMatchObject({
      code: 'FILE_IN_USE',
      details: { used_as: 'verification' },
    });
  });

  it('replays with the same key, refuses a reused key, needs a key, and one case at a time', async () => {
    const pro = await kit.professional('Submit Replay');
    const payload = await kit.body(pro.token);
    const key = randomUUID();
    const first = await kit.submit(pro.token, payload, key).expect(201);
    const again = await kit.submit(pro.token, payload, key).expect(201);
    expect(again.headers['idempotent-replayed']).toBe('true');
    expect(again.body.current_case.id).toBe(first.body.current_case.id);
    const reused = await kit.submit(pro.token, { ...payload, references: [REF_A, REF_C] }, key);
    expect(errorOf(reused.body).code).toBe('IDEMPOTENCY_KEY_REUSED');
    const noKey = await request(server()).post(SUBMIT).set(bearer(pro.token)).send(payload);
    expect(errorOf(noKey.body).code).toBe('IDEMPOTENCY_KEY_REQUIRED');
    const second = await kit.submit(pro.token, await kit.body(pro.token));
    expect(second.status).toBe(409);
    expect(errorOf(second.body).code).toBe('VERIFICATION_OPEN');
    const [n] = await h.db.sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM verification_cases WHERE professional_id = ${pro.proId}`;
    expect(n!.n).toBe(1);
  });

  it('a race to open a second case answers 409 VERIFICATION_OPEN', async () => {
    const pro = await kit.professional('Submit Race');
    const [a, b] = [await kit.body(pro.token), await kit.body(pro.token)];
    const results = await Promise.all([kit.submit(pro.token, a), kit.submit(pro.token, b)]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
    expect(errorOf(results.find((r) => r.status === 409)!.body).code).toBe('VERIFICATION_OPEN');
  });

  it('refuses an Aadhaar-shaped number, stores nothing, and deletes the photos sent with it', async () => {
    const pro = await kit.professional('Submit Aadhaar');
    await request(server())
      .patch('/api/v1/professionals/me')
      .set(bearer(pro.token))
      .send({ business_name: 'Aadhaar Works' })
      .expect(200);
    const payload = await kit.body(pro.token, { business: true, gstin: '2345 6789 0123' });
    const res = await kit.submit(pro.token, payload).expect(400);
    expect(errorOf(res.body)).toMatchObject({
      code: 'VALIDATION_FAILED',
      details: { fields: [{ path: 'documents.1.id_number', rule: 'aadhaar_not_accepted' }] },
    });
    expect(JSON.stringify(res.body)).not.toContain('2345');
    const [cases] = await h.db.sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM verification_cases WHERE professional_id = ${pro.proId}`;
    expect(cases!.n).toBe(0);
    const ids = payload.documents.map((d) => (d as { file_id: string }).file_id);
    const files = await h.db.sql<{ id: string; deleted: boolean }[]>`
      SELECT id, deleted_at IS NOT NULL AS deleted FROM files WHERE id = ANY(${ids}::uuid[])`;
    // Only the photos of the refused document go; the photo ID is kept for the next try.
    expect(Object.fromEntries(files.map((f) => [f.id, f.deleted]))).toEqual({
      [ids[0]!]: false,
      [ids[1]!]: true,
    });
  });

  it('names everything missing at once: a slot, a reference and the first project', async () => {
    const pro = await kit.professional('Submit Missing', { photos: 2 });
    await request(server())
      .patch('/api/v1/professionals/me')
      .set(bearer(pro.token))
      .send({ business_name: 'Missing Works' })
      .expect(200);
    const payload = await kit.body(pro.token);
    const res = await kit.submit(pro.token, { ...payload, references: [REF_A] }).expect(422);
    expect(errorOf(res.body)).toMatchObject({
      code: 'MISSING_DOCUMENTS',
      details: { slots: ['business_proof'], references_missing: 1, first_project: true },
    });
    // Held (flagged) photos do not count toward the three (P-05 rule, D-P7-59).
    const held = await kit.professional('Submit Held Photo');
    await h.db.sql`UPDATE files SET moderation_status = 'flagged' WHERE id IN (
      SELECT pi.file_id FROM portfolio_images pi JOIN portfolio_projects pp ON pp.id = pi.project_id
       WHERE pp.professional_id = ${held.proId} LIMIT 1)`;
    const heldRes = await kit.submit(held.token, await kit.body(held.token)).expect(422);
    expect(errorOf(heldRes.body).details).toMatchObject({ first_project: true });
    const none = await kit.professional('Submit No Project', { photos: 0 });
    const res2 = await kit.submit(none.token, await kit.body(none.token)).expect(422);
    expect(errorOf(res2.body).details).toMatchObject({ first_project: true, slots: [] });
  });

  it('refuses an architect with no COA number on the profile (422 COA_REQUIRED)', async () => {
    const arch = await kit.professional('Submit Architect', { primary: 'architects' });
    await h.db.sql`UPDATE professionals SET coa_registration_no = NULL WHERE id = ${arch.proId}`;
    const res = await kit.submit(arch.token, await kit.body(arch.token)).expect(422);
    expect(errorOf(res.body).code).toBe('COA_REQUIRED');
  });

  it('validates numbers, references and documents against the standard', async () => {
    const pro = await kit.professional('Submit Rules');
    const [user] = await h.db.sql<
      { phone: string }[]
    >`SELECT phone FROM users WHERE id = ${pro.userId}`;
    const base = await kit.body(pro.token);
    const own = await kit.submit(pro.token, {
      ...base,
      references: [REF_A, { ...REF_B, phone: user!.phone }],
    });
    expect(errorOf(own.body).details).toEqual({
      fields: [{ path: 'references.1.phone', rule: 'own_number' }],
    });
    const twice = await kit.submit(pro.token, {
      ...base,
      references: [REF_A, { ...REF_B, phone: REF_A.phone }],
    });
    expect(errorOf(twice.body).details).toMatchObject({
      fields: [{ path: 'references.1.phone', rule: 'same_phone_twice' }],
    });
    const three = await kit.submit(pro.token, { ...base, references: [REF_A, REF_B, REF_C] });
    expect(errorOf(three.body).details).toEqual({
      fields: [{ path: 'references', rule: 'too_many_references' }],
    });
    const photoId = base.documents[0] as { file_id: string };
    const numbered = await kit.submit(pro.token, {
      ...base,
      documents: [{ ...photoId, slot: 'photo_id', doc_type: 'gov_photo_id', id_number: 'AB1234' }],
    });
    expect(errorOf(numbered.body).details).toMatchObject({
      fields: [{ path: 'documents.0.id_number', rule: 'id_number_not_accepted' }],
    });
    const gst = await kit.photo(pro.token);
    const badFormat = await kit.submit(pro.token, {
      ...base,
      documents: [
        photoId,
        {
          slot: 'business_proof',
          doc_type: 'gst_certificate',
          file_id: gst,
          id_number: 'NOT-A-GSTIN',
        },
      ],
    });
    expect(errorOf(badFormat.body).details).toMatchObject({
      fields: [{ path: 'documents.1.id_number', rule: 'id_number_format' }],
    });
    const noNumber = await kit.submit(pro.token, {
      ...base,
      documents: [photoId, { slot: 'business_proof', doc_type: 'gst_certificate', file_id: gst }],
    });
    expect(errorOf(noNumber.body).details).toEqual({
      fields: [{ path: 'documents.1', rule: 'id_number_required' }],
    });
    const wrongSlot = await kit.submit(pro.token, {
      ...base,
      documents: [{ ...photoId, slot: 'photo_id', doc_type: 'trade_licence', id_number: 'TL-1' }],
    });
    expect(errorOf(wrongSlot.body).details).toEqual({
      fields: [{ path: 'documents.0', rule: 'doc_type_not_in_slot' }],
    });
    const sameFile = await kit.submit(pro.token, {
      ...base,
      documents: [
        photoId,
        {
          slot: 'business_proof',
          doc_type: 'gst_certificate',
          file_id: photoId.file_id,
          id_number: GSTIN,
        },
      ],
    });
    expect(errorOf(sameFile.body).details).toEqual({
      fields: [{ path: 'documents.1.file_id', rule: 'same_file_twice' }],
    });
    const [n] = await h.db.sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM verification_cases WHERE professional_id = ${pro.proId}`;
    expect(n!.n).toBe(0);
  });

  it('accepts only the caller’s own uploaded, unblocked verification photos', async () => {
    const pro = await kit.professional('Submit Files');
    const other = await kit.professional('Submit Other', { photos: 0 });
    const base = await kit.body(pro.token);
    const doc = (fileId: string) => ({
      ...base,
      documents: [{ slot: 'photo_id', doc_type: 'gov_photo_id', file_id: fileId }],
    });
    const notMine = await kit.submit(pro.token, doc(await kit.photo(other.token)));
    expect([notMine.status, errorOf(notMine.body).code]).toEqual([404, 'NOT_FOUND']);
    const portfolio = await kit.submit(pro.token, doc(await kit.files.uploaded(pro.token)));
    expect(portfolio.status).toBe(404);
    const unknown = await kit.submit(pro.token, doc(randomUUID()));
    expect(unknown.status).toBe(404);
    const presigned = await kit.files.presign(pro.token, undefined, 'verification');
    const notUploaded = await kit.submit(pro.token, doc(presigned.file_id));
    expect([notUploaded.status, errorOf(notUploaded.body).code]).toEqual([422, 'FILE_NOT_READY']);
    const blocked = await kit.photo(pro.token);
    await h.db.sql`UPDATE files SET scan_status = 'blocked' WHERE id = ${blocked}`;
    const res = await kit.submit(pro.token, doc(blocked));
    expect([res.status, errorOf(res.body).code]).toEqual([422, 'FILE_NOT_READY']);
    // A front and a back photo of one document are accepted (D-P7-06).
    const front = await kit.photo(pro.token);
    const back = await kit.photo(pro.token);
    const ok = await kit
      .submit(pro.token, {
        ...base,
        documents: [
          { slot: 'photo_id', doc_type: 'gov_photo_id', file_id: front, back_file_id: back },
        ],
      })
      .expect(201);
    expect(ok.body.current_case.documents[0].has_back).toBe(true);
  });

  it('answers 503 while the verification keys are not configured, and stores nothing', async () => {
    const pro = await kit.professional('Submit No Keys');
    const crypto = h.app.get<FieldCrypto>(FIELD_CRYPTO);
    Object.defineProperty(crypto, 'configured', { get: () => false, configurable: true });
    try {
      const res = await kit.submit(pro.token, await kit.body(pro.token));
      expect([res.status, errorOf(res.body).code]).toEqual([503, 'SERVICE_UNAVAILABLE']);
    } finally {
      delete (crypto as { configured?: boolean }).configured;
    }
    expect(crypto.configured).toBe(true);
    const [n] = await h.db.sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM verification_cases WHERE professional_id = ${pro.proId}`;
    expect(n!.n).toBe(0);
  });
});

describe('duplicate detection (D-P7-12, VERIFY-007)', () => {
  it('flags the same GSTIN on another professional, never blocking the submit', async () => {
    const views = h.app.get(VerificationViews);
    const first = await kit.professional('Dup First');
    const second = await kit.professional('Dup Second');
    for (const p of [first, second]) {
      await request(server())
        .patch('/api/v1/professionals/me')
        .set(bearer(p.token))
        .send({ business_name: 'Dup Works' })
        .expect(200);
    }
    await kit.submit(first.token, await kit.body(first.token, { business: true })).expect(201);
    // Spacing and case do not hide a duplicate.
    const spaced = `${GSTIN.slice(0, 7).toLowerCase()} ${GSTIN.slice(7)}`;
    await kit
      .submit(second.token, await kit.body(second.token, { business: true, gstin: spaced }))
      .expect(201);
    const firstCase = await caseRow(first.proId);
    const secondCase = await caseRow(second.proId);
    expect(await views.possibleDuplicates(secondCase.id)).toEqual([{ matched_on: 'id_number' }]);
    expect(await views.possibleDuplicates(firstCase.id)).toEqual([{ matched_on: 'id_number' }]);

    // A profile GSTIN that matches another professional's certificate is flagged too.
    const third = await kit.professional('Dup Third');
    await request(server())
      .patch('/api/v1/professionals/me')
      .set(bearer(third.token))
      .send({ gstin: GSTIN })
      .expect(200);
    await kit.submit(third.token, await kit.body(third.token)).expect(201);
    expect(await views.possibleDuplicates((await caseRow(third.proId)).id)).toEqual([
      { matched_on: 'gstin' },
    ]);
    const loner = await kit.professional('Dup Loner');
    await kit.submit(loner.token, await kit.body(loner.token)).expect(201);
    expect(await views.possibleDuplicates((await caseRow(loner.proId)).id)).toEqual([]);
  });
});

describe('GET /professionals/me/verification (route 4, P-11)', () => {
  it('shows not started, then per-item results only after the decision (D-P7-37)', async () => {
    const pro = await kit.professional('Status Pro');
    const fresh = await kit.status(pro.token);
    expect(fresh).toMatchObject({
      verification_status: 'not_started',
      current_case: null,
      history: [],
    });
    await kit.submit(pro.token, await kit.body(pro.token)).expect(201);
    const c = await caseRow(pro.proId);
    const [doc] = await h.db.sql<{ id: string }[]>`
      SELECT id FROM verification_documents WHERE case_id = ${c.id}`;
    // Mid-review staff marks are not shown to the owner.
    await h.db.sql`UPDATE verification_documents SET status = 'accepted', decided_at = now(),
      decided_by_staff_id = ${await kit.staffId()} WHERE id = ${doc!.id}`;
    expect((await kit.status(pro.token)).current_case!.documents[0]!.status).toBe('pending');
    await kit.sendBack(c.id, { documents: [doc!.id], references: [1] });
    const view = await kit.status(pro.token);
    expectNoSecrets(JSON.stringify(view));
    expect(view.verification_status).toBe('needs_more');
    expect(view.current_case).toMatchObject({
      status: 'needs_more',
      decision_reason_code: 'document_unreadable',
      decision_note: 'Please send a sharper photo.',
    });
    expect(view.current_case!.documents[0]).toMatchObject({
      status: 'needs_more',
      reason_code: 'document_unreadable',
      note: 'The photo is blurred.',
    });
    expect(view.current_case!.references.map((r) => [r.status, r.needs_replacement])).toEqual([
      ['pending', false],
      ['unreachable', true],
    ]);
    expect(view.history.map((e) => e.kind)).toEqual(['submitted', 'needs_more']);
  });

  it('is 404 for a member with no professional profile', async () => {
    const m = await kit.member('Status Nobody');
    const res = await request(server()).get(SUBMIT).set(bearer(m.token)).expect(404);
    expect(errorOf(res.body).details).toEqual({ reason: 'not_started' });
  });

  it('after Not approved: the last reason, and submitting again opens a new case', async () => {
    const pro = await kit.professional('Status Rejected');
    await kit.submit(pro.token, await kit.body(pro.token)).expect(201);
    const first = await caseRow(pro.proId);
    await kit.decide(first.id, 'rejected');
    const view = await kit.status(pro.token);
    expect(view.last_rejection).toMatchObject({
      reason_code: 'document_mismatch',
      note: 'The name does not match.',
    });
    await kit.submit(pro.token, await kit.body(pro.token)).expect(201);
    const second = await caseRow(pro.proId);
    expect(second.id).not.toBe(first.id);
    expect((await kit.status(pro.token)).last_rejection).toBeNull();
  });
});

describe('POST /professionals/me/verification/documents (route 3, VERIFY-017)', () => {
  async function sentBack(name: string) {
    const pro = await kit.professional(name);
    await request(server())
      .patch('/api/v1/professionals/me')
      .set(bearer(pro.token))
      .send({ business_name: `${name} Works` })
      .expect(200);
    await kit.submit(pro.token, await kit.body(pro.token, { business: true })).expect(201);
    const c = await caseRow(pro.proId);
    const docs = await h.db.sql<{ id: string; slot: string; file_id: string }[]>`
      SELECT id, slot, file_id FROM verification_documents WHERE case_id = ${c.id} ORDER BY slot`;
    const photoId = docs.find((d) => d.slot === 'photo_id')!;
    const business = docs.find((d) => d.slot === 'business_proof')!;
    await kit.sendBack(c.id, { documents: [photoId.id], references: [1] });
    return { pro, c, photoId, business };
  }

  it('replaces only the items sent back and restarts the clock', async () => {
    const { pro, c, photoId, business } = await sentBack('Resubmit Happy');
    await h.db.sql`UPDATE verification_cases SET sla_alerted_at = now() WHERE id = ${c.id}`;
    const accepted = await kit.resubmit(pro.token, {
      documents: [
        {
          replaces_document_id: business.id,
          file_id: await kit.photo(pro.token),
          id_number: GSTIN,
        },
      ],
      references: [{ ...REF_C, replaces_index: 1 }],
    });
    expect([accepted.status, errorOf(accepted.body).code]).toEqual([
      422,
      'DOCUMENT_NOT_REPLACEABLE',
    ]);
    const docOnly = await kit.resubmit(pro.token, {
      documents: [{ replaces_document_id: photoId.id, file_id: await kit.photo(pro.token) }],
      references: [],
    });
    expect(errorOf(docOnly.body)).toMatchObject({
      code: 'MISSING_DOCUMENTS',
      details: { slots: [], references_missing: 1, first_project: false },
    });
    const kept = await kit.resubmit(pro.token, {
      documents: [{ replaces_document_id: photoId.id, file_id: await kit.photo(pro.token) }],
      references: [{ ...REF_C, phone: REF_A.phone, replaces_index: 1 }],
    });
    expect(errorOf(kept.body).details).toMatchObject({
      fields: [{ path: 'references.0.phone', rule: 'same_phone_twice' }],
    });

    const newFile = await kit.photo(pro.token);
    const key = randomUUID();
    const payload = {
      documents: [{ replaces_document_id: photoId.id, file_id: newFile }],
      references: [{ ...REF_C, replaces_index: 1 }],
    };
    const res = await kit.resubmit(pro.token, payload, key).expect(200);
    expectNoSecrets(JSON.stringify(res.body));
    const view = VerificationStatusView.parse(res.body);
    expect(view.verification_status).toBe('pending');
    expect(view.current_case!.status).toBe('pending');
    expect(view.current_case!.documents.every((d) => d.status === 'pending')).toBe(true);
    expect(view.current_case!.references.map((r) => r.name)).toEqual([REF_A.name, REF_C.name]);
    const replay = await kit.resubmit(pro.token, payload, key).expect(200);
    expect(replay.headers['idempotent-replayed']).toBe('true');

    const after = await caseRow(pro.proId);
    expect(after.id).toBe(c.id);
    expect(after.submitted_at.getTime()).toBeGreaterThan(c.submitted_at.getTime());
    expect(after.sla_due_at.getTime() - after.submitted_at.getTime()).toBe(24 * 3_600_000);
    expect(after.sla_alerted_at).toBeNull();
    expect(after.references_data).toMatchObject([
      { phone_last4: '0101', outcome: 'pending' },
      { phone_last4: '0103', outcome: 'pending', needs_replacement: false },
    ]);
    const docs = await h.db.sql<
      { slot: string; status: string; file_id: string; replaced: boolean }[]
    >`
      SELECT slot, status, file_id, replaced_at IS NOT NULL AS replaced
        FROM verification_documents WHERE case_id = ${c.id} ORDER BY slot`;
    expect(docs).toEqual([
      { slot: 'business_proof', status: 'accepted', file_id: business.file_id, replaced: false },
      { slot: 'photo_id', status: 'pending', file_id: newFile, replaced: true },
    ]);
    // The replaced photo has no other use and is deleted at once (D-P7-60).
    const [old] = await h.db.sql<{ deleted: boolean }[]>`
      SELECT deleted_at IS NOT NULL AS deleted FROM files WHERE id = ${photoId.file_id}`;
    expect(old!.deleted).toBe(true);
    expect(await proStatus(pro.proId)).toMatchObject({ verification_status: 'pending' });
    expect(view.history.map((e) => e.kind)).toEqual(['submitted', 'needs_more', 'resubmitted']);
    const [event] = await h.db.sql<{ props: { is_resubmission: boolean; doc_types: string[] } }[]>`
      SELECT props FROM analytics_events WHERE name = 'verification_submitted'
        AND entity_id = ${c.id} ORDER BY occurred_at DESC LIMIT 1`;
    expect(event!.props).toMatchObject({ is_resubmission: true, doc_types: ['gov_photo_id'] });
    const audit = await h.db.sql<{ action: string }[]>`
      SELECT action FROM audit_log WHERE entity_id = ${c.id} ORDER BY created_at`;
    expect(audit.map((a) => a.action)).toEqual(['verification.submit', 'verification.resubmit']);
    const job = await h.app
      .get<Queue>(MAINTENANCE_JOBS)
      .getJob(verificationSlaJobId(c.id, after.sla_due_at));
    expect(job?.name).toBe('j08-sla');

    // In review again: nothing waits for the owner, so 409 NO_OPEN_CASE, never VERIFICATION_OPEN.
    const again = await kit.resubmit(pro.token, {
      documents: [{ replaces_document_id: photoId.id, file_id: await kit.photo(pro.token) }],
      references: [],
    });
    expect([again.status, errorOf(again.body).code]).toEqual([409, 'NO_OPEN_CASE']);
  });

  it('checks a replacement number against its document type, Aadhaar first', async () => {
    const { pro, business, c } = await sentBack('Resubmit Number');
    await h.db.sql`UPDATE verification_documents SET status = 'needs_more',
      reason_code = 'document_expired' WHERE id = ${business.id}`;
    const res = await kit.resubmit(pro.token, {
      documents: [
        {
          replaces_document_id: business.id,
          file_id: await kit.photo(pro.token),
          id_number: 'BAD',
        },
      ],
      references: [],
    });
    expect(errorOf(res.body).details).toMatchObject({
      fields: [{ path: 'documents.0.id_number', rule: 'id_number_format' }],
    });
    const aadhaarFile = await kit.photo(pro.token);
    const aadhaar = await kit.resubmit(pro.token, {
      documents: [
        { replaces_document_id: business.id, file_id: aadhaarFile, id_number: '234567890123' },
      ],
      references: [],
    });
    expect(errorOf(aadhaar.body).details).toMatchObject({
      fields: [{ path: 'documents.0.id_number', rule: 'aadhaar_not_accepted' }],
    });
    const [f] = await h.db.sql<{ deleted: boolean }[]>`
      SELECT deleted_at IS NOT NULL AS deleted FROM files WHERE id = ${aadhaarFile}`;
    expect(f!.deleted).toBe(true);
    expect((await caseRow(pro.proId)).status).toBe('needs_more');
    expect(c.status).toBe('pending');
  });

  it('is 409 NO_OPEN_CASE with no case, and 404 for a document of another case', async () => {
    const pro = await kit.professional('Resubmit None');
    const none = await kit.resubmit(pro.token, {
      documents: [{ replaces_document_id: randomUUID(), file_id: await kit.photo(pro.token) }],
      references: [],
    });
    expect([none.status, errorOf(none.body).code]).toEqual([409, 'NO_OPEN_CASE']);
    const other = await sentBack('Resubmit Victim');
    const mine = await sentBack('Resubmit Intruder');
    const res = await kit.resubmit(mine.pro.token, {
      documents: [
        { replaces_document_id: other.photoId.id, file_id: await kit.photo(mine.pro.token) },
      ],
      references: [{ ...REF_C, replaces_index: 1 }],
    });
    expect(res.status).toBe(404);
  });
});

describe('GET /professionals/me/dashboard (route 5, P-10)', () => {
  const dashboard = async (token: string) =>
    ProfessionalDashboard.parse(
      (await request(server()).get(DASHBOARD).set(bearer(token)).expect(200)).body,
    );

  it('follows the case: not started, in review, needs more with named items, verified', async () => {
    const pro = await kit.professional('Dash Pro');
    expect(await dashboard(pro.token)).toMatchObject({
      banner: { state: 'not_started', items: [], decided_at: null, reason_code: null },
      chip: { state: 'not_started', first_session_after_decision: false },
      counts: null,
      deletion: null,
      onboarding_done: false,
    });
    expect((await dashboard(pro.token)).missing_items).toContain('verification_documents');
    await kit.submit(pro.token, await kit.body(pro.token)).expect(201);
    const pending = await dashboard(pro.token);
    expect(pending.banner.state).toBe('pending');
    expect(pending.missing_items).not.toContain('verification_documents');
    const c = await caseRow(pro.proId);
    const [doc] = await h.db.sql<{ id: string }[]>`
      SELECT id FROM verification_documents WHERE case_id = ${c.id}`;
    await kit.sendBack(c.id, { documents: [doc!.id], references: [0] });
    const more = await dashboard(pro.token);
    expect(more.banner).toMatchObject({
      state: 'needs_more',
      reason_code: 'document_unreadable',
      items: [
        {
          kind: 'document',
          doc_type: 'gov_photo_id',
          reason_code: 'document_unreadable',
          note: 'The photo is blurred.',
        },
        { kind: 'reference', doc_type: null, reason_code: 'reference_unreachable', note: null },
      ],
    });
    expect(more.banner.decided_at).not.toBeNull();
    expect(more.counts).toBeNull();
    // Verified: counts appear (zero until P8 and P9) and the chip says Verified for a day.
    await h.db.sql`UPDATE verification_cases SET status = 'pending' WHERE id = ${c.id}`;
    await h.db
      .sql`UPDATE professionals SET verification_status = 'pending' WHERE id = ${pro.proId}`;
    await kit.decide(c.id, 'verified');
    const verified = await dashboard(pro.token);
    expect(verified).toMatchObject({
      banner: { state: 'verified', items: [] },
      chip: { state: 'verified', first_session_after_decision: true },
      counts: { profile_views_7d: 0, enquiries_7d: 0 },
    });
    await h.db.sql`UPDATE verification_events SET created_at = now() - interval '2 days'
      WHERE professional_id = ${pro.proId}`;
    expect((await dashboard(pro.token)).chip.first_session_after_decision).toBe(false);
    // The facts payload names the checked document types, never a number.
    expect((await kit.status(pro.token)).facts.checked_doc_types).toEqual(['gov_photo_id']);
    expect((await kit.self(pro.token)).verification.checked_doc_types).toEqual(['gov_photo_id']);
  });

  it('shows a suspension with its reason, and a pending deletion with its date', async () => {
    const pro = await kit.professional('Dash Suspended');
    const staff = await kit.staffId();
    await h.db.sql`UPDATE professionals SET verification_status = 'suspended', verified_at = now(),
      verification_suspended_at = now(), verification_suspension_reason_code = 'fraud_suspected',
      verification_suspended_by_staff_id = ${staff} WHERE id = ${pro.proId}`;
    const d = await dashboard(pro.token);
    expect(d.banner).toMatchObject({ state: 'suspended', reason_code: 'fraud_suspected' });
    expect(d.banner.suspended_at).not.toBeNull();
    expect((await kit.status(pro.token)).revocation).toMatchObject({
      reason_code: 'fraud_suspected',
    });
    await h.db.sql`INSERT INTO data_requests (user_id, kind, status, execute_after)
      VALUES (${pro.userId}, 'deletion', 'pending', now() + interval '30 days')`;
    await h.db.sql`UPDATE users SET status = 'deletion_pending' WHERE id = ${pro.userId}`;
    expect((await dashboard(pro.token)).deletion?.execute_after).toBeTruthy();
  });
});
