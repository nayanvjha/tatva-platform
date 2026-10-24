import { randomUUID } from 'node:crypto';
import { ProfessionalSelf, VerificationStatusView } from '@tatva/contracts';
import request from 'supertest';
import { inviteStaff } from '../src/cli/staff';
import type { Harness } from './harness';
import { bearer, statusWithBody } from './member';
import { portfolioKit } from './portfolio';

export const SUBMIT = '/api/v1/professionals/me/verification';
export const RESUBMIT = '/api/v1/professionals/me/verification/documents';
export const DASHBOARD = '/api/v1/professionals/me/dashboard';
export const REQUIREMENTS = '/api/v1/verification/requirements';

/** Reference phones far from the member prefixes, so a reference is never the applicant. */
export const REF_A = { name: 'Asha Mehra', phone: '+917000000101', relation: 'Client in 2025' };
export const REF_B = { name: 'Vikram Rao', phone: '+917000000102', relation: 'Site contractor' };
export const REF_C = { name: 'Neha Jain', phone: '+917000000103', relation: 'Client in 2024' };
/** A well-formed GSTIN that is test data only. */
export const GSTIN = '07ABCDE1234F1Z5';

/**
 * Professionals who can submit verification, through the real routes: a profile, a first
 * project with three attached photos (a draft counts, D-P7-05), and verification photos uploaded
 * with real presigned posts (left unscanned: submit accepts a file J-12 has not finished).
 */
