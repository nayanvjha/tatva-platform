import { randomUUID } from 'node:crypto';
import {
  ErrorEnvelope,
  PlanDetail,
  PlanReviewDetail,
  PlanReviewList,
  PlanReviewOwnerDetail,
  PlanReviewSummary,
  PlanValidationReport,
  ReviewCandidateList,
  ReviewComment,
  ReviewerRequestList,
  type PlanScene,
} from '@tatva/contracts';
import { applyPlanCommand, createBlankPlan, findingKey } from '@tatva/design';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { conversationKit } from './conversations';
import { createHarness, type Harness } from './harness';
import { bearer } from './member';

/**
 * BF-141 running DS-053 and DS-054: the validation report route, and professional review of one
 * plan version. Switch off is 404; eligibility (SD-09 C) is read from the stored professional; a
 * reviewer reads the named version only; the ladder step comes from a submitted review only.
 */
let h: Harness;
let k: ReturnType<typeof conversationKit>;
let ho: { token: string; userId: string };
let stranger: { token: string; userId: string };
let pro: { token: string; userId: string; proId: string };
let other: { token: string; userId: string; proId: string };
const server = () => h.app.getHttpServer();
const codeOf = (body: unknown) => ErrorEnvelope.parse(body).error.code;
const as = (t: string) => ({
  get: (p: string) => request(server()).get(p).set(bearer(t)),
  post: (p: string, b: object = {}) =>
    request(server()).post(p).set(bearer(t)).set('Idempotency-Key', randomUUID()).send(b),
  put: (p: string, b: object) => request(server()).put(p).set(bearer(t)).send(b),
  patch: (p: string, b: object) => request(server()).patch(p).set(bearer(t)).send(b),
  del: (p: string) => request(server()).delete(p).set(bearer(t)),
});
const setFlag = (key: string, value: unknown) =>
  h.db.sql`UPDATE settings SET value = ${JSON.stringify(value)}::jsonb WHERE key = ${key}`;

function scene(name: string): PlanScene {
  let p = createBlankPlan(name);
  p = applyPlanCommand(p, {
    type: 'add_rect_room',
    x_mm: 0,
    y_mm: 0,
    w_mm: 4_000,
    h_mm: 1_000,
    name: 'Passage',
    room_type: 'other',
  });
  return applyPlanCommand(p, {
    type: 'add_rect_room',
    x_mm: 0,
    y_mm: 1_000,
    w_mm: 4_000,
    h_mm: 3_500,
    name: 'Bedroom',
    room_type: 'bedroom',
  });
}

async function newPlan(name = 'Review home'): Promise<PlanDetail> {
  return PlanDetail.parse(
    (
      await as(ho.token)
        .post('/api/v1/plans', { scene: scene(name) })
        .expect(201)
    ).body,
  );
}

async function save(plan: PlanDetail): Promise<PlanDetail> {
  const next = { ...plan.scene, name: `${plan.scene.name} again` };
  return PlanDetail.parse(
    (
      await as(ho.token)
        .put(`/api/v1/plans/${plan.id}`, { base_version: plan.current_version, scene: next })
        .expect(200)
    ).body,
  );
}

const ask = (planId: string, body: object, token = ho.token) =>
  as(token).post(`/api/v1/plans/${planId}/reviews`, body);

beforeAll(async () => {
  h = await createHarness({ valkeyDb: 14 });
  k = conversationKit(h, '9761');
  ho = await k.homeowner('Asha Rao', 'homeowner');
  stranger = await k.homeowner('Ravi Kumar', 'homeowner');
  pro = await k.verifiedPro('Meera Rao');
  other = await k.verifiedPro('Other Pro');
  await h.valkey.flushdb();
  await setFlag('features.plan_studio', { enabled: true });
  await h.db
    .sql`UPDATE professionals SET coa_registration_no = 'CA/2010/12345', coa_checked_at = now()
                  WHERE id = ${pro.proId}`;
  await k.enquire(ho.token, pro.proId);
  await k.enquire(ho.token, other.proId);
});
afterAll(async () => {
  await setFlag('features.plan_review', { enabled: false });
  await h?.close();
});

