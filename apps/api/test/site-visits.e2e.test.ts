import { randomUUID } from 'node:crypto';
import {
  ErrorEnvelope,
  ExecutionApprovalState,
  PlanDetail,
  PlanReviewSummary,
  SiteVisitDetail,
  SiteVisitList,
  SiteVisitSubmitted,
  SiteVisitSummary,
  type PlanScene,
} from '@tatva/contracts';
import { applyPlanCommand, createBlankPlan } from '@tatva/design';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { conversationKit } from './conversations';
import { createHarness, type Harness } from './harness';
import { bearer } from './member';

/**
 * BF-141 running DS-055: site visits (SD-10 A, the reviewing professional) and two-party execution
 * approval (SD-11 B). Only the visit submit writes `site_verified`, on in-tolerance walls only, as
 * a new version; the review carries to that version by its geometry fingerprint; approval needs
 * both people and never carries forward.
 */
let h: Harness;
let k: ReturnType<typeof conversationKit>;
let ho: { token: string; userId: string };
let pro: { token: string; userId: string; proId: string };
let other: { token: string; userId: string; proId: string };
const server = () => h.app.getHttpServer();
const codeOf = (body: unknown) => ErrorEnvelope.parse(body).error.code;
const as = (t: string) => ({
  get: (p: string) => request(server()).get(p).set(bearer(t)),
  post: (p: string, b: object = {}) =>
    request(server()).post(p).set(bearer(t)).set('Idempotency-Key', randomUUID()).send(b),
  put: (p: string, b: object) => request(server()).put(p).set(bearer(t)).send(b),
});
const setFlag = (key: string, value: unknown) =>
  h.db.sql`UPDATE settings SET value = ${JSON.stringify(value)}::jsonb WHERE key = ${key}`;

function box(): PlanScene {
  return applyPlanCommand(createBlankPlan('Site home'), {
    type: 'add_rect_room',
    x_mm: 0,
    y_mm: 0,
    w_mm: 4_000,
    h_mm: 3_500,
    name: 'Bedroom',
    room_type: 'bedroom',
  });
}

async function photo(owner: string, purpose = 'site_photo'): Promise<string> {
  const [f] = await h.db.sql<{ id: string }[]>`
    INSERT INTO files (owner_user_id, purpose, storage_key, mime, size_bytes, upload_completed_at, exif_stripped)
    VALUES (${owner}, ${purpose}::file_purpose, ${`incoming/${randomUUID()}`}, 'image/jpeg', 10, now(), true)
    RETURNING id`;
  return f!.id;
}

/** A plan with a submitted review by `pro` of version 1. */
async function reviewedPlan(): Promise<{ plan: PlanDetail; reviewId: string }> {
  const plan = PlanDetail.parse(
    (await as(ho.token).post('/api/v1/plans', { scene: box() }).expect(201)).body,
  );
  const r = PlanReviewSummary.parse(
    (
      await as(ho.token)
        .post(`/api/v1/plans/${plan.id}/reviews`, {
          professional_id: pro.proId,
          version: 1,
          scope: ['layout'],
        })
        .expect(201)
    ).body,
  );
  await as(pro.token)
    .post(`/api/v1/plan-reviews/${r.id}/submit`, {
      outcome: 'no_concerns',
      summary: 'Fine.',
      confirm: true,
    })
    .expect(200);
  return { plan, reviewId: r.id };
}

