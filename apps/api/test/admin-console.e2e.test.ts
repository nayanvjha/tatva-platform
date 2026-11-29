import { type Queue, Worker } from 'bullmq';
import request from 'supertest';
import { MAINTENANCE_JOBS } from '../src/infra/infra.module';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AdminAiSpend, AdminAuditPage, AdminProviderHealth, AdminQueues } from '@tatva/contracts';
import { createHarness, type Harness } from './harness';
import { ADMIN_ORIGIN, staffSession } from './staff-session';

/**
 * G-25: the console reads. AI spend and queues are ops reads (support refused); the audit log is
 * super admin only, needs a reason and writes its own `audit.query` row; no answer carries a key.
 */
let h: Harness;
let ops: string;
let support: string;
let superAdmin: string;
const get = (cookie: string, path: string) =>
  request(h.app.getHttpServer())
    .get(`/api/v1/admin${path}`)
    .set('Origin', ADMIN_ORIGIN)
    .set('Cookie', cookie);

beforeAll(async () => {
  h = await createHarness({ valkeyDb: 12 });
  ops = await staffSession(h, 'g25-ops@tatva.test', 'ops');
  support = await staffSession(h, 'g25-support@tatva.test', 'support');
  superAdmin = await staffSession(h, 'g25-super@tatva.test', 'super_admin');
});
afterAll(async () => {
  await h?.close();
});

