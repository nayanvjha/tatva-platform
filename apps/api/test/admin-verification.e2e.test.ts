import {
  AdminVerificationCase,
  AdminVerificationCoa,
  AdminVerificationDocument,
  AdminVerificationList,
  AdminVerificationReference,
  DecidedFirstDetails,
  VerificationReasonCode,
  ProfessionalUpdateResult,
  RevealResult,
  VerificationDecisionResult,
} from '@tatva/contracts';
import { projectPublicSql } from '@tatva/db';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { reinstateVerification, revokeVerification } from '../src/cli/verification';
import { verificationSlaJobId } from '@tatva/storage';
import type { Queue } from 'bullmq';
import { MAINTENANCE_JOBS } from '../src/infra/infra.module';
import { createHarness, type Harness } from './harness';
import { bearer } from './member';
import { errorOf, statusWithBody } from './portfolio';
import { ADMIN_ORIGIN, staffSession, type StaffRole } from './staff-session';
import { GSTIN, REF_A, REF_B, REF_C, verificationKit } from './verification';

/**
 * P7 phase 2.3: the staff verification API (P7-PLAN §5 routes 6 to 12, T13 to T21, T24, T25),
 * the CLI revoke and reinstate, and the effects across the product: the verified-only rule,
 * reference erasure, re-review, notifications, server events and audit rows. E2E-13 and E2E-14
 * steps; SEC-03 (role rows), SEC-11 and SEC-13 (no number or phone outside the reveal).
 */
let h: Harness;
let kit: ReturnType<typeof verificationKit>;
const cookies: Partial<Record<StaffRole | 'ops2', string>> = {};
const server = () => h.app.getHttpServer();
const API = '/api/v1/admin/verifications';
const REASON = 'Checking documents for verification';

beforeAll(async () => {
  h = await createHarness({ valkeyDb: 11 });
  kit = verificationKit(h, '98766');
  await h.db.sql`UPDATE settings SET value = jsonb_set(value, '{per_ip_hour}', '1000')
    WHERE key = 'auth.otp'`;
  cookies.super_admin = await staffSession(h, 'founder@tatva.test', 'super_admin');
  cookies.ops = await staffSession(h, 'ops@tatva.test', 'ops');
  cookies.ops2 = await staffSession(h, 'ops2@tatva.test', 'ops');
  cookies.support = await staffSession(h, 'support@tatva.test', 'support');
});
afterAll(async () => {
  await h?.close();
});
beforeEach(async () => {
  const keys = await h.valkey.keys('rl:*');
  if (keys.length) await h.valkey.del(...keys);
});

type Who = StaffRole | 'ops2';
const enc = (s: string) => encodeURIComponent(s);
const get = (who: Who, path: string, reason: string | null = REASON) => {
  const req = request(server()).get(`${API}${path}`).set('Cookie', cookies[who]!);
  return reason === null ? req : req.set('X-Access-Reason', enc(reason));
};
const send = (
  who: Who,
  method: 'post' | 'patch',
  path: string,
  body: object,
  headers: Record<string, string> = { 'X-Action-Reason': enc('Checked against the register') },
) => {
  const agent = request(server());
  const req = agent[method](`${API}${path}`)
    .set('Cookie', cookies[who]!)
    .set('Origin', ADMIN_ORIGIN);
  for (const [k, v] of Object.entries(headers)) req.set(k, v);
  return req.send(body);
};
const decide = (who: Who, id: string, body: object, reason = 'Every document checked and fine') =>
  send(who, 'post', `/${id}/decision`, body, { 'X-Action-Reason': enc(reason) });
const reveal = (who: Who, id: string, body: object, reason = REASON) =>
  send(who, 'post', `/${id}/reveal`, body, { 'X-Access-Reason': enc(reason) });

const SECRETS = [REF_A.phone, REF_B.phone, REF_C.phone, GSTIN, '7000000101', '7000000102'];
function expectNoSecrets(text: string) {
  for (const s of SECRETS) expect(text).not.toContain(s);
}

/** A professional with a submitted case; photos processed clean unless `scanning`. */
async function submitted(
  name: string,
  opts: { business?: boolean; primary?: string; scanning?: boolean; gstin?: string } = {},
) {
  const pro = await kit.professional(name, { primary: opts.primary });
  if (opts.business) {
    await request(server())
      .patch('/api/v1/professionals/me')
      .set(bearer(pro.token))
      .send({ business_name: `${name} Studio` })
      .expect(200);
  }
  const body = await kit.body(pro.token, { business: opts.business, gstin: opts.gstin });
  await kit.submit(pro.token, body).expect(201);
  const [c] = await h.db.sql<{ id: string }[]>`
    SELECT id FROM verification_cases WHERE professional_id = ${pro.proId}
    ORDER BY created_at DESC LIMIT 1`;
  if (!opts.scanning) await cleanPhotos(c!.id);
  return { ...pro, caseId: c!.id };
}

async function cleanPhotos(caseId: string) {
  const files = await h.db.sql<{ id: string }[]>`
    SELECT f.id FROM files f JOIN verification_documents d
      ON f.id = d.file_id OR f.id = d.back_file_id WHERE d.case_id = ${caseId}`;
  for (const f of files) await kit.files.processed(f.id, 'approved');
  await h.db.sql`UPDATE files SET moderation_status = 'not_applicable'
    WHERE id IN (SELECT f.id FROM files f JOIN verification_documents d
      ON f.id = d.file_id OR f.id = d.back_file_id WHERE d.case_id = ${caseId})`;
}

async function caseView(id: string, who: Who = 'ops') {
  return AdminVerificationCase.parse((await get(who, `/${id}`).expect(200)).body);
}

/** Every document accepted and both references confirmed: the case may be verified. */
async function allGood(id: string) {
  const c = await caseView(id);
  for (const d of c.documents) {
    await send('ops', 'patch', `/${id}/documents/${d.id}`, { status: 'accepted' }).expect(
      statusWithBody(200),
    );
  }
  for (const r of c.references) {
    await send('ops', 'patch', `/${id}/references/${r.index}`, { outcome: 'confirmed' }).expect(
      statusWithBody(200),
    );
  }
}

