import { randomUUID } from 'node:crypto';
import {
  GeometryJob,
  GeometryJobList,
  PartProposalResult,
  PartSpec,
  PART_EXPORT_LABELS,
  PlanDetail,
  PlanExport,
  type PlanFurniture,
  PlanScene,
} from '@tatva/contracts';
import {
  applyPlanCommands,
  compilePart,
  createBlankPlan,
  createTsBoxExecutor,
  parseGlb,
  specHash,
} from '@tatva/design';
import { GEOM_EVAL_JOB, GEOM_EXPORT_JOB, type Storage } from '@tatva/storage';
import type { Queue } from 'bullmq';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { AI_JOBS, EXPORT_JOBS, STORAGE } from '../src/infra/infra.module';
import { conversationKit, errorOf } from './conversations';
import { createHarness, type Harness } from './harness';
import { bearer } from './member';

/**
 * AHS-P02.4: the geometry preview routes against the real database and queue. 404 with the switch
 * off, FORBIDDEN for a viewer, NOT_FOUND for a stranger, one row and one queued job for concurrent
 * requests, a cache hit answered 200, cancel, and the preview redirect. The worker side is
 * `apps/worker/test/geom-eval.test.ts`.
 *
 * AHS-P03.4: the plan GLB export uses a finished build of the piece's current spec, and draws the
 * box with "Updating 3D" or "3D check failed" otherwise; with the switch off it never looks.
 *
 * AHS-P02.9: these cases run with `geometry.executor_enabled` on (Manifold rows), as before the
 * switch existed; seed 129 leaves it off. The last block covers the switch itself, the kill
 * switch, the pauses and the envelope at enqueue.
 */
let h: Harness;
let k: ReturnType<typeof conversationKit>;
let owner: { token: string; userId: string };
let viewer: { token: string; userId: string };
let stranger: { token: string; userId: string };
let queue: Queue;

const server = () => k.server();
function fails(res: request.Response, status: number, code: string) {
  expect(res.status, JSON.stringify(res.body)).toBe(status);
  expect(errorOf(res.body).code).toBe(code);
}
const setSwitch = (key: string, value: object) =>
  h.db.sql`UPDATE settings SET value = value || ${JSON.stringify(value)}::jsonb WHERE key = ${key}`;
/** Writes a whole settings value (a boolean, a list or a number), adding the row if absent. */
const setValue = (key: string, value: unknown) =>
  h.db.sql`INSERT INTO settings (key, value, description)
           VALUES (${key}, ${JSON.stringify(value)}::jsonb, 'test')
           ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`;

function scene(): PlanScene {
  const p = applyPlanCommands(createBlankPlan('Dining flat'), [
    {
      type: 'add_rect_room',
      x_mm: 0,
      y_mm: 0,
      w_mm: 5_000,
      h_mm: 4_000,
      name: 'Dining',
      room_type: 'living',
    },
  ]);
  const table: PlanFurniture = {
    id: 'table_1',
    level_id: p.levels[0]!.id,
    item: { kind: 'generic', ref: 'dining_table', variant_ref: null, label: 'Table' },
    category: 'dining_table',
    x_mm: 2_500,
    y_mm: 2_000,
    rotation_deg: 0,
    size: {
      width_mm: 1_200,
      depth_mm: 600,
      height_mm: 750,
      source: 'generic_standard',
      note: null,
    },
    elevation_mm: 0,
    front_access: 'none',
    floor_layer: false,
    layer_id: null,
    locked: false,
  };
  return PlanScene.parse({ ...p, furniture: [table] });
}

/** A plan whose table has a part spec at version 2 (set through the part route). */
async function plan(height: number): Promise<string> {
  const p = PlanDetail.parse(
    (
      await request(server())
        .post('/api/v1/plans')
        .set(bearer(owner.token))
        .send({ scene: scene() })
        .expect(201)
    ).body,
  );
  await h.db.sql`INSERT INTO plan_members (plan_id, user_id, role, status, invited_by)
                 VALUES (${p.id}, ${viewer.userId}, 'viewer', 'active', ${owner.userId})`;
  await request(server())
    .post(`/api/v1/plans/${p.id}/parts/apply`)
    .set(bearer(owner.token))
    .set('Idempotency-Key', randomUUID())
    .send({
      base_version: 1,
      object_id: 'table_1',
      commands: [
        {
          type: 'set_part_spec',
          furniture_id: 'table_1',
          family: 'table',
          params: { overall_width: 1200, overall_depth: 600, table_height: height },
        },
      ],
    })
    .expect(200);
  return p.id;
}

