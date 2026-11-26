import { createHash, randomUUID } from 'node:crypto';
import {
  CSRF_HEADER,
  ErrorEnvelope,
  RedesignExport,
  RedesignVersion,
  RedesignVersionList,
  RoomPhotoSet,
  WorkspaceProject,
  WorkspaceProjectList,
} from '@tatva/contracts';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from './harness';
import {
  WEB_ORIGIN,
  setWebSignin,
  webGet,
  webSignIn,
  webWrite,
  type WebMember,
} from './web-member';

/**
 * ARD 03C web parity: the workspace routes and every redesign versions and exports route accept the
 * web member cookie (`__Host-tatva_member`), and a cookie write with a wrong CSRF token answers 403
 * `CSRF_REJECTED`. No object storage is written (photo rows as J-12 leaves them).
 */

let h: Harness;
let m: WebMember;
const server = () => h.app.getHttpServer();
const code = (body: unknown) => ErrorEnvelope.parse(body).error.code;
const setting = (key: string, value: unknown) =>
  h.db
    .sql`INSERT INTO settings (key, value, description) VALUES (${key}, ${JSON.stringify(value)}::jsonb, 'test')
           ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`;

async function photo(
  owner: string,
  purpose: 'ai_input' | 'ai_output' = 'ai_input',
): Promise<string> {
  const id = randomUUID();
  const key = `files/${id}/display.jpg`;
  await h.db.sql`
    INSERT INTO files (id, owner_user_id, purpose, visibility, storage_key, mime, size_bytes, width, height, sha256,
                       variants, scan_status, moderation_status, exif_stripped, upload_completed_at, source_kind)
    VALUES (${id}, ${owner}, ${purpose}::file_purpose, 'private', ${key}, 'image/jpeg', 2048, 2000, 1500,
            ${createHash('sha256').update(id).digest('hex')},
            ${JSON.stringify({ original: key, display: key, thumb: key })}::jsonb, 'clean',
            ${purpose === 'ai_output' ? 'approved' : 'pending'}::moderation_status, true, now(),
            ${purpose === 'ai_output' ? 'ai_output' : 'user_upload'})`;
  return id;
}

/** A cookie write with a CSRF header that does not match the cookie. */
const badCsrf = (method: 'post' | 'patch' | 'delete', path: string) => {
  const agent = request(server());
  return agent[method](path)
    .set('Cookie', m.cookie)
    .set('Origin', WEB_ORIGIN)
    .set(CSRF_HEADER, 'not-the-token')
    .set('Idempotency-Key', randomUUID());
};

const write = (method: 'post' | 'patch' | 'delete', path: string) =>
  webWrite(h, m, method, path).set('Idempotency-Key', randomUUID());

beforeAll(async () => {
  h = await createHarness({ valkeyDb: 5 });
  await setting('features.ai', { enabled: true });
  await setWebSignin(h, true);
  m = await webSignIn(h, '9871900001');
  await h.db
    .sql`INSERT INTO user_roles (user_id, role) VALUES (${m.userId}, 'homeowner') ON CONFLICT DO NOTHING`;
  await h.db.sql`UPDATE users SET active_role = 'homeowner' WHERE id = ${m.userId}`;
});

afterAll(async () => {
  await h?.close();
});

beforeEach(async () => {
  const rl = await h.valkey.keys('rl:*');
  if (rl.length) await h.valkey.del(...rl);
  await setting('features.ai', { enabled: true });
  await setting('features.flags', { overrides: {} });
  await setting('ai.capabilities', {
    room_analysis: true,
    design_brief: false,
    room_redesign: true,
    moodboard: false,
  });
});

