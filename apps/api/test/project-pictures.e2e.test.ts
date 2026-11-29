import { randomUUID } from 'node:crypto';
import {
  ErrorEnvelope,
  HomeProjectDetail,
  ProjectAsset,
  ProjectCoverResult,
  ProjectMember,
  ProjectMemberList,
  SpineProjectList,
} from '@tatva/contracts';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from './harness';
import { bearer, memberFactory } from './member';

/**
 * G-10 gaps: private pictures in the project spine and "Make cover". The signed read answers a
 * short 302 only to someone on the project (owner or an active member) and only for a live asset
 * of that project; everyone else gets 404 with no address. Files go through the same servable
 * rules as the owner's own link (scanned, EXIF stripped, an AI image held by moderation shown to
 * nobody, one still being checked only to its owner). The cover is set by the owner or an editor,
 * audited, and is read through the same signed path.
 */
let h: Harness;
const PREFIX = '97530';
const server = () => h.app.getHttpServer();
type Who = { token: string; userId: string };
let owner: Who;
let editor: Who;
let viewer: Who;
let stranger: Who;
let projectId: string;
let otherProjectId: string;
const phoneOf = (seq: number) => `${PREFIX}${String(seq).padStart(5, '0')}`;
const codeOf = (body: unknown) => ErrorEnvelope.parse(body).error.code;
const as = (t: string) => ({
  get: (p: string) => request(server()).get(`/api/v1${p}`).set(bearer(t)).redirects(0),
  post: (p: string, b: object = {}, key?: string) => {
    const r = request(server()).post(`/api/v1${p}`).set(bearer(t));
    return (key ? r.set('Idempotency-Key', key) : r).send(b);
  },
  del: (p: string) => request(server()).delete(`/api/v1${p}`).set(bearer(t)),
});
const setFlag = (key: string, enabled: boolean) =>
  h.db.sql`UPDATE settings SET value = ${JSON.stringify({ enabled })}::jsonb WHERE key = ${key}`;

/** A private picture of `who`, processed (display and thumb) unless `opts` says otherwise. */
async function picture(
  who: Who,
  opts: {
    purpose?: string;
    scan?: string;
    moderation?: string;
    variants?: Record<string, string>;
  } = {},
) {
  const f = randomUUID();
  const purpose = opts.purpose ?? 'ai_input';
  const variants = opts.variants ?? {
    display: `files/${f}/display.jpg`,
    thumb: `files/${f}/thumb.jpg`,
  };
  await h.db.sql`
    INSERT INTO files (id, owner_user_id, purpose, storage_key, mime, size_bytes, width, height, scan_status,
                       moderation_status, exif_stripped, upload_completed_at, source_kind, visibility, variants)
    VALUES (${f}, ${who.userId}, ${purpose}, ${`files/${f}/original.jpg`}, 'image/jpeg', 1000, 1200, 800,
            ${opts.scan ?? 'clean'}, ${opts.moderation ?? 'pending'}, true, now(),
            ${purpose === 'ai_output' ? 'ai_output' : 'user_upload'}, 'private', ${JSON.stringify(variants)}::jsonb)`;
  return f;
}

async function addFile(who: Who, fileId: string, title: string) {
  return ProjectAsset.parse(
    (
      await as(who.token)
        .post(
          `/home-projects/${projectId}/assets`,
          { kind: 'file', file_id: fileId, title },
          randomUUID(),
        )
        .expect(201)
    ).body,
  );
}

const imagePath = (assetId: string, variant = 'thumb', project = projectId) =>
  `/home-projects/${project}/assets/${assetId}/image?variant=${variant}`;

/** 302 to a short signed storage address, never cached. */
function expectSigned(r: request.Response) {
  expect(r.status).toBe(302);
  expect(r.headers.location).toBeTruthy();
  expect(r.headers['cache-control']).toBe('private, no-store');
  expect(new URL(r.headers.location as string).searchParams.get('X-Amz-Expires')).toBe('120');
}