async function notices(userId: string) {
  return h.db.sql<{ event_code: string; title: string; deep_link: string; dedupe_key: string }[]>`
    SELECT event_code, title, deep_link, dedupe_key FROM notifications
    WHERE user_id = ${userId} ORDER BY created_at`;
}
async function userIdOf(proId: string) {
  const [row] = await h.db.sql<{ user_id: string }[]>`
    SELECT user_id FROM professionals WHERE id = ${proId}`;
  return row!.user_id;
}
async function staffId(email: string) {
  const [row] = await h.db.sql<{ id: string }[]>`SELECT id FROM staff WHERE email = ${email}`;
  return row!.id;
}

describe('GET /admin/verifications (route 6, ADM-03)', () => {
  it('lists pending cases oldest first with counts, age, flags, and writes no audit row', async () => {
    const a = await submitted('Queue First', { scanning: true });
    const b = await submitted('Queue Second', { business: true, primary: 'architects' });
    // a waits past its clock.
    await h.db.sql`UPDATE verification_cases SET submitted_at = now() - interval '30 hours',
      sla_due_at = now() - interval '6 hours' WHERE id = ${a.caseId}`;
    const audits = await h.db.sql`SELECT count(*)::int AS n FROM audit_log`;
    const list = AdminVerificationList.parse((await get('ops', '', null).expect(200)).body);
    const ids = list.items.map((i) => i.id);
    expect(ids.indexOf(a.caseId)).toBeLessThan(ids.indexOf(b.caseId));
    const rowA = list.items.find((i) => i.id === a.caseId)!;
    const rowB = list.items.find((i) => i.id === b.caseId)!;
    expect(rowA).toMatchObject({
      status: 'pending',
      kind: 'initial',
      sla_breached: true,
      documents_count: 1,
      documents_scanning: 1,
      requires_coa: false,
      decided_by_name: null,
    });
    expect(rowA.waiting_s).toBeGreaterThanOrEqual(30 * 3600 - 5);
    expect(rowA.professional.display_name).toBe('Queue First');
    expect(rowB).toMatchObject({ sla_breached: false, requires_coa: true, documents_count: 2 });
    expect(rowB.professional.business_name).toBe('Queue Second Studio');
    expect(list.counts.pending).toBeGreaterThanOrEqual(2);
    expect(list.counts.past_24h).toBeGreaterThanOrEqual(1);
    const [after] = await h.db.sql`SELECT count(*)::int AS n FROM audit_log`;
    expect(after!.n).toBe(audits[0]!.n);
    expectNoSecrets(JSON.stringify(list));

    const late = AdminVerificationList.parse(
      (await get('ops', '?past_24h=true', null).expect(200)).body,
    );
    expect(late.items.map((i) => i.id)).toContain(a.caseId);
    expect(late.items.map((i) => i.id)).not.toContain(b.caseId);
    const found = AdminVerificationList.parse(
      (await get('ops', `?q=${enc('Second Studio')}`, null).expect(200)).body,
    );
    expect(found.items.map((i) => i.id)).toEqual([b.caseId]);
    const newest = AdminVerificationList.parse(
      (await get('super_admin', '?sort=newest', null).expect(200)).body,
    );
    expect(newest.items.map((i) => i.id).indexOf(b.caseId)).toBeLessThan(
      newest.items.map((i) => i.id).indexOf(a.caseId),
    );
    expect(
      AdminVerificationList.parse((await get('ops', '?kind=re_review', null).expect(200)).body)
        .items,
    ).toEqual([]);
  });

  it('shows decided cases newest first with who decided, and flags a duplicate GSTIN', async () => {
    const one = await submitted('Dup One', { business: true });
    const two = await submitted('Dup Two', { business: true });
    const list = AdminVerificationList.parse((await get('ops', '', null).expect(200)).body);
    expect(list.items.find((i) => i.id === two.caseId)!.possible_duplicate).toBe(true);
    await allGood(one.caseId);
    await decide('ops', one.caseId, { outcome: 'verified' }).expect(200);
    const verified = AdminVerificationList.parse(
      (await get('ops', '?status=verified', null).expect(200)).body,
    );
    expect(verified.items[0]).toMatchObject({
      id: one.caseId,
      status: 'verified',
      decided_by_name: 'Staff Person',
    });
    expect(verified.items[0]!.decided_at).not.toBeNull();
  });

  it('refuses bad queries and every role but ops and super admin', async () => {
    expect(errorOf((await get('ops', '?status=withdrawn', null).expect(400)).body).code).toBe(
      'VALIDATION_FAILED',
    );
    expect(errorOf((await get('support', '', null).expect(403)).body).code).toBe(
      'STAFF_ROLE_REQUIRED',
    );
    await request(server()).get(API).expect(401);
    const member = await kit.member('Curious Member', 'homeowner');
    await request(server()).get(API).set(bearer(member.token)).expect(401);
  });
});

describe('GET /admin/verifications/{id} (route 7, ADM-24)', () => {
  it('needs an access reason, audits the read first, masks numbers and phones', async () => {
    const p = await submitted('Case Reader', { business: true });
    const missing = await get('ops', `/${p.caseId}`, null).expect(400);
    expect(errorOf(missing.body).code).toBe('VALIDATION_FAILED');
    const res = await get('ops', `/${p.caseId}`).expect(200);
    expect(res.headers['cache-control']).toBe('no-store');
    const c = AdminVerificationCase.parse(res.body);
    expect(c).toMatchObject({
      status: 'pending',
      kind: 'initial',
      requirements_is_placeholder: true,
      decided: null,
    });
    expect(c.documents.map((d) => d.doc_type)).toEqual(['gov_photo_id', 'gst_certificate']);
    expect(c.documents[1]).toMatchObject({
      has_id_number: true,
      id_number_last4: GSTIN.slice(-4),
      file_state: 'ready',
      status: 'pending',
    });
    expect(c.references.map((r) => [r.name, r.phone_last4, r.outcome])).toEqual([
      [REF_A.name, REF_A.phone.slice(-4), 'pending'],
      [REF_B.name, REF_B.phone.slice(-4), 'pending'],
    ]);
    expect(c.professional.gstin_last4).toBeNull();
    expect(c.preview.projects).toEqual([]);
    expectNoSecrets(JSON.stringify(c));
    const [audit] = await h.db.sql`
      SELECT actor_type, actor_id, reason, after FROM audit_log
      WHERE action = 'verification.read_private' AND entity_id = ${p.caseId}`;
    expect(audit).toMatchObject({
      actor_type: 'staff',
      actor_id: await staffId('ops@tatva.test'),
      reason: REASON,
    });
  });

  it('answers 404 for an unknown or malformed id and 403 for support', async () => {
    await get('ops', '/7d0b8b1e-1c1a-4d2a-9a55-6f0f1f1f1f1f').expect(404);
    await get('ops', '/not-a-uuid').expect(404);
    const p = await submitted('Support Blocked');
    await get('support', `/${p.caseId}`).expect(403);
    const [n] = await h.db.sql`SELECT count(*)::int AS n FROM audit_log
      WHERE action = 'verification.read_private' AND entity_id = ${p.caseId}`;
    expect(n!.n).toBe(0);
  });
});

