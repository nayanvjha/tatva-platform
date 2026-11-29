import { createHash, randomUUID } from 'node:crypto';
import {
  ErrorEnvelope,
  HomeProjectDetail,
  ProjectAssetList,
  RoomPhotoSet,
  SpineProjectList,
  WorkspaceProject,
} from '@tatva/contracts';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from './harness';
import { bearer, memberFactory } from './member';

/**
 * G-12 gaps on the real AppModule: (1) `POST /workspace/projects` with `home_project_id` links the
 * room photo into the home project in the same transaction (edit rights, not archived, behind
 * `studio_workspace_v2`; without the field nothing changes); (2) each version in the workspace
 * payload carries its instruction summary and model from stored rows. Photos are file rows as J-12
 * leaves them, so nothing here writes to object storage.
 */
let h: Harness;
let owner: { token: string; userId: string };
let editor: { token: string; userId: string };
let viewer: { token: string; userId: string };
let stranger: { token: string; userId: string };
let homeId: string;
const PREFIX = '97550';
const server = () => h.app.getHttpServer();
const codeOf = (body: unknown) => ErrorEnvelope.parse(body).error.code;
const setting = (key: string, value: unknown) =>
  h.db
    .sql`INSERT INTO settings (key, value, description) VALUES (${key}, ${JSON.stringify(value)}::jsonb, 'test')
           ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`;
const api = (method: 'get' | 'post' | 'delete', path: string, token: string, key?: string) => {
  const agent = request(server());
  return agent[method](`/api/v1${path}`)
    .set(bearer(token))
    .set('Idempotency-Key', key ?? randomUUID());
};

async function photo(
  ownerId: string,
  purpose: 'ai_input' | 'ai_output' = 'ai_input',
): Promise<string> {
  const id = randomUUID();
  const key = `files/${id}/display.jpg`;
  await h.db.sql`
    INSERT INTO files (id, owner_user_id, purpose, visibility, storage_key, mime, size_bytes, width, height, sha256,
                       variants, scan_status, moderation_status, exif_stripped, upload_completed_at, source_kind)
    VALUES (${id}, ${ownerId}, ${purpose}::file_purpose, 'private', ${key}, 'image/jpeg', 2048, 2000, 1500,
            ${createHash('sha256').update(id).digest('hex')},
            ${JSON.stringify({ original: key, display: key, thumb: key })}::jsonb, 'clean', 'pending', true, now(),
            ${purpose === 'ai_output' ? 'ai_output' : 'user_upload'})`;
  return id;
}

async function roomSet(m: { token: string; userId: string }): Promise<string> {
  const files = [await photo(m.userId)];
  return RoomPhotoSet.parse(
    (await api('post', '/rooms/photo-sets', m.token).send({ file_ids: files }).expect(201)).body,
  ).id;
}

const create = (m: { token: string }, body: Record<string, unknown>, key?: string) =>
  api('post', '/workspace/projects', m.token, key).send(body);

const links = (projectId: string) =>
  h.db.sql<
    {
      id: string;
      kind: string;
      file_id: string;
      source_kind: string;
      provenance: Record<string, unknown>;
      deleted_at: Date | null;
    }[]
  >`
    SELECT id, kind, file_id, source_kind, provenance, deleted_at FROM project_assets WHERE project_id = ${projectId} ORDER BY created_at`;

async function join(who: { token: string }, role: string, seq: number) {
  await api('post', `/home-projects/${homeId}/members`, owner.token)
    .send({ phone: `${PREFIX}${String(seq).padStart(5, '0')}`, role })
    .expect(201);
  const mine = SpineProjectList.parse(
    (await api('get', '/me/projects', who.token).expect(200)).body,
  );
  await api(
    'post',
    `/me/project-invites/${mine.data.find((p) => p.id === homeId)!.invite_id}/accept`,
    who.token,
  ).expect(200);
}

beforeAll(async () => {
  h = await createHarness({ valkeyDb: 9 });
  const make = memberFactory(h, PREFIX);
  owner = await make('Asha Rao', 'homeowner');
  editor = await make('Ravi Kumar', 'homeowner');
  viewer = await make('Kabir Das', 'homeowner');
  stranger = await make('Neha Jain', 'homeowner');
  await setting('features.ai', { enabled: true });
  await setting('features.plan_studio', { enabled: true });
  await setting('features.project_spine', { enabled: true });
  await setting('features.studio_workspace_v2', { enabled: true });
  const [n] = await h.db.sql<
    { id: string }[]
  >`SELECT id FROM legal_notices WHERE kind = 'ai_processing'`;
  for (const m of [owner, editor, viewer, stranger]) {
    await api('post', '/me/consents', m.token)
      .send({ action: 'given', consents: [{ notice_id: n!.id, purposes: ['ai_processing'] }] })
      .expect(201);
  }
  homeId = HomeProjectDetail.parse(
    (await api('post', '/home-projects', owner.token).send({ name: 'Our flat' }).expect(201)).body,
  ).id;
  await join(editor, 'editor', 1);
  await join(viewer, 'viewer', 2);
});