export function verificationKit(h: Harness, phonePrefix: string) {
  const server = () => h.app.getHttpServer();
  const kit = portfolioKit(h, phonePrefix);

  /** A professional with a draft first project of `photos` attached photos. */
  async function professional(name: string, opts: { photos?: number; primary?: string } = {}) {
    const pro =
      opts.primary === 'architects'
        ? await architect(name)
        : await kit.professional(name, opts.primary);
    const photos = opts.photos ?? 3;
    if (photos > 0) {
      const project = await kit.project(pro.token, { title: 'First project' });
      for (let i = 0; i < photos; i += 1) await kit.photo(pro.token, project.id, 'pending');
    }
    return pro;
  }

  /** Architects need a COA number on the profile from the start (SC-07). */
  async function architect(name: string) {
    const m = await kit.member(name);
    const self = ProfessionalSelf.parse(
      (
        await request(server())
          .post('/api/v1/professionals/me')
          .set(bearer(m.token))
          .send({
            primary_category_id: await kit.categoryId('architects'),
            coa_registration_no: 'CA/2019/12345',
          })
          .expect(statusWithBody(201))
      ).body,
    );
    return { ...m, proId: self.id };
  }

  /** An uploaded verification photo (upload completed, J-12 not yet run). */
  const photo = (token: string) => kit.files.uploaded(token, 'verification');

  /** The minimal FD-1 body: a photo ID and two references. */
  async function body(token: string, extra: { business?: boolean; gstin?: string } = {}) {
    const documents: object[] = [
      { slot: 'photo_id', doc_type: 'gov_photo_id', file_id: await photo(token) },
    ];
    if (extra.business) {
      documents.push({
        slot: 'business_proof',
        doc_type: 'gst_certificate',
        file_id: await photo(token),
        id_number: extra.gstin ?? GSTIN,
      });
    }
    return { documents, references: [REF_A, REF_B] };
  }

  const post = (path: string, token: string, payload: object, key: string = randomUUID()) =>
    request(server()).post(path).set(bearer(token)).set('Idempotency-Key', key).send(payload);

  const submit = (token: string, payload: object, key?: string) =>
    post(SUBMIT, token, payload, key);
  const resubmit = (token: string, payload: object, key?: string) =>
    post(RESUBMIT, token, payload, key);

  async function status(token: string) {
    return VerificationStatusView.parse(
      (await request(server()).get(SUBMIT).set(bearer(token)).expect(200)).body,
    );
  }

  let staffSeq = 0;
  /** A staff row to sign decisions written straight to the database (the admin API is 2.3). */
  async function staffId(): Promise<string> {
    const email = `ops${staffSeq++}-${phonePrefix}@tatva.test`;
    await inviteStaff(h.db.db, { email, name: 'Ops Person', role: 'ops' });
    const [row] = await h.db.sql<{ id: string }[]>`SELECT id FROM staff WHERE email = ${email}`;
    return row!.id;
  }

  /**
   * Sends a case back the way the 2.3 decision route will: every document decided, the named
   * documents marked "Needs a new copy" and the named references unreachable.
   */
  async function sendBack(
    caseId: string,
    opts: { documents?: string[]; references?: number[] } = {},
  ): Promise<void> {
    const staff = await staffId();
    await h.db.sql`UPDATE verification_documents SET status = 'accepted', decided_at = now(),
      decided_by_staff_id = ${staff} WHERE case_id = ${caseId}`;
    for (const docId of opts.documents ?? []) {
      await h.db.sql`UPDATE verification_documents SET status = 'needs_more',
        reason_code = 'document_unreadable', note = 'The photo is blurred.' WHERE id = ${docId}`;
    }
    for (const index of opts.references ?? []) {
      await h.db.sql`UPDATE verification_cases SET references_data = jsonb_set(
          jsonb_set(references_data, ${`{${index},outcome}`}::text[], '"unreachable"'),
          ${`{${index},needs_replacement}`}::text[], 'true')
        WHERE id = ${caseId}`;
    }
    await h.db.sql`UPDATE verification_cases SET status = 'needs_more', decided_at = now(),
      decided_by_staff_id = ${staff}, decision_reason_code = 'document_unreadable',
      decision_note = 'Please send a sharper photo.' WHERE id = ${caseId}`;
    await h.db.sql`UPDATE professionals SET verification_status = 'needs_more'
      WHERE id = (SELECT professional_id FROM verification_cases WHERE id = ${caseId})`;
    await h.db
      .sql`INSERT INTO verification_events (professional_id, case_id, kind, staff_id, reason_code)
      SELECT professional_id, id, 'needs_more', ${staff}, 'document_unreadable'
        FROM verification_cases WHERE id = ${caseId}`;
  }

  /** A final decision written straight to the database (2.3 builds the route). */
  async function decide(caseId: string, outcome: 'verified' | 'rejected'): Promise<void> {
    const staff = await staffId();
    const accepted = outcome === 'verified' ? 'accepted' : 'rejected';
    await h.db.sql`UPDATE verification_documents SET status = ${accepted}::verification_doc_status,
      reason_code = CASE WHEN ${accepted} = 'rejected' THEN 'document_mismatch'::verification_reason_code END,
      decided_at = now(), decided_by_staff_id = ${staff} WHERE case_id = ${caseId}`;
    await h.db.sql`UPDATE verification_cases SET status = ${outcome}::verification_case_status,
      decided_at = now(), decided_by_staff_id = ${staff},
      decision_reason_code = CASE WHEN ${outcome} = 'rejected' THEN 'document_mismatch'::verification_reason_code END,
      decision_note = CASE WHEN ${outcome} = 'rejected' THEN 'The name does not match.' END
      WHERE id = ${caseId}`;
    await h.db.sql`UPDATE professionals SET verification_status = ${outcome}::verification_status,
      verified_at = CASE WHEN ${outcome} = 'verified' THEN now() ELSE verified_at END
      WHERE id = (SELECT professional_id FROM verification_cases WHERE id = ${caseId})`;
    await h.db.sql`INSERT INTO verification_events (professional_id, case_id, kind, staff_id)
      SELECT professional_id, id, ${outcome}::verification_event_kind, ${staff}
        FROM verification_cases WHERE id = ${caseId}`;
  }

  return { ...kit, professional, photo, body, submit, resubmit, status, staffId, sendBack, decide };
}