describe('POST /admin/verifications/{id}/reveal (route 8)', () => {
  it('shows one value with no-store, audits it without the value, and refuses the photo ID', async () => {
    const p = await submitted('Reveal Pro', { business: true });
    const c = await caseView(p.caseId);
    const gst = c.documents.find((d) => d.doc_type === 'gst_certificate')!;
    const photoId = c.documents.find((d) => d.doc_type === 'gov_photo_id')!;
    const res = await reveal('ops', p.caseId, { field: 'id_number', document_id: gst.id }).expect(
      200,
    );
    expect(res.headers['cache-control']).toBe('no-store');
    expect(RevealResult.parse(res.body)).toEqual({
      field: 'id_number',
      target_id: gst.id,
      value: GSTIN,
    });
    const phone = RevealResult.parse(
      (
        await reveal('super_admin', p.caseId, {
          field: 'reference_phone',
          reference_index: 1,
        }).expect(200)
      ).body,
    );
    expect(phone).toEqual({ field: 'reference_phone', target_id: '1', value: REF_B.phone });
    await reveal('ops', p.caseId, { field: 'id_number', document_id: photoId.id }).expect(404);
    await reveal('ops', p.caseId, { field: 'reference_phone', reference_index: 3 }).expect(404);
    await send(
      'ops',
      'post',
      `/${p.caseId}/reveal`,
      { field: 'id_number', document_id: gst.id },
      {},
    ).expect(400);
    await reveal('support', p.caseId, { field: 'id_number', document_id: gst.id }).expect(403);
    const audits = await h.db.sql<{ action: string; reason: string }[]>`
      SELECT action, reason, after::text AS after FROM audit_log
      WHERE entity_id = ${p.caseId} AND action LIKE 'verification.reveal%' ORDER BY created_at`;
    expect(audits.map((a) => a.action)).toEqual([
      'verification.reveal_id_number',
      'verification.reveal_reference_phone',
    ]);
    expectNoSecrets(JSON.stringify(audits));
  });

  it('is limited to 30 per hour per staff member (L-31)', async () => {
    const p = await submitted('Reveal Limit');
    for (let i = 0; i < 30; i += 1) {
      await reveal('ops2', p.caseId, { field: 'reference_phone', reference_index: 0 }).expect(200);
    }
    const res = await reveal('ops2', p.caseId, {
      field: 'reference_phone',
      reference_index: 0,
    }).expect(429);
    expect(res.headers['retry-after']).toBeDefined();
    // Another staff member has their own bucket.
    await reveal('ops', p.caseId, { field: 'reference_phone', reference_index: 0 }).expect(200);
  });
});

describe('PATCH /admin/verifications/{id}/documents/{documentId} (route 9)', () => {
  it('waits for the photo check, needs a reason and a reason code, and audits', async () => {
    const p = await submitted('Doc Decider', { scanning: true });
    const c = await caseView(p.caseId);
    const doc = c.documents[0]!;
    expect(doc.file_state).toBe('scanning');
    const path = `/${p.caseId}/documents/${doc.id}`;
    expect(
      errorOf((await send('ops', 'patch', path, { status: 'accepted' }).expect(422)).body).code,
    ).toBe('FILE_NOT_READY');
    await cleanPhotos(p.caseId);
    await send('ops', 'patch', path, { status: 'accepted' }, {}).expect(400);
    expect(
      errorOf((await send('ops', 'patch', path, { status: 'needs_more' }).expect(422)).body).code,
    ).toBe('REASON_CODE_REQUIRED');
    await send('ops', 'patch', path, { status: 'needs_more', reason_code: 'other' }).expect(400);
    const saved = AdminVerificationDocument.parse(
      (
        await send('ops', 'patch', path, {
          status: 'needs_more',
          reason_code: 'document_unreadable',
          note: 'The photo is blurred.',
        }).expect(200)
      ).body,
    );
    expect(saved).toMatchObject({
      status: 'needs_more',
      reason_code: 'document_unreadable',
      note: 'The photo is blurred.',
      decided: { name: 'Staff Person' },
    });
    const accepted = AdminVerificationDocument.parse(
      (await send('ops', 'patch', path, { status: 'accepted' }).expect(200)).body,
    );
    expect(accepted).toMatchObject({ status: 'accepted', reason_code: null, note: null });
    const [audit] = await h.db.sql`SELECT reason, after FROM audit_log
      WHERE action = 'verification.document_decide' AND entity_id = ${p.caseId}
      ORDER BY created_at DESC LIMIT 1`;
    expect(audit).toMatchObject({
      reason: 'Checked against the register',
      after: { document_id: doc.id, status: 'accepted' },
    });
    // The owner sees nothing until the case is decided (D-P7-37).
    const own = await kit.status(p.token);
    expect(own.current_case!.documents[0]!.status).toBe('pending');
    // A document of another case is 404.
    const other = await submitted('Doc Other');
    await send('ops', 'patch', `/${other.caseId}/documents/${doc.id}`, {
      status: 'accepted',
    }).expect(404);
  });

  it('sends back an unmasked Aadhaar with the fixed note and deletes its photos at once', async () => {
    const p = await submitted('Aadhaar Image');
    const c = await caseView(p.caseId);
    const doc = c.documents[0]!;
    await send('ops', 'patch', `/${p.caseId}/documents/${doc.id}`, {
      status: 'rejected',
      reason_code: 'document_type_not_accepted',
      aadhaar_unmasked: true,
    }).expect(400);
    const saved = AdminVerificationDocument.parse(
      (
        await send('ops', 'patch', `/${p.caseId}/documents/${doc.id}`, {
          status: 'needs_more',
          reason_code: 'document_type_not_accepted',
          aadhaar_unmasked: true,
        }).expect(200)
      ).body,
    );
    expect(saved).toMatchObject({
      note: 'Upload a masked Aadhaar showing only the last 4 digits.',
      file_state: 'deleted',
    });
    const [file] = await h.db.sql`SELECT deleted_at FROM files WHERE id = ${doc.file_id}`;
    expect(file!.deleted_at).not.toBeNull();
    // A deleted or blocked photo can only be sent back.
    expect(
      errorOf(
        (
          await send('ops', 'patch', `/${p.caseId}/documents/${doc.id}`, {
            status: 'accepted',
          }).expect(422)
        ).body,
      ).code,
    ).toBe('FILE_NOT_READY');
  });
});