describe('console reads (G-25)', () => {
  it('shows the month spend by capability as estimates, to ops and not to support', async () => {
    const [u] = await h.db.sql<
      { id: string }[]
    >`INSERT INTO users (phone) VALUES ('+919000025001') RETURNING id`;
    await h.db.sql`
      INSERT INTO ai_runs (user_id, capability, status, prompt_version, input_hash, consent_version, data_left_india, cost_paise, credits_charged)
      VALUES (${u!.id}, 'room_redesign', 'done', 'p1', ${'b'.repeat(64)}, 'v1', true, 1300, 2)`;
    const res = await get(ops, '/ai/spend').expect(200);
    const s = AdminAiSpend.parse(res.body);
    expect(s.by_capability.find((r) => r.capability === 'room_redesign')).toMatchObject({
      done: 1,
      spent_paise: 1300,
      credits_charged: 2,
      data_left_india: 1,
    });
    expect(s.basis).toMatch(/not invoices/);
    await get(support, '/ai/spend').expect(403);
  });

  it('counts every queue (ids only for failed jobs), to ops and not to support', async () => {
    const q = AdminQueues.parse((await get(ops, '/ops/queues').expect(200)).body);
    expect(q.available).toBe(true);
    expect(q.queues.map((x) => x.name)).toEqual([
      'media',
      'maintenance',
      'ai',
      'exports',
      'canvas-export',
    ]);
    await get(support, '/ops/queues').expect(403);
  });

  it('reads the audit log for super admin only, with a reason, and audits the read', async () => {
    await get(ops, '/audit').set('X-Action-Reason', 'look').expect(403);
    await get(superAdmin, '/audit').expect(400);
    const page = AdminAuditPage.parse(
      (
        await get(superAdmin, '/audit?limit=5')
          .set('X-Action-Reason', encodeURIComponent('Monthly audit review'))
          .expect(200)
      ).body,
    );
    expect(page.data.length).toBeGreaterThan(0);
    const [row] = await h.db.sql<
      { reason: string }[]
    >`SELECT reason FROM audit_log WHERE action = 'audit.query' ORDER BY id DESC LIMIT 1`;
    expect(row!.reason).toBe('Monthly audit review');
    // Paging by id goes back in time without repeats.
    if (page.next_cursor) {
      const next = AdminAuditPage.parse(
        (
          await get(superAdmin, `/audit?limit=5&cursor=${page.next_cursor}`)
            .set('X-Action-Reason', 'paging')
            .expect(200)
        ).body,
      );
      expect(next.data.every((r) => BigInt(r.id) < BigInt(page.next_cursor!))).toBe(true);
    }
  });

  it('lists failed jobs, refuses acting while the switch is off, and discards or refuses a retry with a reason, audited', async () => {
    const post = (path: string) =>
      request(h.app.getHttpServer())
        .post(`/api/v1/admin${path}`)
        .set('Origin', ADMIN_ORIGIN)
        .set('Cookie', ops);
    const [f] = await h.db.sql<{ id: string }[]>`
      INSERT INTO job_failures (queue, job_name, job_id, attempts, error_class, object_ref)
      VALUES ('maintenance', 'j52-sweep', 'gone-1', 1, 'TypeError', '{"export_id":"abc"}') RETURNING id`;
    const list = await get(ops, '/ops/job-failures').expect(200);
    expect(list.body).toMatchObject({
      enabled: false,
      data: [{ id: f!.id, object_ref: { export_id: 'abc' }, status: 'open' }],
    });
    await get(support, '/ops/job-failures').expect(403);
    await post(`/ops/job-failures/${f!.id}/discard`)
      .set('X-Action-Reason', 'Known bad')
      .expect(404);
    await h.db
      .sql`INSERT INTO settings (key, value, description) VALUES ('features.admin_job_failures', '{"enabled":true}', 'test')
                   ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`;
    const retry = await post(`/ops/job-failures/${f!.id}/retry`)
      .set('X-Action-Reason', 'Try again')
      .expect(409);
    expect(retry.body.error.code).toBe('JOB_NOT_RETRYABLE');
    const done = await post(`/ops/job-failures/${f!.id}/discard`)
      .set('X-Action-Reason', encodeURIComponent('The export it names was deleted'))
      .expect(200);
    expect(done.body).toMatchObject({ status: 'discarded' });
    const [a] = await h.db.sql<
      { reason: string }[]
    >`SELECT reason FROM audit_log WHERE action = 'job_failure.discard' AND entity_id = ${f!.id}`;
    expect(a!.reason).toBe('The export it names was deleted');
  });

  it('retries a job that really failed in its queue: back to waiting, row marked retried, audited job_failure.retry', async () => {
    const q = h.app.get<Queue>(MAINTENANCE_JOBS);
    const name = 'g26-test-job';
    const added = await q.add(name, { export_id: 'x1' }, { attempts: 1 });
    const worker = new Worker(
      q.name,
      (job) => (job.name === name ? Promise.reject(new TypeError('boom')) : Promise.resolve()),
      {
        connection: q.opts.connection,
        autorun: true,
      },
    );
    for (let i = 0; i < 100 && !(await added.isFailed()); i++)
      await new Promise((r) => setTimeout(r, 50));
    await worker.close();
    expect(await (await q.getJob(added.id!))!.isFailed()).toBe(true);
    const [f] = await h.db.sql<{ id: string }[]>`
      INSERT INTO job_failures (queue, job_name, job_id, attempts, error_class, object_ref)
      VALUES ('maintenance', ${name}, ${added.id!}, 1, 'TypeError', '{"export_id":"x1"}') RETURNING id`;
    await h.db
      .sql`INSERT INTO settings (key, value, description) VALUES ('features.admin_job_failures', '{"enabled":true}', 'test')
                   ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`;
    const res = await request(h.app.getHttpServer())
      .post(`/api/v1/admin/ops/job-failures/${f!.id}/retry`)
      .set('Origin', ADMIN_ORIGIN)
      .set('Cookie', ops)
      .set('X-Action-Reason', encodeURIComponent('Valkey blip, safe to run again'))
      .expect(200);
    expect(res.body).toMatchObject({ status: 'retried' });
    expect(await (await q.getJob(added.id!))!.isFailed()).toBe(false);
    const [a] = await h.db.sql<
      { reason: string }[]
    >`SELECT reason FROM audit_log WHERE action = 'job_failure.retry' AND entity_id = ${f!.id}`;
    expect(a!.reason).toBe('Valkey blip, safe to run again');
    await (await q.getJob(added.id!))?.remove();
  });

  it('never answers with a key value', async () => {
    const keys = Object.entries(process.env)
      .filter(([k, v]) => /(_API_KEY|_SECRET|_TOKEN)$/.test(k) && v && v.length >= 8)
      .map(([, v]) => v!);
    for (const path of ['/ai/spend', '/ops/queues', '/ai/settings']) {
      const body = JSON.stringify((await get(superAdmin, path).expect(200)).body);
      for (const k of keys) expect(body.includes(k)).toBe(false);
    }
  });
});

describe('provider check (G-25 gap)', () => {
  const post = (cookie: string, path: string) =>
    request(h.app.getHttpServer())
      .post(`/api/v1/admin${path}`)
      .set('Origin', ADMIN_ORIGIN)
      .set('Cookie', cookie)
      .set('X-Action-Reason', encodeURIComponent('Provider check after an outage'));
  it('checks a registered adapter once a minute, audits it, and refuses support and unknown names', async () => {
    const first = AdminProviderHealth.parse(
      (await post(ops, '/ai/providers/fake/health').expect(200)).body,
    );
    expect(first).toMatchObject({ provider: 'fake', ok: true, cached: false });
    const again = AdminProviderHealth.parse(
      (await post(ops, '/ai/providers/fake/health').expect(200)).body,
    );
    expect(again.cached).toBe(true);
    const rows = await h.db.sql<{ after: { provider: string } }[]>`
      SELECT after FROM audit_log WHERE action = 'ai.provider_health'`;
    // The reused answer writes no second row: only a real check is recorded.
    expect(rows.map((r) => r.after.provider)).toEqual(['fake']);
    await post(support, '/ai/providers/fake/health').expect(403);
    await post(ops, '/ai/providers/nobody/health').expect(404);
    await post(ops, '/ai/providers/Bad%20Name/health').expect(404);
  });
});