afterAll(async () => {
  await h?.close();
});

beforeEach(async () => {
  const rl = await h.valkey.keys('rl:*');
  if (rl.length) await h.valkey.del(...rl);
  await setting('features.studio_workspace_v2', { enabled: true });
  await h.db.sql`UPDATE home_projects SET archived_at = NULL WHERE id = ${homeId}`;
});

describe('spine link on create', () => {
  it('links the room photo into the home project once (idempotent replay), and bumps its activity', async () => {
    const setId = await roomSet(owner);
    const [before] = await h.db.sql<
      { at: Date }[]
    >`SELECT last_activity_at AS at FROM home_projects WHERE id = ${homeId}`;
    const key = randomUUID();
    const p = WorkspaceProject.parse(
      (
        await create(
          owner,
          { source_photo_set_id: setId, home_project_id: homeId, title: 'Hall makeover' },
          key,
        ).expect(201)
      ).body,
    );
    const again = await create(
      owner,
      { source_photo_set_id: setId, home_project_id: homeId, title: 'Hall makeover' },
      key,
    ).expect(201);
    expect(again.body.id).toBe(p.id);
    const rows = (await links(homeId)).filter((r) => r.file_id === p.source_file_id);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      kind: 'file',
      file_id: p.source_file_id,
      source_kind: 'studio',
      deleted_at: null,
    });
    expect(rows[0]!.provenance).toEqual({ origin: 'studio', linked_by: 'member' });
    const [after] = await h.db.sql<
      { at: Date }[]
    >`SELECT last_activity_at AS at FROM home_projects WHERE id = ${homeId}`;
    expect(new Date(after!.at).getTime()).toBeGreaterThanOrEqual(new Date(before!.at).getTime());
    // The project page lists it for a viewer on the project.
    const assets = ProjectAssetList.parse(
      (await api('get', `/home-projects/${homeId}/assets`, viewer.token).expect(200)).body,
    );
    const listed = assets.data.find((a) => a.id === rows[0]!.id)!;
    expect(listed).toMatchObject({
      title: 'Hall makeover',
      available: true,
      file_id: p.source_file_id,
      source_kind: 'studio',
    });
    const pic = await api(
      'get',
      `/home-projects/${homeId}/assets/${listed.id}/image?variant=thumb`,
      viewer.token,
    ).redirects(0);
    expect(pic.status).toBe(302);
    // A second design from the same photo shares the one link; deleting the first keeps it while
    // the second still starts from that photo, and deleting the second unlinks it.
    const second = WorkspaceProject.parse(
      (await create(owner, { source_photo_set_id: setId, home_project_id: homeId }).expect(201))
        .body,
    );
    expect(second.source_file_id).toBe(p.source_file_id);
    expect((await links(homeId)).filter((r) => r.file_id === p.source_file_id)).toHaveLength(1);
    await api('delete', `/workspace/projects/${p.id}`, owner.token).expect(204);
    expect((await links(homeId)).find((r) => r.id === rows[0]!.id)!.deleted_at).toBeNull();
    await api('delete', `/workspace/projects/${second.id}`, owner.token).expect(204);
    expect((await links(homeId)).find((r) => r.id === rows[0]!.id)!.deleted_at).not.toBeNull();
  });

  it('lets an editor link; a viewer and a stranger get 404 and nothing is made', async () => {
    const ok = WorkspaceProject.parse(
      (
        await create(editor, {
          source_photo_set_id: await roomSet(editor),
          home_project_id: homeId,
        }).expect(201)
      ).body,
    );
    expect(
      (await links(homeId)).some((r) => r.file_id === ok.source_file_id && r.deleted_at === null),
    ).toBe(true);
    for (const who of [viewer, stranger]) {
      const setId = await roomSet(who);
      const res = await create(who, { source_photo_set_id: setId, home_project_id: homeId }).expect(
        404,
      );
      expect(codeOf(res.body)).toBe('PROJECT_NOT_FOUND');
      const [n] = await h.db.sql<{ n: number }[]>`
        SELECT count(*)::int AS n FROM design_projects WHERE owner_user_id = ${who.userId} AND kind = 'workspace'`;
      expect(n!.n).toBe(0);
    }
    // An unknown project id is the same 404.
    const res = await create(owner, {
      source_photo_set_id: await roomSet(owner),
      home_project_id: randomUUID(),
    }).expect(404);
    expect(codeOf(res.body)).toBe('PROJECT_NOT_FOUND');
  });

  it('refuses an archived project (409) and a hand-off with a project (400)', async () => {
    await h.db.sql`UPDATE home_projects SET archived_at = now() WHERE id = ${homeId}`;
    const res = await create(owner, {
      source_photo_set_id: await roomSet(owner),
      home_project_id: homeId,
    }).expect(409);
    expect(codeOf(res.body)).toBe('PROJECT_ARCHIVED');
    const hand = await create(owner, {
      from_redesign_run_id: randomUUID(),
      home_project_id: homeId,
    }).expect(400);
    expect(codeOf(hand.body)).toBe('VALIDATION_FAILED');
  });

  it('refuses the field while studio_workspace_v2 is off; without the field nothing is linked', async () => {
    await setting('features.studio_workspace_v2', { enabled: false });
    const res = await create(owner, {
      source_photo_set_id: await roomSet(owner),
      home_project_id: homeId,
    }).expect(400);
    expect(codeOf(res.body)).toBe('VALIDATION_FAILED');
    const before = (await links(homeId)).length;
    await create(owner, { source_photo_set_id: await roomSet(owner) }).expect(201);
    await setting('features.studio_workspace_v2', { enabled: true });
    await create(owner, { source_photo_set_id: await roomSet(owner) }).expect(201);
    expect((await links(homeId)).length).toBe(before);
  });
});

