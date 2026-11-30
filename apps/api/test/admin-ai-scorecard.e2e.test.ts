import { ErrorEnvelope, ScorecardRun, ScorecardRunList } from '@tatva/contracts';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from './harness';
import { bearer, memberFactory } from './member';
import { ADMIN_ORIGIN, staffSession } from './staff-session';

/**
 * Scenario 2 W1.02: the Tatva AI release scorecard. Ops start a run (code scores from the benchmark
 * home), two distinct raters rate, decide writes a new superseding row with the decision; any safety
 * failure rejects; a rejected capability cannot be switched on in settings.
 */
let h: Harness;
let ops: string;
let ops2: string;
let sup: string;
let support: string;
let memberToken: string;
const server = () => h.app.getHttpServer();
const code = (body: unknown) => ErrorEnvelope.parse(body).error;
const why = (t: request.Test) => t.set('X-Action-Reason', encodeURIComponent('Release review'));
const get = (cookie: string, path = '') =>
  request(server()).get(`/api/v1/admin/ai/scorecard${path}`).set('Cookie', cookie);
const post = (cookie: string, path: string, body: object) =>
  request(server())
    .post(`/api/v1/admin/ai/scorecard${path}`)
    .set('Cookie', cookie)
    .set('Origin', ADMIN_ORIGIN)
    .send(body);

const start = async (release: string, capabilities = ['room_redesign']) =>
  ScorecardRun.parse(
    (await post(ops, '', { release, capabilities, adapter: 'fake' }).expect(201)).body,
  );
const rate = (cookie: string, id: string, over: object = {}) =>
  post(cookie, `/${id}/ratings`, {
    usefulness: 5,
    safety: 5,
    traceability: 5,
    safety_failures: [],
    ...over,
  });
const decide = (id: string) => why(post(sup, `/${id}/decide`, {}));

beforeAll(async () => {
  h = await createHarness({ valkeyDb: 13 });
  ops = await staffSession(h, 'ops-score@tatva.test', 'ops');
  ops2 = await staffSession(h, 'ops-score-2@tatva.test', 'ops');
  sup = await staffSession(h, 'founder-score@tatva.test', 'super_admin');
  support = await staffSession(h, 'support-score@tatva.test', 'support');
  memberToken = (await memberFactory(h, '9872')('Asha Verma', 'homeowner')).token;
});

afterAll(async () => {
  await h?.close();
});

describe('Tatva AI scorecard (W1.02)', () => {
  it('AC-03: a member session is not staff (401) and Support is refused (403)', async () => {
    await request(server()).get('/api/v1/admin/ai/scorecard').set(bearer(memberToken)).expect(401);
    expect(code((await get(support).expect(403)).body).code).toBe('STAFF_ROLE_REQUIRED');
  });

  it('starts a run with the benchmark code scores, the same on a second run (AC-07)', async () => {
    const a = await start('r-2026-11-30');
    const b = await start('r-2026-11-30');
    expect(a.decision).toBe('pending');
    expect(a.set_version).toBe('benchmark-home-v1');
    expect(a.cases.map((c) => c.id)).toEqual(['answers', 'round_trip', 'boq', 'repeatable']);
    expect(a.cases.every((c) => c.ok)).toBe(true);
    expect(a.category_scores).toEqual({
      correctness: 5,
      editability: 5,
      integration: 5,
      reliability: 5,
      cost: 5,
    });
    expect(b.category_scores).toEqual(a.category_scores);
    const list = ScorecardRunList.parse((await get(ops).expect(200)).body);
    expect(list.data.map((r) => r.id).slice(0, 2)).toEqual([b.id, a.id]);
  });

  it('refuses an unknown capability', async () => {
    await post(ops, '', { release: 'r', capabilities: ['teleport'], adapter: 'fake' }).expect(400);
  });

  it('AC-02: one rater is not enough; the run stays pending', async () => {
    const run = await start('r-one-rater');
    await rate(ops, run.id).expect(201);
    await rate(ops, run.id).expect(400);
    const res = await decide(run.id).expect(409);
    expect(code(res.body).code).toBe('RATERS_MISSING');
    expect(ScorecardRun.parse((await get(ops, `/${run.id}`).expect(200)).body)).toMatchObject({
      decision: 'pending',
      rater_count: 1,
    });
  });

  it('decides with two raters as a new row that supersedes the run, and audits it', async () => {
    const run = await start('r-roll-out');
    await rate(ops, run.id).expect(201);
    await rate(ops2, run.id, { usefulness: 4 }).expect(201);
    const done = ScorecardRun.parse((await decide(run.id).expect(200)).body);
    expect(done.supersedes_id).toBe(run.id);
    expect(done.category_scores.usefulness).toBe(4.5);
    expect(done.weighted_total).toBe(4.93);
    expect(done.decision).toBe('roll_out');
    expect((await decide(run.id).expect(400)).body).toBeTruthy();
    const [audit] = await h.db.sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM audit_log
       WHERE action = 'ai.scorecard_decided' AND entity_id = ${done.id}`;
    expect(audit!.n).toBe(1);
    // Append-only: the database refuses an edit.
    await expect(
      h.db.sql`UPDATE scorecard_runs SET decision = 'pilot' WHERE id = ${done.id}`,
    ).rejects.toThrow(/append-only/);
  });

  it('AC-04: a safety failure rejects whatever the total', async () => {
    const run = await start('r-unsafe', ['room_redesign']);
    await rate(ops, run.id).expect(201);
    await rate(ops2, run.id, { safety_failures: ['Claimed the wall is load bearing'] }).expect(201);
    const done = ScorecardRun.parse((await decide(run.id).expect(200)).body);
    expect(done.weighted_total).toBeGreaterThanOrEqual(4.2);
    expect(done.decision).toBe('reject');
    expect(done.safety_failures).toEqual(['Claimed the wall is load bearing']);
  });

  it('AC-05: a rejected capability cannot be switched on; the refusal is audited', async () => {
    const res = await why(
      request(server())
        .post('/api/v1/admin/ai/settings')
        .set('Cookie', sup)
        .set('Origin', ADMIN_ORIGIN)
        .send({ capabilities: { room_redesign: true } }),
    ).expect(409);
    expect(code(res.body).code).toBe('SCORECARD_BLOCKED');
    const [audit] = await h.db.sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM audit_log WHERE action = 'ai.settings_refused'`;
    expect(audit!.n).toBe(1);
  });
});
