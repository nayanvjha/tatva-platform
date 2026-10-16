import { randomBytes } from 'node:crypto';
import { createTempDatabase } from '@tatva/db/testing';
import { Storage } from '@tatva/storage';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runDeletion } from '../src/jobs/deletion';
import { runSlaCheck, runSlaSweep } from '../src/jobs/verification-sla';
import { runFilePurge } from '../src/media/purge-files';

/**
 * P7 worker steps (P7-PLAN §6, T22 and T23): J-08 SLA delayed job and 15-minute sweeper (one
 * NTF-08 per case and clock, E2E-15), the J-10 verification erasure step (D-P7-16) and the J-15
 * purge of verification photos no document uses (D-P7-07).
 */
type TempDb = Awaited<ReturnType<typeof createTempDatabase>>;
let temp: TempDb;
let seq = 0;
const endpoint = process.env.TEST_S3_ENDPOINT ?? 'http://127.0.0.1:9002';
const storage = new Storage({
  APP_ENV: 'test',
  S3_PROVIDER: 'railway' as const,
  S3_REGION: 'ap-south-1',
  S3_ENDPOINT: endpoint,
  S3_FORCE_PATH_STYLE: true,
  S3_PRIVATE_BUCKET: 'tatva-test-private',
  S3_MEDIA_BUCKET: 'tatva-test-media',
  S3_ACCESS_KEY_ID: 'tatva-local',
  S3_SECRET_ACCESS_KEY: 'test-only-s3-secret',
});
const staff: Record<string, string> = {};

beforeAll(async () => {
  temp = await createTempDatabase();
  await storage.ensureBuckets();
  for (const [email, role, status] of [
    ['ops@tatva.test', 'ops', 'active'],
    ['boss@tatva.test', 'super_admin', 'active'],
    ['help@tatva.test', 'support', 'active'],
    ['new@tatva.test', 'ops', 'invited'],
  ] as const) {
    const active = status === 'active';
    const [row] = await temp.sql<{ id: string }[]>`
      INSERT INTO staff (email, name, role, status, password_hash, totp_secret_encrypted,
                         totp_key_version, totp_enrolled_at)
      VALUES (${email}, 'Staff', ${role}::staff_role, ${status}::staff_status,
              ${active ? '$argon2id$fixture' : null}, ${active ? randomBytes(16) : null},
              ${active ? 1 : null}, CASE WHEN ${active} THEN now() END)
      RETURNING id`;
    staff[email] = row!.id;
  }
});
afterAll(async () => {
  await temp?.drop();
});

/** A professional with a case; references sealed as the API writes them (opaque here). */
async function professionalWithCase(
  opts: { status?: string; dueIn?: string; kind?: string; userStatus?: string } = {},
) {
  const sql = temp.sql;
  seq += 1;
  const phone = `+9198000${String(seq).padStart(5, '0')}`;
  const [user] = await sql<{ id: string }[]>`
    INSERT INTO users (phone, name, status, active_role)
    VALUES (${phone}, 'Ravi Kumar', ${opts.userStatus ?? 'active'}::user_status, 'professional')
    RETURNING id`;
  const [category] = await sql<{ id: string }[]>`SELECT id FROM categories WHERE slug = 'painters'`;
  const [pro] = await sql<{ id: string }[]>`
    INSERT INTO professionals (user_id, slug, display_name, primary_category_id, verification_status,
                               verified_at)
    VALUES (${user!.id}, ${'ravi-' + seq}, 'Ravi Kumar', ${category!.id},
            ${opts.kind === 're_review' ? 'verified' : 'pending'}::verification_status,
            CASE WHEN ${opts.kind === 're_review'} THEN now() END)
    RETURNING id`;
  const refs = [0, 1].map((i) => ({
    name_enc: randomBytes(24).toString('base64'),
    phone_enc: randomBytes(24).toString('base64'),
    phone_last4: `010${i}`,
    enc_key_version: 1,
    relation: 'Client in 2025',
    outcome: 'pending',
    outcome_note: null,
    needs_replacement: false,
    contacted_at: null,
    contacted_by_staff_id: null,
    erased_at: null,
  }));
  const [c] = await sql<{ id: string }[]>`
    INSERT INTO verification_cases (professional_id, kind, status, requirements_version,
                                    references_data, proposed_changes, submitted_at, sla_due_at)
    VALUES (${pro!.id}, ${opts.kind ?? 'initial'}::verification_case_kind, 'pending', 'fd1-default-1',
            ${JSON.stringify(opts.kind === 're_review' ? [] : refs)}::jsonb,
            ${opts.kind === 're_review' ? JSON.stringify({ business_name: { from: 'A', to: 'B' } }) : null}::jsonb,
            now() - interval '25 hours', now() + ${opts.dueIn ?? '-1 hour'}::interval)
    RETURNING id`;
  const [file] = await sql<{ id: string }[]>`
    INSERT INTO files (owner_user_id, purpose, storage_key, mime, size_bytes, moderation_status,
                       upload_completed_at, scan_status)
    VALUES (${user!.id}, 'verification', ${'k-' + seq}, 'image/jpeg', 10, 'not_applicable', now(), 'clean')
    RETURNING id`;
  if (opts.kind !== 're_review') {
    await sql`
      INSERT INTO verification_documents (case_id, slot, doc_type, file_id, id_number_enc,
                                          id_number_hmac, id_number_last4, enc_key_version)
      VALUES (${c!.id}, 'business_proof', 'gst_certificate', ${file!.id}, ${randomBytes(40)},
              ${randomBytes(32)}, '1Z5', 1)`;
  }
  return { userId: user!.id, proId: pro!.id, caseId: c!.id, fileId: file!.id };
}