beforeAll(async () => {
  h = await createHarness({ valkeyDb: 15 });
  k = conversationKit(h, '9762');
  ho = await k.homeowner('Asha Rao', 'homeowner');
  pro = await k.verifiedPro('Meera Rao');
  other = await k.verifiedPro('Other Pro');
  await h.valkey.flushdb();
  await setFlag('features.plan_studio', { enabled: true });
  await setFlag('features.plan_review', { enabled: true });
  await setFlag('features.plan_site_visit', { enabled: true });
  await setFlag('features.plan_execution_approval', { enabled: true });
  await h.db.sql`UPDATE professionals SET coa_registration_no = 'CA/2010/1', coa_checked_at = now()
                  WHERE id IN (${pro.proId}, ${other.proId})`;
  await k.enquire(ho.token, pro.proId);
  await setFlag('limits.plan_review', {
    open_requests_per_plan: 3,
    requests_per_owner_per_day: 100,
    comments_per_review: 200,
    request_expiry_days: 14,
    review_expiry_days: 365,
  });
});
afterAll(async () => {
  for (const key of [
    'features.plan_review',
    'features.plan_site_visit',
    'features.plan_execution_approval',
  ])
    await setFlag(key, { enabled: false });
  await h?.close();
});

describe('site visits (DS-055)', () => {
  it('is 404 while switched off; only the reviewing professional may visit (SD-10 A)', async () => {
    const { plan } = await reviewedPlan();
    await setFlag('features.plan_site_visit', { enabled: false });
    await as(ho.token)
      .post(`/api/v1/plans/${plan.id}/site-visits`, { professional_id: pro.proId, version: 1 })
      .expect(404);
    await setFlag('features.plan_site_visit', { enabled: true });
    const notReviewer = await as(ho.token).post(`/api/v1/plans/${plan.id}/site-visits`, {
      professional_id: other.proId,
      version: 1,
    });
    expect(codeOf(notReviewer.body)).toBe('PLAN_SITE_NOT_ELIGIBLE');
    await setFlag('plan_site_visit.eligibility', { policy: 'nobody' });
    const nobody = await as(ho.token).post(`/api/v1/plans/${plan.id}/site-visits`, {
      professional_id: pro.proId,
      version: 1,
    });
    expect(codeOf(nobody.body)).toBe('PLAN_SITE_NOT_ELIGIBLE');
    await setFlag('plan_site_visit.eligibility', {
      policy: 'reviewer',
      reviewer_policy: 'verified_with_checked_registration',
    });
  });

  it('measures, refuses a wrong photo, submits: site_verified only within tolerance, and the step', async () => {
    const { plan, reviewId } = await reviewedPlan();
    const visit = SiteVisitSummary.parse(
      (
        await as(ho.token)
          .post(`/api/v1/plans/${plan.id}/site-visits`, { professional_id: pro.proId, version: 1 })
          .expect(201)
      ).body,
    );
    const dup = await as(ho.token).post(`/api/v1/plans/${plan.id}/site-visits`, {
      professional_id: pro.proId,
      version: 1,
    });
    expect(codeOf(dup.body)).toBe('PLAN_SITE_DUPLICATE');
    await as(other.token).get(`/api/v1/site-visits/${visit.id}`).expect(404);
    const detail = SiteVisitDetail.parse(
      (await as(pro.token).get(`/api/v1/site-visits/${visit.id}`).expect(200)).body,
    );
    expect(detail.walls).toHaveLength(4);
    expect(detail.walls[0]!.rooms).toEqual(['Bedroom']);

    const wrong = await photo(pro.userId, 'message');
    const refused = await as(pro.token).put(`/api/v1/site-visits/${visit.id}/measurements`, {
      measurements: [
        { element_id: detail.walls[0]!.wall_id, measured_mm: 4_000, photo_file_ids: [wrong] },
      ],
    });
    expect(codeOf(refused.body)).toBe('PLAN_SITE_MEASUREMENT_INVALID');
    const unknown = await as(pro.token).put(`/api/v1/site-visits/${visit.id}/measurements`, {
      measurements: [{ element_id: 'nope', measured_mm: 4_000, photo_file_ids: [] }],
    });
    expect(codeOf(unknown.body)).toBe('PLAN_SITE_MEASUREMENT_INVALID');

    // Three walls within tolerance, one 300 mm out.
    const measurements = [];
    for (const [i, w] of detail.walls.entries())
      measurements.push({
        element_id: w.wall_id,
        measured_mm: w.drawn_mm + (i === 3 ? 300 : 5),
        photo_file_ids: [await photo(pro.userId)],
      });
    await as(pro.token)
      .put(`/api/v1/site-visits/${visit.id}/measurements`, { measurements })
      .expect(200);
    await as(pro.token).post(`/api/v1/site-visits/${visit.id}/submit`, {}).expect(400);
    const done = SiteVisitSubmitted.parse(
      (
        await as(pro.token)
          .post(`/api/v1/site-visits/${visit.id}/submit`, { confirm: true })
          .expect(200)
      ).body,
    );
    expect(done).toMatchObject({ result_version: 2, verified_count: 3, outside_count: 1 });
    expect(done.differences[0]!.difference_mm).toBe(300);

    const v2 = PlanDetail.parse(
      (await as(ho.token).get(`/api/v1/plans/${plan.id}`).expect(200)).body,
    );
    expect(v2.current_version).toBe(2);
    expect(v2.scene.walls.filter((w) => w.length.source === 'site_verified')).toHaveLength(3);
    // The review carries forward by fingerprint; one wall out of tolerance keeps the step unreached.
    expect(v2.ladder.find((s) => s.step === 'professionally_reviewed')!.reached).toBe(true);
    expect(v2.ladder.find((s) => s.step === 'site_verified')!.reached).toBe(false);
    const listed = SiteVisitList.parse(
      (await as(ho.token).get(`/api/v1/plans/${plan.id}/site-visits`).expect(200)).body,
    );
    expect(listed.items[0]!.differences).toHaveLength(4);
    const notReady = await as(ho.token).post(
      `/api/v1/plans/${plan.id}/execution-approval/approve`,
      {
        version: 2,
        confirm: true,
      },
    );
    expect(codeOf(notReady.body)).toBe('PLAN_APPROVAL_NOT_READY');
    expect(reviewId).toBeTruthy();
  });

  it('a client claim of site_verified is stored as sensor, even after a submitted visit', async () => {
    const { plan } = await reviewedPlan();
    const claimed = {
      ...plan.scene,
      walls: plan.scene.walls.map((w) => ({
        ...w,
        length: { ...w.length, source: 'site_verified' as const },
      })),
    };
    const saved = PlanDetail.parse(
      (
        await as(ho.token)
          .put(`/api/v1/plans/${plan.id}`, { base_version: 1, scene: claimed })
          .expect(200)
      ).body,
    );
    expect(saved.scene.walls.every((w) => w.length.source === 'sensor')).toBe(true);
  });

  it('a stale version is refused on submit', async () => {
    const { plan } = await reviewedPlan();
    const visit = SiteVisitSummary.parse(
      (
        await as(ho.token)
          .post(`/api/v1/plans/${plan.id}/site-visits`, { professional_id: pro.proId, version: 1 })
          .expect(201)
      ).body,
    );
    const detail = SiteVisitDetail.parse(
      (await as(pro.token).get(`/api/v1/site-visits/${visit.id}`).expect(200)).body,
    );
    await as(pro.token)
      .put(`/api/v1/site-visits/${visit.id}/measurements`, {
        measurements: [
          {
            element_id: detail.walls[0]!.wall_id,
            measured_mm: detail.walls[0]!.drawn_mm,
            photo_file_ids: [await photo(pro.userId)],
          },
        ],
      })
      .expect(200);
    await as(ho.token)
      .put(`/api/v1/plans/${plan.id}`, {
        base_version: 1,
        scene: { ...plan.scene, name: 'Moved on' },
      })
      .expect(200);
    const stale = await as(pro.token).post(`/api/v1/site-visits/${visit.id}/submit`, {
      confirm: true,
    });
    expect(codeOf(stale.body)).toBe('PLAN_SITE_VERSION_STALE');
  });
});