describe('Reason codes on documents and decisions (MVP-D-073, D-P7-31)', () => {
  it('accepts every 07 reason code on a document; other needs a note', async () => {
    const p = await submitted('Reason Codes');
    const c = await caseView(p.caseId);
    const path = `/${p.caseId}/documents/${c.documents[0]!.id}`;
    for (const code of VerificationReasonCode.options) {
      const body = {
        status: 'needs_more',
        reason_code: code,
        note: code === 'other' ? 'See note' : undefined,
      };
      const saved = AdminVerificationDocument.parse(
        (await send('ops', 'patch', path, body).expect(200)).body,
      );
      expect(saved.reason_code).toBe(code);
    }
  });
});

describe('PATCH references and POST coa-check (routes 10 and 11)', () => {
  it('records call outcomes, marks unreachable for replacement, and masks the reference', async () => {
    const p = await submitted('Ref Caller');
    const ok = AdminVerificationReference.parse(
      (
        await send('ops', 'patch', `/${p.caseId}/references/0`, {
          outcome: 'confirmed',
          outcome_note: 'Confirmed the kitchen work',
        }).expect(200)
      ).body,
    );
    expect(ok).toMatchObject({
      index: 0,
      name: REF_A.name,
      outcome: 'confirmed',
      needs_replacement: false,
      contacted: { name: 'Staff Person' },
    });
    const gone = AdminVerificationReference.parse(
      (
        await send('ops', 'patch', `/${p.caseId}/references/1`, { outcome: 'unreachable' }).expect(
          200,
        )
      ).body,
    );
    expect(gone.needs_replacement).toBe(true);
    expectNoSecrets(JSON.stringify([ok, gone]));
    await send('ops', 'patch', `/${p.caseId}/references/2`, { outcome: 'confirmed' }).expect(404);
    await send('ops', 'patch', `/${p.caseId}/references/9`, { outcome: 'confirmed' }).expect(404);
    await send('ops', 'patch', `/${p.caseId}/references/x`, { outcome: 'confirmed' }).expect(404);
    await send('ops', 'patch', `/${p.caseId}/references/0`, { outcome: 'pending' }).expect(400);
    const [audit] = await h.db.sql`SELECT after FROM audit_log
      WHERE action = 'verification.reference_update' AND entity_id = ${p.caseId}
      ORDER BY created_at DESC LIMIT 1`;
    expect(audit!.after).toEqual({ reference_index: 1, outcome: 'unreachable' });
  });

  it('records the COA check for an architect only, never in the future', async () => {
    const plain = await submitted('Coa Plain');
    const today = new Date().toISOString().slice(0, 10);
    expect(
      errorOf(
        (
          await send('ops', 'post', `/${plain.caseId}/coa-check`, {
            result: 'match',
            checked_on: today,
          }).expect(422)
        ).body,
      ).code,
    ).toBe('ACTION_NOT_APPLICABLE');
    const arch = await submitted('Coa Architect', { primary: 'architects' });
    await send('ops', 'post', `/${arch.caseId}/coa-check`, {
      result: 'match',
      checked_on: '2999-01-01',
    }).expect(400);
    // Verify needs a COA match first.
    await allGood(arch.caseId);
    expect(
      errorOf((await decide('ops', arch.caseId, { outcome: 'verified' }).expect(422)).body).code,
    ).toBe('COA_CHECK_REQUIRED');
    const coa = AdminVerificationCoa.parse(
      (
        await send('ops', 'post', `/${arch.caseId}/coa-check`, {
          result: 'match',
          checked_on: today,
        }).expect(200)
      ).body,
    );
    expect(coa).toEqual({
      required: true,
      result: 'match',
      checked_on: today,
      checked_by_name: 'Staff Person',
    });
    await decide('ops', arch.caseId, { outcome: 'verified' }).expect(200);
    const [pro] = await h.db.sql`SELECT coa_checked_at, coa_checked_by_staff_id FROM professionals
      WHERE id = ${arch.proId}`;
    expect(pro!.coa_checked_at).not.toBeNull();
    expect(pro!.coa_checked_by_staff_id).toBe(await staffId('ops@tatva.test'));
  });
});

