import { randomBytes, randomUUID } from 'node:crypto';
import { AdminWeeklyKpi, Estimate, HEADER, Project } from '@tatva/contracts';
import { weeklyKpiCsv } from '@tatva/core';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CONV, conversationKit } from './conversations';
import { createHarness, type Harness } from './harness';
import { bearer } from './member';
import { ADMIN_ORIGIN, staffSession } from './staff-session';

/**
 * MVP-T34: the weekly funnel behind the console's KPI export (`GET /admin/kpi/weekly`). A week far
 * back is seeded by hand, so its counts are exact (deleted projects and plans left out, one member
 * with two sign-ins counted once). The week in progress is driven through the real flow, enquiry to
 * accepted estimate, and read as the change it makes. Ops and super admin read it; support is
 * refused; a bad `weeks` is a validation error.
 */
let h: Harness;
let ops: string;
let support: string;
let superAdmin: string;
const server = () => h.app.getHttpServer();
const API = '/api/v1';
const DRAWS = { [HEADER.messageKinds]: 'brief,document,project_event' };

const kpi = (cookie: string, query = '') =>
  request(server())
    .get(`${API}/admin/kpi/weekly${query}`)
    .set('Origin', ADMIN_ORIGIN)
    .set('Cookie', cookie);
const read = async (query = '') => AdminWeeklyKpi.parse((await kpi(ops, query).expect(200)).body);
const current = (k: AdminWeeklyKpi) => k.weeks[k.weeks.length - 1]!;

/** Monday 10:00 India time, `back` weeks before this week. */
async function mondayBack(back: number): Promise<{ at: string; week: string }> {
  const [r] = await h.db.sql<{ at: Date; week: string }[]>`
    SELECT ((date_trunc('week', now() AT TIME ZONE 'Asia/Kolkata') - make_interval(weeks => ${back}::int)
              + interval '10 hours') AT TIME ZONE 'Asia/Kolkata') AS at,
           to_char(date_trunc('week', now() AT TIME ZONE 'Asia/Kolkata') - make_interval(weeks => ${back}::int),
                   'YYYY-MM-DD') AS week`;
  return { at: new Date(r!.at).toISOString(), week: r!.week };
}

beforeAll(async () => {
  h = await createHarness({ valkeyDb: 14 });
  ops = await staffSession(h, 't34-ops@tatva.test', 'ops');
  support = await staffSession(h, 't34-support@tatva.test', 'support');
  superAdmin = await staffSession(h, 't34-super@tatva.test', 'super_admin');
});
afterAll(async () => {
  await h?.close();
});

