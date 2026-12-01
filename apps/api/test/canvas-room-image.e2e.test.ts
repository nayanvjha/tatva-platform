import { createHash, randomUUID } from 'node:crypto';
import {
  BoardRoomImageList,
  BoardRoomImageStarted,
  CanvasDocument,
  CanvasDocumentFull,
  ErrorEnvelope,
  HomeProjectDetail,
  SpineProjectList,
} from '@tatva/contracts';
import { LIBRARY_HOLDER_USER_ID } from '@tatva/db';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from './harness';
import { bearer, memberFactory } from './member';

/**
 * Scenario 2 W2.03: Show me this room on the real AppModule with the fake adapter. AC-03 a draft
 * brief is 409, AC-04 a viewer is 403, AC-05 no image key is AI_DISABLED not_set_up with nothing
 * charged, AC-06 with D-RW-01 not recorded photo mode is refused and a member's picture goes as words
 * only (its file id never reaches the run), AC-09 one run per idempotency key, and AC-01 placement:
 * a finished picture is imported into a new frame with the generated marker, once, and the marker
 * cannot be forged or edited. The worker side (references, copy check, provenance, AC-02, AC-07,
 * AC-08) is apps/worker/test/board-room-image.test.ts.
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
const PREFIX = '97562';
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
const roomRuns = async () =>
  (
    await h.db.sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM ai_runs WHERE params @> '{"kind":"board_room_image"}'::jsonb`
  )[0]!.n;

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

beforeEach(async () => {
  await setting('features.image_generate', { enabled: true });
  await setting('ai.capabilities', { design_brief: true, image_generate: true });
  await setting('ai.providers', { fake: { enabled: true } });
  await setting('ai.routes', {
    image_generate: { primary: 'fake', model_id: 'fake-image-1', region: 'local' },
  });
  await setting('ai.kill_switch', false);
  await setting('ai.paused_capabilities', []);
  await setting('ai.max_active_runs_per_user', 6);
  await h.db
    .sql`UPDATE ai_runs SET status = 'done' WHERE status IN ('queued', 'running', 'partial')`;
  await h.valkey.flushdb();
});

afterAll(async () => {
  await h?.close();
});

describe('W2.03 Show me this room', () => {
  it('AC-04: a viewer is refused with 403 and no run starts', async () => {
    const b = await brief('approved');
    const before = await roomRuns();
    const r = await as(viewer.token)
      .post(`/canvas/documents/${doc}/room-image`, { brief_run_id: b })
      .expect(403);
    expect(codeOf(r.body)).toBe('FORBIDDEN');
    expect(await roomRuns()).toBe(before);
  });

  it('AC-03: a draft brief is 409 BRIEF_NOT_APPROVED and no run starts', async () => {
    const b = await brief('draft');
    const before = await roomRuns();
    const r = await as(owner.token)
      .post(`/canvas/documents/${doc}/room-image`, { brief_run_id: b })
      .expect(409);
    expect(codeOf(r.body)).toBe('BRIEF_NOT_APPROVED');
    expect(await roomRuns()).toBe(before);
  });

  it('the flag off is 404 FEATURE_OFF; AC-05 no image key is AI_DISABLED not_set_up, nothing charged', async () => {
    const b = await brief('approved');
    const before = await roomRuns();
    await setting('features.image_generate', { enabled: false });
    const off = await as(owner.token)
      .post(`/canvas/documents/${doc}/room-image`, { brief_run_id: b })
      .expect(404);
    expect(codeOf(off.body)).toBe('FEATURE_OFF');
    await setting('features.image_generate', { enabled: true });
    // Staging without the image key: the route names a real adapter that is not registered here.
    await setting('ai.providers', { 'openai-image': { enabled: true } });
    await setting('ai.routes', {
      image_generate: { primary: 'openai-image', model_id: 'gpt-image-2', region: 'global' },
    });
    const nk = await as(owner.token)
      .post(`/canvas/documents/${doc}/room-image`, { brief_run_id: b })
      .expect(503);
    expect(ErrorEnvelope.parse(nk.body).error).toMatchObject({
      code: 'AI_DISABLED',
      details: { reason: 'not_set_up' },
    });
    expect(await roomRuns()).toBe(before);
  });

  it('AC-06: photo mode is refused while D-RW-01 is not recorded; the member picture goes as words only', async () => {
    await setting('ai.photos_abroad_allowed', { enabled: false });
    const b = await brief('approved');
    const r = BoardRoomImageStarted.parse(
      (
        await as(owner.token)
          .post(`/canvas/documents/${doc}/room-image`, { brief_run_id: b, count: 2 })
          .expect(200)
      ).body,
    );
    expect(r.mode).toBe('text');
    const [run] = await h.db.sql<
      {
        params: Record<string, unknown>;
        input_file_ids: string[];
        reference_file_ids: string[];
        project_id: string;
      }[]
    >`SELECT params, input_file_ids, reference_file_ids, project_id FROM ai_runs WHERE id = ${r.run_id}`;
    expect(run!.params).toMatchObject({
      kind: 'board_room_image',
      document_id: doc,
      brief_run_id: b,
      brief_version: 2,
      board_pictures: [libraryFile],
      words_only_ids: [memberEl],
      mode: 'text',
      mode_note: 'photo_mode_refused',
      concepts: 2,
    });
    expect(String(run!.params.instruction)).toContain('Style: Warm modern.');
    expect(String(run!.params.instruction)).toContain('Materials: Oak and cane.');
    expect(run!.project_id).toBe(projectId);
    // Security: no member file id anywhere in what the worker will send.
    expect(JSON.stringify(run)).not.toContain(memberFile);
  });

  it('leaving a picture out drops it from the run', async () => {
    const b = await brief('approved');
    const r = BoardRoomImageStarted.parse(
      (
        await as(owner.token)
          .post(`/canvas/documents/${doc}/room-image`, {
            brief_run_id: b,
            exclude_element_ids: [libraryEl],
          })
          .expect(200)
      ).body,
    );
    const [run] = await h.db.sql<{ params: Record<string, unknown> }[]>`
      SELECT params FROM ai_runs WHERE id = ${r.run_id}`;
    expect(run!.params.board_pictures).toEqual([]);
    expect(run!.params.element_ids).not.toContain(libraryEl);
  });

  it('AC-09: a double tap with the same idempotency key makes one run', async () => {
    const b = await brief('approved');
    const key = randomUUID();
    const before = await roomRuns();
    const send = () =>
      as(owner.token).post(`/canvas/documents/${doc}/room-image`, { brief_run_id: b }, key);
    const [a, c] = await Promise.all([send(), send()]);
    expect([a.status, c.status]).toEqual([200, 200]);
    expect(BoardRoomImageStarted.parse(a.body).run_id).toBe(
      BoardRoomImageStarted.parse(c.body).run_id,
    );
    expect(await roomRuns()).toBe(before + 1);
    const missing = await as(owner.token)
      .post(`/canvas/documents/${doc}/room-image`, { brief_run_id: b }, null)
      .expect(400);
    expect(codeOf(missing.body)).toBe('IDEMPOTENCY_KEY_REQUIRED');
  });

  it('AC-01: a finished picture is placed once in a new frame with the marker; the marker cannot be forged', async () => {
    const b = await brief('approved');
    const { run_id } = BoardRoomImageStarted.parse(
      (
        await as(owner.token)
          .post(`/canvas/documents/${doc}/room-image`, { brief_run_id: b })
          .expect(200)
      ).body,
    );
    // What the worker writes when the run ends (apps/worker/test/board-room-image.test.ts).
    const out = await file(owner.userId, 'ai_output', 'out');
    const [o] = await h.db.sql<{ id: string }[]>`
      INSERT INTO ai_run_outputs (run_id, variant_index, file_id, checks)
      VALUES (${run_id}, 0, ${out}, '{"copied_reference":true}'::jsonb) RETURNING id`;
    await h.db.sql`UPDATE ai_runs SET status = 'done', finished_at = now() WHERE id = ${run_id}`;
    await h.db.sql`
      INSERT INTO project_assets (project_id, kind, ai_run_output_id, title, source_kind, made_with_ai, provenance, added_by)
      VALUES (${projectId}, 'ai_output', ${o!.id}, 'Tatva AI concept', 'studio', true,
              ${JSON.stringify({ origin: 'board_room_image', ai_run_id: run_id, brief_run_id: b })}::jsonb, ${owner.userId})`;

    const list = BoardRoomImageList.parse(
      (await as(owner.token).get(`/canvas/documents/${doc}/room-images`).expect(200)).body,
    );
    const item = list.items.find((i) => i.run_id === run_id)!;
    expect(item).toMatchObject({
      status: 'done',
      brief_version: 2,
      mine: true,
      outputs: [{ output_id: o!.id, placed: false, copied_reference: true }],
    });

    const placed = (
      await as(owner.token)
        .post(`/canvas/documents/${doc}/import`, {
          source: 'ai_output',
          output_id: o!.id,
          x: 40,
          y: 40,
        })
        .expect(201)
    ).body as {
      elements: {
        id: string;
        type: string;
        parent_id: string | null;
        props: Record<string, unknown>;
      }[];
    };
    const frame = placed.elements.find((e) => e.type === 'frame')!;
    const pic = placed.elements.find((e) => e.type === 'image')!;
    expect(frame.props).toMatchObject({ name: 'Tatva AI concept' });
    expect(pic.parent_id).toBe(frame.id);
    expect(pic.props).toMatchObject({
      file_id: out,
      made_with_ai: true,
      generated: {
        ai_run_output_id: o!.id,
        run_id,
        brief_run_id: b,
        brief_version: 2,
        copied_reference: true,
      },
    });
    expect(String(pic.props.alt)).toMatch(/^Tatva AI concept/);

    // Placed once: a second import is refused; the list says placed; a viewer sees it.
    const again = await as(owner.token)
      .post(`/canvas/documents/${doc}/import`, {
        source: 'ai_output',
        output_id: o!.id,
        x: 0,
        y: 0,
      })
      .expect(409);
    expect(codeOf(again.body)).toBe('INVALID_STATE');
    const seen = BoardRoomImageList.parse(
      (await as(viewer.token).get(`/canvas/documents/${doc}/room-images`).expect(200)).body,
    );
    expect(seen.items.find((i) => i.run_id === run_id)).toMatchObject({
      mine: false,
      outputs: [{ placed: true }],
    });

    // The marker cannot be cleared by an edit, nor forged on a new element.
    const full = CanvasDocumentFull.parse(
      (await as(owner.token).get(`/canvas/documents/${doc}`).expect(200)).body,
    ).document;
    const { generated: _g, ...cleared } = pic.props;
    const edit = await as(owner.token)
      .post(`/canvas/documents/${doc}/ops`, {
        base_version: full.version,
        ops: [{ op: 'update', id: pic.id, fields: { props: cleared } }],
      })
      .expect(400);
    expect(codeOf(edit.body)).toBe('VALIDATION_FAILED');
    const forged = await as(owner.token)
      .post(`/canvas/documents/${doc}/ops`, {
        base_version: full.version,
        ops: [
          {
            op: 'create',
            element: {
              id: randomUUID(),
              type: 'frame',
              parent_id: null,
              z: 9,
              x: 0,
              y: 0,
              w: 100,
              h: 100,
              rotation: 0,
              locked: false,
              props: {
                name: 'Tatva AI concept',
                generated: { ...(pic.props.generated as object), brief_version: 9 },
              },
            },
          },
        ],
      })
      .expect(400);
    expect(codeOf(forged.body)).toBe('VALIDATION_FAILED');
  });
});