describe('workspace routes with the web cookie', () => {
  it('ARD 11: reads an own room designer project with the cookie (the approximate room preview)', async () => {
    await setting('features.design_studio', { enabled: true });
    const [d] = await h.db.sql<{ id: string }[]>`
      INSERT INTO design_projects (owner_user_id, title, room_type) VALUES (${m.userId}, 'Web read', 'bedroom')
      RETURNING id`;
    const res = await webGet(h, m, `/api/v1/design/projects/${d!.id}`);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ id: d!.id, title: 'Web read' });
    const [other] = await h.db.sql<{ id: string }[]>`
      INSERT INTO design_projects (owner_user_id, title, room_type)
      SELECT id, 'Not mine', 'bedroom' FROM users WHERE id <> ${m.userId} LIMIT 1 RETURNING id`;
    if (other) expect((await webGet(h, m, `/api/v1/design/projects/${other.id}`)).status).toBe(404);
  });

  it('reads and writes with the cookie; a wrong CSRF token is refused', async () => {
    const files = [await photo(m.userId), await photo(m.userId)];
    const set = RoomPhotoSet.parse(
      (await write('post', '/api/v1/rooms/photo-sets').send({ file_ids: files }).expect(201)).body,
    );
    const refused = await badCsrf('post', '/api/v1/workspace/projects')
      .send({ source_photo_set_id: set.id })
      .expect(403);
    expect(code(refused.body)).toBe('CSRF_REJECTED');
    const p = WorkspaceProject.parse(
      (
        await write('post', '/api/v1/workspace/projects')
          .send({ source_photo_set_id: set.id })
          .expect(201)
      ).body,
    );
    const list = WorkspaceProjectList.parse(
      (await webGet(h, m, '/api/v1/workspace/projects').expect(200)).body,
    );
    expect(list.items.map((i) => i.id)).toContain(p.id);
    await webGet(h, m, `/api/v1/workspace/projects/${p.id}`).expect(200);
    expect(
      code(
        (
          await badCsrf('patch', `/api/v1/workspace/projects/${p.id}`)
            .send({ title: 'x' })
            .expect(403)
        ).body,
      ),
    ).toBe('CSRF_REJECTED');
    await write('patch', `/api/v1/workspace/projects/${p.id}`).send({ title: 'Study' }).expect(200);
    expect(
      code(
        (
          await badCsrf('post', `/api/v1/workspace/projects/${p.id}/generations`)
            .send({ settings: {}, concepts: 1 })
            .expect(403)
        ).body,
      ),
    ).toBe('CSRF_REJECTED');
    const out = randomUUID();
    expect(
      code(
        (
          await badCsrf('post', `/api/v1/workspace/projects/${p.id}/versions/${out}/keep`).expect(
            403,
          )
        ).body,
      ),
    ).toBe('CSRF_REJECTED');
    expect(
      code((await badCsrf('delete', `/api/v1/workspace/projects/${p.id}`).expect(403)).body),
    ).toBe('CSRF_REJECTED');
    await write('delete', `/api/v1/workspace/projects/${p.id}`).expect(204);
    // Without a cookie or a token it is signed out.
    await request(server()).get('/api/v1/workspace/projects').expect(401);
  });
});

