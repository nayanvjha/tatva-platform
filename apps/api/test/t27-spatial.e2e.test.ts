import { createHash, randomUUID } from 'node:crypto';
import { FAKE_OUTPUTS, FAKE_ROOM_V3 } from '@tatva/ai';
import {
  ApproximateSceneCheck,
  ApproximateSceneResult,
  DesignProjectV2,
  ErrorEnvelope,
  FromThisDesign,
  RoomPhotoSet,
  WorkspaceDesignStatuses,
  WorkspaceProject,
  WorkspaceSceneSizes,
  deriveRoomFindings,
} from '@tatva/contracts';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from './harness';
import { bearer, memberFactory } from './member';

/**
 * T2-7 (09-TATVA-2/T2-7-SPATIAL-PLAN.md): "Plan this room in 3D" from an AI concept. The scene
 * takes the concept's furniture (T2-7b), the check route gives clearance lines (T2-7c) and the
 * room and the moodboard made from the same concept list each other (T2-7d). Files are rows, as in
 * the ARD 11 scene suite, so nothing writes to object storage; no AI call is made.
 */

let h: Harness;
let ho: { token: string; userId: string };
let other: { token: string; userId: string };
let aiNotice: string;

const server = () => h.app.getHttpServer();
const err = (body: unknown) => ErrorEnvelope.parse(body).error;
const setting = (key: string, value: unknown) =>
  h.db
    .sql`INSERT INTO settings (key, value, description) VALUES (${key}, ${JSON.stringify(value)}::jsonb, 'test')
           ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`;
const api = (method: 'get' | 'post', path: string, token: string) => {
  const agent = request(server());
  const req = method === 'get' ? agent.get(`/api/v1${path}`) : agent.post(`/api/v1${path}`);
  return req.set(bearer(token)).set('Idempotency-Key', randomUUID());
};

async function photo(owner: string): Promise<string> {
  const id = randomUUID();
  const key = `files/${id}/display.jpg`;
  await h.db.sql`
    INSERT INTO files (id, owner_user_id, purpose, visibility, storage_key, mime, size_bytes, width, height, sha256,
                       variants, variants_meta, scan_status, moderation_status, exif_stripped, upload_completed_at, source_kind)
    VALUES (${id}, ${owner}, 'ai_input', 'private', ${key}, 'image/jpeg', 2048, 2000, 1500,
            ${createHash('sha256').update(id).digest('hex')},
            ${JSON.stringify({ original: key, display: key, thumb: key })}::jsonb,
            ${JSON.stringify({ display: { w: 2000, h: 1500 } })}::jsonb,
            'clean', 'pending', true, now(), 'user_upload')`;
  await h.db.sql`
    INSERT INTO ai_runs (user_id, capability, status, provider, model_id, region, prompt_version, input_hash,
                         input_file_ids, params, output, consent_version, data_left_india, finished_at)
    VALUES (${owner}, 'room_analysis', 'done', 'fake', 'fake-vision-1', 'local', 'p3',
            ${createHash('sha256').update(`intake:${id}`).digest('hex')}, ${`{${id}}`}::uuid[],
            '{"stage":"intake"}'::jsonb, '{"refusal":null,"warnings":[]}'::jsonb, 'ai-processing-0', false, now())`;
  return id;
}