const post = (token: string, planId: string, body: object = { version: 2, object_id: 'table_1' }) =>
  request(server()).post(`/api/v1/plans/${planId}/geometry-jobs`).set(bearer(token)).send(body);
const geomJobs = async () =>
  (await queue.getJobs(['waiting', 'delayed', 'active', 'prioritized'])).filter(
    (j) => j.name === GEOM_EVAL_JOB,
  );

/**
 * AHS-P02.7: a stored Tatva AI proposal for `table_1` at version 2, as `PlanPartAiService` stores
 * it (`ai_runs.output.part_proposal`, the proposal id is the run id). Written directly, so these
 * cases need no model route; the propose path itself is `plan-part-proposals.e2e.test.ts`.
 */
async function proposal(
  planId: string,
  height: number,
  opts: { user?: string; expiresInMs?: number } = {},
): Promise<string> {
  const [r] = await h.db.sql<{ id: string }[]>`
    INSERT INTO ai_runs (user_id, capability, status, provider, model_id, region, prompt_version,
                         input_hash, input_file_ids, params, consent_version, data_left_india)
    VALUES (${opts.user ?? owner.userId}, 'part_model'::ai_capability, 'done'::ai_run_status, 'fake',
            'fake-1', 'local', 'p1', ${'b'.repeat(64)}, '{}'::uuid[],
            ${JSON.stringify({ plan_id: planId, base_version: 2, object_id: 'table_1' })}::jsonb,
            'ai-processing-0', false)
    RETURNING id`;
  // The spec the design package computes for the table at this height (as a proposal's spec is).
  const full = PartSpec.parse(
    applyPlanCommands(scene(), [
      {
        type: 'set_part_spec',
        furniture_id: 'table_1',
        family: 'table',
        params: { overall_width: 1200, overall_depth: 600, table_height: height },
      },
    ]).furniture[0]!.part_spec,
  );
  const result = PartProposalResult.parse({
    kind: 'proposal',
    proposal: {
      proposal_id: r!.id,
      plan_id: planId,
      base_version: 2,
      object_id: 'table_1',
      spec: full,
      spec_hash: await specHash(full),
      diff: [],
      missing: [],
      expires_at: new Date(Date.now() + (opts.expiresInMs ?? 30 * 60_000)).toISOString(),
    },
    summary: 'A lower table.',
  });
  await h.db.sql`UPDATE ai_runs SET output = ${JSON.stringify({ part_proposal: result })}::jsonb
                  WHERE id = ${r!.id}`;
  return r!.id;
}

beforeAll(async () => {
  h = await createHarness({ valkeyDb: 13 });
  k = conversationKit(h, '98135');
  queue = h.app.get<Queue>(AI_JOBS);
  await setSwitch('features.plan_studio', { enabled: true });
  await setValue('geometry.executor_enabled', true);
  // AHS-P02.9 adds cases: room above the L-PLAN bucket (60 a minute) for this file's requests.
  await setSwitch('limits.rate', { design_write_per_min: 600 });
  owner = await k.homeowner('Asha Rao', 'homeowner');
  viewer = await k.homeowner('Kabir Shah', 'homeowner');
  stranger = await k.homeowner('Ravi Kumar', 'homeowner');
});
afterAll(async () => {
  await setSwitch('features.part_model', { enabled: false });
  await h?.close();
});