describe('versions and exports with the web cookie (web parity)', () => {
  async function project() {
    const [p] = await h.db.sql<{ id: string }[]>`
      INSERT INTO design_projects (owner_user_id, title, room_type, kind)
      VALUES (${m.userId}, 'Living room redesign', 'living', 'workspace') RETURNING id`;
    const original = await photo(m.userId);
    const made = await photo(m.userId, 'ai_output');
    const [v1] = await h.db.sql<{ id: string }[]>`
      INSERT INTO redesign_versions (project_id, user_id, number, kind, file_id, original_file_id, made_with_ai)
      VALUES (${p!.id}, ${m.userId}, 1, 'original', ${original}, ${original}, false) RETURNING id`;
    const [v2] = await h.db.sql<{ id: string }[]>`
      INSERT INTO redesign_versions (project_id, user_id, number, kind, file_id, original_file_id, made_with_ai)
      VALUES (${p!.id}, ${m.userId}, 2, 'ai_redesign', ${made}, ${original}, true) RETURNING id`;
    await h.db
      .sql`UPDATE design_projects SET current_redesign_version_id = ${v2!.id} WHERE id = ${p!.id}`;
    return { id: p!.id, v1: v1!.id, v2: v2!.id };
  }

  it('every versions and exports route accepts the cookie and refuses a bad CSRF token', async () => {
    const p = await project();
    // GET /rooms/projects/:projectId/versions
    const list = RedesignVersionList.parse(
      (await webGet(h, m, `/api/v1/rooms/projects/${p.id}/versions`).expect(200)).body,
    );
    expect(list.items).toHaveLength(2);

    // POST /rooms/versions/:versionId/restore
    const restore = `/api/v1/rooms/versions/${p.v1}/restore`;
    expect(
      code(
        (await badCsrf('post', restore).send({ expected_current_version_id: p.v2 }).expect(403))
          .body,
      ),
    ).toBe('CSRF_REJECTED');
    await write('post', restore).send({ expected_current_version_id: p.v2 }).expect(200);

    // PATCH /rooms/versions/:versionId
    const note = `/api/v1/rooms/versions/${p.v2}`;
    expect(code((await badCsrf('patch', note).send({ note: 'Nice' }).expect(403)).body)).toBe(
      'CSRF_REJECTED',
    );
    await write('patch', note).send({ note: 'Nice' }).expect(200);

    // POST /rooms/versions/:versionId/duplicate (a workspace copy stays a workspace project)
    const dup = `/api/v1/rooms/versions/${p.v2}/duplicate`;
    expect(code((await badCsrf('post', dup).send({}).expect(403)).body)).toBe('CSRF_REJECTED');
    const copy = RedesignVersionList.parse((await write('post', dup).send({}).expect(201)).body);
    const [row] = await h.db.sql<{ kind: string }[]>`
      SELECT kind FROM design_projects WHERE id = ${copy.project_id}`;
    expect(row!.kind).toBe('workspace');

    // POST /rooms/versions/:versionId/exports, GET and DELETE /rooms/exports/:exportId
    const exports = `/api/v1/rooms/versions/${p.v2}/exports`;
    expect(code((await badCsrf('post', exports).send({ kind: 'image' }).expect(403)).body)).toBe(
      'CSRF_REJECTED',
    );
    const made = RedesignExport.parse(
      (await write('post', exports).send({ kind: 'image' }).expect(201)).body,
    );
    await webGet(h, m, `/api/v1/rooms/exports/${made.id}`).expect(200);
    expect(
      code((await badCsrf('delete', `/api/v1/rooms/exports/${made.id}`).expect(403)).body),
    ).toBe('CSRF_REJECTED');
    await write('delete', `/api/v1/rooms/exports/${made.id}`).expect(204);
  });

  it('ARD 10: renames with a label, branches in the same project, and the turns route checks CSRF', async () => {
    const p = await project();
    const path = `/api/v1/rooms/versions/${p.v2}`;
    expect(code((await badCsrf('patch', path).send({ label: 'Warm' }).expect(403)).body)).toBe(
      'CSRF_REJECTED',
    );
    const renamed = RedesignVersion.parse(
      (await write('patch', path).send({ label: '  Warm evening  ' }).expect(200)).body,
    );
    expect(renamed.label).toBe('Warm evening');
    await write('patch', path)
      .send({ label: 'x'.repeat(61) })
      .expect(400);
    await write('patch', path).send({}).expect(400);
    const cleared = RedesignVersion.parse(
      (await write('patch', path).send({ label: '' }).expect(200)).body,
    );
    expect(cleared.label).toBeNull();
    // Branch: a copy of version 1 in the same project, parent version 1, now current.
    const branched = RedesignVersionList.parse(
      (
        await write('post', `/api/v1/rooms/versions/${p.v1}/duplicate`)
          .send({ same_project: true })
          .expect(201)
      ).body,
    );
    expect(branched.project_id).toBe(p.id);
    const copy = branched.items.at(-1)!;
    expect(copy).toMatchObject({
      kind: 'copy',
      number: 3,
      source_version_id: p.v1,
      is_current: true,
    });
    // A second branch of the same version is another row (copies share the file).
    const again = RedesignVersionList.parse(
      (
        await write('post', `/api/v1/rooms/versions/${p.v1}/duplicate`)
          .send({ same_project: true })
          .expect(201)
      ).body,
    );
    expect(again.items).toHaveLength(4);
    const turns = `/api/v1/workspace/projects/${p.id}/turns`;
    expect(
      code(
        (
          await badCsrf('post', turns)
            .send({ text: 'hi', version_id: null, nonce: 'n'.repeat(20) })
            .expect(403)
        ).body,
      ),
    ).toBe('CSRF_REJECTED');
    await webGet(h, m, turns).expect(200);
  });
});