/** A workspace project with its photo as version 1; `read` adds a done p3 reading (FAKE_ROOM_V3). */
async function project(m: { token: string; userId: string }, read = true) {
  const file = await photo(m.userId);
  const set = RoomPhotoSet.parse(
    (
      await api('post', '/rooms/photo-sets', m.token)
        .send({ file_ids: [file] })
        .expect(201)
    ).body,
  );
  const p = WorkspaceProject.parse(
    (
      await api('post', '/workspace/projects', m.token)
        .send({ source_photo_set_id: set.id })
        .expect(201)
    ).body,
  );
  const [v] = await h.db.sql<{ id: string }[]>`
    INSERT INTO redesign_versions (project_id, user_id, number, kind, file_id, original_file_id, made_with_ai)
    VALUES (${p.id}, ${m.userId}, 1, 'original', ${file}, ${file}, false) RETURNING id`;
  await h.db
    .sql`UPDATE design_projects SET current_redesign_version_id = ${v!.id} WHERE id = ${p.id}`;
  if (read) {
    const r = await api('post', `/workspace/projects/${p.id}/reading`, m.token)
      .send({ accept_warnings: true })
      .expect(202);
    const runId = r.body.run_id as string;
    await h.db.sql`
      UPDATE ai_runs SET status = 'done', output = ${JSON.stringify(FAKE_OUTPUTS.room_analysis)}::jsonb,
             finished_at = now(), progress = '{"stage":"storing"}'::jsonb
       WHERE id = ${runId}`;
    await h.db.sql`
      INSERT INTO room_findings (run_id, details, provenance, analysis, analysis_version)
      VALUES (${runId}, ${JSON.stringify(deriveRoomFindings(FAKE_ROOM_V3))}::jsonb,
              ${JSON.stringify({ source: 'photos', photo_count: 1, calibrated: false, measurements: 'none' })}::jsonb,
              ${JSON.stringify(FAKE_ROOM_V3)}::jsonb, 3)`;
  }
  return { id: p.id, versionId: v!.id };
}

// FAKE_ROOM_V3: a living room, windows on the left wall, a door on the right, sofa, coffee table, TV unit.
const body = (versionId: string, over: Record<string, unknown> = {}) => ({
  source_version_id: versionId,
  room_type: 'living',
  name: 'Living room from photo',
  dimensions: { width_mm: 4200, depth_mm: 5500, ceiling_height_mm: 2900 },
  entered_unit: 'm',
  camera_wall: 'north',
  openings: [
    { analysis_ref: 'window-0', wall: 'west', include: true },
    { analysis_ref: 'window-1', wall: 'west', include: true },
    { analysis_ref: 'door-0', wall: 'east', include: true },
  ],
  furniture: [
    { analysis_ref: 'furniture-0', include: true },
    { analysis_ref: 'furniture-1', include: true },
    { analysis_ref: 'furniture-2', include: false },
  ],
  ...over,
});
const scene = (token: string, id: string, b: unknown) =>
  api('post', `/workspace/projects/${id}/scene`, token).send(b as object);

beforeAll(async () => {
  h = await createHarness({ valkeyDb: 10 });
  const member = memberFactory(h, '98782');
  ho = await member('Kavya Rao', 'homeowner');
  other = await member('Rohan Das', 'homeowner');
  const [n] = await h.db.sql<{ id: string }[]>`
    SELECT id FROM legal_notices WHERE kind = 'ai_processing'`;
  aiNotice = n!.id;
  await setting('features.ai', { enabled: true });
  for (const m of [ho, other]) {
    await api('post', '/me/consents', m.token)
      .send({ action: 'given', consents: [{ notice_id: aiNotice, purposes: ['ai_processing'] }] })
      .expect((r) => expect(r.status).toBeLessThan(300));
  }
  const [r] = await h.db.sql<{ value: Record<string, unknown> }[]>`
    SELECT value FROM settings WHERE key = 'ai.routes'`;
  await setting('ai.routes', {
    ...r!.value,
    room_analysis: { primary: 'fake', model_id: 'fake-vision-1', region: 'local' },
  });
  const [p] = await h.db.sql<{ value: Record<string, unknown> }[]>`
    SELECT value FROM settings WHERE key = 'ai.providers'`;
  await setting('ai.providers', { ...p!.value, fake: { enabled: true } });
  await h.db.sql.begin(async (tx) => {
    await tx`UPDATE ai_prompts SET active = false WHERE capability = 'room_analysis' AND active`;
    await tx`UPDATE ai_prompts SET active = true WHERE capability = 'room_analysis' AND version = 'p3'`;
  });
});

afterAll(async () => {
  await h?.close();
});

