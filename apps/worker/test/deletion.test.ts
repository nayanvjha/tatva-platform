import { LIBRARY_HOLDER_USER_ID } from '@tatva/db';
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
  await sql`
    INSERT INTO devices (user_id, installation_id, platform, push_token, os_permission, app_version)
    VALUES (${id}, ${'install-' + phone.slice(-4)}, 'android', ${'ExponentPushToken[test-' + phone.slice(-4) + ']'},
            'granted', '0.2.0')`;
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
  // MB-7: the Ideas preferences live on the same row, so J-10 erases them with it (prompt 08 section 10).
  await sql`INSERT INTO homeowner_profiles (user_id, locality_id, preferred_room_types)
            VALUES (${id}, ${locality!.id}, ARRAY['kitchen']::room_type[])`;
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
  it('never erases the content library holder; its request is set aside (D-TC-52)', async () => {
    const sql = temp.sql;
    const [request] = await sql<{ id: string }[]>`
      INSERT INTO data_requests (user_id, kind, status, requested_at, execute_after)
      VALUES (${LIBRARY_HOLDER_USER_ID}, 'deletion', 'pending', now() - interval '15 days',
              now() - interval '1 hour')
      RETURNING id`;
    expect(await runDeletion(sql)).toEqual({ erased: 0 });
    const [row] = await sql<{ status: string; exception_note: string }[]>`
      SELECT status::text, exception_note FROM data_requests WHERE id = ${request!.id}`;
    expect(row).toEqual({
      status: 'exception',
      exception_note: 'library holder account is never erased',
    });
    const [holder] = await sql<{ status: string; phone: string }[]>`
      SELECT status::text, phone FROM users WHERE id = ${LIBRARY_HOLDER_USER_ID}`;
    expect(holder).toEqual({ status: 'suspended', phone: '+910000099999' });
  });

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
      'devices',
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
      await sql`SELECT 1 FROM homeowner_profiles
                 WHERE user_id = ${due.id} AND cardinality(preferred_room_types) > 0`,
    ).toHaveLength(0);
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

  it('turns props naming the erased professional into "deleted" in other members\' rows (ANL §7.2, P15)', async () => {
    const sql = temp.sql;
    const due = await memberInGrace('+919800000070', "now() - interval '1 hour'");
    const [pro] = await sql<
      { id: string }[]
    >`SELECT id FROM professionals WHERE user_id = ${due.id}`;
    const [viewer] = await sql<{ id: string }[]>`
      INSERT INTO users (phone, name, status) VALUES ('+919800000071', 'Kiran Das', 'active') RETURNING id`;
    const project = crypto.randomUUID();
    await sql`
      INSERT INTO analytics_events (event_id, name, schema_version, source, actor_type, user_id, entity_id, props, occurred_at)
      VALUES (gen_random_uuid(), 'profile_viewed', 1, 'client', 'user', ${viewer!.id}, ${pro!.id},
              ${JSON.stringify({ professional_id: pro!.id, source_screen_id: 'H-31', viewer_role: 'homeowner' })}::jsonb, now()),
             (gen_random_uuid(), 'portfolio_project_viewed', 1, 'client', 'user', ${viewer!.id}, ${project},
              ${JSON.stringify({ professional_id: pro!.id, project_id: project, image_count: 3, source_screen_id: null })}::jsonb, now())`;

    expect(await runDeletion(sql)).toEqual({ erased: 1 });

    const rows = await sql<
      { name: string; user_id: string; entity_id: string | null; props: Record<string, unknown> }[]
    >`
      SELECT name, user_id, entity_id, props FROM analytics_events
       WHERE user_id = ${viewer!.id} ORDER BY name`;
    expect(rows).toEqual([
      {
        name: 'portfolio_project_viewed',
        user_id: viewer!.id,
        entity_id: project,
        props: {
          professional_id: 'deleted',
          project_id: project,
          image_count: 3,
          source_screen_id: null,
        },
      },
      {
        name: 'profile_viewed',
        user_id: viewer!.id,
        entity_id: null,
        props: { professional_id: 'deleted', source_screen_id: 'H-31', viewer_role: 'homeowner' },
      },
    ]);
  });

  it("erases the person's hide list and chosen interests, and nobody else's (TC-6a)", async () => {
    const sql = temp.sql;
    const due = await memberInGrace('+919800000090', "now() - interval '1 hour'");
    const [other] = await sql<{ id: string }[]>`
      INSERT INTO users (phone, name, status) VALUES ('+919800000091', 'Ravi Mehta', 'active') RETURNING id`;
    const item = crypto.randomUUID();
    const tag = crypto.randomUUID();
    for (const who of [due.id, other!.id]) {
      await sql`INSERT INTO studio_hidden (user_id, item_kind, item_id) VALUES
                (${who}, 'design', ${item}), (${who}, 'idea', ${crypto.randomUUID()})`;
      await sql`INSERT INTO user_interests (user_id, axis, key, source) VALUES
                (${who}, 'material', ${tag}, 'chosen'), (${who}, 'colour_family', ${crypto.randomUUID()}, 'chosen')`;
    }

    expect(await runDeletion(sql)).toEqual({ erased: 1 });

    const left = async (who: string) => {
      const [r] = await sql<{ h: number; i: number }[]>`
        SELECT (SELECT count(*)::int FROM studio_hidden WHERE user_id = ${who}) AS h,
               (SELECT count(*)::int FROM user_interests WHERE user_id = ${who}) AS i`;
      return r;
    };
    expect(await left(due.id)).toEqual({ h: 0, i: 0 });
    expect(await left(other!.id)).toEqual({ h: 2, i: 2 });
  });

  it("erases the person's blocks both ways and their report notes, keeping the reports (P10)", async () => {
    const sql = temp.sql;
    const due = await memberInGrace('+919800000030', "now() - interval '1 hour'");
    const [other] = await sql<{ id: string }[]>`
      INSERT INTO users (phone, name, status) VALUES ('+919800000031', 'Ravi Mehta', 'active') RETURNING id`;
    const [third] = await sql<{ id: string }[]>`
      INSERT INTO users (phone, name, status) VALUES ('+919800000032', 'Neha Jain', 'active') RETURNING id`;
    await sql`INSERT INTO blocks (blocker_user_id, blocked_user_id) VALUES
              (${due.id}, ${other!.id}), (${other!.id}, ${due.id}), (${other!.id}, ${third!.id})`;
    const target = crypto.randomUUID();
    await sql`INSERT INTO reports (reporter_user_id, subject_user_id, target_type, target_id, reason, note)
              VALUES (${due.id}, ${other!.id}, 'message', ${target}, 'other', 'Asked me to pay in cash'),
                     (${other!.id}, ${due.id}, 'user', ${due.id}, 'spam', 'Kept sending links')`;

    expect(await runDeletion(sql)).toEqual({ erased: 1 });

    const blocks = await sql<{ blocker_user_id: string; blocked_user_id: string }[]>`
      SELECT blocker_user_id, blocked_user_id FROM blocks
       WHERE ${[due.id, other!.id, third!.id]}::uuid[] && ARRAY[blocker_user_id, blocked_user_id]`;
    expect(blocks).toEqual([{ blocker_user_id: other!.id, blocked_user_id: third!.id }]);
    const reports = await sql<{ reporter_user_id: string; note: string | null }[]>`
      SELECT reporter_user_id, note FROM reports
       WHERE reporter_user_id IN ${sql([due.id, other!.id])}
       ORDER BY (reporter_user_id = ${due.id}) DESC`;
    // The erased reporter's note goes; a report about them (by someone else) keeps its note.
    expect(reports).toEqual([
      { reporter_user_id: due.id, note: null },
      { reporter_user_id: other!.id, note: 'Kept sending links' },
    ]);
  });

  it("erases the person's boards whole with canvases and exports, and leaves other members' ideas of their photos unavailable (MB-3, A4)", async () => {
    const sql = temp.sql;
    const due = await memberInGrace('+919800000040', "now() - interval '1 hour'");
    const [other] = await sql<{ id: string }[]>`
      INSERT INTO users (phone, name, status) VALUES ('+919800000041', 'Ravi Mehta', 'active') RETURNING id`;
    // The person is also a professional with a published photo another member saved.
    const [pro] = await sql<{ id: string; category: string }[]>`
      SELECT id, primary_category_id AS category FROM professionals WHERE user_id = ${due.id}`;
    const [project] = await sql<{ id: string }[]>`
      INSERT INTO portfolio_projects (professional_id, title, category_id)
      VALUES (${pro!.id}, 'Painted hall', ${pro!.category}) RETURNING id`;
    const [file] = await sql<{ id: string }[]>`
      INSERT INTO files (owner_user_id, purpose, storage_key, mime, size_bytes)
      VALUES (${due.id}, 'portfolio', 'incoming/mb3-del', 'image/jpeg', 1000) RETURNING id`;
    const [image] = await sql<{ id: string }[]>`
      INSERT INTO portfolio_images (project_id, file_id) VALUES (${project!.id}, ${file!.id}) RETURNING id`;
    const [mine] = await sql<{ id: string }[]>`
      INSERT INTO boards (owner_user_id, name) VALUES (${due.id}, 'My hall') RETURNING id`;
    await sql`INSERT INTO board_items (board_id, kind, note_text, added_by_user_id)
              VALUES (${mine!.id}, 'note', 'Warm white', ${due.id})`;
    // A4 (D-A4-20): a canvas, and an export whose PDF the sweep has not removed yet.
    await sql`INSERT INTO board_canvases (board_id, version) VALUES (${mine!.id}, 3)`;
    const [pdf] = await sql<{ id: string }[]>`
      INSERT INTO files (owner_user_id, purpose, storage_key, mime, size_bytes)
      VALUES (${due.id}, 'board_export', 'exports/a4-del', 'application/pdf', 2000) RETURNING id`;
    await sql`INSERT INTO board_exports (board_id, requested_by_user_id, status, file_id)
              VALUES (${mine!.id}, ${due.id}, 'ready', ${pdf!.id})`;
    const [theirs] = await sql<{ id: string }[]>`
      INSERT INTO boards (owner_user_id, name) VALUES (${other!.id}, 'Ideas') RETURNING id`;
    const [saved] = await sql<{ id: string }[]>`
      INSERT INTO board_items (board_id, kind, portfolio_image_id, snapshot, added_by_user_id)
      VALUES (${theirs!.id}, 'idea', ${image!.id}, '{"title":"Painted hall"}', ${other!.id}) RETURNING id`;

    expect(await runDeletion(sql)).toEqual({ erased: 1 });

    const [counts] = await sql<{ boards: number; items: number }[]>`
      SELECT (SELECT count(*)::int FROM boards WHERE owner_user_id = ${due.id}) AS boards,
             (SELECT count(*)::int FROM board_items WHERE board_id = ${mine!.id}) AS items`;
    expect(counts).toEqual({ boards: 0, items: 0 });
    const [a4] = await sql<{ canvases: number; exports: number; pdf_gone: boolean }[]>`
      SELECT (SELECT count(*)::int FROM board_canvases WHERE board_id = ${mine!.id}) AS canvases,
             (SELECT count(*)::int FROM board_exports WHERE board_id = ${mine!.id}) AS exports,
             (SELECT deleted_at IS NOT NULL FROM files WHERE id = ${pdf!.id}) AS pdf_gone`;
    expect(a4).toEqual({ canvases: 0, exports: 0, pdf_gone: true });
    const [kept] = await sql<{ portfolio_image_id: string | null; title: string }[]>`
      SELECT portfolio_image_id, snapshot->>'title' AS title FROM board_items WHERE id = ${saved!.id}`;
    expect(kept).toEqual({ portfolio_image_id: null, title: 'Painted hall' });
  });
});