async function staffNotices(caseId: string) {
  return temp.sql<
    { staff_id: string; event_code: string; event_group: string; deep_link: string; body: string }[]
  >`
    SELECT staff_id, event_code, event_group, deep_link, body FROM notifications
    WHERE entity_id = ${caseId} ORDER BY staff_id`;
}

describe('J-08 verification SLA (D-P7-15, E2E-15)', () => {
  it('raises a case past its clock once: one NTF-08 per active ops and super admin, an audit row', async () => {
    const p = await professionalWithCase();
    const [due] = await temp.sql<{ due: string }[]>`
      SELECT to_char(sla_due_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS due
      FROM verification_cases WHERE id = ${p.caseId}`;
    expect(await runSlaCheck(temp.sql, { caseId: p.caseId, dueAt: due!.due })).toEqual({
      raised: 1,
    });
    const rows = await staffNotices(p.caseId);
    expect(rows.map((r) => r.staff_id).sort()).toEqual(
      [staff['ops@tatva.test'], staff['boss@tatva.test']].sort(),
    );
    for (const r of rows) {
      expect(r).toMatchObject({
        event_code: 'NTF-08',
        event_group: 'ops',
        deep_link: `/verifications/${p.caseId}`,
      });
      expect(r.body).toContain('submitted 25 hours ago');
      expect(r.body).not.toContain('Ravi');
    }
    const [c] =
      await temp.sql`SELECT sla_alerted_at FROM verification_cases WHERE id = ${p.caseId}`;
    expect(c!.sla_alerted_at).not.toBeNull();
    const audit = await temp.sql`SELECT actor_type, after FROM audit_log
      WHERE action = 'verification.sla_alerted' AND entity_id = ${p.caseId}`;
    expect(audit).toEqual([{ actor_type: 'system', after: { hours_waiting: 25 } }]);
    // Never twice: the job again and the sweeper do nothing for this case.
    expect(await runSlaCheck(temp.sql, { caseId: p.caseId, dueAt: due!.due })).toEqual({
      raised: 0,
    });
    await runSlaSweep(temp.sql);
    expect(await staffNotices(p.caseId)).toHaveLength(2);
  });

  it('ignores a job for an older clock, a case not yet due and a decided case', async () => {
    const moved = await professionalWithCase();
    expect(
      await runSlaCheck(temp.sql, {
        caseId: moved.caseId,
        dueAt: new Date(Date.now() - 86_400_000).toISOString(),
      }),
    ).toEqual({ raised: 0 });
    const early = await professionalWithCase({ dueIn: '2 hours' });
    const decided = await professionalWithCase();
    await temp.sql`UPDATE verification_cases SET status = 'withdrawn' WHERE id = ${decided.caseId}`;
    await runSlaSweep(temp.sql);
    expect(await staffNotices(early.caseId)).toHaveLength(0);
    expect(await staffNotices(decided.caseId)).toHaveLength(0);
    // The sweeper picks up the case whose job named an older clock.
    expect(await staffNotices(moved.caseId)).toHaveLength(2);
  });

  it('raises again after a resubmit resets the clock', async () => {
    const p = await professionalWithCase();
    await runSlaSweep(temp.sql);
    // A resubmit (API) sets a new submitted_at and sla_due_at and clears sla_alerted_at.
    await temp.sql`UPDATE verification_cases SET submitted_at = now() - interval '26 hours',
      sla_due_at = now() - interval '2 hours', sla_alerted_at = NULL WHERE id = ${p.caseId}`;
    expect((await runSlaSweep(temp.sql)).raised).toBeGreaterThanOrEqual(1);
    expect(await staffNotices(p.caseId)).toHaveLength(4);
  });
});