beforeEach(async () => {
  const rl = await h.valkey.keys('rl:*');
  if (rl.length) await h.valkey.del(...rl);
  await setting('features.flags', { overrides: {} });
  await setting('features.design_studio', { enabled: true });
  await setting('ai.capabilities', { room_analysis: true });
  await h.db
    .sql`UPDATE ai_runs SET status = 'cancelled' WHERE status IN ('queued', 'running', 'partial')`;
});

/** What a workspace generation leaves for one concept: spec, run, redesign row and output. */
async function concept(
  m: { userId: string },
  projectId: string,
  furniture: string[],
  preservation: 'strict' | 'flexible' = 'flexible',
): Promise<string> {
  const spec = {
    spec_version: 1,
    room_type: 'living',
    style_id: null,
    preservation,
    prompt_text: '',
    lighting: { time_of_day: 'auto', fixtures: 'auto' },
    colour_mood: 'auto',
    furnishing: 'auto',
    plants: 'auto',
    accessories: 'auto',
    materials: { floor: null, walls: null },
    camera: { mode: 'auto' },
    references: [],
    concepts: 1,
    directions: [
      {
        index: 1,
        label: 'Quiet Oak',
        style_slug: 'japandi',
        palette: ['#efe8dc', '#c8a27a', '#4e3b2c'],
        materials: ['oak', 'linen'],
        furniture_language: furniture,
        lighting: ['warm lamps'],
        why: ['Calm and warm.'],
      },
    ],
    seed: null,
    nonce: randomUUID().replace(/-/g, ''),
    style_slug: 'japandi',
  };
  const [s] = await h.db.sql<{ id: string }[]>`
    INSERT INTO workspace_specs (project_id, user_id, spec, compiler_version, prompt_version, instruction_hash)
    VALUES (${projectId}, ${m.userId}, ${JSON.stringify(spec)}::jsonb, '11', 'c11', ${'a'.repeat(64)}) RETURNING id`;
  const file = randomUUID();
  const key = `files/${file}/display.jpg`;
  await h.db.sql`
    INSERT INTO files (id, owner_user_id, purpose, visibility, storage_key, mime, size_bytes, width, height, sha256,
                       variants, scan_status, moderation_status, exif_stripped, upload_completed_at, source_kind)
    VALUES (${file}, ${m.userId}, 'ai_output', 'private', ${key}, 'image/jpeg', 2048, 2000, 1500,
            ${createHash('sha256').update(file).digest('hex')},
            ${JSON.stringify({ original: key, display: key, thumb: key })}::jsonb, 'clean', 'pending', true, now(),
            'ai_output')`;
  const [run] = await h.db.sql<{ id: string }[]>`
    INSERT INTO ai_runs (user_id, capability, status, provider, model_id, region, prompt_version, input_hash,
                         input_file_ids, params, output, consent_version, data_left_india, finished_at, spec_id)
    VALUES (${m.userId}, 'room_redesign', 'done', 'fake', 'fake-image-1', 'local', 'c11',
            ${createHash('sha256').update(`gen:${file}`).digest('hex')}, ${`{${file}}`}::uuid[],
            '{}'::jsonb, '{"refusal":null,"warnings":[]}'::jsonb, 'ai-processing-0', false, now(), ${s!.id})
    RETURNING id`;
  await h.db.sql`
    INSERT INTO room_redesigns (run_id, user_id, project_id, base_version, source_file_id, request)
    VALUES (${run!.id}, ${m.userId}, ${projectId}, 1, ${file}, '{}'::jsonb)`;
  const [o] = await h.db.sql<{ id: string }[]>`
    INSERT INTO ai_run_outputs (run_id, variant_index, file_id, concept_label, checks)
    VALUES (${run!.id}, 0, ${file}, 'Quiet Oak', '{"size":true,"aspect":true,"blank":true,"unchanged":true}'::jsonb)
    RETURNING id`;
  return o!.id;
}

const JAPANDI = [
  'low platform bed or low sofa',
  'solid wood centre table with rounded edges',
  'slatted oak bench',
  'paper or slatted screens to divide space',
];

