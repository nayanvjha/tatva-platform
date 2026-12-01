import { createHash, randomUUID } from 'node:crypto';
import {
  BoardPlanStartResult,
  CanvasDocument,
  ErrorEnvelope,
  HomeProjectDetail,
  PlanScene,
  SpineProjectList,
} from '@tatva/contracts';
import { LIBRARY_HOLDER_USER_ID } from '@tatva/db';
import { emptyRequirements } from '@tatva/design';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from './harness';
import { bearer, memberFactory } from './member';

/**
 * Scenario 2 W2.04: Plan this on the real AppModule. A draft brief is 409 BRIEF_NOT_APPROVED, a viewer
 * is 403, a whole home with no plot answers the missing plot width and depth (no plan made), one room
 * from two typed lengths is a saved plan in the same project with walls typed by you and the sofa and
 * TV unit the board names, and a whole home with the project's plot is generated and saved. The saved
 * plan is listed in the project's assets with the canvas and brief. Nothing is ai_estimate.
 */
let h: Harness;
let owner: { token: string; userId: string };
let viewer: { token: string; userId: string };
let projectId: string;
let doc: string;
let memberFile: string;
let libraryFile: string;
const memberEl = randomUUID();
const libraryEl = randomUUID();
const noteEl = randomUUID();
const PREFIX = '97563';
const server = () => h.app.getHttpServer();
const codeOf = (body: unknown) => ErrorEnvelope.parse(body).error.code;
const setting = (key: string, value: unknown) =>
  h.db
    .sql`INSERT INTO settings (key, value, description) VALUES (${key}, ${JSON.stringify(value)}::jsonb, 'test')
           ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`;
const as = (t: string) => ({
  get: (p: string) => request(server()).get(`/api/v1${p}`).set(bearer(t)),
  post: (p: string, b: object = {}, key: string | null = randomUUID()) => {
    const r = request(server()).post(`/api/v1${p}`).set(bearer(t));
    return (key ? r.set('Idempotency-Key', key) : r).send(b);
  },
});

/** A board brief run as W2.02 stores it, approved or draft. */
async function brief(state: 'draft' | 'approved'): Promise<string> {
  const fields = [
    {
      id: 'f1',
      kind: 'style',
      text: 'Warm modern',
      hex: null,
      style_id: null,
      source_ids: [libraryEl, memberEl],
      kept: true,
    },
    {
      id: 'f2',
      kind: 'material',
      text: 'Oak and cane',
      hex: null,
      style_id: null,
      source_ids: [noteEl],
      kept: true,
    },
    {
      id: 'f3',
      kind: 'furniture',
      text: 'A deep three-seat sofa and a low TV unit',
      hex: null,
      style_id: null,
      source_ids: [noteEl],
      kept: true,
    },
  ];
  const [r] = await h.db.sql<{ id: string }[]>`
    INSERT INTO ai_runs (user_id, capability, status, provider, model_id, region, prompt_version, input_hash,
                         params, output, consent_version, data_left_india, finished_at, project_id)
    VALUES (${owner.userId}, 'design_brief', 'done', 'fake', 'fake-1', 'local', 'board-1',
            ${createHash('sha256').update(randomUUID()).digest('hex')},
            ${JSON.stringify({ kind: 'board_brief', document_id: doc, project_id: projectId })}::jsonb,
            ${JSON.stringify({
              kind: 'board_brief',
              document_id: doc,
              project_id: projectId,
              versions: [
                { state: 'draft', fields },
                ...(state === 'approved' ? [{ state, fields }] : []),
              ],
              words_only_ids: [memberEl],
              used: false,
            })}::jsonb, 'ai-processing-0', false, now(), ${projectId})
    RETURNING id`;
  return r!.id;
}

async function element(id: string, type: string, props: object, fileId: string | null) {
  await h.db.sql`
    INSERT INTO canvas_elements (id, document_id, parent_id, type, z, x, y, w, h, rotation, props, file_id,
                                 locked, hidden, field_versions, created_by)
    VALUES (${id}, ${doc}, NULL, ${type}, 1, 0, 0, 200, 200, 0, ${JSON.stringify(props)}::jsonb, ${fileId},
            false, false, '{}'::jsonb, ${owner.userId})`;
}