describe('geometry previews (AHS-P02.4)', () => {
  it('answers 404 on every route with part_model off, and queues nothing', async () => {
    await setSwitch('features.part_model', { enabled: true });
    const id = await plan(750);
    await setSwitch('features.part_model', { enabled: false });
    const jid = randomUUID();
    fails(await post(owner.token, id), 404, 'NOT_FOUND');
    fails(
      await request(server()).get(`/api/v1/plans/${id}/geometry-jobs`).set(bearer(owner.token)),
      404,
      'NOT_FOUND',
    );
    fails(
      await request(server())
        .get(`/api/v1/plans/${id}/geometry-jobs/${jid}`)
        .set(bearer(owner.token)),
      404,
      'NOT_FOUND',
    );
    fails(
      await request(server())
        .delete(`/api/v1/plans/${id}/geometry-jobs/${jid}`)
        .set(bearer(owner.token)),
      404,
      'NOT_FOUND',
    );
    fails(
      await request(server())
        .get(`/api/v1/plans/${id}/parts/table_1/preview.glb`)
        .set(bearer(owner.token)),
      404,
      'NOT_FOUND',
    );
    const [n] = await h.db.sql<{ n: number }[]>`SELECT count(*)::int AS n FROM geometry_jobs`;
    expect(n!.n).toBe(0);
    expect(await geomJobs()).toEqual([]);
    await setSwitch('features.part_model', { enabled: true });
  });

  it('queues one job for concurrent requests and never carries a program', async () => {
    const id = await plan(740);
    const answers = await Promise.all([1, 2, 3].map(() => post(owner.token, id)));
    for (const a of answers) expect(a.status).toBe(202);
    const ids = new Set(answers.map((a) => GeometryJob.parse(a.body).job_id));
    expect(ids.size).toBe(1);
    const jobs = await geomJobs();
    expect(jobs).toHaveLength(1);
    expect(Object.keys(jobs[0]!.data as object).sort()).toEqual([
      'geometry_job_id',
      'limits',
      'object_id',
      'outputs',
      'plan_id',
      'plan_version',
      'run_id',
      'spec_hash',
    ]);
    expect(answers[0]!.headers['cache-control']).toContain('no-store');
    await queue.drain(true);
  });

  it('refuses a viewer, hides the plan from a stranger, and refuses a body with a spec', async () => {
    const id = await plan(730);
    fails(await post(viewer.token, id), 403, 'FORBIDDEN');
    fails(await post(stranger.token, id), 404, 'NOT_FOUND');
    fails(
      await post(owner.token, id, { version: 2, object_id: 'table_1', program: '{}' }),
      400,
      'VALIDATION_FAILED',
    );
    fails(await post(owner.token, id, { version: 1, object_id: 'table_1' }), 404, 'NOT_FOUND');
    fails(await post(owner.token, id, { version: 2, object_id: 'sofa_9' }), 404, 'NOT_FOUND');
  });

  it('answers a built preview 200, lets a viewer read it, cancels only a live job, and redirects to the GLB', async () => {
    const id = await plan(720);
    const queued = GeometryJob.parse((await post(owner.token, id).expect(202)).body);
    await queue.drain(true);
    // Stand in for the worker: a stored file and a done row.
    const [f] = await h.db.sql<{ id: string }[]>`
      INSERT INTO files (owner_user_id, purpose, visibility, storage_key, mime, size_bytes, sha256,
                         scan_status, exif_stripped, moderation_status, upload_completed_at)
      VALUES (${owner.userId}, 'geometry_preview', 'private', ${`geom/test/${queued.spec_hash}/model.glb`},
              'model/gltf-binary', 100, ${'0'.repeat(64)}, 'clean', true, 'not_applicable', now())
      RETURNING id`;
    await h.db
      .sql`UPDATE geometry_jobs SET status = 'done', glb_file_id = ${f!.id}, finished_at = now()
                   WHERE id = ${queued.job_id}`;

    const again = GeometryJob.parse((await post(owner.token, id).expect(200)).body);
    expect(again).toMatchObject({ job_id: queued.job_id, status: 'done' });
    expect(GeometryJob.parse((await post(viewer.token, id).expect(200)).body).job_id).toBe(
      queued.job_id,
    );
    // A stranger asking for the built preview of the same spec still learns nothing.
    fails(await post(stranger.token, id), 404, 'NOT_FOUND');

    // The same spec on another of the owner's plans reuses the file without a new run.
    const other = await plan(720);
    const reused = GeometryJob.parse((await post(owner.token, other).expect(200)).body);
    expect(reused.artefacts.glb_file_id).toBe(f!.id);
    expect(reused.job_id).not.toBe(queued.job_id);
    expect(await geomJobs()).toEqual([]);

    fails(
      await request(server())
        .delete(`/api/v1/plans/${id}/geometry-jobs/${queued.job_id}`)
        .set(bearer(owner.token)),
      409,
      'AI_RUN_NOT_CANCELLABLE',
    );
    const list = GeometryJobList.parse(
      (
        await request(server())
          .get(`/api/v1/plans/${id}/geometry-jobs`)
          .set(bearer(viewer.token))
          .expect(200)
      ).body,
    );
    expect(list.items.map((j) => j.job_id)).toEqual([queued.job_id]);
    fails(
      await request(server())
        .get(`/api/v1/plans/${id}/geometry-jobs/${queued.job_id}`)
        .set(bearer(stranger.token)),
      404,
      'NOT_FOUND',
    );
    const r = await request(server())
      .get(`/api/v1/plans/${id}/parts/table_1/preview.glb`)
      .set(bearer(viewer.token))
      .expect(302);
    expect(r.headers.location).toContain(`geom/test/${queued.spec_hash}/model.glb`);
    expect(r.headers['cache-control']).toContain('no-store');

    // Once the file is gone (its requester erased), the piece builds again.
    await h.db.sql`UPDATE files SET deleted_at = now() WHERE id = ${f!.id}`;
    const rebuilt = GeometryJob.parse((await post(owner.token, id).expect(202)).body);
    expect(rebuilt.job_id).not.toBe(queued.job_id);
    await queue.drain(true);
  });

  it('cancels a queued job for the owner and refuses a viewer', async () => {
    const id = await plan(710);
    const queued = GeometryJob.parse((await post(owner.token, id).expect(202)).body);
    fails(
      await request(server())
        .delete(`/api/v1/plans/${id}/geometry-jobs/${queued.job_id}`)
        .set(bearer(viewer.token)),
      403,
      'FORBIDDEN',
    );
    await request(server())
      .delete(`/api/v1/plans/${id}/geometry-jobs/${queued.job_id}`)
      .set(bearer(owner.token))
      .expect(202);
    const [row] = await h.db.sql<{ c: boolean }[]>`
      SELECT cancel_requested_at IS NOT NULL AS c FROM geometry_jobs WHERE id = ${queued.job_id}`;
    expect(row!.c).toBe(true);
    // A cancelled request does not answer the next one: a new row is queued.
    const next = GeometryJob.parse((await post(owner.token, id).expect(202)).body);
    expect(next.job_id).not.toBe(queued.job_id);
    await queue.drain(true);
  });

  it('puts a finished build into the plan GLB, and the box with its reason otherwise (AHS-P03.4)', async () => {
    const id = await plan(740);
    const glbNodes = async () => {
      const res = await request(server())
        .get(`/api/v1/plans/${id}/exports/glb`)
        .set(bearer(viewer.token))
        .buffer(true)
        .parse((r, cb) => {
          const chunks: Buffer[] = [];
          r.on('data', (c: Buffer) => chunks.push(c));
          r.on('end', () => cb(null, Buffer.concat(chunks)));
        })
        .expect(200);
      const p = parseGlb(new Uint8Array(res.body as Buffer));
      if (typeof p === 'string') throw new Error(p);
      return p.json.nodes as { name?: string; mesh?: number; extras?: Record<string, unknown> }[];
    };
    const reason = async () =>
      (await glbNodes()).find((n) => n.extras?.furniture_id === 'table_1' && n.mesh !== undefined)
        ?.extras?.reason;

    // Nothing built yet.
    expect(await reason()).toBe('Updating 3D');
    const queued = GeometryJob.parse((await post(owner.token, id).expect(202)).body);
    await queue.drain(true);
    expect(await reason()).toBe('Updating 3D');
    await h.db.sql`UPDATE geometry_jobs SET status = 'failed', error_code = 'GEOMETRY_FAILED',
                                            finished_at = now() WHERE id = ${queued.job_id}`;
    expect(await reason()).toBe('3D check failed');

    // A finished build: the worker's stored file (here the ts-box GLB of the same spec).
    const spec = applyPlanCommands(scene(), [
      {
        type: 'set_part_spec',
        furniture_id: 'table_1',
        family: 'table',
        params: { overall_width: 1200, overall_depth: 600, table_height: 740 },
      },
    ]).furniture[0]!.part_spec!;
    expect(await specHash(spec)).toBe(queued.spec_hash);
    const bytes = (
      await createTsBoxExecutor().evaluate(compilePart({ kind: 'spec', spec }, 'ts-box').job!)
    ).outputs.glb!;
    const key = `geom/test/${queued.spec_hash}/assembly.glb`;
    await h.app.get<Storage>(STORAGE).write(key, Buffer.from(bytes), 'model/gltf-binary');
    const [f] = await h.db.sql<{ id: string }[]>`
      INSERT INTO files (owner_user_id, purpose, visibility, storage_key, mime, size_bytes, sha256,
                         scan_status, exif_stripped, moderation_status, upload_completed_at)
      VALUES (${owner.userId}, 'geometry_preview', 'private', ${key}, 'model/gltf-binary',
              ${bytes.byteLength}, ${'0'.repeat(64)}, 'clean', true, 'not_applicable', now())
      RETURNING id`;
    const again = GeometryJob.parse((await post(owner.token, id).expect(202)).body);
    await queue.drain(true);
    await h.db.sql`UPDATE geometry_jobs SET status = 'done', glb_file_id = ${f!.id},
                                            finished_at = now() WHERE id = ${again.job_id}`;
    const nodes = await glbNodes();
    expect(nodes.find((n) => n.name === 'table_1')?.extras).toMatchObject({
      assembly: true,
      spec_hash: queued.spec_hash,
    });
    expect(nodes.filter((n) => n.extras?.tatva_part !== undefined).length).toBe(spec.parts.length);

    // Switch off: the plain box again, without a reason.
    await setSwitch('features.part_model', { enabled: false });
    const off = (await glbNodes()).find(
      (n) => n.extras?.furniture_id === 'table_1' && n.mesh !== undefined,
    );
    expect(off?.extras?.model).toBe(false);
    expect(off?.extras?.reason).toBeUndefined();
    await setSwitch('features.part_model', { enabled: true });
  });
});