describe('T2-7b: the concept furniture in the approximate room', () => {
  it('the old request (no source_output_id) is answered exactly as before and links no concept', async () => {
    const p = await project(ho);
    const out = ApproximateSceneResult.parse(
      (await scene(ho.token, p.id, body(p.versionId)).expect(201)).body,
    );
    expect(Object.keys(out).sort()).toEqual(
      ['design_project_id', 'labels', 'not_placed', 'placed', 'readiness'].sort(),
    );
    expect([...out.placed, ...out.not_placed].sort()).toEqual(['furniture-0', 'furniture-1']);
    const [row] = await h.db.sql<{ source_output_id: string | null }[]>`
      SELECT source_output_id FROM design_projects WHERE id = ${out.design_project_id}`;
    expect(row!.source_output_id).toBeNull();
    const check = ApproximateSceneCheck.parse(
      (
        await api(
          'get',
          `/workspace/projects/${p.id}/scenes/${out.design_project_id}/check`,
          ho.token,
        ).expect(200)
      ).body,
    );
    expect(check.source_output_id).toBeNull();
    expect(check.pieces).toEqual([]);
    expect(check.labels.estimate).toBe(true);
  });

  it("puts the concept's pieces in, labelled estimated size, one sofa only, and the check lists them", async () => {
    const p = await project(ho);
    const outputId = await concept(ho, p.id, JAPANDI);
    const out = ApproximateSceneResult.parse(
      (await scene(ho.token, p.id, body(p.versionId, { source_output_id: outputId })).expect(201))
        .body,
    );
    // The reading's sofa and coffee table were replaced by the concept's; refs stay reading refs.
    expect(out.placed).toEqual([]);
    expect(out.not_placed).toEqual([]);
    const [row] = await h.db.sql<{ source_output_id: string | null }[]>`
      SELECT source_output_id FROM design_projects WHERE id = ${out.design_project_id}`;
    expect(row!.source_output_id).toBe(outputId);
    const d = DesignProjectV2.parse(
      (
        await api('get', `/design/projects/${out.design_project_id}`, ho.token)
          .set('x-tatva-scene-versions', '2')
          .expect(200)
      ).body,
    );
    const objects = d.scene!.objects;
    expect(objects.filter((o) => o.category === 'sofa')).toHaveLength(1);
    const placedConcept = objects.filter((o) => o.id.startsWith('concept-'));
    expect(placedConcept.length).toBeGreaterThan(0);
    for (const o of placedConcept) expect(o.label.endsWith(', estimated size')).toBe(true);

    const check = ApproximateSceneCheck.parse(
      (
        await api(
          'get',
          `/workspace/projects/${p.id}/scenes/${out.design_project_id}/check`,
          ho.token,
        ).expect(200)
      ).body,
    );
    expect(check.source_output_id).toBe(outputId);
    expect(check.pieces.map((x) => [x.ref, x.category])).toEqual([
      ['concept-0', 'sofa'],
      ['concept-1', 'coffee_table'],
      ['concept-2', 'bench'],
      ['concept-3', null],
    ]);
    expect(check.pieces.every((x) => x.size === 'estimated')).toBe(true);
    expect(check.pieces.find((x) => x.ref === 'concept-3')!.state).toBe('not_placed');
    for (const x of check.pieces) {
      expect(x.state).toBe(objects.some((o) => o.id === x.ref) ? 'placed' : 'not_placed');
    }
    // T2-7c: at most three lines, all estimates, no rule figure in the payload.
    expect(check.lines.length).toBeGreaterThan(0);
    expect(check.lines.length).toBeLessThanOrEqual(3);
    expect(check.lines.every((l) => l.estimate)).toBe(true);
    expect(JSON.stringify(check)).not.toMatch(/required/);
    // The rule's source text quotes its working figure, so it is not sent either.
    for (const l of check.lines) expect(l).not.toHaveProperty('source');
    expect(check.labels.estimate).toBe(true);
  });

  it('strict preservation keeps the member sofa and table', async () => {
    const p = await project(ho);
    const outputId = await concept(ho, p.id, JAPANDI, 'strict');
    const out = ApproximateSceneResult.parse(
      (await scene(ho.token, p.id, body(p.versionId, { source_output_id: outputId })).expect(201))
        .body,
    );
    expect([...out.placed, ...out.not_placed].sort()).toEqual(['furniture-0', 'furniture-1']);
    const check = ApproximateSceneCheck.parse(
      (
        await api(
          'get',
          `/workspace/projects/${p.id}/scenes/${out.design_project_id}/check`,
          ho.token,
        ).expect(200)
      ).body,
    );
    expect(check.pieces.find((x) => x.category === 'sofa')!.state).toBe('not_placed');
  });

  it("is 404 for another member's concept, a concept of another project, and a made-up id", async () => {
    const p = await project(ho);
    const q = await project(ho);
    const theirs = await project(other);
    const foreign = await concept(other, theirs.id, JAPANDI);
    const elsewhere = await concept(ho, q.id, JAPANDI);
    for (const id of [foreign, elsewhere, randomUUID()]) {
      expect(
        err(
          (await scene(ho.token, p.id, body(p.versionId, { source_output_id: id })).expect(404))
            .body,
        ).code,
      ).toBe('NOT_FOUND');
    }
    await scene(ho.token, p.id, body(p.versionId, { source_output_id: 'nope' })).expect(400);
  });
});

