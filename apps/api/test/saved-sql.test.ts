import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createTempDatabase } from '@tatva/db/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

/**
 * P15 7.9 T18: every saved query in `docs/sql/a00` to `a08` runs on a seeded database and returns
 * the columns its header promises. The row counts are recorded in docs/phase-15-implementation.md.
 */
type Temp = Awaited<ReturnType<typeof createTempDatabase>>;
let temp: Temp;
const SQL_DIR = join(__dirname, '..', '..', '..', 'docs', 'sql');

const EXPECTED: Record<string, string[]> = {
  'a00-counted-events.sql': ['name', 'events', 'members'],
  'a01-pro-activation.sql': ['step', 'label', 'members'],
  'a02-search-success.sql': [
    'week',
    'searches',
    'found',
    'no_results',
    'success_rate',
    'unmatched_query_rate',
  ],
  'a03-search-to-enquiry.sql': [
    'looked',
    'found',
    'viewed',
    'checked_trust_or_work',
    'contacted',
    'view_pairs',
    'pairs_with_enquiry',
    'sign_in_walls',
    'walls_lost',
  ],
  'a04-enquiry-response.sql': [
    'enquiries',
    'answered',
    'declined',
    'response_rate',
    'unanswered_rate',
    'median_first_reply_s',
  ],
  'a05-verification-ops.sql': [
    'queue_size',
    'older_than_24h',
    'oldest_hours',
    'decisions',
    'verified',
    'needs_more',
    'rejected',
    'median_hours_to_decision',
    'resubmissions',
  ],
  'a06-moderation.sql': [
    'reports',
    'messages',
    'reports_per_1000_messages',
    'decisions',
    'upheld',
    'median_hours_to_decision',
    'open_reports',
    'blocks_per_1000_enquiries',
    'suspensions',
    'reinstatements',
    'held_images',
    'images_added',
  ],
  'a07-weekly-active.sql': ['week', 'role', 'weekly_active'],
  'a08-supply-density.sql': [
    'category',
    'verified',
    'target_count',
    'pending',
    'no_result_searches',
  ],
};

const counts: Record<string, number> = {};

beforeAll(async () => {
  temp = await createTempDatabase();
  const [team] = await temp.sql<{ id: string }[]>`
    INSERT INTO users (phone, status, active_role) VALUES ('+919800000501', 'active', 'professional') RETURNING id`;
  const [member] = await temp.sql<{ id: string }[]>`
    INSERT INTO users (phone, status, active_role) VALUES ('+919800000502', 'active', 'homeowner') RETURNING id`;
  const conversation = crypto.randomUUID();
  const event = (
    userId: string,
    role: string,
    name: string,
    props: object,
    hoursAgo: number,
  ) => temp.sql`
    INSERT INTO analytics_events (event_id, name, schema_version, source, actor_type, user_id, role,
                                  props, occurred_at, forward_state)
    VALUES (gen_random_uuid(), ${name}, 1, 'server', 'user', ${userId}, ${role}::user_role,
            ${JSON.stringify(props)}::jsonb, now() - make_interval(hours => ${hoursAgo}), 'pending')`;
  await event(
    team!.id,
    'professional',
    'role_selected',
    { role: 'professional', is_first_role: true },
    200,
  );
  await event(
    member!.id,
    'homeowner',
    'role_selected',
    { role: 'homeowner', is_first_role: true },
    100,
  );
  await event(
    member!.id,
    'homeowner',
    'search_performed',
    { query_length: 0, matched_kind: 'none', result_count: 3 },
    90,
  );
  await event(
    member!.id,
    'homeowner',
    'search_no_results',
    { query_length: 5, matched_kind: 'none', result_count: 0 },
    80,
  );
  await event(
    member!.id,
    'homeowner',
    'enquiry_created',
    {
      conversation_id: conversation,
      professional_id: crypto.randomUUID(),
      is_new_conversation: true,
      attachment_count: 0,
    },
    72,
  );
  await event(
    team!.id,
    'professional',
    'message_sent',
    {
      conversation_id: conversation,
      sender_role: 'professional',
      attachment_count: 0,
      is_first_reply: true,
      seconds_since_enquiry: 3600,
    },
    71,
  );
  // The team member is internal: a00 must leave their rows out.
  await temp.sql`UPDATE settings SET value = ${JSON.stringify([team!.id])}::jsonb WHERE key = 'analytics.internal_user_ids'`;
});

afterAll(async () => {
  await temp?.drop();
});

describe('saved SQL a00 to a08 (13 §4)', () => {
  it.each(Object.entries(EXPECTED))('%s runs and returns its columns', async (file, columns) => {
    const text = readFileSync(join(SQL_DIR, file), 'utf8');
    const rows = await temp.sql.unsafe(text);
    expect(rows.columns.map((c) => c.name)).toEqual(columns);
    counts[file] = rows.length;
  });

  it('returns the row counts recorded in docs/phase-15-implementation.md', async () => {
    // a02 and a07 group by calendar week, so their row counts depend on the weekday and hour the
    // suite runs: count the weeks the fixture's rows fall in, with the same boundary in SQL.
    const weeksOf = async (hours: number[]) => {
      const [row] = await temp.sql<{ n: number }[]>`
        SELECT count(DISTINCT date_trunc('week', now() - make_interval(hours => h)))::int AS n
          FROM unnest(${hours}::int[]) AS h`;
      return row!.n;
    };
    // a07: the homeowner's counted rows (role_selected 100, search 90 and 80, enquiry 72 hours old).
    const weeks = { n: await weeksOf([100, 90, 80, 72]) };
    // a02: the two search rows (search_performed 90, search_no_results 80 hours old).
    const searchWeeks = await weeksOf([90, 80]);
    expect(counts).toEqual({
      'a00-counted-events.sql': 4,
      'a01-pro-activation.sql': 7,
      'a02-search-success.sql': searchWeeks,
      'a03-search-to-enquiry.sql': 1,
      'a04-enquiry-response.sql': 1,
      'a05-verification-ops.sql': 1,
      'a06-moderation.sql': 1,
      'a07-weekly-active.sql': weeks.n,
      'a08-supply-density.sql': 15,
    });
  });

  it('leaves internal accounts out of a00', async () => {
    const rows = await temp.sql.unsafe<{ name: string; members: string }[]>(
      readFileSync(join(SQL_DIR, 'a00-counted-events.sql'), 'utf8'),
    );
    expect(rows.find((r) => r.name === 'message_sent')).toBeUndefined();
    expect(Number(rows.find((r) => r.name === 'role_selected')!.members)).toBe(1);
  });

  it('answers the seeded enquiry as answered within 48 hours (a04)', async () => {
    const [row] = await temp.sql.unsafe<{ enquiries: string; answered: string }[]>(
      readFileSync(join(SQL_DIR, 'a04-enquiry-response.sql'), 'utf8'),
    );
    expect(Number(row!.enquiries)).toBe(1);
    // The reply came from the internal account, but the reply check reads every row by design.
    expect(Number(row!.answered)).toBe(1);
  });
});