describe('POST /admin/verifications/{id}/decision (route 12)', () => {
  it('verifies: the profile and its published project become public, contacts are erased', async () => {
    const p = await submitted('Verify Me', { business: true });
    const live = await kit.published(p.token, 1, 'Published kitchen');
    expect((await kit.self(p.token)).public).toBe(false);
    expect(
      errorOf((await decide('ops', p.caseId, { outcome: 'verified' }).expect(422)).body),
    ).toMatchObject({
      code: 'DECISION_INCOMPLETE',
      details: { rules: ['documents_not_accepted', 'references_not_confirmed'] },
    });
    await allGood(p.caseId);
    await decide('ops', p.caseId, { outcome: 'verified' }, '').expect(400);
    const res = VerificationDecisionResult.parse(
      (await decide('ops', p.caseId, { outcome: 'verified' }).expect(200)).body,
    );
    expect(res.case).toMatchObject({ status: 'verified', decided: { name: 'Staff Person' } });
    expect(res.case.references.every((r) => r.erased_at !== null && r.name === null)).toBe(true);
    // The read-only case shows the recorded reason and each photo's upload time (0.18.0).
    expect(res.case.decision_reason).toBe('Every document checked and fine');
    expect(res.case.documents.every((d) => d.uploaded_at !== null)).toBe(true);

    const self = await kit.self(p.token);
    expect(self).toMatchObject({
      verification_status: 'verified',
      public: true,
      public_reason: null,
    });
    expect(self.verified_at).not.toBeNull();
    expect(self.verification.checked_doc_types).toEqual(['gov_photo_id', 'gst_certificate']);
    expect(self.profile_missing_items).not.toContain('verification_documents');
    expect(self.own_projects.find((x) => x.id === live.id)!.public).toBe(true);
    // The SQL twin agrees (D-P7-18).
    const [vis] = await h.db.sql.unsafe<{ public: boolean }[]>(
      `SELECT ${projectPublicSql('pp', 'pr', 'u')} AS public
         FROM portfolio_projects pp JOIN professionals pr ON pr.id = pp.professional_id
         JOIN users u ON u.id = pr.user_id WHERE pp.id = $1`,
      [live.id],
    );
    expect(vis!.public).toBe(true);

    const [row] = await h.db.sql<{ references_data: Record<string, unknown>[] }[]>`
      SELECT references_data FROM verification_cases WHERE id = ${p.caseId}`;
    for (const item of row!.references_data) {
      expect(item).toMatchObject({ name_enc: null, phone_enc: null, phone_last4: null });
      expect(item.erased_at).not.toBeNull();
      expect(item.outcome).toBe('confirmed');
    }
    // A reveal of an erased phone is refused; the number stays revealable.
    await reveal('ops', p.caseId, { field: 'reference_phone', reference_index: 0 }).expect(409);

    const userId = await userIdOf(p.proId);
    const [ntf] = await notices(userId);
    expect(ntf).toMatchObject({
      event_code: 'NTF-10',
      title: 'Your profile is verified and now visible to homeowners.',
      deep_link: '/pro/verification',
    });
    const events = await h.db.sql<
      {
        name: string;
        actor_type: string;
        staff_id: string | null;
        user_id: string | null;
        forward_state: string;
        props: Record<string, unknown>;
      }[]
    >`SELECT name, actor_type, staff_id, user_id, forward_state, props
      FROM analytics_events WHERE name IN ('verification_decided', 'professional_verified')
        AND entity_id IN (${p.caseId}, ${p.proId}) ORDER BY id`;
    expect(events.map((e) => [e.name, e.actor_type, e.forward_state])).toEqual([
      ['verification_decided', 'staff', 'never'],
      ['professional_verified', 'system', 'pending'],
    ]);
    expect(events[0]!.user_id).toBeNull();
    expect(events[1]!.user_id).toBe(userId);
    expect(events[1]!.props).toMatchObject({ is_first_verification: true });
    const [audit] = await h.db.sql`SELECT reason, before, after FROM audit_log
      WHERE action = 'verification.decide' AND entity_id = ${p.caseId}`;
    expect(audit).toMatchObject({
      reason: 'Every document checked and fine',
      after: { status: 'verified', references_erased: true },
    });
    expectNoSecrets(JSON.stringify(audit));
    const status = await kit.status(p.token);
    expect(status.history.map((e) => e.kind)).toEqual(['submitted', 'verified']);

    // A colleague deciding after this answers who decided first.
    const late = await decide(
      'ops2',
      p.caseId,
      { outcome: 'rejected', reason_code: 'other', note: 'Too late' },
      'A second opinion on this case',
    ).expect(409);
    const err = errorOf(late.body);
    expect(err.code).toBe('INVALID_STATE');
    expect(DecidedFirstDetails.parse(err.details)).toMatchObject({
      reason: 'already_decided',
      status: 'verified',
      decided_by: 'Staff Person',
    });
    await send('ops', 'patch', `/${p.caseId}/references/0`, { outcome: 'confirmed' }).expect(409);
  });

  it('asks for more: contacts kept, NTF-11 counts the items, the owner resubmits, then verify', async () => {
    const p = await submitted('More Please');
    const c = await caseView(p.caseId);
    const doc = c.documents[0]!;
    expect(
      errorOf((await decide('ops', p.caseId, { outcome: 'needs_more' }).expect(422)).body).code,
    ).toBe('REASON_CODE_REQUIRED');
    expect(
      errorOf(
        (
          await decide('ops', p.caseId, {
            outcome: 'needs_more',
            reason_code: 'document_unreadable',
          }).expect(422)
        ).body,
      ).details,
    ).toEqual({ rules: ['nothing_sent_back'] });
    await send('ops', 'patch', `/${p.caseId}/documents/${doc.id}`, {
      status: 'needs_more',
      reason_code: 'document_unreadable',
    }).expect(200);
    await send('ops', 'patch', `/${p.caseId}/references/0`, { outcome: 'confirmed' }).expect(200);
    await send('ops', 'patch', `/${p.caseId}/references/1`, { outcome: 'unreachable' }).expect(200);
    const res = VerificationDecisionResult.parse(
      (
        await decide('ops', p.caseId, {
          outcome: 'needs_more',
          reason_code: 'document_unreadable',
          note: 'Please send a sharper photo.',
        }).expect(200)
      ).body,
    );
    expect(res.case.status).toBe('needs_more');
    expect(res.case.references[0]!.name).toBe(REF_A.name);
    const [ntf] = await notices(await userIdOf(p.proId));
    expect(ntf!.event_code).toBe('NTF-11');
    expect(ntf!.title).toBe('2 documents need attention before we can verify you.');

    const own = await kit.status(p.token);
    expect(own.verification_status).toBe('needs_more');
    expect(own.current_case!.documents[0]).toMatchObject({
      status: 'needs_more',
      reason_code: 'document_unreadable',
    });
    await kit
      .resubmit(p.token, {
        documents: [{ replaces_document_id: doc.id, file_id: await kit.photo(p.token) }],
        references: [{ replaces_index: 1, ...REF_C }],
      })
      .expect(200);
    // ADM-03 reads a resubmitted initial case as "Re-review"; the Kind filter agrees (D-P7-115).
    const ids = async (kind: string) =>
      AdminVerificationList.parse(
        (await get('ops', `?kind=${kind}`, null).expect(200)).body,
      ).items.map((i) => i.id);
    expect(await ids('re_review')).toContain(p.caseId);
    expect(await ids('initial')).not.toContain(p.caseId);
    await cleanPhotos(p.caseId);
    await allGood(p.caseId);
    await decide('ops', p.caseId, { outcome: 'verified' }).expect(200);
    const after = await kit.status(p.token);
    expect(after.history.map((e) => e.kind)).toEqual([
      'submitted',
      'needs_more',
      'resubmitted',
      'verified',
    ]);
  });

  it('rejects with a C2 reason and a note: NTF-12 with the reason text, verification back on the list', async () => {
    const p = await submitted('Reject Me');
    await decide('ops', p.caseId, { outcome: 'rejected', reason_code: 'duplicate_account' }).expect(
      400,
    );
    const short = await decide(
      'ops',
      p.caseId,
      { outcome: 'rejected', reason_code: 'duplicate_account', note: 'Has another account.' },
      'Too short',
    ).expect(400);
    expect(errorOf(short.body).code).toBe('REASON_REQUIRED');
    await decide(
      'ops',
      p.caseId,
      { outcome: 'rejected', reason_code: 'duplicate_account', note: 'Has another account.' },
      'Same person as an existing verified account',
    ).expect(200);
    const self = await kit.self(p.token);
    expect(self.verification_status).toBe('rejected');
    expect(self.public).toBe(false);
    expect(self.profile_missing_items).toContain('verification_documents');
    const [ntf] = await notices(await userIdOf(p.proId));
    expect(ntf!.title).toBe(
      'We could not verify your profile. Reason: You already have a professional account on Tatva. Sign in with that account or contact support.',
    );
    const [row] = await h.db.sql<{ references_data: { erased_at: string | null }[] }[]>`
      SELECT references_data FROM verification_cases WHERE id = ${p.caseId}`;
    expect(row!.references_data.every((r) => r.erased_at !== null)).toBe(true);
    // The owner may submit again (SRS §14.4).
    await kit.submit(p.token, await kit.body(p.token)).expect(201);
  });

  it('returns the next oldest pending case', async () => {
    const first = await submitted('Next First');
    const second = await submitted('Next Second');
    await h.db.sql`UPDATE verification_cases SET submitted_at = now() - interval '23 hours'
      WHERE id = ${second.caseId}`;
    await allGood(first.caseId);
    const res = VerificationDecisionResult.parse(
      (await decide('ops', first.caseId, { outcome: 'verified' }).expect(200)).body,
    );
    expect(res.next_case_id).not.toBe(first.caseId);
    expect(res.next_case_id).not.toBeNull();
  });
});