describe('the validation report (DS-053)', () => {
  it('is read by the owner, recomputed, with the stored status; others get 404', async () => {
    const plan = await newPlan('Report home');
    const report = PlanValidationReport.parse(
      (await as(ho.token).get(`/api/v1/plans/${plan.id}/report`).expect(200)).body,
    );
    expect(report.rules_version).toBe('plan-rules-2026.11-v2');
    expect(report.stored_status).toBe(plan.status);
    expect(report.sections.some((s) => s.family === 'circulation')).toBe(true);
    expect(report.disclaimer).toMatch(/not a building approval/);
    await as(stranger.token).get(`/api/v1/plans/${plan.id}/report`).expect(404);
    await as(ho.token).get(`/api/v1/plans/${plan.id}/report?version=9`).expect(404);
    const saved = await save(plan);
    const old = PlanValidationReport.parse(
      (await as(ho.token).get(`/api/v1/plans/${saved.id}/report?version=1`).expect(200)).body,
    );
    expect(old.version).toBe(1);
    // The extended checks are stored with each new version (old versions keep theirs).
    expect(saved.findings.some((f) => f.rule_id === 'PL-CIRC-01')).toBe(true);
    await setFlag('features.plan_studio', { enabled: false });
    await as(ho.token).get(`/api/v1/plans/${plan.id}/report`).expect(404);
    await setFlag('features.plan_studio', { enabled: true });
  });
});