async function file(ownerId: string, purpose: string, extra = ''): Promise<string> {
  const id = randomUUID();
  await h.db.sql`
    INSERT INTO files (id, owner_user_id, purpose, visibility, storage_key, mime, size_bytes, width, height, sha256,
                       scan_status, moderation_status, exif_stripped, upload_completed_at, source_kind, rights, variants)
    VALUES (${id}, ${ownerId}, ${purpose}::file_purpose, 'private', ${`files/${id}/x.png`}, 'image/png', 10, 800,
            600, ${createHash('sha256')
              .update(id + extra)
              .digest('hex')}, 'clean', 'approved', true, now(),
            ${purpose === 'library_asset' ? 'tatva_owned' : purpose === 'ai_output' ? 'ai_output' : 'user_upload'},
            ${purpose === 'library_asset' ? '{"licence_id":"tatva-assignment"}' : null}::jsonb,
            ${JSON.stringify({ display: `files/${id}/x.png` })}::jsonb)`;
  return id;
}

beforeAll(async () => {
  h = await createHarness({ valkeyDb: 12 });
  const make = memberFactory(h, PREFIX);
  owner = await make('Meera Iyer', 'homeowner');
  viewer = await make('Arjun Shah', 'homeowner');
  await h.valkey.flushdb();
  for (const f of ['plan_studio', 'project_spine', 'canvas_web', 'board_brief', 'ai'])
    await setting(`features.${f}`, { enabled: true });
  const [n] = await h.db.sql<
    { id: string }[]
  >`SELECT id FROM legal_notices WHERE kind = 'ai_processing'`;
  await as(owner.token)
    .post('/me/consents', {
      action: 'given',
      consents: [{ notice_id: n!.id, purposes: ['ai_processing'] }],
    })
    .expect(201);
  projectId = HomeProjectDetail.parse(
    (await as(owner.token).post('/home-projects', { name: 'Our flat' }).expect(201)).body,
  ).id;
  await as(owner.token)
    .post(`/home-projects/${projectId}/members`, { phone: `${PREFIX}00001`, role: 'viewer' })
    .expect(201);
  const mine = SpineProjectList.parse(
    (await as(viewer.token).get('/me/projects').expect(200)).body,
  );
  await as(viewer.token)
    .post(`/me/project-invites/${mine.data.find((p) => p.id === projectId)!.invite_id}/accept`)
    .expect(200);
  doc = CanvasDocument.parse(
    (
      await as(owner.token)
        .post('/canvas/documents', { title: 'Living room', home_project_id: projectId })
        .expect(201)
    ).body,
  ).id;
  // A member's own upload (no Tatva AI rights; D-RW-01 not recorded) and a Tatva library picture
  // whose licence allows Tatva AI features.
  memberFile = await file(owner.userId, 'canvas_asset');
  libraryFile = await file(LIBRARY_HOLDER_USER_ID, 'library_asset');
  const [src] = await h.db.sql<{ id: string }[]>`
    INSERT INTO content_sources (channel, name) VALUES ('tatva_editorial', 'Room picture test') RETURNING id`;
  const [lic] = await h.db.sql<{ id: string }[]>`
    INSERT INTO content_licences (source_id, licence_type, rights_holder, allowed_display, allowed_commercial,
                                  allowed_edit, allowed_ai_features, attribution_required, starts_at, review_due_at)
    VALUES (${src!.id}, 'tatva-assignment', 'Tatva Environment', true, true, true, true, false,
            now() - interval '1 day', now() + interval '180 days')
    RETURNING id`;
  await h.db.sql`
    INSERT INTO library_assets (status, source_id, licence_id, file_id, title, checklist)
    VALUES ('licensed', ${src!.id}, ${lic!.id}, ${libraryFile}, 'Oak hall', '{}'::jsonb)`;
  await element(memberEl, 'image', { file_id: memberFile, status: 'ready' }, memberFile);
  await element(libraryEl, 'image', { file_id: libraryFile, status: 'ready' }, libraryFile);
  await element(noteEl, 'sticky', { text: 'Oak and cane' }, null);
  // A room photo in the project (a member upload): photo mode would want it.
  const photo = await file(owner.userId, 'canvas_asset', 'photo');
  await h.db.sql`
    INSERT INTO project_assets (project_id, kind, file_id, source_kind, added_by)
    VALUES (${projectId}, 'file', ${photo}, 'upload', ${owner.userId})`;
});

afterAll(async () => {
  await h?.close();
});