/** 404 PROJECT_NOT_FOUND with no address at all. */
function expectGone(r: request.Response) {
  expect(r.status).toBe(404);
  expect(r.headers.location).toBeUndefined();
  expect(codeOf(r.body)).toBe('PROJECT_NOT_FOUND');
}

async function join(who: Who, role: string, seq: number) {
  ProjectMember.parse(
    (
      await as(owner.token)
        .post(`/home-projects/${projectId}/members`, { phone: phoneOf(seq), role })
        .expect(201)
    ).body,
  );
  const mine = SpineProjectList.parse((await as(who.token).get('/me/projects').expect(200)).body);
  const row = mine.data.find((p) => p.id === projectId)!;
  await as(who.token).post(`/me/project-invites/${row.invite_id}/accept`).expect(200);
}

async function memberId(firstName: string) {
  const list = ProjectMemberList.parse(
    (await as(owner.token).get(`/home-projects/${projectId}/members`).expect(200)).body,
  );
  return list.data.find((m) => m.first_name === firstName)!.id;
}

beforeAll(async () => {
  h = await createHarness({ valkeyDb: 7 });
  const make = memberFactory(h, PREFIX);
  owner = await make('Asha Rao', 'homeowner'); // seq 0
  editor = await make('Ravi Kumar', 'professional'); // seq 1
  viewer = await make('Kabir Das', 'homeowner'); // seq 2
  await h.valkey.flushdb();
  stranger = await make('Stranger Person', 'homeowner'); // seq 3
  await h.valkey.flushdb();
  await setFlag('features.plan_studio', true);
  await setFlag('features.project_spine', true);
  await h.db.sql`UPDATE settings SET value = '10'::jsonb WHERE key = 'projects.max_members'`;
  projectId = HomeProjectDetail.parse(
    (await as(owner.token).post('/home-projects', { name: 'Our flat' }).expect(201)).body,
  ).id;
  otherProjectId = HomeProjectDetail.parse(
    (await as(stranger.token).post('/home-projects', { name: 'Elsewhere' }).expect(201)).body,
  ).id;
  await join(editor, 'editor', 1);
  await join(viewer, 'viewer', 2);
});
afterAll(async () => {
  await h?.close();
});

describe('signed read of a private picture', () => {
  let upload: ProjectAsset;

  it('every member sees it: owner, editor and viewer get a short signed 302', async () => {
    upload = await addFile(owner, await picture(owner), 'Living room photo');
    expect(upload.file_id).not.toBeNull();
    for (const who of [owner, editor, viewer]) {
      expectSigned(await as(who.token).get(imagePath(upload.id)));
      expectSigned(await as(who.token).get(imagePath(upload.id, 'display')));
    }
  });

  it('a non-member gets 404 with no address, also through their own project id', async () => {
    expectGone(await as(stranger.token).get(imagePath(upload.id)));
    expectGone(await as(stranger.token).get(imagePath(upload.id, 'thumb', otherProjectId)));
    // The owner cannot read the asset under another project either.
    expectGone(await as(owner.token).get(imagePath(upload.id, 'thumb', otherProjectId)));
    expectGone(await as(owner.token).get(imagePath(randomUUID())));
    // Only the two picture variants are offered.
    await as(owner.token).get(imagePath(upload.id, 'original')).expect(400);
  });

  it('a file that is not servable is 404 for everyone, the owner included', async () => {
    const unscanned = await addFile(
      owner,
      await picture(owner, { scan: 'pending' }),
      'Not scanned yet',
    );
    expectGone(await as(owner.token).get(imagePath(unscanned.id)));
    const unprocessed = await addFile(
      owner,
      await picture(owner, { variants: {} }),
      'Still processing',
    );
    expectGone(await as(editor.token).get(imagePath(unprocessed.id)));
    // An upload moderation holds stays with its owner only.
    const held = await addFile(
      owner,
      await picture(owner, { moderation: 'flagged' }),
      'Held upload',
    );
    expectSigned(await as(owner.token).get(imagePath(held.id)));
    expectGone(await as(viewer.token).get(imagePath(held.id)));
  });

  it('an AI image: only its owner while it is checked, members once approved, nobody when held', async () => {
    const fileId = await picture(owner, { purpose: 'ai_output', moderation: 'pending' });
    const ai = await addFile(owner, fileId, 'AI redesign');
    expect(ai.made_with_ai).toBe(true);
    expectSigned(await as(owner.token).get(imagePath(ai.id)));
    expectGone(await as(editor.token).get(imagePath(ai.id)));
    await h.db.sql`UPDATE files SET moderation_status = 'approved' WHERE id = ${fileId}`;
    expectSigned(await as(editor.token).get(imagePath(ai.id)));
    await h.db.sql`UPDATE files SET moderation_status = 'flagged' WHERE id = ${fileId}`;
    expectGone(await as(owner.token).get(imagePath(ai.id)));
    expectGone(await as(editor.token).get(imagePath(ai.id)));
  });

  it('a removed asset is 404 at once', async () => {
    const gone = await addFile(owner, await picture(owner), 'Old photo');
    expectSigned(await as(viewer.token).get(imagePath(gone.id)));
    await as(owner.token).del(`/home-projects/${projectId}/assets/${gone.id}`).expect(204);
    expectGone(await as(viewer.token).get(imagePath(gone.id)));
  });
});

