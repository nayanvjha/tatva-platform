import { createHash, randomUUID } from 'node:crypto';
import {
  Approval,
  ApprovalList,
  HomeProjectDetail,
  PlanDetail,
  SpecSample,
  SpecificationLine,
  SpecificationList,
  SpineProjectList,
} from '@tatva/contracts';
import { canonicalJson, sampleSnapshot, SAMPLE_APPROVAL_WORDING_VERSION } from '@tatva/core';
import { applyPlanCommand, createBlankPlan, specSubjects } from '@tatva/design';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { conversationKit, errorOf } from './conversations';
import { createHarness, type Harness } from './harness';
import { bearer } from './member';

/**
 * Scenario 2 W3.02: physical sample approval (AC-01 to AC-08) against the real database. The
 * professional (a project member, so an editor of the plan) requests and records; only the
 * homeowner (the project owner) decides, through the shared approvals route; a line locks only
 * after an approved sample of exactly what it names. Photo files are written directly as uploads.
 */
let h: Harness;
let k: ReturnType<typeof conversationKit>;
type Member = { token: string; userId: string };
let ho: Member;
let pro: Member & { proId: string };
let viewer: Member;
let projectId: string;
let planId: string;
let wall: string;
let paintA: string;
let paintB: string;

const API = '/api/v1';
const server = () => k.server();
const as = (t: string) => ({
  get: (p: string) => request(server()).get(`${API}${p}`).set(bearer(t)),
  post: (p: string, b: object = {}) => request(server()).post(`${API}${p}`).set(bearer(t)).send(b),
  put: (p: string, b: object) => request(server()).put(`${API}${p}`).set(bearer(t)).send(b),
});
const setting = (key: string, value: unknown) =>
  h.db
    .sql`INSERT INTO settings (key, value, description) VALUES (${key}, ${JSON.stringify(value)}::jsonb, 'test')
           ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`;

async function join(who: Member, role: string) {
  const [u] = await h.db.sql<{ phone: string }[]>`SELECT phone FROM users WHERE id = ${who.userId}`;
  await as(ho.token)
    .post(`/home-projects/${projectId}/members`, { phone: u!.phone.slice(-10), role })
    .expect(201);
  const mine = SpineProjectList.parse((await as(who.token).get('/me/projects').expect(200)).body);
  await as(who.token)
    .post(`/me/project-invites/${mine.data.find((p) => p.id === projectId)!.invite_id}/accept`)
    .expect(200);
}

async function photo(owner: string, purpose = 'spec_sample') {
  const [f] = await h.db.sql<{ id: string }[]>`
    INSERT INTO files (owner_user_id, purpose, storage_key, mime, size_bytes, scan_status,
                       upload_completed_at)
    VALUES (${owner}, ${purpose}::file_purpose, ${`spec-samples/${randomUUID()}.jpg`}, 'image/jpeg',
            2000, 'clean', now())
    RETURNING id`;
  return f!.id;
}

const lineUrl = (lineId: string) => `/plans/${planId}/specification/lines/${lineId}`;
async function newLine(colour = paintA) {
  const id = randomUUID();
  SpecificationLine.parse(
    (
      await as(pro.token)
        .put(lineUrl(id), {
          subject_kind: 'wall_face',
          subject_id: wall,
          colour_id: colour,
          requires_exact: true,
          state: 'proposed',
        })
        .expect(200)
    ).body,
  );
  return id;
}
const lineOf = async (lineId: string, token = ho.token) =>
  SpecificationList.parse(
    (await as(token).get(`/plans/${planId}/specification`).expect(200)).body,
  ).lines.find((l) => l.id === lineId)!;
const requestSample = async (lineId: string, token = pro.token) =>
  SpecSample.parse(
    (
      await as(token)
        .post(`${lineUrl(lineId)}/samples`)
        .expect(201)
    ).body,
  );
const record = (lineId: string, sampleId: string, fileId: string, token = pro.token) =>
  as(token).put(`${lineUrl(lineId)}/samples/${sampleId}/record`, {
    file_id: fileId,
    note: 'North wall, morning light',
    batch_ref: 'B-2611',
  });