describe('Re-review of a verified professional (D-P7-17, VERIFY-021)', () => {
  async function verifiedPro(name: string) {
    const p = await submitted(name, { business: true });
    await allGood(p.caseId);
    await decide('ops', p.caseId, { outcome: 'verified' }).expect(200);
    return p;
  }
  const patchMe = (token: string, body: object) =>
    request(server()).patch('/api/v1/professionals/me').set(bearer(token)).send(body);

  it('holds a business name change until ops verify it, then applies it (NTF-49)', async () => {
    const p = await verifiedPro('Rename Me');
    const res = ProfessionalUpdateResult.parse(
      (await patchMe(p.token, { business_name: 'Renamed Studio', bio: 'New bio' }).expect(200))
        .body,
    );
    expect(res.review_required).toBe(true);
    expect(res.professional).toMatchObject({
      business_name: 'Rename Me Studio',
      bio: 'New bio',
      verification_status: 'verified',
      public: true,
    });
    expect(res.professional.pending_changes).toEqual({
      business_name: { from: 'Rename Me Studio', to: 'Renamed Studio' },
    });
    const list = AdminVerificationList.parse(
      (await get('ops', '?kind=re_review', null).expect(200)).body,
    );
    const row = list.items.find((i) => i.professional.id === p.proId)!;
    expect(row).toMatchObject({ kind: 're_review', status: 'pending', documents_count: 0 });
    const c = await caseView(row.id);
    expect(c.proposed_change).toEqual({
      field: 'business_name',
      from: 'Rename Me Studio',
      to: 'Renamed Studio',
    });
    // A second edit of the same field replaces the proposal; the public value stays the "from".
    await patchMe(p.token, { business_name: 'Renamed Studio Two' }).expect(200);
    expect((await caseView(row.id)).proposed_change).toEqual({
      field: 'business_name',
      from: 'Rename Me Studio',
      to: 'Renamed Studio Two',
    });
    const own = await kit.status(p.token);
    expect(own.proposed_change).toMatchObject({ field: 'business_name' });
    await decide('ops', row.id, { outcome: 'verified' }).expect(200);
    const self = await kit.self(p.token);
    expect(self).toMatchObject({
      business_name: 'Renamed Studio Two',
      verification_status: 'verified',
      pending_changes: {},
    });
    const all = await notices(await userIdOf(p.proId));
    expect(all.at(-1)).toMatchObject({
      event_code: 'NTF-49',
      title: 'We approved your change to your business name. It is now on your public profile.',
    });
    const [audit] = await h.db.sql`SELECT count(*)::int AS n FROM audit_log
      WHERE action = 'verification.decide_rereview' AND entity_id = ${row.id}`;
    expect(audit!.n).toBe(1);
  });

  it('keeps the old value when a change is not approved (NTF-50) and defers a new primary category', async () => {
    const p = await verifiedPro('Keep Me');
    await patchMe(p.token, { gstin: '07ABCDE1234F1Z6' }).expect(200);
    const [c] = await h.db.sql<{ id: string }[]>`SELECT id FROM verification_cases
      WHERE professional_id = ${p.proId} AND kind = 're_review'`;
    await decide(
      'ops',
      c!.id,
      { outcome: 'rejected', reason_code: 'document_mismatch', note: 'Does not match.' },
      'The GSTIN belongs to another business',
    ).expect(200);
    expect((await kit.self(p.token)).gstin).toBeNull();
    const all = await notices(await userIdOf(p.proId));
    expect(all.at(-1)!.event_code).toBe('NTF-50');
    expect(all.at(-1)!.title).toContain('Your profile still shows the earlier value.');

    const painters = await kit.categoryId('painters');
    const res = ProfessionalUpdateResult.parse(
      (
        await request(server())
          .post('/api/v1/professionals/me/categories')
          .set(bearer(p.token))
          .send({ primary_category_id: painters, additional_category_ids: [] })
          .expect(200)
      ).body,
    );
    expect(res.review_required).toBe(true);
    expect(res.professional.primary_category.slug).toBe('carpenters');
    const [next] = await h.db.sql<{ id: string }[]>`SELECT id FROM verification_cases
      WHERE professional_id = ${p.proId} AND kind = 're_review' AND status = 'pending'`;
    await decide('ops', next!.id, { outcome: 'verified' }).expect(200);
    expect((await kit.self(p.token)).primary_category.slug).toBe('painters');
  });
});