describe('professional review (DS-054)', () => {
  it('is 404 while switched off; candidates say so', async () => {
    const plan = await newPlan();
    await setFlag('features.plan_review', { enabled: false });
    const res = await ask(plan.id, { professional_id: pro.proId, version: 1, scope: ['layout'] });
    expect(res.status).toBe(404);
    const c = ReviewCandidateList.parse(
      (await as(ho.token).get(`/api/v1/plans/${plan.id}/review-candidates`).expect(200)).body,
    );
    expect(c.enabled).toBe(false);
    await setFlag('features.plan_review', { enabled: true });
  });

  it('refuses under policy nobody and an architect without a checked registration (SD-09 C)', async () => {
    const plan = await newPlan();
    await setFlag('plan_review.eligibility', { policy: 'nobody' });
    const nobody = await ask(plan.id, {
      professional_id: pro.proId,
      version: 1,
      scope: ['layout'],
    });
    expect(codeOf(nobody.body)).toBe('PLAN_REVIEW_NOT_ELIGIBLE');
    await setFlag('plan_review.eligibility', { policy: 'verified_with_checked_registration' });
    const unchecked = await ask(plan.id, {
      professional_id: other.proId,
      version: 1,
      scope: ['layout'],
    });
    expect(codeOf(unchecked.body)).toBe('PLAN_REVIEW_NOT_ELIGIBLE');
    const c = ReviewCandidateList.parse(
      (await as(ho.token).get(`/api/v1/plans/${plan.id}/review-candidates`).expect(200)).body,
    );
    expect(c.items.map((x) => x.professional_id)).toEqual([pro.proId]);
  });

  it('runs request, read, comment, submit; the ladder step on that version only; a save lapses it', async () => {
    await setFlag('features.plan_review', { enabled: true });
    const plan = await newPlan();
    const made = await ask(plan.id, {
      professional_id: pro.proId,
      version: 1,
      scope: ['layout', 'circulation'],
      note: 'Please look at the passage',
    });
    expect(made.status).toBe(201);
    const review = PlanReviewSummary.parse(made.body);
    expect(review).toMatchObject({ status: 'requested', reviewer_first_name: 'Meera' });
    expect(review.registration).toMatchObject({ body: 'coa', number: 'CA/2010/12345' });
    const dup = await ask(plan.id, { professional_id: pro.proId, version: 1, scope: ['layout'] });
    expect(codeOf(dup.body)).toBe('PLAN_REVIEW_DUPLICATE');
    // Notice to the reviewer, first name only.
    const [notice] = await h.db.sql<{ title: string }[]>`
      SELECT title FROM notifications WHERE user_id = ${pro.userId} AND event_code = 'NTF-79'`;
    expect(notice!.title).toBe('Asha asked you to review a plan');

    const list = ReviewerRequestList.parse(
      (await as(pro.token).get('/api/v1/plan-reviews').expect(200)).body,
    );
    expect(list.items.map((x) => x.id)).toContain(review.id);
    const detail = PlanReviewDetail.parse(
      (await as(pro.token).get(`/api/v1/plan-reviews/${review.id}`).expect(200)).body,
    );
    expect(detail.owner_first_name).toBe('Asha');
    expect(JSON.stringify(detail)).not.toMatch(/\+91/);
    await as(other.token).get(`/api/v1/plan-reviews/${review.id}`).expect(404);
    await as(stranger.token).get(`/api/v1/plan-reviews/${review.id}`).expect(403);

    // Comments: a finding key, an element and a point; a bad anchor is 422.
    const key = findingKey(detail.report.sections[0]!.findings[0]!);
    const c1 = ReviewComment.parse(
      (
        await as(pro.token)
          .post(`/api/v1/plan-reviews/${review.id}/comments`, {
            finding_key: key,
            body: 'Widen it',
          })
          .expect(201)
      ).body,
    );
    await as(pro.token)
      .post(`/api/v1/plan-reviews/${review.id}/comments`, {
        element_id: detail.scene.rooms[0]!.id,
        body: 'This room is fine',
      })
      .expect(201);
    await as(pro.token)
      .post(`/api/v1/plan-reviews/${review.id}/comments`, {
        point: { level_id: null, x_mm: 100, y_mm: 100 },
        body: 'Here',
      })
      .expect(201);
    const bad = await as(pro.token).post(`/api/v1/plan-reviews/${review.id}/comments`, {
      element_id: 'nope',
      body: 'x',
    });
    expect(codeOf(bad.body)).toBe('PLAN_REVIEW_ANCHOR_INVALID');
    // The owner sees no comments before submit.
    const before = PlanReviewOwnerDetail.parse(
      (await as(ho.token).get(`/api/v1/plans/${plan.id}/reviews/${review.id}`).expect(200)).body,
    );
    expect(before.comments).toEqual([]);
    expect(before.review.status).toBe('accepted');

    // Submit needs confirm: true.
    await as(pro.token)
      .post(`/api/v1/plan-reviews/${review.id}/submit`, { outcome: 'no_concerns', summary: 'Fine' })
      .expect(400);
    const submitted = PlanReviewSummary.parse(
      (
        await as(pro.token)
          .post(`/api/v1/plan-reviews/${review.id}/submit`, {
            outcome: 'minor_concerns',
            summary: 'Widen the passage.',
            confirm: true,
          })
          .expect(200)
      ).body,
    );
    expect(submitted.status).toBe('submitted');
    // Locked after submit.
    const late = await as(pro.token).patch(`/api/v1/plan-reviews/${review.id}/comments/${c1.id}`, {
      body: 'Changed',
    });
    expect(codeOf(late.body)).toBe('PLAN_REVIEW_STATE');

    const reached = PlanDetail.parse(
      (await as(ho.token).get(`/api/v1/plans/${plan.id}`).expect(200)).body,
    );
    expect(reached.ladder.find((s) => s.step === 'professionally_reviewed')!.reached).toBe(
      reached.ladder.find((s) => s.step === 'geometry_validated')!.reached,
    );
    const owned = PlanReviewList.parse(
      (await as(ho.token).get(`/api/v1/plans/${plan.id}/reviews`).expect(200)).body,
    );
    expect(owned.items[0]!.counts_now).toBe(true);
    const after = PlanReviewOwnerDetail.parse(
      (await as(ho.token).get(`/api/v1/plans/${plan.id}/reviews/${review.id}`).expect(200)).body,
    );
    expect(after.comments.map((c) => c.body)).toContain('Widen it');

    // A save makes a new version: the review lapses there.
    const saved = await save(reached);
    expect(saved.ladder.find((s) => s.step === 'professionally_reviewed')!.reached).toBe(false);
    const lapsed = PlanReviewList.parse(
      (await as(ho.token).get(`/api/v1/plans/${plan.id}/reviews`).expect(200)).body,
    );
    expect(lapsed.items[0]!.counts_now).toBe(false);
    // The reviewer still reads the reviewed version, never the new one.
    const still = PlanReviewDetail.parse(
      (await as(pro.token).get(`/api/v1/plan-reviews/${review.id}`).expect(200)).body,
    );
    expect(still.review.version).toBe(1);
  });

  it('major concerns do not reach the step; owner removal takes it off the ladder', async () => {
    const plan = await newPlan();
    const r = PlanReviewSummary.parse(
      (
        await ask(plan.id, { professional_id: pro.proId, version: 1, scope: ['layout'] }).expect(
          201,
        )
      ).body,
    );
    await as(pro.token)
      .post(`/api/v1/plan-reviews/${r.id}/submit`, {
        outcome: 'major_concerns',
        summary: 'Rework the plan.',
        confirm: true,
      })
      .expect(200);
    const d = PlanDetail.parse(
      (await as(ho.token).get(`/api/v1/plans/${plan.id}`).expect(200)).body,
    );
    expect(d.ladder.find((s) => s.step === 'professionally_reviewed')!.reached).toBe(false);
    await as(ho.token).post(`/api/v1/plans/${plan.id}/reviews/${r.id}/remove`).expect(200);
    const again = await as(ho.token).post(`/api/v1/plans/${plan.id}/reviews/${r.id}/remove`);
    expect(codeOf(again.body)).toBe('PLAN_REVIEW_STATE');
  });

  it('withdraw and expiry end access; a block refuses; a client cannot send reviews', async () => {
    const plan = await newPlan();
    const r = PlanReviewSummary.parse(
      (
        await ask(plan.id, { professional_id: pro.proId, version: 1, scope: ['layout'] }).expect(
          201,
        )
      ).body,
    );
    await as(ho.token).post(`/api/v1/plans/${plan.id}/reviews/${r.id}/withdraw`).expect(200);
    await as(pro.token).get(`/api/v1/plan-reviews/${r.id}`).expect(404);

    const r2 = PlanReviewSummary.parse(
      (
        await ask(plan.id, { professional_id: pro.proId, version: 1, scope: ['stairs'] }).expect(
          201,
        )
      ).body,
    );
    await h.db
      .sql`UPDATE plan_reviews SET request_expires_at = now() - interval '1 minute' WHERE id = ${r2.id}`;
    const expired = await as(pro.token).get(`/api/v1/plan-reviews/${r2.id}`);
    expect(expired.status).toBe(410);
    expect(codeOf(expired.body)).toBe('PLAN_REVIEW_EXPIRED');

    await h.db
      .sql`INSERT INTO blocks (blocker_user_id, blocked_user_id) VALUES (${pro.userId}, ${ho.userId})`;
    const blocked = await ask(plan.id, {
      professional_id: pro.proId,
      version: 1,
      scope: ['layout'],
    });
    expect(codeOf(blocked.body)).toBe('PLAN_REVIEW_NOT_ELIGIBLE');
    await h.db.sql`DELETE FROM blocks WHERE blocker_user_id = ${pro.userId}`;

    // A client-sent review entry is dropped on save (D-PS-22).
    const sent = {
      ...plan.scene,
      reviews: [
        {
          step: 'professionally_reviewed' as const,
          by_user_id: null,
          by_name: 'Me',
          at: '2026-11-16T00:00:00.000Z',
          version: 2,
          note: null,
        },
      ],
    };
    const saved = PlanDetail.parse(
      (
        await as(ho.token)
          .put(`/api/v1/plans/${plan.id}`, { base_version: 1, scene: sent })
          .expect(200)
      ).body,
    );
    expect(saved.ladder.find((s) => s.step === 'professionally_reviewed')!.reached).toBe(false);
  });
});
