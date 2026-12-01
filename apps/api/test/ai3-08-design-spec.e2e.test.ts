import { createHash, randomUUID } from 'node:crypto';
import { FAKE_OUTPUTS, FAKE_ROOM_V3 } from '@tatva/ai';
import {
  ApproximateSceneResult,
  DesignSpec,
  DesignSpecExport,
  ErrorEnvelope,
  RoomPhotoSet,
  WorkspaceDesignStatuses,
  WorkspaceProject,
  deriveRoomFindings,
} from '@tatva/contracts';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from './harness';
import { bearer, memberFactory } from './member';

/**
 * AI3-08: the dimensioned design specification (`GET /workspace/projects/:id/spec`) and its PDF
 * export through J-41. Fixtures follow the T2-7 suite: files are rows, no AI call is made, nothing
 * is written to object storage (the job is queued, not run).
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
  h = await createHarness({ valkeyDb: 11 });
  const member = memberFactory(h, '98783');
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
  await setting('features.design_spec', { enabled: true });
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

const specOf = async (token: string, id: string) =>
  DesignSpec.parse((await api('get', `/workspace/projects/${id}/spec`, token).expect(200)).body);

describe('AI3-08: the design specification', () => {
  it('answers 404 while design_spec is off, for a foreign project and a bad id; 400 for a query key', async () => {
    const p = await project(ho, false);
    const path = `/workspace/projects/${p.id}/spec`;
    await api('get', path, ho.token).expect(200);
    await api('get', path, other.token).expect(404);
    await api('get', `/workspace/projects/${randomUUID()}/spec`, ho.token).expect(404);
    await api('get', '/workspace/projects/not-a-uuid/spec', ho.token).expect(404);
    const bad = await api('get', `${path}?output_id=${randomUUID()}`, ho.token).expect(400);
    expect(err(bad.body).code).toBe('VALIDATION_FAILED');
    await api('post', `${path}/exports`, other.token).send({}).expect(404);
    await setting('features.flags', { overrides: { design_spec: false } });
    await api('get', path, ho.token).expect(404);
    await api('post', `${path}/exports`, ho.token).send({}).expect(404);
    await setting('features.flags', { overrides: { ai_workspace: false } });
    await api('get', path, ho.token).expect(404);
  });

  it('before any design says to make one first', async () => {
    const p = await project(ho, false);
    const spec = await specOf(ho.token, p.id);
    expect(spec.concept).toBeNull();
    expect(spec.room).toBeNull();
    expect(spec.pieces).toEqual([]);
    expect(spec.open_items.map((o) => o.kind)).toEqual(['no_concept']);
    expect(spec.design_status).toBe('visual_concept');
  });

  it('without a room: template sizes, the unsizeable piece and the missing room are open items', async () => {
    const p = await project(ho, false);
    const outputId = await concept(ho, p.id, JAPANDI);
    const spec = await specOf(ho.token, p.id);
    expect(spec.concept).toEqual({ output_id: outputId, label: 'Quiet Oak' });
    expect(spec.room).toBeNull();
    expect(spec.pieces.length).toBeGreaterThan(0);
    for (const piece of spec.pieces) {
      expect(piece.placed).toBe(false);
      expect(piece.source === 'measured').toBe(false);
      if (piece.size === null) expect(piece.source).toBeNull();
    }
    const screens = spec.pieces.find((x) => x.name.startsWith('Paper or slatted screens'));
    expect(screens?.size).toBeNull();
    const kinds = spec.open_items.map((o) => o.kind);
    expect(kinds[0]).toBe('no_room');
    expect(kinds).toContain('piece_no_size');
    expect(kinds).toContain('piece_estimated');
    // The status is the one the concept's chip shows.
    const statuses = WorkspaceDesignStatuses.parse(
      (await api('get', `/workspace/projects/${p.id}/design-status`, ho.token).expect(200)).body,
    );
    expect(spec.design_status).toBe(
      statuses.concepts.find((c) => c.output_id === outputId)!.design_status,
    );
    expect(spec.lighting_ideas).toEqual(['warm lamps']);
  });

  it("with a room: the room's sizes and states, placed pieces, and the room chip's status", async () => {
    const p = await project(ho);
    const outputId = await concept(ho, p.id, JAPANDI);
    const made = ApproximateSceneResult.parse(
      (await scene(ho.token, p.id, body(p.versionId, { source_output_id: outputId })).expect(201))
        .body,
    );
    const spec = await specOf(ho.token, p.id);
    expect(spec.concept?.output_id).toBe(outputId);
    expect(spec.room?.design_project_id).toBe(made.design_project_id);
    expect(spec.room?.width).toEqual({ value_mm: 4200, state: 'estimated' });
    expect(spec.pieces.some((x) => x.placed && x.ref.startsWith('concept-'))).toBe(true);
    expect(spec.open_items.some((o) => o.kind === 'no_room')).toBe(false);
    expect(spec.open_items.filter((o) => o.kind === 'room_not_measured').length).toBeGreaterThan(0);
    const statuses = WorkspaceDesignStatuses.parse(
      (await api('get', `/workspace/projects/${p.id}/design-status`, ho.token).expect(200)).body,
    );
    const room = statuses.rooms.find((r) => r.design_project_id === made.design_project_id)!;
    expect(spec.design_status).toBe(room.design_status);
    expect(spec.design_status).toBe('preliminary_design');
  });

  it('queues one spec PDF on J-41 with the spec stored, and keeps it off the image export routes', async () => {
    const p = await project(ho, false);
    await concept(ho, p.id, JAPANDI);
    const path = `/workspace/projects/${p.id}/spec/exports`;
    const bad = await api('post', path, ho.token).send({ kind: 'image' }).expect(400);
    expect(err(bad.body).code).toBe('VALIDATION_FAILED');
    const first = DesignSpecExport.parse(
      (await api('post', path, ho.token).send({}).expect(201)).body,
    );
    expect(first.kind).toBe('spec_pdf');
    expect(first.status).toBe('queued');
    expect(first.url).toBeNull();
    expect(first.file_name.endsWith(', design specification, Tatva.pdf')).toBe(true);
    const again = DesignSpecExport.parse(
      (await api('post', path, ho.token).send({}).expect(200)).body,
    );
    expect(again.id).toBe(first.id);
    const [row] = await h.db.sql<{ kind: string; spec: unknown; version_id: string }[]>`
      SELECT kind, spec, version_id FROM redesign_exports WHERE id = ${first.id}`;
    expect(row!.kind).toBe('spec_pdf');
    expect(row!.version_id).toBe(p.versionId);
    const stored = DesignSpec.parse(
      typeof row!.spec === 'string' ? JSON.parse(row!.spec) : row!.spec,
    );
    expect(stored).toEqual(await specOf(ho.token, p.id));
    DesignSpecExport.parse((await api('get', `${path}/${first.id}`, ho.token).expect(200)).body);
    await api('get', `${path}/${first.id}`, other.token).expect(404);
    await api('get', `/rooms/exports/${first.id}`, ho.token).expect(404);
  });

  it("follows the current version's concept when the member kept one (rule 1)", async () => {
    const p = await project(ho, false);
    const older = await concept(ho, p.id, JAPANDI);
    const newer = await concept(ho, p.id, ['solid wood centre table with rounded edges']);
    // Without a kept design the newest concept is followed (rule 3).
    expect((await specOf(ho.token, p.id)).concept?.output_id).toBe(newer);
    // Keep the older concept as the current version, as the keep route stores it (same run, same image).
    const [o] = await h.db.sql<{ run_id: string; file_id: string }[]>`
      SELECT run_id, file_id FROM ai_run_outputs WHERE id = ${older}`;
    const [v] = await h.db.sql<{ id: string }[]>`
      INSERT INTO redesign_versions (project_id, user_id, number, kind, file_id, original_file_id,
                                     made_with_ai, run_id)
      SELECT ${p.id}, ${ho.userId}, 2, 'ai_redesign', ${o!.file_id}, original_file_id, true, ${o!.run_id}
        FROM redesign_versions WHERE id = ${p.versionId}
      RETURNING id`;
    await h.db
      .sql`UPDATE design_projects SET current_redesign_version_id = ${v!.id} WHERE id = ${p.id}`;
    const spec = await specOf(ho.token, p.id);
    expect(spec.concept?.output_id).toBe(older);
    expect(spec.pieces.some((x) => x.name.startsWith('Paper or slatted screens'))).toBe(true);
  });

  it('two PDF requests at once give one export', async () => {
    const p = await project(ho, false);
    await concept(ho, p.id, JAPANDI);
    const path = `/workspace/projects/${p.id}/spec/exports`;
    const [a, b] = await Promise.all([
      api('post', path, ho.token).send({}),
      api('post', path, ho.token).send({}),
    ]);
    expect([a.status, b.status].sort()).toEqual([200, 201]);
    expect(DesignSpecExport.parse(a.body).id).toBe(DesignSpecExport.parse(b.body).id);
  });

  it('answers 409 INVALID_STATE for a PDF before the project has a version', async () => {
    const p = await project(ho, false);
    await h.db
      .sql`UPDATE design_projects SET current_redesign_version_id = NULL WHERE id = ${p.id}`;
    await h.db.sql`DELETE FROM redesign_versions WHERE project_id = ${p.id}`;
    const res = await api('post', `/workspace/projects/${p.id}/spec/exports`, ho.token)
      .send({})
      .expect(409);
    expect(err(res.body).code).toBe('INVALID_STATE');
  });
});