describe('Re-review sent back (D-P7-72)', () => {
  it('asks for more with NTF-11; the next edit reopens the case with a new clock and J-08', async () => {
    const p = await submitted('Send Back Change', { business: true });
    await allGood(p.caseId);
    await decide('ops', p.caseId, { outcome: 'verified' }).expect(200);
    await request(server())
      .patch('/api/v1/professionals/me')
      .set(bearer(p.token))
      .send({ coa_registration_no: 'CA/2020/11111' })
      .expect(200);
    const [c] = await h.db.sql<{ id: string }[]>`SELECT id FROM verification_cases
      WHERE professional_id = ${p.proId} AND kind = 're_review'`;
    const queue = h.app.get<Queue>(MAINTENANCE_JOBS);
    const [first] = await h.db.sql<{ due: Date }[]>`SELECT sla_due_at AS due FROM verification_cases
      WHERE id = ${c!.id}`;
    expect(await queue.getJob(verificationSlaJobId(c!.id, new Date(first!.due)))).toBeDefined();
    await decide('ops', c!.id, {
      outcome: 'needs_more',
      reason_code: 'registration_not_found',
      note: 'Check the number on your certificate.',
    }).expect(200);
    expect((await notices(await userIdOf(p.proId))).at(-1)!.event_code).toBe('NTF-11');
    expect((await kit.self(p.token)).verification_status).toBe('verified');
    await h.db.sql`UPDATE verification_cases SET sla_alerted_at = now() WHERE id = ${c!.id}`;
    await request(server())
      .patch('/api/v1/professionals/me')
      .set(bearer(p.token))
      .send({ coa_registration_no: 'CA/2020/11112' })
      .expect(200);
    const [again] = await h.db.sql<
      { status: string; sla_alerted_at: Date | null; proposed_changes: object }[]
    >`
      SELECT status, sla_alerted_at, proposed_changes FROM verification_cases WHERE id = ${c!.id}`;
    expect(again).toMatchObject({
      status: 'pending',
      sla_alerted_at: null,
      proposed_changes: { coa_registration_no: { from: null, to: 'CA/2020/11112' } },
    });
  });
});

describe('CLI verification:revoke and verification:reinstate (D-P7-13, MVP-D-119)', () => {
  it('hides a verified professional, notifies, and needs a different staff member to reinstate', async () => {
    const p = await submitted('Revoke Me');
    const live = await kit.published(p.token, 1, 'Revoked kitchen');
    await allGood(p.caseId);
    await decide('ops', p.caseId, { outcome: 'verified' }).expect(200);
    expect((await kit.self(p.token)).public).toBe(true);

    expect(
      await revokeVerification(h.db, {
        professional: p.proId,
        by: 'support@tatva.test',
        reasonCode: 'fraud_suspected',
        reason: 'Reported for fake reviews',
      }),
    ).toMatchObject({ ok: false, code: 'STAFF_ROLE_REQUIRED' });
    const revoked = await revokeVerification(h.db, {
      professional: p.proId,
      by: 'ops@tatva.test',
      reasonCode: 'fraud_suspected',
      reason: 'Reported for fake reviews',
    });
    expect(revoked).toMatchObject({ ok: true });
    expect(revoked.message).toContain('1 published project');
    const self = await kit.self(p.token);
    expect(self).toMatchObject({
      verification_status: 'suspended',
      public: false,
      public_reason: 'verification_suspended',
    });
    expect(self.own_projects.find((x) => x.id === live.id)!.public).toBe(false);
    const own = await kit.status(p.token);
    expect(own.revocation).toMatchObject({ reason_code: 'fraud_suspected' });
    const userId = await userIdOf(p.proId);
    expect((await notices(userId)).at(-1)).toMatchObject({
      event_code: 'NTF-13',
      title:
        'Your verification was paused. Reason: suspected fraud. Your existing conversations stay open.',
    });
    expect(
      await revokeVerification(h.db, {
        professional: p.proId,
        by: 'ops@tatva.test',
        reasonCode: 'fraud_suspected',
        reason: 'Reported for fake reviews',
      }),
    ).toMatchObject({ ok: false, code: 'INVALID_STATE' });

    expect(
      await reinstateVerification(h.db, {
        professional: p.proId,
        by: 'ops@tatva.test',
        reason: 'Reviews checked and genuine',
      }),
    ).toMatchObject({ ok: false, code: 'SELF_ACTION_NOT_ALLOWED' });
    expect(
      await reinstateVerification(h.db, {
        professional: p.proId,
        by: 'founder@tatva.test',
        reason: 'Reviews checked and genuine',
      }),
    ).toMatchObject({ ok: true });
    const back = await kit.self(p.token);
    expect(back).toMatchObject({ verification_status: 'verified', public: true });
    expect((await notices(userId)).at(-1)!.event_code).toBe('NTF-51');
    const audits = await h.db.sql<{ action: string; actor_type: string; reason: string }[]>`
      SELECT action, actor_type, reason FROM audit_log
      WHERE entity_id = ${p.proId} AND action LIKE 'verification.%' ORDER BY created_at`;
    expect(audits).toEqual([
      { action: 'verification.revoke', actor_type: 'staff', reason: 'Reported for fake reviews' },
      {
        action: 'verification.reinstate',
        actor_type: 'staff',
        reason: 'Reviews checked and genuine',
      },
    ]);
    expect((await kit.status(p.token)).history.map((e) => e.kind)).toEqual([
      'submitted',
      'verified',
      'suspended',
      'reinstated',
    ]);
  });

  it('refuses a professional who is not verified, an unknown one and a short reason', async () => {
    const p = await submitted('Not Yet');
    expect(
      await revokeVerification(h.db, {
        professional: p.proId,
        by: 'ops@tatva.test',
        reasonCode: 'fake',
        reason: 'Not a real business',
      }),
    ).toMatchObject({ ok: false, code: 'INVALID_STATE' });
    expect(
      await revokeVerification(h.db, {
        professional: 'no-such-slug',
        by: 'ops@tatva.test',
        reasonCode: 'fake',
        reason: 'Not a real business',
      }),
    ).toMatchObject({ ok: false, code: 'NOT_FOUND' });
    await expect(
      revokeVerification(h.db, {
        professional: p.proId,
        by: 'ops@tatva.test',
        reasonCode: 'fake',
        reason: 'short',
      }),
    ).rejects.toThrow();
  });
});