describe('T2-7a: the sizes already given', () => {
  it('is null before any room, then the newest typed sizes; never for another member', async () => {
    const p = await project(ho);
    const path = `/workspace/projects/${p.id}/scene-sizes`;
    expect(WorkspaceSceneSizes.parse((await api('get', path, ho.token).expect(200)).body)).toEqual({
      sizes: null,
    });
    await scene(ho.token, p.id, body(p.versionId)).expect(201);
    await scene(
      ho.token,
      p.id,
      body(p.versionId, {
        dimensions: { width_mm: 3900, depth_mm: 5100, ceiling_height_mm: 3000 },
      }),
    ).expect(201);
    expect(WorkspaceSceneSizes.parse((await api('get', path, ho.token).expect(200)).body)).toEqual({
      sizes: { width_mm: 3900, depth_mm: 5100, ceiling_height_mm: 3000, on_site_confirmed: false },
    });
    await api('get', path, other.token).expect(404);
  });

  it('is 404 while ai_workspace_scene is off', async () => {
    const p = await project(ho);
    await setting('features.flags', { overrides: { ai_workspace_scene: false } });
    await api('get', `/workspace/projects/${p.id}/scene-sizes`, ho.token).expect(404);
    await api('get', `/workspace/from-design?design_project_id=${randomUUID()}`, ho.token).expect(
      404,
    );
  });
});