describe('J-10 verification step (D-P7-16)', () => {
  it('withdraws open cases, erases contacts and sealed numbers, keeps the history', async () => {
    const p = await professionalWithCase({ dueIn: '20 hours', userStatus: 'deletion_pending' });
    const decided = await professionalWithCase({ dueIn: '20 hours' });
    await temp.sql`UPDATE verification_cases SET professional_id = ${p.proId}, status = 'rejected',
      decided_at = now(), decided_by_staff_id = ${staff['ops@tatva.test']!},
      decision_reason_code = 'document_mismatch', decision_note = 'The name does not match.'
      WHERE id = ${decided.caseId}`;
    await temp.sql`INSERT INTO verification_events (professional_id, case_id, kind)
      VALUES (${p.proId}, ${p.caseId}, 'submitted')`;
    await temp.sql`
      INSERT INTO data_requests (user_id, kind, status, requested_at, execute_after)
      VALUES (${p.userId}, 'deletion', 'pending', now() - interval '15 days', now() - interval '1 hour')`;
    expect((await runDeletion(temp.sql)).erased).toBeGreaterThanOrEqual(1);

    const cases = await temp.sql<
      {
        id: string;
        status: string;
        decision_note: string | null;
        references_data: Record<string, unknown>[];
      }[]
    >`SELECT id, status, decision_note, references_data FROM verification_cases
      WHERE professional_id = ${p.proId} ORDER BY created_at`;
    expect(cases.map((c) => c.status)).toEqual(['withdrawn', 'rejected']);
    for (const c of cases) {
      expect(c.decision_note).toBeNull();
      for (const item of c.references_data) {
        expect(item).toMatchObject({
          name_enc: null,
          phone_enc: null,
          phone_last4: null,
          outcome_note: null,
          relation: 'Client in 2025',
        });
        expect(item.erased_at).not.toBeNull();
      }
    }
    const docs =
      await temp.sql`SELECT id_number_enc, id_number_hmac, id_number_last4, enc_key_version, note
      FROM verification_documents WHERE case_id IN (${p.caseId}, ${decided.caseId})`;
    expect(docs).toHaveLength(2);
    for (const d of docs) {
      expect(d).toEqual({
        id_number_enc: null,
        id_number_hmac: null,
        id_number_last4: null,
        enc_key_version: null,
        note: null,
      });
    }
    const events = await temp.sql<{ kind: string }[]>`
      SELECT kind FROM verification_events WHERE professional_id = ${p.proId} ORDER BY created_at`;
    expect(events.map((e) => e.kind)).toEqual(['submitted', 'withdrawn']);
    const [file] = await temp.sql`SELECT deleted_at FROM files WHERE id = ${p.fileId}`;
    expect(file!.deleted_at).not.toBeNull();
  });

  it('clears the proposal of a re-review case without breaking its check', async () => {
    const p = await professionalWithCase({ kind: 're_review', userStatus: 'deletion_pending' });
    await temp.sql`
      INSERT INTO data_requests (user_id, kind, status, requested_at, execute_after)
      VALUES (${p.userId}, 'deletion', 'pending', now() - interval '15 days', now() - interval '1 hour')`;
    await runDeletion(temp.sql);
    const [c] = await temp.sql`SELECT status, proposed_changes FROM verification_cases
      WHERE id = ${p.caseId}`;
    expect(c).toEqual({ status: 'withdrawn', proposed_changes: {} });
  });
});

describe('J-15 verification photos (D-P7-07)', () => {
  it('marks unused verification uploads deleted after 24 hours and keeps photos in a document', async () => {
    const p = await professionalWithCase({ dueIn: '20 hours' });
    const [loose] = await temp.sql<{ id: string }[]>`
      INSERT INTO files (owner_user_id, purpose, storage_key, mime, size_bytes, moderation_status,
                         upload_completed_at, created_at)
      VALUES (${p.userId}, 'verification', 'k-loose', 'image/jpeg', 10, 'not_applicable', now(),
              now() - interval '25 hours')
      RETURNING id`;
    const [draft] = await temp.sql<{ id: string }[]>`
      INSERT INTO files (owner_user_id, purpose, storage_key, mime, size_bytes, moderation_status,
                         upload_completed_at)
      VALUES (${p.userId}, 'verification', 'k-draft', 'image/jpeg', 10, 'not_applicable', now())
      RETURNING id`;
    await temp.sql`UPDATE files SET created_at = now() - interval '25 hours' WHERE id = ${p.fileId}`;
    const result = await runFilePurge(temp.sql, storage);
    expect(result.unattached).toBeGreaterThanOrEqual(1);
    // The loose upload is gone (marked, then purged in the same run); the others stay.
    expect(await temp.sql`SELECT 1 FROM files WHERE id = ${loose!.id}`).toHaveLength(0);
    const kept =
      await temp.sql`SELECT id, deleted_at FROM files WHERE id IN (${draft!.id}, ${p.fileId})`;
    expect(kept).toHaveLength(2);
    expect(kept.every((f) => f.deleted_at === null)).toBe(true);
  });
});
