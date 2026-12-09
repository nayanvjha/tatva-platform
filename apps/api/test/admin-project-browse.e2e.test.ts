import { randomUUID } from 'node:crypto';
import { AdminProjectBrowse, Project } from '@tatva/contracts';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CONV, conversationKit } from './conversations';
import { createHarness, type Harness } from './harness';
import { bearer } from './member';
import { ADMIN_ORIGIN, staffSession, type StaffRole } from './staff-session';

/**
 * MVP-T17: the console project list (`GET /admin/projects/browse`). Two jobs are made through the
 * real flow (enquiry, reply, project); one is moved to an area and back in time so the status, area
 * and date filters each have something to tell apart. Every staff role reads it with an access
 * reason, each read is audited `project.list`, paging follows the cursor without repeats, and bad
 * filters are validation errors.
 */
let h: Harness;
const cookies = {} as Record<StaffRole, string>;
let older: Project;
let newer: Project;
let localityId: string;
const server = () => h.app.getHttpServer();
const API = '/api/v1';

const browse = (role: StaffRole | null, query = '', reason: string | null = 'Ticket 5101') => {
  let r = request(server()).get(`${API}/admin/projects/browse${query}`).set('Origin', ADMIN_ORIGIN);
  if (role) r = r.set('Cookie', cookies[role]);
  if (reason !== null) r = r.set('X-Access-Reason', encodeURIComponent(reason));
  return r;
};
const ids = async (query = '') =>
  AdminProjectBrowse.parse((await browse('ops', query).expect(200)).body).data.map((p) => p.id);

beforeAll(async () => {
  h = await createHarness({ valkeyDb: 15 });
  for (const role of ['super_admin', 'ops', 'support'] as const)
    cookies[role] = await staffSession(h, `t17-${role}@tatva.test`, role);
  await h.db.sql`
    INSERT INTO settings (key, value, description)
    VALUES ('features.project_record', ${JSON.stringify({ enabled: true })}::jsonb, 'test')
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`;
  const k = conversationKit(h, '9817');
  const pro = await k.verifiedPro('Sana Khan');
  const job = async (name: string, title: string) => {
    const ho = await k.homeowner(name, 'homeowner');
    const conv = (await k.enquire(ho.token, pro.proId)).conversation.id;
    await request(server())
      .post(`${CONV}/${conv}/messages`)
      .set(bearer(pro.token))
      .send({ body: 'Happy to help with this.', client_msg_id: randomUUID() })
      .expect(201);
    await h.valkey.flushdb();
    const p = Project.parse(
      (
        await request(server())
          .post(`${API}/conversations/${conv}/projects`)
          .set(bearer(pro.token))
          .send({ title })
          .expect(201)
      ).body,
    );
    return { p, conv };
  };
  const a = await job('Kavya Rao', 'Kitchen in Sector 56');
  const b = await job('Dev Malhotra', 'Living room');
  older = a.p;
  newer = b.p;
  const [loc] = await h.db.sql<{ id: string }[]>`
    SELECT id FROM localities WHERE active ORDER BY sort_order, id LIMIT 1`;
  localityId = loc!.id;
  await h.db.sql`UPDATE conversations SET locality_id = ${localityId} WHERE id = ${a.conv}`;
  await h.db.sql`UPDATE conversations SET locality_id = NULL WHERE id = ${b.conv}`;
  // The older job was created on 1 Mar 2026, India time, and is now cancelled.
  await h.db.sql`
    UPDATE projects SET created_at = '2026-03-01 10:00:00+05:30', status = 'cancelled',
           cancelled_at = '2026-03-02 10:00:00+05:30'
     WHERE id = ${older.id}`;
});
afterAll(async () => {
  await h?.close();
});

describe('console project list (MVP-T17)', () => {
  it('lists every job newest first, with its area, to every staff role', async () => {
    for (const role of ['ops', 'support', 'super_admin'] as const) {
      const page = AdminProjectBrowse.parse((await browse(role).expect(200)).body);
      const mine = page.data.filter((p) => [older.id, newer.id].includes(p.id));
      expect(mine.map((p) => p.id)).toEqual([newer.id, older.id]);
      expect(mine[1]).toMatchObject({ title: 'Kitchen in Sector 56', status: 'cancelled' });
      expect(mine[1]!.area).toEqual(expect.any(String));
      expect(mine[0]!.area).toBeNull();
    }
  });

  it('filters by status, area and India created date', async () => {
    expect(await ids('?status=cancelled')).toContain(older.id);
    expect(await ids('?status=cancelled')).not.toContain(newer.id);
    expect(await ids('?status=proposed')).toContain(newer.id);
    expect(await ids(`?locality_id=${localityId}`)).toEqual(
      expect.arrayContaining([older.id]),
    );
    expect(await ids(`?locality_id=${localityId}`)).not.toContain(newer.id);
    expect(await ids('?created_from=2026-03-01&created_to=2026-03-01')).toEqual([older.id]);
    expect(await ids('?created_to=2026-02-28')).not.toContain(older.id);
    expect(await ids('?created_from=2026-03-02')).not.toContain(older.id);
  });

  it('pages by cursor without repeats', async () => {
    const first = AdminProjectBrowse.parse((await browse('ops', '?limit=1').expect(200)).body);
    expect(first.data).toHaveLength(1);
    expect(first.next_cursor).not.toBeNull();
    const second = AdminProjectBrowse.parse(
      (
        await browse('ops', `?limit=1&cursor=${encodeURIComponent(first.next_cursor!)}`).expect(
          200,
        )
      ).body,
    );
    expect(second.data).toHaveLength(1);
    expect(second.data[0]!.id).not.toBe(first.data[0]!.id);
  });

  it('audits each read with the reason and the filters', async () => {
    await browse('support', '?status=active', 'Support ticket 7788').expect(200);
    const [row] = await h.db.sql<{ reason: string; after: { filters: { status: string } } }[]>`
      SELECT reason, after FROM audit_log
       WHERE action = 'project.list' AND entity_type = 'project' ORDER BY id DESC LIMIT 1`;
    expect(row!.reason).toBe('Support ticket 7788');
    expect(row!.after.filters.status).toBe('active');
  });

  it('refuses no session, no reason, and bad filters', async () => {
    await browse(null).expect(401);
    await browse('ops', '', null).expect(400);
    await browse('ops', '?status=open').expect(400);
    await browse('ops', '?locality_id=nowhere').expect(400);
    await browse('ops', '?created_from=2026-03-02&created_to=2026-03-01').expect(400);
    await browse('ops', '?cursor=bm90IGEgY3Vyc29y').expect(400);
    await browse('ops', '?limit=51').expect(400);
    await browse('ops', '?name=Kavya').expect(400);
  });
});
