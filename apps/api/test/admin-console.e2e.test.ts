import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AdminAiSpend, AdminAuditPage, AdminQueues } from '@tatva/contracts';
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
  request(h.app.getHttpServer()).get(`/api/v1/admin${path}`).set('Origin', ADMIN_ORIGIN).set('Cookie', cookie);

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
    const [u] = await h.db.sql<{ id: string }[]>`INSERT INTO users (phone) VALUES ('+919000025001') RETURNING id`;
    await h.db.sql`
      INSERT INTO ai_runs (user_id, capability, status, prompt_version, input_hash, consent_version, data_left_india, cost_paise, credits_charged)
      VALUES (${u!.id}, 'room_redesign', 'done', 'p1', ${'b'.repeat(64)}, 'v1', true, 1300, 2)`;
    const res = await get(ops, '/ai/spend').expect(200);
    const s = AdminAiSpend.parse(res.body);
    expect(s.by_capability.find((r) => r.capability === 'room_redesign')).toMatchObject({ done: 1, spent_paise: 1300, credits_charged: 2, data_left_india: 1 });
    expect(s.basis).toMatch(/not invoices/);
    await get(support, '/ai/spend').expect(403);
  });

  it('counts every queue (ids only for failed jobs), to ops and not to support', async () => {
    const q = AdminQueues.parse((await get(ops, '/ops/queues').expect(200)).body);
    expect(q.available).toBe(true);
    expect(q.queues.map((x) => x.name)).toEqual(['media', 'maintenance', 'ai', 'exports', 'canvas-export']);
    await get(support, '/ops/queues').expect(403);
  });

  it('reads the audit log for super admin only, with a reason, and audits the read', async () => {
    await get(ops, '/audit').set('X-Action-Reason', 'look').expect(403);
    await get(superAdmin, '/audit').expect(400);
    const page = AdminAuditPage.parse((await get(superAdmin, '/audit?limit=5').set('X-Action-Reason', encodeURIComponent('Monthly audit review')).expect(200)).body);
    expect(page.data.length).toBeGreaterThan(0);
    const [row] = await h.db.sql<{ reason: string }[]>`SELECT reason FROM audit_log WHERE action = 'audit.query' ORDER BY id DESC LIMIT 1`;
    expect(row!.reason).toBe('Monthly audit review');
    // Paging by id goes back in time without repeats.
    if (page.next_cursor) {
      const next = AdminAuditPage.parse((await get(superAdmin, `/audit?limit=5&cursor=${page.next_cursor}`).set('X-Action-Reason', 'paging').expect(200)).body);
      expect(next.data.every((r) => BigInt(r.id) < BigInt(page.next_cursor!))).toBe(true);
    }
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