describe('Tatva AI proposal previews (AHS-P02.7)', () => {
  const proposalBody = (pid: string) => ({ version: 2, object_id: 'table_1', proposal_id: pid });

  it("builds the preview of the caller's own proposal from its stored spec, apart from the piece", async () => {
    const id = await plan(700);
    const pid = await proposal(id, 660);
    const res = await post(owner.token, id, proposalBody(pid));
    expect(res.status, JSON.stringify(res.body)).toBe(202);
    const job = GeometryJob.parse(res.body);
    expect(job.proposal_id).toBe(pid);
    const [stored] = await h.db.sql<{ run_id: string; spec_hash: string }[]>`
      SELECT run_id, spec_hash FROM geometry_jobs WHERE id = ${job.job_id}`;
    expect(stored!.run_id).toBe(pid);
    // The hash is the proposal's spec (660 mm), not the piece's stored spec (700 mm).
    const [run] = await h.db.sql<{ output: { part_proposal: PartProposalResult } }[]>`
      SELECT output FROM ai_runs WHERE id = ${pid}`;
    const p = run!.output.part_proposal;
    expect(p.kind === 'proposal' && p.proposal.spec_hash).toBe(job.spec_hash);
    const jobs = await geomJobs();
    expect(jobs).toHaveLength(1);
    expect(jobs[0]!.data).toMatchObject({ geometry_job_id: job.job_id, run_id: pid });
    // Asking again answers the same row; the piece's own preview is a separate row.
    expect(GeometryJob.parse((await post(owner.token, id, proposalBody(pid))).body).job_id).toBe(
      job.job_id,
    );
    const piece = GeometryJob.parse((await post(owner.token, id).expect(202)).body);
    expect(piece.job_id).not.toBe(job.job_id);
    expect(piece.proposal_id).toBeNull();
    await queue.drain(true);

    // Stand in for the worker: the proposal's preview is built.
    const [f] = await h.db.sql<{ id: string }[]>`
      INSERT INTO files (owner_user_id, purpose, visibility, storage_key, mime, size_bytes, sha256,
                         scan_status, exif_stripped, moderation_status, upload_completed_at)
      VALUES (${owner.userId}, 'geometry_preview', 'private', ${`geom/test/${job.spec_hash}/model.glb`},
              'model/gltf-binary', 100, ${'0'.repeat(64)}, 'clean', true, 'not_applicable', now())
      RETURNING id`;
    await h.db
      .sql`UPDATE geometry_jobs SET status = 'done', glb_file_id = ${f!.id}, finished_at = now()
                   WHERE id = ${job.job_id}`;
    // The piece's preview link never serves the proposal; the proposal link does, to its author.
    fails(
      await request(server())
        .get(`/api/v1/plans/${id}/parts/table_1/preview.glb`)
        .set(bearer(viewer.token)),
      404,
      'NOT_FOUND',
    );
    const link = await request(server())
      .get(`/api/v1/plans/${id}/parts/table_1/preview.glb?proposal_id=${pid}`)
      .set(bearer(owner.token))
      .expect(302);
    expect(link.headers.location).toContain(`geom/test/${job.spec_hash}/model.glb`);
    fails(
      await request(server())
        .get(`/api/v1/plans/${id}/parts/table_1/preview.glb?proposal_id=${pid}`)
        .set(bearer(viewer.token)),
      404,
      'NOT_FOUND',
    );
    // Another reader of the plan does not see the proposal's row.
    const seen = GeometryJobList.parse(
      (
        await request(server())
          .get(`/api/v1/plans/${id}/geometry-jobs`)
          .set(bearer(viewer.token))
          .expect(200)
      ).body,
    );
    expect(seen.items.map((j) => j.job_id)).toEqual([piece.job_id]);
    fails(
      await request(server())
        .get(`/api/v1/plans/${id}/geometry-jobs/${job.job_id}`)
        .set(bearer(viewer.token)),
      404,
      'NOT_FOUND',
    );
    const mine = GeometryJobList.parse(
      (
        await request(server())
          .get(`/api/v1/plans/${id}/geometry-jobs`)
          .set(bearer(owner.token))
          .expect(200)
      ).body,
    );
    expect(mine.items.map((j) => j.job_id).sort()).toEqual([job.job_id, piece.job_id].sort());
  });

  it('refuses an expired proposal and queues nothing', async () => {
    const id = await plan(650);
    const pid = await proposal(id, 640, { expiresInMs: -1_000 });
    fails(await post(owner.token, id, proposalBody(pid)), 409, 'EXPIRED');
    const [n] = await h.db.sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM geometry_jobs WHERE run_id = ${pid}`;
    expect(n!.n).toBe(0);
    expect(await geomJobs()).toEqual([]);
  });

  it("refuses another member's proposal, even on a plan they share", async () => {
    const id = await plan(630);
    // An editor on the plan who did not make the proposal.
    await h.db
      .sql`UPDATE plan_members SET role = 'editor' WHERE plan_id = ${id} AND user_id = ${viewer.userId}`;
    const pid = await proposal(id, 620);
    fails(await post(viewer.token, id, proposalBody(pid)), 404, 'NOT_FOUND');
    fails(await post(stranger.token, id, proposalBody(pid)), 404, 'NOT_FOUND');
    const theirs = await proposal(id, 610, { user: viewer.userId });
    fails(await post(owner.token, id, proposalBody(theirs)), 404, 'NOT_FOUND');
    expect(await geomJobs()).toEqual([]);
  });

  it('refuses a proposal named on the wrong plan, piece or version, and a random id', async () => {
    const id = await plan(600);
    const other = await plan(590);
    const pid = await proposal(id, 580);
    fails(await post(owner.token, other, proposalBody(pid)), 404, 'NOT_FOUND');
    fails(
      await post(owner.token, id, { version: 1, object_id: 'table_1', proposal_id: pid }),
      404,
      'NOT_FOUND',
    );
    fails(
      await post(owner.token, id, { version: 2, object_id: 'sofa_9', proposal_id: pid }),
      404,
      'NOT_FOUND',
    );
    fails(await post(owner.token, id, proposalBody(randomUUID())), 404, 'NOT_FOUND');
    fails(
      await request(server())
        .get(`/api/v1/plans/${other}/parts/table_1/preview.glb?proposal_id=${pid}`)
        .set(bearer(owner.token)),
      404,
      'NOT_FOUND',
    );
    expect(await geomJobs()).toEqual([]);
  });

  it('answers 404 with part_model off and queues nothing', async () => {
    const id = await plan(570);
    const pid = await proposal(id, 560);
    await setSwitch('features.part_model', { enabled: false });
    try {
      fails(await post(owner.token, id, proposalBody(pid)), 404, 'NOT_FOUND');
      fails(
        await request(server())
          .get(`/api/v1/plans/${id}/parts/table_1/preview.glb?proposal_id=${pid}`)
          .set(bearer(owner.token)),
        404,
        'NOT_FOUND',
      );
    } finally {
      await setSwitch('features.part_model', { enabled: true });
    }
    const [n] = await h.db.sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM geometry_jobs WHERE run_id = ${pid}`;
    expect(n!.n).toBe(0);
    expect(await geomJobs()).toEqual([]);
  });
});