describe('make cover', () => {
  let photo: ProjectAsset;

  it('viewer and stranger get 404; the editor sets it, audited; the list shows it', async () => {
    photo = await addFile(owner, await picture(owner), 'Balcony');
    expectGone(await as(viewer.token).post(`/home-projects/${projectId}/assets/${photo.id}/cover`));
    expectGone(
      await as(stranger.token).post(`/home-projects/${projectId}/assets/${photo.id}/cover`),
    );
    expectGone(
      await as(stranger.token).post(`/home-projects/${otherProjectId}/assets/${photo.id}/cover`),
    );
    const set = ProjectCoverResult.parse(
      (
        await as(editor.token)
          .post(`/home-projects/${projectId}/assets/${photo.id}/cover`)
          .expect(200)
      ).body,
    );
    expect(set).toEqual({
      project_id: projectId,
      cover_file_id: photo.file_id,
      cover_asset_id: photo.id,
    });
    const audit = await h.db.sql<{ actor_id: string; after: Record<string, unknown> }[]>`
      SELECT actor_id, after FROM audit_log WHERE entity_id = ${projectId} AND action = 'project.cover_set'`;
    expect(audit).toHaveLength(1);
    expect(audit[0]!.actor_id).toBe(editor.userId);
    expect(audit[0]!.after).toMatchObject({ asset_id: photo.id });
    for (const who of [owner, viewer]) {
      const list = SpineProjectList.parse(
        (await as(who.token).get('/me/projects').expect(200)).body,
      );
      expect(list.data.find((p) => p.id === projectId)!.cover_file_id).toBe(photo.file_id);
    }
  });

  it('the cover is a signed read for members only', async () => {
    for (const who of [owner, editor, viewer])
      expectSigned(
        await as(who.token).get(`/home-projects/${projectId}/cover/image?variant=thumb`),
      );
    expectGone(
      await as(stranger.token).get(`/home-projects/${projectId}/cover/image?variant=thumb`),
    );
    expectGone(
      await as(stranger.token).get(`/home-projects/${otherProjectId}/cover/image?variant=thumb`),
    );
  });

  it('something that is not a picture is refused with ASSET_KIND_MISMATCH', async () => {
    const [plan] = await h.db.sql<{ id: string }[]>`
      INSERT INTO home_plans (owner_user_id, project_id, title, current_version)
      VALUES (${owner.userId}, ${projectId}, 'Ground floor', 1) RETURNING id`;
    await h.db
      .sql`INSERT INTO home_plan_versions (plan_id, version, scene, findings, errors, warnings, status, created_by)
                   VALUES (${plan!.id}, 1, '{}'::jsonb, '[]'::jsonb, 0, 0, 'user_edited', ${owner.userId})`;
    const planAsset = ProjectAsset.parse(
      (
        await as(owner.token)
          .post(
            `/home-projects/${projectId}/assets`,
            { kind: 'plan_version', plan_id: plan!.id },
            randomUUID(),
          )
          .expect(201)
      ).body,
    );
    const r = await as(owner.token)
      .post(`/home-projects/${projectId}/assets/${planAsset.id}/cover`)
      .expect(422);
    expect(codeOf(r.body)).toBe('ASSET_KIND_MISMATCH');
    // A picture held by moderation cannot become the cover either.
    const held = await addFile(
      owner,
      await picture(owner, { purpose: 'ai_output', moderation: 'flagged' }),
      'Held',
    );
    expect(
      codeOf(
        (
          await as(owner.token)
            .post(`/home-projects/${projectId}/assets/${held.id}/cover`)
            .expect(422)
        ).body,
      ),
    ).toBe('ASSET_KIND_MISMATCH');
  });

  it('removing the cover asset clears the cover', async () => {
    await as(owner.token).del(`/home-projects/${projectId}/assets/${photo.id}`).expect(204);
    expectGone(await as(owner.token).get(`/home-projects/${projectId}/cover/image?variant=thumb`));
    const list = SpineProjectList.parse(
      (await as(owner.token).get('/me/projects').expect(200)).body,
    );
    expect(list.data.find((p) => p.id === projectId)!.cover_file_id).toBeNull();
  });

  it('an archived project refuses a new cover', async () => {
    const next = await addFile(owner, await picture(owner), 'Hall');
    await as(owner.token).post(`/home-projects/${projectId}/archive`).expect(200);
    const r = await as(editor.token)
      .post(`/home-projects/${projectId}/assets/${next.id}/cover`)
      .expect(409);
    expect(codeOf(r.body)).toBe('PROJECT_ARCHIVED');
    await as(owner.token).post(`/home-projects/${projectId}/restore`).expect(200);
  });
});