const decide = (
  sampleId: string,
  decision: 'approved' | 'rejected',
  token = ho.token,
  extra = {},
) =>
  as(token).post(`/home-projects/${projectId}/approvals`, {
    subject_kind: 'sample',
    subject_id: sampleId,
    version: 1,
    scope: 'material',
    decision,
    wording_version: SAMPLE_APPROVAL_WORDING_VERSION,
    ...(decision === 'rejected' ? { reason: 'Too yellow in daylight' } : {}),
    ...extra,
  });
const approvalsOf = async (sampleId: string) =>
  h.db.sql<{ decision: string; scope: string; approver_user_id: string; content_hash: string }[]>`
    SELECT decision, scope, approver_user_id, content_hash FROM approvals
     WHERE subject_kind = 'sample' AND subject_id = ${sampleId}`;

beforeAll(async () => {
  h = await createHarness({ valkeyDb: 13 });
  k = conversationKit(h, '9302');
  ho = await k.homeowner('Priya Kapoor', 'homeowner');
  viewer = await k.homeowner('Kabir Das', 'homeowner');
  pro = await k.verifiedPro('Ankit Sharma');
  for (const f of ['features.plan_studio', 'features.project_spine', 'features.plan_specification'])
    await setting(f, { enabled: true });
  await h.db.sql`UPDATE settings SET value = '10'::jsonb WHERE key = 'projects.max_members'`;
  await h.db.sql`
    UPDATE settings SET value = value || '{"project_create_per_day":1000}'::jsonb WHERE key = 'limits.rate'`;
  projectId = HomeProjectDetail.parse(
    (await as(ho.token).post('/home-projects', { name: 'Sample flat' }).expect(201)).body,
  ).id;
  await join(pro, 'professional');
  await join(viewer, 'viewer');
  const s = applyPlanCommand(createBlankPlan('Sample flat'), {
    type: 'add_rect_room',
    x_mm: 0,
    y_mm: 0,
    w_mm: 4_000,
    h_mm: 3_000,
    name: 'Living',
    room_type: 'living',
  });
  wall = specSubjects(s).find((x) => x.kind === 'wall_face')!.id;
  planId = PlanDetail.parse(
    (await as(ho.token).post('/plans', { scene: s, project_id: projectId }).expect(201)).body,
  ).id;
  const [m] = await h.db.sql<{ id: string }[]>`
    INSERT INTO catalogue_makers (slug, name) VALUES ('w302-paints', 'Fixture Paints') RETURNING id`;
  const colour = async (code: string) =>
    (
      await h.db.sql<{ id: string }[]>`
        INSERT INTO spec_colours (maker_id, system, code, name, source_kind, source_ref)
        VALUES (${m!.id}, 'maker', ${code}, 'Fixture shade', 'maker_published', 'TEST FIXTURE shade card')
        RETURNING id`
    )[0]!.id;
  paintA = await colour('W302-A');
  paintB = await colour('W302-B');
});
afterAll(async () => {
  await h?.close();
});
beforeEach(async () => {
  const rl = await h.valkey.keys('rl:*');
  if (rl.length) await h.valkey.del(...rl);
});

