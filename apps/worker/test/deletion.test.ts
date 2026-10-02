import { createTempDatabase } from '@tatva/db/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runDeletion } from '../src/jobs/deletion';

type TempDb = Awaited<ReturnType<typeof createTempDatabase>>;
let temp: TempDb;
beforeAll(async () => {
  temp = await createTempDatabase();
});
afterAll(async () => {
  await temp?.drop();
});

const HASH = 'c'.repeat(64);

/** An active member in deletion grace, with a session, a role, a consent and analytics rows. */
async function memberInGrace(phone: string, executeAfter: string) {
  const sql = temp.sql;
  const [user] = await sql<{ id: string }[]>`
    INSERT INTO users (phone, name, status, active_role)
    VALUES (${phone}, 'Asha Rao', 'deletion_pending', 'homeowner') RETURNING id`;
  const id = user!.id;
  await sql`INSERT INTO user_roles (user_id, role) VALUES (${id}, 'homeowner')`;
  await sql`
    INSERT INTO sessions (user_id, token_hash, expires_at)
    VALUES (${id}, ${HASH.slice(0, 60) + phone.slice(-4)}, now() + interval '30 days')`;
  const [notice] = await sql<{ id: string }[]>`SELECT id FROM legal_notices LIMIT 1`;
  await sql`
    INSERT INTO consents (user_id, notice_id, purposes, action)
    VALUES (${id}, ${notice!.id}, '{core}', 'given')`;
  await sql`
    INSERT INTO analytics_events (event_id, name, schema_version, source, actor_type, user_id, occurred_at)
    VALUES (gen_random_uuid(), 'otp_verified', 1, 'server', 'user', ${id}, now())`;
  const [category] = await sql<{ id: string }[]>`SELECT id FROM categories WHERE slug = 'painters'`;
  const [locality] = await sql<{ id: string }[]>`SELECT id FROM localities LIMIT 1`;
  const [pro] = await sql<{ id: string }[]>`
    INSERT INTO professionals (user_id, slug, display_name, business_name, bio, primary_category_id, gstin)
    VALUES (${id}, ${'asha-rao-' + phone.slice(-4)}, 'Asha Rao', 'Rao Paints', 'Paint work', ${category!.id}, '06ABCDE1234F1Z5')
    RETURNING id`;
  await sql`INSERT INTO professional_localities (professional_id, locality_id) VALUES (${pro!.id}, ${locality!.id})`;
  await sql`INSERT INTO homeowner_profiles (user_id, locality_id) VALUES (${id}, ${locality!.id})`;
  await sql`
    INSERT INTO notifications (user_id, event_code, event_group, title)
    VALUES (${id}, 'NTF-37', 'security', 'Your account will be deleted')`;
  const [request] = await sql<{ id: string }[]>`
    INSERT INTO data_requests (user_id, kind, status, requested_at, execute_after)
    VALUES (${id}, 'deletion', 'pending', now() - interval '15 days', ${sql.unsafe(executeAfter)})
    RETURNING id`;
  return { id, requestId: request!.id };
}

describe('J-10 deletion', () => {
  it('erases accounts past their grace period and leaves the others alone', async () => {
    const sql = temp.sql;
    const due = await memberInGrace('+919800000020', "now() - interval '1 hour'");
    const waiting = await memberInGrace('+919800000021', "now() + interval '2 days'");

    expect(await runDeletion(sql)).toEqual({ erased: 1 });

    const [tomb] = await sql`
      SELECT status, phone, name, email, active_role, deleted_at FROM users WHERE id = ${due.id}`;
    expect(tomb).toMatchObject({
      status: 'deleted',
      phone: null,
      name: null,
      email: null,
      active_role: null,
    });
    expect(tomb!.deleted_at).not.toBeNull();
    for (const table of [
      'sessions',
      'user_roles',
      'otp_challenges',
      'idempotency_keys',
      'notifications',
      'notification_preferences',
    ]) {
      const rows = await sql`SELECT 1 FROM ${sql(table)} WHERE user_id = ${due.id}`;
      expect(rows.length, table).toBe(0);
    }
    const [tombstone] = await sql`
      SELECT display_name, business_name, bio, gstin, slug, deleted_at FROM professionals
      WHERE user_id = ${due.id}`;
    expect(tombstone).toMatchObject({
      display_name: 'Former member',
      business_name: null,
      bio: null,
      gstin: null,
    });
    expect(tombstone!.slug).toMatch(/^former-[0-9a-f]{32}$/);
    expect(tombstone!.deleted_at).not.toBeNull();
    expect(await sql`SELECT 1 FROM homeowner_profiles WHERE user_id = ${due.id}`).toHaveLength(0);
    expect(
      await sql`SELECT 1 FROM professional_localities pl JOIN professionals p ON p.id = pl.professional_id
                WHERE p.user_id = ${due.id}`,
    ).toHaveLength(0);
    const consents = await sql`SELECT 1 FROM consents WHERE user_id = ${due.id}`;
    expect(consents.length).toBe(1);
    const events = await sql`SELECT user_id, forward_state FROM analytics_events
                             WHERE name = 'otp_verified' AND user_id IS NULL`;
    expect(events).toEqual([{ user_id: null, forward_state: 'never' }]);

    const [request] = await sql`
      SELECT status, completed_at FROM data_requests WHERE id = ${due.requestId}`;
    expect(request!.status).toBe('completed');
    const audit = await sql`
      SELECT actor_type, before, after FROM audit_log
      WHERE action = 'user.erased' AND entity_id = ${due.id}`;
    expect(audit).toEqual([{ actor_type: 'system', before: null, after: null }]);

    const [still] = await sql`SELECT status, phone FROM users WHERE id = ${waiting.id}`;
    expect(still).toEqual({ status: 'deletion_pending', phone: '+919800000021' });

    // The number is free again (FND-DEL acceptance).
    await sql`INSERT INTO users (phone) VALUES ('+919800000020')`;
  });

  it('is safe to run again and resumes a stuck processing row', async () => {
    const sql = temp.sql;
    expect(await runDeletion(sql)).toEqual({ erased: 0 });
    const stuck = await memberInGrace('+919800000022', "now() - interval '1 hour'");
    await sql`UPDATE data_requests SET status = 'processing', started_at = now() - interval '20 minutes'
              WHERE id = ${stuck.requestId}`;
    expect(await runDeletion(sql)).toEqual({ erased: 1 });
    const [user] = await sql`SELECT status FROM users WHERE id = ${stuck.id}`;
    expect(user!.status).toBe('deleted');
  });
});