describe('job lifecycle switches at enqueue (AHS-P02.9)', () => {
  const executorOf = async (jobId: string) =>
    (
      await h.db.sql<{ executor_id: string }[]>`
        SELECT executor_id FROM geometry_jobs WHERE id = ${jobId}`
    )[0]!.executor_id;
  const count = async (planId: string) =>
    (
      await h.db.sql<{ n: number }[]>`
        SELECT count(*)::int AS n FROM geometry_jobs WHERE plan_id = ${planId}`
    )[0]!.n;

  it('builds with ts-box, labelled simplified, while geometry.executor_enabled is off', async () => {
    const id = await plan(545);
    await setValue('geometry.executor_enabled', false);
    try {
      const simple = GeometryJob.parse((await post(owner.token, id).expect(202)).body);
      expect(simple.simplified).toBe(true);
      expect(await executorOf(simple.job_id)).toBe('ts-box');
      await queue.drain(true);
    } finally {
      await setValue('geometry.executor_enabled', true);
    }
    // The executor is part of the artefact: a ts-box row never answers for Manifold.
    const full = GeometryJob.parse((await post(owner.token, id).expect(202)).body);
    expect(full.simplified).toBe(false);
    expect(await executorOf(full.job_id)).toBe('manifold');
    await queue.drain(true);
  });

  it('refuses a new run with the kill switch on, and still answers a built preview', async () => {
    const id = await plan(535);
    const queued = GeometryJob.parse((await post(owner.token, id).expect(202)).body);
    await queue.drain(true);
    const [f] = await h.db.sql<{ id: string }[]>`
      INSERT INTO files (owner_user_id, purpose, visibility, storage_key, mime, size_bytes, sha256,
                         scan_status, exif_stripped, moderation_status, upload_completed_at)
      VALUES (${owner.userId}, 'geometry_preview', 'private', ${`geom/test/${queued.spec_hash}/k.glb`},
              'model/gltf-binary', 100, ${'0'.repeat(64)}, 'clean', true, 'not_applicable', now())
      RETURNING id`;
    await h.db
      .sql`UPDATE geometry_jobs SET status = 'done', glb_file_id = ${f!.id}, finished_at = now()
                   WHERE id = ${queued.job_id}`;
    const other = await plan(525);
    await setValue('ai.kill_switch', true);
    try {
      const res = await post(owner.token, other);
      fails(res, 503, 'AI_DISABLED');
      expect(errorOf(res.body)).toMatchObject({ details: { reason: 'paused' } });
      expect(await count(other)).toBe(0);
      expect(await geomJobs()).toEqual([]);
      // Nothing new runs for a built preview, so it is still answered.
      expect(GeometryJob.parse((await post(owner.token, id).expect(200)).body).job_id).toBe(
        queued.job_id,
      );
    } finally {
      await setValue('ai.kill_switch', false);
    }
  });

  it('refuses a new run while geom_eval is paused, not while another capability is', async () => {
    const id = await plan(515);
    await setValue('ai.paused_capabilities', ['geom_eval']);
    try {
      const res = await post(owner.token, id);
      fails(res, 503, 'AI_DISABLED');
      expect(errorOf(res.body)).toMatchObject({ details: { reason: 'capability_paused' } });
      expect(await count(id)).toBe(0);
      await setValue('ai.paused_capabilities', ['room_redesign']);
      await post(owner.token, id).expect(202);
      await queue.drain(true);
    } finally {
      await setValue('ai.paused_capabilities', []);
    }
  });

  it("pauses a Tatva AI proposal's preview with part_model, never the piece's own", async () => {
    const id = await plan(505);
    const pid = await proposal(id, 495);
    await setValue('ai.paused_capabilities', ['part_model']);
    try {
      const res = await post(owner.token, id, {
        version: 2,
        object_id: 'table_1',
        proposal_id: pid,
      });
      fails(res, 503, 'AI_DISABLED');
      expect(errorOf(res.body)).toMatchObject({ details: { reason: 'capability_paused' } });
      await post(owner.token, id).expect(202);
      await queue.drain(true);
    } finally {
      await setValue('ai.paused_capabilities', []);
    }
  });

  it('refuses a new run once the monthly envelope is reached', async () => {
    const id = await plan(485);
    const [was] = await h.db.sql<{ value: unknown }[]>`
      SELECT value FROM settings WHERE key = 'ai.envelope_paise_month'`;
    await setValue('ai.envelope_paise_month', 0);
    try {
      const res = await post(owner.token, id);
      fails(res, 503, 'AI_DISABLED');
      expect(errorOf(res.body)).toMatchObject({ details: { reason: 'paused' } });
      expect(await count(id)).toBe(0);
    } finally {
      if (was)
        await setValue(
          'ai.envelope_paise_month',
          typeof was.value === 'string' ? JSON.parse(was.value) : was.value,
        );
      else await h.db.sql`DELETE FROM settings WHERE key = 'ai.envelope_paise_month'`;
    }
  });
});