describe('history metadata per version', () => {
  it('gives each version its stored words and model; the original has neither', async () => {
    const p = WorkspaceProject.parse(
      (await create(owner, { source_photo_set_id: await roomSet(owner) }).expect(201)).body,
    );
    const src = p.source_file_id!;
    const run = async (
      capability: string,
      params: Record<string, unknown>,
      specId: string | null,
    ) => {
      const [r] = await h.db.sql<{ id: string }[]>`
        INSERT INTO ai_runs (user_id, capability, status, provider, model_id, prompt_version, input_hash, params,
                             consent_version, data_left_india, spec_id)
        VALUES (${owner.userId}, ${capability}::ai_capability, 'done', 'fake', 'fake-image-1', 'test', ${createHash('sha256').update(randomUUID()).digest('hex')},
                ${JSON.stringify(params)}::jsonb, 'test', false, ${specId})
        RETURNING id`;
      return r!.id;
    };
    const version = async (
      n: number,
      kind: string,
      ai: boolean,
      runId: string | null,
      extra: { spec?: string; edit?: string } = {},
    ) => {
      const file = n === 1 ? src : await photo(owner.userId, 'ai_output');
      const [v] = await h.db.sql<{ id: string }[]>`
        INSERT INTO redesign_versions (project_id, user_id, number, kind, file_id, original_file_id, made_with_ai, run_id, spec_id, edit_id)
        VALUES (${p.id}, ${owner.userId}, ${n}, ${kind}, ${file}, ${src}, ${ai}, ${runId}, ${extra.spec ?? null}, ${extra.edit ?? null})
        RETURNING id`;
      return v!.id;
    };
    const long =
      'Make it warm and calm with more plants, a jute rug, brass lamps by the sofa and soft white curtains';
    const [spec] = await h.db.sql<{ id: string }[]>`
      INSERT INTO workspace_specs (project_id, user_id, spec, compiler_version, prompt_version)
      VALUES (${p.id}, ${owner.userId}, ${JSON.stringify({ prompt_text: long })}::jsonb, 'test', 'test') RETURNING id`;
    const original = await version(1, 'original', false, null);
    const concept = await version(
      2,
      'ai_redesign',
      true,
      await run('room_redesign', {}, spec!.id),
      { spec: spec!.id },
    );
    const [edit] = await h.db.sql<{ id: string }[]>`
      INSERT INTO workspace_edits (project_id, user_id, base_version_id, kind, scope, instruction, status)
      VALUES (${p.id}, ${owner.userId}, ${concept}, 'material', 'local', 'Teak   floor', 'done') RETURNING id`;
    const edited = await version(
      3,
      'ai_edit',
      true,
      await run('room_edit', { instruction: 'not this' }, null),
      { edit: edit!.id },
    );
    const g11 = await version(
      4,
      'ai_edit',
      true,
      await run('room_edit', { instruction: 'Brighter walls' }, null),
    );
    const blank = await version(
      5,
      'ai_redesign',
      true,
      await run('room_redesign', { instruction: '' }, null),
    );

    const got = WorkspaceProject.parse(
      (await api('get', `/workspace/projects/${p.id}`, owner.token).expect(200)).body,
    );
    const by = new Map(got.versions.map((v) => [v.id, v]));
    expect(by.get(original)).toMatchObject({ instruction_summary: null, model: null });
    const c = by.get(concept)!;
    expect(c.instruction_summary!.endsWith('…')).toBe(true);
    expect(c.instruction_summary!.length).toBeLessThanOrEqual(81);
    expect(long.startsWith(c.instruction_summary!.slice(0, -1))).toBe(true);
    expect(c.model).toEqual({ provider: 'fake', model_id: 'fake-image-1' });
    expect(by.get(edited)!.instruction_summary).toBe('Teak floor');
    expect(by.get(g11)!.instruction_summary).toBe('Brighter walls');
    expect(by.get(blank)).toMatchObject({
      instruction_summary: null,
      model: { provider: 'fake', model_id: 'fake-image-1' },
    });

    // With the Studio switch off the payload is as before: neither key is sent.
    await setting('features.studio_workspace_v2', { enabled: false });
    const off = (await api('get', `/workspace/projects/${p.id}`, owner.token).expect(200))
      .body as WorkspaceProject;
    for (const v of off.versions) {
      expect(v).not.toHaveProperty('instruction_summary');
      expect(v).not.toHaveProperty('model');
    }
  });
});