describe('physical sample approval (W3.02)', () => {
  it('AC-01, AC-04: only the homeowner approves; one approvals row; the line locks', async () => {
    const lineId = await newLine();
    expect((await lineOf(lineId)).sample_state).toBe('none');
    const sample = await requestSample(lineId);
    expect(sample.state).toBe('requested');
    // Asking again answers the same open sample.
    expect((await requestSample(lineId)).id).toBe(sample.id);
    const file = await photo(pro.userId);
    const rec = SpecSample.parse((await record(lineId, sample.id, file).expect(200)).body);
    expect(rec).toMatchObject({
      state: 'recorded',
      note: 'North wall, morning light',
      stale: false,
    });

    // AC-04: the professional who recorded it cannot approve; a viewer cannot either.
    expect(errorOf((await decide(sample.id, 'approved', pro.token).expect(403)).body).code).toBe(
      'FORBIDDEN',
    );
    await decide(sample.id, 'approved', viewer.token).expect(403);
    expect(await approvalsOf(sample.id)).toHaveLength(0);

    const made = Approval.parse((await decide(sample.id, 'approved').expect(201)).body);
    expect(made).toMatchObject({ subject_kind: 'sample', scope: 'material', decision: 'approved' });
    const [{ content_hash: lineHash } = { content_hash: '' }] = await h.db.sql<
      { content_hash: string }[]
    >`SELECT content_hash FROM spec_samples WHERE id = ${sample.id}`;
    const expected = createHash('sha256')
      .update(
        canonicalJson(
          sampleSnapshot({
            sample_id: sample.id,
            line_id: lineId,
            file_id: file,
            line_hash: lineHash,
          }),
        ),
      )
      .digest('hex');
    const rows = await approvalsOf(sample.id);
    expect(rows).toEqual([
      {
        decision: 'approved',
        scope: 'material',
        approver_user_id: ho.userId,
        content_hash: expected,
      },
    ]);
    const after = await lineOf(lineId);
    expect(after.state).toBe('locked');
    expect(after.sample_state).toBe('approved');
    expect(after.sample?.approval?.approver_name).toBe('Priya Kapoor');
    // The lock route answers a locked line as it is; the line cannot change.
    await as(pro.token)
      .post(`${lineUrl(lineId)}/lock`)
      .expect(200);
    await decide(sample.id, 'approved').expect(409);
    // The history on the project shows it.
    const history = ApprovalList.parse(
      (await as(ho.token).get(`/home-projects/${projectId}/approvals`).expect(200)).body,
    ).data;
    expect(history.some((a) => a.subject_id === sample.id && a.decision === 'approved')).toBe(true);
    // The homeowner was told; then the professional.
    const [n] = await h.db.sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM notifications
       WHERE dedupe_key IN (${`sample:${sample.id}:recorded`}, ${`sample:${sample.id}:decided`})`;
    expect(n!.n).toBe(2);
  });

  it('AC-02: lock without an approved sample is SPEC_SAMPLE_REQUIRED and the line stays proposed', async () => {
    const lineId = await newLine();
    const r = await as(pro.token)
      .post(`${lineUrl(lineId)}/lock`)
      .expect(409);
    expect(errorOf(r.body).code).toBe('SPEC_SAMPLE_REQUIRED');
    expect((await lineOf(lineId)).state).toBe('proposed');
  });

  it('AC-03: approving a sample with no photo is SAMPLE_PHOTO_REQUIRED', async () => {
    const lineId = await newLine();
    const sample = await requestSample(lineId);
    const r = await decide(sample.id, 'approved').expect(409);
    expect(errorOf(r.body).code).toBe('SAMPLE_PHOTO_REQUIRED');
    expect(await approvalsOf(sample.id)).toHaveLength(0);
  });

  it('AC-05: a line changed after recording makes the sample stale', async () => {
    const lineId = await newLine();
    const sample = await requestSample(lineId);
    await record(lineId, sample.id, await photo(pro.userId)).expect(200);
    const before = await lineOf(lineId);
    await as(pro.token)
      .put(lineUrl(lineId), {
        subject_kind: 'wall_face',
        subject_id: wall,
        colour_id: paintB,
        requires_exact: true,
        state: 'proposed',
        expected_updated_at: before.updated_at,
      })
      .expect(200);
    expect((await lineOf(lineId)).sample?.stale).toBe(true);
    const r = await decide(sample.id, 'approved').expect(409);
    expect(errorOf(r.body).code).toBe('SAMPLE_STALE');
    // A new sample can be asked for the product now named.
    expect((await requestSample(lineId)).id).not.toBe(sample.id);
  });

  it('AC-06: after a rejection a new recording is a new row; the rejected one keeps its row', async () => {
    const lineId = await newLine();
    const first = await requestSample(lineId);
    await record(lineId, first.id, await photo(pro.userId)).expect(200);
    // A rejection needs a reason (contract).
    await decide(first.id, 'rejected', ho.token, { reason: undefined }).expect(400);
    await decide(first.id, 'rejected').expect(201);
    const seen = await lineOf(lineId);
    expect(seen.sample_state).toBe('rejected');
    expect(seen.sample?.reject_reason).toBe('Too yellow in daylight');
    const second = await requestSample(lineId);
    expect(second.id).not.toBe(first.id);
    await record(lineId, second.id, await photo(pro.userId)).expect(200);
    expect((await lineOf(lineId)).sample_state).toBe('recorded');
    expect((await approvalsOf(first.id)).map((a) => a.decision)).toEqual(['rejected']);
    const [n] = await h.db.sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM spec_samples WHERE line_id = ${lineId}`;
    expect(n!.n).toBe(2);
  });

  it('AC-07: a retried recording with the same photo is answered once; another photo is refused', async () => {
    const lineId = await newLine();
    const sample = await requestSample(lineId);
    const file = await photo(pro.userId);
    await record(lineId, sample.id, file).expect(200);
    const again = SpecSample.parse((await record(lineId, sample.id, file).expect(200)).body);
    expect(again.id).toBe(sample.id);
    const r = await record(lineId, sample.id, await photo(pro.userId)).expect(409);
    expect(errorOf(r.body).code).toBe('SAMPLE_ALREADY_RECORDED');
    const [n] = await h.db.sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM spec_samples WHERE line_id = ${lineId}`;
    expect(n!.n).toBe(1);
  });

  it('AC-08: an approved sample and its approval row cannot be deleted or changed', async () => {
    const lineId = await newLine();
    const sample = await requestSample(lineId);
    const file = await photo(pro.userId);
    await record(lineId, sample.id, file).expect(200);
    await decide(sample.id, 'approved').expect(201);
    await expect(h.db.sql`DELETE FROM spec_samples WHERE id = ${sample.id}`).rejects.toThrow(
      /deleted only with its plan/,
    );
    await expect(
      h.db.sql`UPDATE approvals SET decision = 'rejected' WHERE subject_id = ${sample.id}`,
    ).rejects.toThrow(/append-only/);
    await expect(h.db.sql`DELETE FROM approvals WHERE subject_id = ${sample.id}`).rejects.toThrow(
      /never deleted/,
    );
    // The photo cannot be removed through the files route either.
    const r = await request(server()).delete(`${API}/files/${file}`).set(bearer(pro.token));
    expect(errorOf(r.body).code).toBe('FILE_IN_USE');
    expect((await approvalsOf(sample.id)).map((a) => a.decision)).toEqual(['approved']);
  });

  it('refuses a photo that is not the recorder own spec_sample upload, and a viewer', async () => {
    const lineId = await newLine();
    const sample = await requestSample(lineId);
    const theirs = await photo(ho.userId);
    expect(errorOf((await record(lineId, sample.id, theirs).expect(422)).body).code).toBe(
      'FILE_NOT_ALLOWED',
    );
    const wrongPurpose = await photo(pro.userId, 'site_photo');
    await record(lineId, sample.id, wrongPurpose).expect(422);
    await as(viewer.token)
      .post(`${lineUrl(lineId)}/samples`)
      .expect(403);
    // A line with samples is never removed.
    const del = await request(server())
      .delete(`${API}${lineUrl(lineId)}`)
      .set(bearer(pro.token));
    expect(errorOf(del.body).code).toBe('SPEC_HAS_SAMPLES');
  });

  it('refuses a sample on a plan outside a project (SAMPLE_NO_PROJECT)', async () => {
    const s = applyPlanCommand(createBlankPlan('Loose plan'), {
      type: 'add_rect_room',
      x_mm: 0,
      y_mm: 0,
      w_mm: 3_000,
      h_mm: 3_000,
      name: 'Bed',
      room_type: 'bedroom',
    });
    const loose = PlanDetail.parse(
      (await as(ho.token).post('/plans', { scene: s }).expect(201)).body,
    );
    // A plan may be filed into a project on save; this one is made loose (0048 allows null).
    await h.db.sql`UPDATE home_plans SET project_id = NULL WHERE id = ${loose.id}`;
    const id = randomUUID();
    await as(ho.token)
      .put(`/plans/${loose.id}/specification/lines/${id}`, {
        subject_kind: 'wall_face',
        subject_id: specSubjects(s).find((x) => x.kind === 'wall_face')!.id,
        colour_id: paintA,
        requires_exact: true,
        state: 'proposed',
      })
      .expect(200);
    const r = await as(ho.token)
      .post(`/plans/${loose.id}/specification/lines/${id}/samples`)
      .expect(409);
    expect(errorOf(r.body).code).toBe('SAMPLE_NO_PROJECT');
  });
});