describe('execution approval (DS-055, SD-11 B)', () => {
  async function verifiedPlan() {
    const { plan, reviewId } = await reviewedPlan();
    const visit = SiteVisitSummary.parse(
      (
        await as(ho.token)
          .post(`/api/v1/plans/${plan.id}/site-visits`, { professional_id: pro.proId, version: 1 })
          .expect(201)
      ).body,
    );
    const detail = SiteVisitDetail.parse(
      (await as(pro.token).get(`/api/v1/site-visits/${visit.id}`).expect(200)).body,
    );
    const measurements = [];
    for (const w of detail.walls)
      measurements.push({
        element_id: w.wall_id,
        measured_mm: w.drawn_mm,
        photo_file_ids: [await photo(pro.userId)],
      });
    await as(pro.token)
      .put(`/api/v1/site-visits/${visit.id}/measurements`, { measurements })
      .expect(200);
    await as(pro.token)
      .post(`/api/v1/site-visits/${visit.id}/submit`, { confirm: true })
      .expect(200);
    return { planId: plan.id, reviewId };
  }

  it('is complete only when both act; withdraw before; locked after; a new version lapses it', async () => {
    const { planId, reviewId } = await verifiedPlan();
    const v2 = PlanDetail.parse(
      (await as(ho.token).get(`/api/v1/plans/${planId}`).expect(200)).body,
    );
    expect(v2.ladder.find((s) => s.step === 'site_verified')!.reached).toBe(true);
    const state = ExecutionApprovalState.parse(
      (await as(ho.token).get(`/api/v1/plans/${planId}/execution-approval`).expect(200)).body,
    );
    expect(state).toMatchObject({ ready: true, version: 2, completed_at: null });
    expect(state.wording).toMatch(/^\[COUNSEL\]/);

    await as(ho.token)
      .post(`/api/v1/plans/${planId}/execution-approval/approve`, { version: 2 })
      .expect(400);
    const ownerOnly = ExecutionApprovalState.parse(
      (
        await as(ho.token)
          .post(`/api/v1/plans/${planId}/execution-approval/approve`, { version: 2, confirm: true })
          .expect(200)
      ).body,
    );
    expect(ownerOnly.completed_at).toBeNull();
    expect(ownerOnly.owner.approved_at).not.toBeNull();
    const notStep = PlanDetail.parse(
      (await as(ho.token).get(`/api/v1/plans/${planId}`).expect(200)).body,
    );
    expect(notStep.ladder.find((s) => s.step === 'execution_approved')!.reached).toBe(false);
    // W0.04: approving the approved version again changes nothing, here or in the approvals record.
    await as(ho.token)
      .post(`/api/v1/plans/${planId}/execution-approval/approve`, { version: 2, confirm: true })
      .expect(200);
    // The owner withdraws before completion, then approves again.
    await as(ho.token)
      .post(`/api/v1/plans/${planId}/execution-approval/withdraw`, { version: 2 })
      .expect(200);
    await as(ho.token)
      .post(`/api/v1/plans/${planId}/execution-approval/approve`, { version: 2, confirm: true })
      .expect(200);
    // Another professional cannot act for the reviewer.
    await as(other.token)
      .post(`/api/v1/plan-reviews/${reviewId}/execution-approval/approve`, {
        version: 2,
        confirm: true,
      })
      .expect(404);
    const both = ExecutionApprovalState.parse(
      (
        await as(pro.token)
          .post(`/api/v1/plan-reviews/${reviewId}/execution-approval/approve`, {
            version: 2,
            confirm: true,
          })
          .expect(200)
      ).body,
    );
    expect(both.completed_at).not.toBeNull();
    // W0.04 (AC-02, AC-06): one approvals row per decision; the owner's (homeowner) and the
    // reviewer's (professional) rows of one plan version stand side by side.
    const rows = await h.db.sql<{ decision: string; approver_role: string; version: number }[]>`
      SELECT decision, approver_role, subject_version AS version FROM approvals
       WHERE subject_kind = 'execution' AND subject_id = ${planId} ORDER BY decided_at`;
    expect(rows.map((r) => [r.approver_role, r.decision, r.version])).toEqual([
      ['homeowner', 'approved', 2],
      ['homeowner', 'withdrawn', 2],
      ['homeowner', 'approved', 2],
      ['professional', 'approved', 2],
    ]);
    const step = PlanDetail.parse(
      (await as(ho.token).get(`/api/v1/plans/${planId}`).expect(200)).body,
    );
    expect(step.ladder.find((s) => s.step === 'execution_approved')!.reached).toBe(true);
    expect(step.status).toBe('execution_approved');
    const locked = await as(ho.token).post(`/api/v1/plans/${planId}/execution-approval/withdraw`, {
      version: 2,
    });
    expect(codeOf(locked.body)).toBe('PLAN_APPROVAL_LOCKED');
    // A new version lapses it (approval never carries forward).
    const saved = PlanDetail.parse(
      (
        await as(ho.token)
          .put(`/api/v1/plans/${planId}`, {
            base_version: 2,
            scene: { ...step.scene, name: 'Next' },
          })
          .expect(200)
      ).body,
    );
    expect(saved.ladder.find((s) => s.step === 'execution_approved')!.reached).toBe(false);
    const [audit] = await h.db.sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM audit_log WHERE action = 'execution_approval.approve'`;
    expect(audit!.n).toBeGreaterThanOrEqual(2);
  });

  it('W0.04: a withdrawal voids the other party too, recorded in their name with the reason', async () => {
    const { planId, reviewId } = await verifiedPlan();
    await as(pro.token)
      .post(`/api/v1/plan-reviews/${reviewId}/execution-approval/approve`, {
        version: 2,
        confirm: true,
      })
      .expect(200);
    await as(ho.token)
      .post(`/api/v1/plans/${planId}/execution-approval/withdraw`, { version: 2 })
      .expect(200);
    const rows = await h.db.sql<
      { role: string; decision: string; approver: string; wording: string }[]
    >`
      SELECT approver_role AS role, decision, approver_user_id AS approver, wording FROM approvals
       WHERE subject_kind = 'execution' AND subject_id = ${planId} ORDER BY decided_at`;
    expect(rows).toEqual([
      { role: 'professional', decision: 'approved', approver: pro.userId, wording: '' },
      {
        role: 'professional',
        decision: 'withdrawn',
        approver: pro.userId,
        wording: 'Withdrawn because the other party withdrew the approval.',
      },
    ]);
    const [audit] = await h.db.sql<{ actor_id: string }[]>`
      SELECT actor_id FROM audit_log WHERE action = 'approval.record'
       AND after->>'subject_id' = ${planId} AND after->>'decision' = 'withdrawn'`;
    expect(audit!.actor_id).toBe(ho.userId);
    // The reviewer approves again: a new approved row, not a duplicate.
    await as(pro.token)
      .post(`/api/v1/plan-reviews/${reviewId}/execution-approval/approve`, {
        version: 2,
        confirm: true,
      })
      .expect(200);
    const [again] = await h.db.sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM approvals
       WHERE subject_kind = 'execution' AND subject_id = ${planId} AND decision = 'approved'`;
    expect(again!.n).toBe(2);
  });

  it('the same person cannot be both parties (database CHECK as well as the service)', async () => {
    const { planId } = await verifiedPlan();
    await expect(
      h.db
        .sql`INSERT INTO execution_approvals (plan_id, version, owner_user_id, owner_name_snapshot,
                 reviewer_user_id, reviewer_name_snapshot, wording_version)
               VALUES (${planId}, 2, ${ho.userId}, 'Asha', ${ho.userId}, 'Asha', 'x')`,
    ).rejects.toThrow(/execution_approvals_two_people_ck/);
  });
});