const plans = async () =>
  (
    await h.db.sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM home_plans WHERE project_id = ${projectId}`
  )[0]!.n;
const toPlan = (token: string, body: object) =>
  as(token).post(`/canvas/documents/${doc}/to-plan`, body, null);

describe('W2.04 Plan this', () => {
  it('a draft brief is 409 BRIEF_NOT_APPROVED; a viewer is 403; no plan is made', async () => {
    const draft = await brief('draft');
    const before = await plans();
    const r = await toPlan(owner.token, { brief_run_id: draft, mode: 'whole_home' }).expect(409);
    expect(codeOf(r.body)).toBe('BRIEF_NOT_APPROVED');
    const ok = await brief('approved');
    const v = await toPlan(viewer.token, { brief_run_id: ok, mode: 'one_room' }).expect(403);
    expect(codeOf(v.body)).toBe('FORBIDDEN');
    expect(await plans()).toBe(before);
  });

  it('a whole home with no plot asks for the plot width and depth and makes no plan', async () => {
    const b = await brief('approved');
    const before = await plans();
    const r = BoardPlanStartResult.parse(
      (await toPlan(owner.token, { brief_run_id: b, mode: 'whole_home' }).expect(200)).body,
    );
    expect(r).toEqual({
      status: 'needs_measurements',
      missing: [
        { field: 'plot_width_mm', reason: 'The plot width is needed to fit the rooms.' },
        { field: 'plot_depth_mm', reason: 'The plot depth is needed to fit the rooms.' },
      ],
    });
    expect(await plans()).toBe(before);
    const bad = await toPlan(owner.token, {
      brief_run_id: b,
      mode: 'one_room',
      measurements: { room: { type: 'living', length_mm: 100, width_mm: 4200 } },
    }).expect(400);
    expect(codeOf(bad.body)).toBe('VALIDATION_FAILED');
  });

  it('one room is saved in the same project, typed by you, with the furniture the board names', async () => {
    const b = await brief('approved');
    const r = BoardPlanStartResult.parse(
      (
        await toPlan(owner.token, {
          brief_run_id: b,
          mode: 'one_room',
          measurements: { room: { type: 'living', length_mm: 3600, width_mm: 4200 } },
        }).expect(200)
      ).body,
    );
    if (r.status !== 'ready') throw new Error(r.status);
    expect(r.placed.some((k) => k.startsWith('sofa_'))).toBe(true);
    expect(r.placed).toContain('tv_unit');
    const [plan] = await h.db.sql<{ project_id: string; scene: unknown; note: string | null }[]>`
      SELECT p.project_id, v.scene, v.note FROM home_plans p
        JOIN home_plan_versions v ON v.plan_id = p.id AND v.version = 1
       WHERE p.id = ${r.plan_id}`;
    expect(plan!.project_id).toBe(projectId);
    const scene = PlanScene.parse(plan!.scene);
    expect(scene.walls.every((w) => w.length.source === 'user')).toBe(true);
    expect(JSON.stringify(scene)).not.toContain('ai_estimate');
    const [asset] = await h.db.sql<{ provenance: Record<string, unknown>; source_kind: string }[]>`
      SELECT provenance, source_kind FROM project_assets WHERE plan_id = ${r.plan_id}`;
    expect(asset).toMatchObject({
      source_kind: 'canvas',
      provenance: { origin: 'board_to_plan', canvas_document_id: doc, brief_run_id: b },
    });
  });

  it('a whole home uses the project plot and the existing generator', async () => {
    await h.db.sql`
      UPDATE home_projects SET requirements = ${JSON.stringify({
        ...emptyRequirements(),
        plot: { width_mm: 9000, depth_mm: 15000 },
      })}::jsonb WHERE id = ${projectId}`;
    const b = await brief('approved');
    const r = BoardPlanStartResult.parse(
      (await toPlan(owner.token, { brief_run_id: b, mode: 'whole_home' }).expect(200)).body,
    );
    expect(r.status, JSON.stringify(r)).toBe('ready');
    if (r.status !== 'ready') return;
    const [v] = await h.db.sql<{ scene: unknown }[]>`
      SELECT scene FROM home_plan_versions WHERE plan_id = ${r.plan_id} AND version = 1`;
    const scene = PlanScene.parse(v!.scene);
    expect(scene.plot?.width.value_mm).toBe(9000);
    expect(scene.rooms.length).toBeGreaterThan(2);
  });
});