describe('T2-7d: From this design', () => {
  it('the room and the moodboard made from one concept list each other', async () => {
    await setting('features.boards', { enabled: true });
    const p = await project(ho);
    const outputId = await concept(ho, p.id, JAPANDI);
    const room = ApproximateSceneResult.parse(
      (await scene(ho.token, p.id, body(p.versionId, { source_output_id: outputId })).expect(201))
        .body,
    );
    const made = await api(
      'post',
      `/workspace/projects/${p.id}/concepts/${outputId}/moodboard`,
      ho.token,
    ).expect(201);
    const boardId = made.body.board_id as string;

    const fromRoom = FromThisDesign.parse(
      (
        await api(
          'get',
          `/workspace/from-design?design_project_id=${room.design_project_id}`,
          ho.token,
        ).expect(200)
      ).body,
    );
    expect(fromRoom.output_id).toBe(outputId);
    expect(fromRoom.workspace_project_id).toBe(p.id);
    expect(fromRoom.moodboards.map((b) => b.id)).toEqual([boardId]);
    expect(fromRoom.rooms.map((r) => r.id)).toEqual([room.design_project_id]);

    const fromBoard = FromThisDesign.parse(
      (await api('get', `/workspace/from-design?board_id=${boardId}`, ho.token).expect(200)).body,
    );
    expect(fromBoard.rooms.map((r) => r.id)).toEqual([room.design_project_id]);
    expect(fromBoard.moodboards.map((b) => b.id)).toEqual([boardId]);

    // An ordinary board that holds the same picture is not a moodboard from this design.
    const [plainBoard] = await h.db.sql<{ id: string }[]>`
      INSERT INTO boards (owner_user_id, name) VALUES (${ho.userId}, 'Ideas') RETURNING id`;
    await h.db.sql`
      INSERT INTO board_items (board_id, kind, ai_run_output_id, snapshot, sort_order, added_by_user_id)
      VALUES (${plainBoard!.id}, 'ai_design', ${outputId}, '{"title":"Concept picture"}'::jsonb, 0, ${ho.userId})`;
    const again = FromThisDesign.parse(
      (
        await api(
          'get',
          `/workspace/from-design?design_project_id=${room.design_project_id}`,
          ho.token,
        ).expect(200)
      ).body,
    );
    expect(again.moodboards.map((b) => b.id)).toEqual([boardId]);
    await api('get', `/workspace/from-design?board_id=${plainBoard!.id}`, ho.token).expect(404);

    // Not the other member's, and not for a room made from the reading only.
    await api('get', `/workspace/from-design?board_id=${boardId}`, other.token).expect(404);
    const plain = ApproximateSceneResult.parse(
      (await scene(ho.token, p.id, body(p.versionId)).expect(201)).body,
    );
    await api(
      'get',
      `/workspace/from-design?design_project_id=${plain.design_project_id}`,
      ho.token,
    ).expect(404);
    await api('get', '/workspace/from-design', ho.token).expect(400);
  });
});

describe('AI3-02: design status of concepts and rooms', () => {
  it('concepts are visual ideas; rooms are early designs until every size is measured on site', async () => {
    const p = await project(ho);
    const path = `/workspace/projects/${p.id}/design-status`;
    expect(
      WorkspaceDesignStatuses.parse((await api('get', path, ho.token).expect(200)).body),
    ).toEqual({ concepts: [], rooms: [] });
    const outputId = await concept(ho, p.id, JAPANDI);
    // A room with the concept's pieces and photo openings: estimated sizes.
    const withConcept = ApproximateSceneResult.parse(
      (await scene(ho.token, p.id, body(p.versionId, { source_output_id: outputId })).expect(201))
        .body,
    );
    // Sizes confirmed on site, no openings and no concept pieces: every size measured.
    const measured = ApproximateSceneResult.parse(
      (
        await scene(
          ho.token,
          p.id,
          body(p.versionId, {
            on_site_confirmed: true,
            openings: [
              { analysis_ref: 'window-0', wall: 'west', include: false },
              { analysis_ref: 'window-1', wall: 'west', include: false },
              { analysis_ref: 'door-0', wall: 'east', include: false },
            ],
          }),
        ).expect(201)
      ).body,
    );
    const out = WorkspaceDesignStatuses.parse((await api('get', path, ho.token).expect(200)).body);
    expect(out.concepts).toEqual([{ output_id: outputId, design_status: 'visual_concept' }]);
    const byId = Object.fromEntries(out.rooms.map((r) => [r.design_project_id, r.design_status]));
    expect(byId[withConcept.design_project_id]).toBe('preliminary_design');
    expect(byId[measured.design_project_id]).toBe('dimensioned_design');
    // Nothing is above "Design with sizes" before approval records exist (AI3-10).
    for (const r of out.rooms)
      expect(['auto_checked', 'professionally_reviewed', 'approved_for_production']).not.toContain(
        r.design_status,
      );
    // Not the other member's; 404 while the workspace is off.
    await api('get', path, other.token).expect(404);
    await api('get', `/workspace/projects/${randomUUID()}/design-status`, ho.token).expect(404);
    await setting('features.flags', { overrides: { ai_workspace: false } });
    await api('get', path, ho.token).expect(404);
  });
});