describe('losing membership loses the pictures', () => {
  it('a removed member and a member who left get 404 at once', async () => {
    const photo = await addFile(owner, await picture(owner), 'Kitchen photo');
    await as(owner.token).post(`/home-projects/${projectId}/assets/${photo.id}/cover`).expect(200);
    expectSigned(await as(viewer.token).get(imagePath(photo.id)));
    await as(owner.token)
      .del(`/home-projects/${projectId}/members/${await memberId('Kabir')}`)
      .expect(204);
    expectGone(await as(viewer.token).get(imagePath(photo.id)));
    expectGone(await as(viewer.token).get(`/home-projects/${projectId}/cover/image?variant=thumb`));
    expectSigned(await as(editor.token).get(imagePath(photo.id)));
    await as(editor.token)
      .del(`/home-projects/${projectId}/members/${await memberId('Ravi')}`)
      .expect(204);
    expectGone(await as(editor.token).get(imagePath(photo.id)));
    expectGone(await as(editor.token).get(`/home-projects/${projectId}/cover/image?variant=thumb`));
    // The owner still sees it.
    expectSigned(await as(owner.token).get(imagePath(photo.id)));
  });

  it('the switch off answers 404 FEATURE_OFF', async () => {
    await setFlag('features.project_spine', false);
    const r = await as(owner.token).get(`/home-projects/${projectId}/cover/image`).expect(404);
    expect(codeOf(r.body)).toBe('FEATURE_OFF');
    await setFlag('features.project_spine', true);
  });
});