describe('piece exports (AHS-P03.5)', () => {
  // The suites above spent most of the owner's per-minute plan write budget and nearly all of the
  // plans and projects a person may keep (each new plan makes a project): start each case with
  // all three free again.
  beforeEach(async () => {
    await h.valkey.flushdb();
    await h.db.sql`UPDATE home_plans SET deleted_at = now()
                    WHERE owner_user_id = ${owner.userId} AND deleted_at IS NULL`;
    await h.db.sql`UPDATE home_projects SET deleted_at = now()
                    WHERE owner_user_id = ${owner.userId} AND deleted_at IS NULL`;
  });

  const ask = (token: string, planId: string, kind: 'part_glb' | 'step_draft', version = 2) =>
    request(server())
      .post(`/api/v1/plans/${planId}/exports/part`)
      .set(bearer(token))
      .send({ kind, version, object_id: 'table_1' });

  /** Marks the piece's preview built (the ts-box GLB and report of the same spec stand in). */
  async function built(id: string, height: number, inspection?: (i: object) => object) {
    const queued = GeometryJob.parse((await post(owner.token, id).expect(202)).body);
    await queue.drain(true);
    const spec = applyPlanCommands(scene(), [
      {
        type: 'set_part_spec',
        furniture_id: 'table_1',
        family: 'table',
        params: { overall_width: 1200, overall_depth: 600, table_height: height },
      },
    ]).furniture[0]!.part_spec!;
    const r = await createTsBoxExecutor().evaluate(
      compilePart({ kind: 'spec', spec }, 'ts-box').job!,
    );
    const key = `geom/test/${queued.spec_hash}/export.glb`;
    await h.app.get<Storage>(STORAGE).write(key, Buffer.from(r.outputs.glb!), 'model/gltf-binary');
    const [f] = await h.db.sql<{ id: string }[]>`
      INSERT INTO files (owner_user_id, purpose, visibility, storage_key, mime, size_bytes, sha256,
                         scan_status, exif_stripped, moderation_status, upload_completed_at)
      VALUES (${owner.userId}, 'geometry_preview', 'private', ${key}, 'model/gltf-binary',
              ${r.outputs.glb!.byteLength}, ${'0'.repeat(64)}, 'clean', true, 'not_applicable', now())
      RETURNING id`;
    const report = inspection ? inspection(r.inspection!) : r.inspection!;
    await h.db.sql`UPDATE geometry_jobs SET status = 'done', glb_file_id = ${f!.id},
                          inspection = ${JSON.stringify(report)}::jsonb, finished_at = now()
                    WHERE id = ${queued.job_id}`;
  }

  it('is 404 with part_model off, waits for a built preview, and refuses a viewer STEP', async () => {
    await setSwitch('features.plan_sheets', { enabled: true });
    const id = await plan(731);
    await setSwitch('features.part_model', { enabled: false });
    fails(await ask(owner.token, id, 'part_glb'), 404, 'NOT_FOUND');
    await setSwitch('features.part_model', { enabled: true });
    fails(await ask(owner.token, id, 'part_glb'), 409, 'EXPORT_NOT_READY');
    // D-AHS-02 ("STEP is not offered"): nobody can ask for the STEP draft, whatever the role.
    for (const who of [owner, viewer]) {
      const r = await ask(who.token, id, 'step_draft');
      fails(r, 409, 'INVALID_STATE');
      expect(errorOf(r.body).details).toEqual({ reason: 'step_not_offered' });
    }
    fails(await ask(stranger.token, id, 'part_glb'), 404, 'NOT_FOUND');
    fails(
      await request(server())
        .post(`/api/v1/plans/${id}/exports/part`)
        .set(bearer(owner.token))
        .send({ kind: 'part_glb', version: 2, object_id: 'nope' }),
      404,
      'NOT_FOUND',
    );
  });

  it('queues one labelled export of a built piece; the same request returns it', async () => {
    await setSwitch('features.plan_sheets', { enabled: true });
    const id = await plan(732);
    await built(id, 732);
    const exportQueue = h.app.get<Queue>(EXPORT_JOBS);
    const first = await ask(viewer.token, id, 'part_glb');
    expect(first.status, JSON.stringify(first.body)).toBe(201);
    const e = PlanExport.parse(first.body);
    expect(e).toMatchObject({
      kind: 'part_glb',
      object_id: 'table_1',
      label: PART_EXPORT_LABELS.part_glb,
      file_name: `piece-table_1-v2 ${PART_EXPORT_LABELS.part_glb}.glb`,
    });
    const again = await ask(viewer.token, id, 'part_glb');
    expect(again.status).toBe(200);
    expect(PlanExport.parse(again.body).id).toBe(e.id);
    const jobs = (await exportQueue.getJobs(['waiting', 'delayed', 'prioritized'])).filter(
      (j) => j.name === GEOM_EXPORT_JOB && (j.data as { export_id: string }).export_id === e.id,
    );
    expect(jobs).toHaveLength(1);
    expect(Object.keys(jobs[0]!.data as object).sort()).toEqual([
      'export_id',
      'format',
      'object_id',
      'plan_id',
      'plan_version',
    ]);
    // Even with a built preview, the STEP draft stays refused and queues nothing (D-AHS-02).
    fails(await ask(owner.token, id, 'step_draft'), 409, 'INVALID_STATE');
    // The viewer who asked may read and remove the GLB export (the web removes it after delivery).
    await request(server())
      .get(`/api/v1/plans/${id}/exports/${e.id}`)
      .set(bearer(viewer.token))
      .expect(200);
    await request(server())
      .delete(`/api/v1/plans/${id}/exports/${e.id}`)
      .set(bearer(viewer.token))
      .expect(204);
    await exportQueue.drain(true);
  });

  it('refuses a preview whose inspection fails layer 2 with GEOMETRY_FAILED', async () => {
    await setSwitch('features.plan_sheets', { enabled: true });
    const id = await plan(733);
    await built(id, 733, (i) => {
      const bad = structuredClone(i) as { parts: { watertight: boolean }[] };
      bad.parts[0]!.watertight = false;
      return bad;
    });
    fails(await ask(owner.token, id, 'part_glb'), 422, 'GEOMETRY_FAILED');
  });
});
