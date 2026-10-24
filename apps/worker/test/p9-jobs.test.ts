import { createTempDatabase } from '@tatva/db/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runDeletion } from '../src/jobs/deletion';
import { runFirstReplyStats } from '../src/jobs/first-reply';

/**
 * P9 worker jobs (phase 4.4): the J-10 conversation step (ENQUIRY-009, 07 §9.2 line 3471,
 * D-P9-23) and J-19 first-reply statistics (D-P9-14, DISCOVERY-007).
 */

type TempDb = Awaited<ReturnType<typeof createTempDatabase>>;
let temp: TempDb;
beforeAll(async () => {
  temp = await createTempDatabase();
});
afterAll(async () => {
  await temp?.drop();
});

let seq = 0;
async function member(status = 'active') {
  const phone = `+9198770${String(seq++).padStart(5, '0')}`;
  const [u] = await temp.sql<{ id: string }[]>`
    INSERT INTO users (phone, name, status, active_role) VALUES (${phone}, 'Asha Rao', ${status}, 'homeowner')
    RETURNING id`;
  return u!.id;
}

async function professional() {
  const userId = await member();
  const [cat] = await temp.sql<{ id: string }[]>`SELECT id FROM categories WHERE slug = 'painters'`;
  const [pro] = await temp.sql<{ id: string }[]>`
    INSERT INTO professionals (user_id, slug, display_name, primary_category_id)
    VALUES (${userId}, ${`p9-pro-${seq}`}, 'Meera Shah', ${cat!.id}) RETURNING id`;
  return { userId, proId: pro!.id };
}

async function conversation(ho: string, proId: string, status = 'active') {
  const [c] = await temp.sql<{ id: string }[]>`
    INSERT INTO conversations (homeowner_user_id, professional_id, status, first_reply_at, last_message_at)
    VALUES (${ho}, ${proId}, ${status}::conversation_status,
            ${status === 'active' ? new Date().toISOString() : null}::timestamptz, now())
    RETURNING id`;
  await temp.sql`
    INSERT INTO messages (conversation_id, sender_user_id, kind, body, client_msg_id)
    VALUES (${c!.id}, ${ho}, 'text', 'Hello, a kitchen please.', gen_random_uuid())`;
  return c!.id;
}

async function scheduleDeletion(userId: string) {
  await temp.sql`UPDATE users SET status = 'deletion_pending' WHERE id = ${userId}`;
  await temp.sql`
    INSERT INTO data_requests (user_id, kind, status, requested_at, execute_after)
    VALUES (${userId}, 'deletion', 'pending', now() - interval '15 days', now() - interval '1 hour')`;
}

describe('J-10 conversation step', () => {
  it('closes the leaver’s conversations, keeps the messages and adds member_left', async () => {
    const ho = await member();
    const { proId, userId: proUser } = await professional();
    const id = await conversation(ho, proId);
    const [first] = await temp.sql<{ id: string }[]>`
      SELECT id FROM messages WHERE conversation_id = ${id}`;
    await temp.sql`UPDATE conversations SET homeowner_last_read_message_id = ${first!.id},
                   professional_last_read_message_id = ${first!.id} WHERE id = ${id}`;
    await scheduleDeletion(ho);

    await runDeletion(temp.sql);

    const [conv] = await temp.sql<
      {
        status: string;
        closed_at: string | null;
        ho_marker: string | null;
        pro_marker: string | null;
      }[]
    >`SELECT status, closed_at, homeowner_last_read_message_id AS ho_marker,
             professional_last_read_message_id AS pro_marker
        FROM conversations WHERE id = ${id}`;
    expect(conv).toMatchObject({ status: 'closed', ho_marker: null, pro_marker: first!.id });
    expect(conv!.closed_at).not.toBeNull();
    const rows = await temp.sql<
      { kind: string; sender_user_id: string | null; system_event: unknown }[]
    >`
      SELECT kind, sender_user_id, system_event FROM messages
       WHERE conversation_id = ${id} ORDER BY created_at, id`;
    expect(rows).toEqual([
      { kind: 'text', sender_user_id: ho, system_event: null },
      { kind: 'system', sender_user_id: null, system_event: { type: 'member_left' } },
    ]);
    const [user] = await temp.sql<{ status: string }[]>`SELECT status FROM users WHERE id = ${ho}`;
    expect(user!.status).toBe('deleted');
    expect(proUser).toBeTruthy();
  });

  it('erases a conversation whose other participant was already erased (07 line 3491)', async () => {
    const ho = await member();
    const pro = await professional();
    const id = await conversation(ho, pro.proId);
    await scheduleDeletion(pro.userId);
    await runDeletion(temp.sql);
    // The professional left first: the homeowner keeps the closed thread.
    const [kept] = await temp.sql<
      { status: string }[]
    >`SELECT status FROM conversations WHERE id = ${id}`;
    expect(kept!.status).toBe('closed');
    await scheduleDeletion(ho);
    await runDeletion(temp.sql);
    const left = await temp.sql`
      SELECT 1 FROM conversations WHERE id = ${id}
      UNION ALL SELECT 1 FROM messages WHERE conversation_id = ${id}`;
    expect(left).toHaveLength(0);
  });
});

describe('J-19 first-reply statistics', () => {
  it('stores the sample always and the median only from 10 replies', async () => {
    const pro = await professional();
    const reply = async (minutes: number) => {
      const ho = await member();
      await temp.sql`
        INSERT INTO conversations (homeowner_user_id, professional_id, status, created_at, first_reply_at)
        VALUES (${ho}, ${pro.proId}, 'active', now() - interval '1 day',
                now() - interval '1 day' + ${`${minutes} minutes`}::interval)`;
    };
    for (let i = 1; i <= 9; i += 1) await reply(i * 10);
    expect(await runFirstReplyStats(temp.sql, pro.proId)).toEqual({ sample: 9, medianS: null });
    await reply(100);
    // Ten replies at 10, 20, ... 100 minutes: the median is 55 minutes.
    expect(await runFirstReplyStats(temp.sql, pro.proId)).toEqual({ sample: 10, medianS: 3300 });
    const [row] = await temp.sql<{ s: number; m: number }[]>`
      SELECT first_reply_sample_size AS s, first_reply_median_s AS m FROM professionals WHERE id = ${pro.proId}`;
    expect(row).toEqual({ s: 10, m: 3300 });
    // Running again changes nothing.
    expect(await runFirstReplyStats(temp.sql, pro.proId)).toEqual({ sample: 10, medianS: 3300 });
  });
});