describe('weekly KPI funnel (MVP-T34)', () => {
  it('counts a seeded week exactly, leaving out deleted projects and plans', async () => {
    const { at, week } = await mondayBack(20);
    const member = async (phone: string) => {
      const [u] = await h.db.sql<{ id: string }[]>`
        INSERT INTO users (phone, created_at) VALUES (${phone}, ${at}) RETURNING id`;
      return u!.id;
    };
    const signIn = (userId: string) => h.db.sql`
      INSERT INTO sessions (user_id, token_hash, created_at, expires_at)
      VALUES (${userId}, ${randomBytes(32).toString('hex')}, ${at}, ${at}::timestamptz + interval '30 days')`;
    const a = await member('+919000034001');
    const b = await member('+919000034002');
    const c = await member('+919000034003');
    await signIn(a);
    await signIn(a);
    await signIn(b);
    await h.db.sql`
      INSERT INTO home_projects (owner_user_id, name, created_at) VALUES
        (${a}, 'Flat in Pune', ${at}), (${b}, 'Villa', ${at})`;
    await h.db.sql`
      INSERT INTO home_projects (owner_user_id, name, created_at, deleted_at)
      VALUES (${c}, 'Removed', ${at}, ${at}::timestamptz + interval '1 hour')`;
    await h.db
      .sql`INSERT INTO home_plans (owner_user_id, title, created_at) VALUES (${a}, 'Ground floor', ${at})`;
    await h.db.sql`
      INSERT INTO home_plans (owner_user_id, title, created_at, deleted_at)
      VALUES (${b}, 'Draft', ${at}, ${at}::timestamptz + interval '1 hour')`;

    const k = await read('?weeks=26');
    expect(k.timezone).toBe('Asia/Kolkata');
    expect(k.weeks).toHaveLength(26);
    expect(k.weeks.map((w) => w.week_start)).toEqual([...k.weeks.map((w) => w.week_start)].sort());
    expect(k.weeks.find((w) => w.week_start === week)).toEqual({
      week_start: week,
      signed_in: 2,
      new_members: 3,
      home_projects: 2,
      plans: 1,
      enquiries: 0,
      estimates_sent: 0,
      estimates_accepted: 0,
    });
    // The CSV the console downloads carries the same counts.
    expect(weeklyKpiCsv(k.weeks)).toContain(`\r\n${week},2,3,2,1,0,0,0\r\n`);
  });

  it('moves the week in progress by one enquiry, one estimate sent and one accepted', async () => {
    const before = current(await read());
    const kit = conversationKit(h, '9834');
    const ho = await kit.homeowner('Meera Iyer', 'homeowner');
    const pro = await kit.verifiedPro('Rahul Verma');
    const conv = (await kit.enquire(ho.token, pro.proId)).conversation.id;
    await request(server())
      .post(`${CONV}/${conv}/messages`)
      .set(bearer(pro.token))
      .send({ body: 'Happy to help with this.', client_msg_id: randomUUID() })
      .expect(201);
    await h.db.sql`
      INSERT INTO settings (key, value, description)
      VALUES ('features.project_record', ${JSON.stringify({ enabled: true })}::jsonb, 'test')
      ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`;
    await h.valkey.flushdb();
    const member = (method: 'post' | 'put', path: string, token: string, body: object) =>
      request(server())[method](`${API}${path}`).set(bearer(token)).set(DRAWS).send(body);
    const project = Project.parse(
      (
        await member('post', `/conversations/${conv}/projects`, pro.token, {
          title: 'Kitchen',
        }).expect(201)
      ).body,
    );
    await member('put', `/projects/${project.id}/estimates/draft`, pro.token, {
      lines: [
        {
          room: 'Kitchen',
          kind: 'item',
          label: 'Base cabinets',
          quantity: 2,
          unit: 'running_ft',
          rate_paise: 50_000,
          spec: null,
          source: null,
        },
      ],
      payment_terms: 'Half before work starts, half at handover.',
      gst_mode: null,
      gst_rate_percent: null,
    }).expect(200);
    const v1 = Estimate.parse(
      (
        await member('post', `/projects/${project.id}/estimates/draft/send`, pro.token, {}).expect(
          200,
        )
      ).body,
    );
    await member('post', `/projects/${project.id}/estimates/1/accept`, ho.token, {
      version: 1,
      total_paise: v1.total_paise,
    }).expect(200);

    const after = current(await read());
    expect(after.week_start).toBe(before.week_start);
    expect(after.enquiries - before.enquiries).toBe(1);
    expect(after.estimates_sent - before.estimates_sent).toBe(1);
    expect(after.estimates_accepted - before.estimates_accepted).toBe(1);
    expect(after.new_members - before.new_members).toBeGreaterThanOrEqual(2);
    expect(after.signed_in - before.signed_in).toBeGreaterThanOrEqual(2);
  });

  it('defaults to eight weeks, lets super admin read, and refuses support and a bad range', async () => {
    expect((await read()).weeks).toHaveLength(8);
    expect(AdminWeeklyKpi.parse((await kpi(superAdmin).expect(200)).body).weeks).toHaveLength(8);
    const refused = await kpi(support).expect(403);
    expect(refused.body.error.code).toBe('STAFF_ROLE_REQUIRED');
    await kpi(ops, '?weeks=0').expect(400);
    await kpi(ops, '?weeks=27').expect(400);
    await kpi(ops, '?weeks=4&name=x').expect(400);
    await request(server()).get(`${API}/admin/kpi/weekly`).set('Origin', ADMIN_ORIGIN).expect(401);
  });
});