describe('GET /admin/files/{id} for the ADM-24 preview (D-P7-29)', () => {
  it('lets ops open the portfolio images of a professional with a case, not of anyone else', async () => {
    const withCase = await submitted('Preview Pro');
    const shown = await kit.published(withCase.token, 1, 'Preview kitchen');
    const without = await kit.professional('No Case Pro', { photos: 0 });
    const hidden = await kit.published(without.token, 1, 'Hidden kitchen');
    const read = (who: Who, id: string) =>
      request(server())
        .get(`/api/v1/admin/files/${id}`)
        .set('Cookie', cookies[who]!)
        .set('X-Access-Reason', enc('Profile preview'));
    const c = await caseView(withCase.caseId);
    const fileId = c.preview.projects.find((x) => x.id === shown.id)!.image_file_ids[0]!;
    await read('ops', fileId).expect(200);
    await read('support', fileId).expect(404);
    const [other] = await h.db.sql<{ file_id: string }[]>`
      SELECT file_id FROM portfolio_images WHERE project_id = ${hidden.id}`;
    await read('ops', other!.file_id).expect(404);
    await read('super_admin', other!.file_id).expect(200);
  });
});

describe('Role rows for every staff route (SEC-03, D-P7-39)', () => {
  it('ops and super admin pass; support is 403; signed out and member sessions are 401', async () => {
    const p = await submitted('Role Rows', { business: true });
    const c = await caseView(p.caseId);
    const doc = c.documents[0]!;
    const routes: { method: 'get' | 'post' | 'patch'; path: string; body?: object }[] = [
      { method: 'get', path: '' },
      { method: 'get', path: `/${p.caseId}` },
      {
        method: 'post',
        path: `/${p.caseId}/reveal`,
        body: { field: 'reference_phone', reference_index: 0 },
      },
      { method: 'patch', path: `/${p.caseId}/documents/${doc.id}`, body: { status: 'accepted' } },
      { method: 'patch', path: `/${p.caseId}/references/0`, body: { outcome: 'confirmed' } },
      {
        method: 'post',
        path: `/${p.caseId}/coa-check`,
        body: { result: 'match', checked_on: '2026-10-01' },
      },
      { method: 'post', path: `/${p.caseId}/decision`, body: { outcome: 'verified' } },
    ];
    const member = await kit.member('Member Rows', 'professional');
    for (const r of routes) {
      const build = (cookie?: string) => {
        const req = request(server())[r.method](`${API}${r.path}`).set('Origin', ADMIN_ORIGIN);
        if (cookie) req.set('Cookie', cookie);
        req
          .set('X-Access-Reason', enc(REASON))
          .set('X-Action-Reason', enc('Role row check reason'));
        return r.body ? req.send(r.body) : req;
      };
      const support = await build(cookies.support);
      expect({ route: r.path, status: support.status }).toEqual({ route: r.path, status: 403 });
      expect(errorOf(support.body).code).toBe('STAFF_ROLE_REQUIRED');
      const anon = await build();
      expect({ route: r.path, status: anon.status }).toEqual({ route: r.path, status: 401 });
      const asMember = await build().set(bearer(member.token));
      expect({ route: r.path, status: asMember.status }).toEqual({ route: r.path, status: 401 });
    }
    // Ops and super admin reach every route (answers past the guard, not 401 or 403).
    for (const who of ['ops', 'super_admin'] as const) {
      for (const r of routes) {
        const agent = request(server());
        const req = agent[r.method](`${API}${r.path}`)
          .set('Origin', ADMIN_ORIGIN)
          .set('Cookie', cookies[who]!)
          .set('X-Access-Reason', enc(REASON))
          .set('X-Action-Reason', enc('Role row check reason'));
        const res = await (r.body ? req.send(r.body) : req);
        // Two statuses on purpose (W0.07, AC-07): this sweep checks only that the role is let in
        // across many routes with different success answers, so it names the two refusals.
        expect({ who, route: r.path, ok: ![401, 403].includes(res.status) }).toEqual({
          who,
          route: r.path,
          ok: true,
        });
      }
    }
    // A write from another origin is refused (admin CSRF, 08 §4.1.5).
    await request(server())
      .post(`${API}/${p.caseId}/decision`)
      .set('Cookie', cookies.ops!)
      .set('Origin', 'https://evil.example')
      .set('X-Action-Reason', enc('Role row check reason'))
      .send({ outcome: 'verified' })
      .expect(403);
  });
});
