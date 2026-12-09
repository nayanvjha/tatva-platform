import { randomUUID } from 'node:crypto';
import {
  ErrorEnvelope,
  HomeProjectDetail,
  ProjectAsset,
  ProjectAssetList,
  ProjectMember,
  ProjectMemberList,
  SaveToProjectResult,
  SpineProjectList,
} from '@tatva/contracts';
import { LIBRARY_HOLDER_USER_ID } from '@tatva/db';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { RouteCatalogue } from '../src/common/access/route-catalogue';
import { PROJECT_ROUTE_NEEDS } from '../src/modules/projects/project-access';
import { mayUse } from '../src/modules/projects/project-rights';
import { createHarness, type Harness } from './harness';
import { bearer, memberFactory } from './member';

/**
 * G-10: the project spine on the real AppModule. One permission check (`projectAccess`) on every
 * project route: the matrix owner, editor, commenter, viewer, stranger and a deleted account; assets
 * CRUD with server-written provenance; save to project from collections (idempotent); the rights
 * snapshot and the re-check after the licence stops allowing display; invitations by phone, accept,
 * decline, leave and removal with their notices; the member limit; the switch.
 */
let h: Harness;
const PREFIX = '97520';
const server = () => h.app.getHttpServer();
type Who = { token: string; userId: string };
let owner: Who;
let editor: Who;
let commenter: Who;
let viewer: Who;
let stranger: Who;
let gone: Who;
let projectId: string;
let licenceSource: string;
const phoneOf = (seq: number) => `${PREFIX}${String(seq).padStart(5, '0')}`;
const codeOf = (body: unknown) => ErrorEnvelope.parse(body).error.code;
const as = (t: string) => ({
  get: (p: string) => request(server()).get(`/api/v1${p}`).set(bearer(t)),
  post: (p: string, b: object = {}, key?: string) => {
    const r = request(server()).post(`/api/v1${p}`).set(bearer(t));
    return (key ? r.set('Idempotency-Key', key) : r).send(b);
  },
  patch: (p: string, b: object) => request(server()).patch(`/api/v1${p}`).set(bearer(t)).send(b),
  del: (p: string) => request(server()).delete(`/api/v1${p}`).set(bearer(t)),
});
const setFlag = (key: string, enabled: boolean) =>
  h.db.sql`UPDATE settings SET value = ${JSON.stringify({ enabled })}::jsonb WHERE key = ${key}`;

async function libraryItem(title: string) {
  const f = randomUUID();
  await h.db.sql`
    INSERT INTO files (id, owner_user_id, purpose, storage_key, mime, size_bytes, width, height, scan_status,
                       moderation_status, exif_stripped, upload_completed_at, source_kind, rights, variants)
    VALUES (${f}, ${LIBRARY_HOLDER_USER_ID}, 'library_asset', ${`files/${f}/original.jpg`}, 'image/jpeg', 1000,
            2400, 1600, 'clean', 'approved', true, now(), 'tatva_owned', '{"licence_id":"tatva-assignment"}'::jsonb,
            ${JSON.stringify({ display: `files/${f}/display.jpg` })}::jsonb)`;
  const [l] = await h.db.sql<{ id: string }[]>`
    INSERT INTO content_licences (source_id, licence_type, rights_holder, allowed_display, allowed_commercial,
                                  allowed_edit, attribution_required, attribution_text, starts_at, review_due_at)
    VALUES (${licenceSource}, 'tatva-assignment', 'Tatva Environment', true, true, false, true,
            'Photo: Tatva Environment', now() - interval '1 day', now() + interval '180 days')
    RETURNING id`;
  const [d] = await h.db.sql<{ id: string }[]>`
    INSERT INTO studio_designs (source_kind, file_id, category_id, title, attribution, status, published_at)
    VALUES ('licensed', ${f}, (SELECT id FROM studio_categories WHERE slug = 'modular-kitchens'), ${title},
            '{"label":"tatva_editorial"}'::jsonb, 'published', now())
    RETURNING id`;
  const [a] = await h.db.sql<{ id: string }[]>`
    INSERT INTO library_assets (status, source_id, licence_id, file_id, title, category_id, checklist,
                                studio_design_id, published_at)
    VALUES ('published', ${licenceSource}, ${l!.id}, ${f}, ${title},
            (SELECT id FROM studio_categories WHERE slug = 'modular-kitchens'), '{}'::jsonb, ${d!.id}, now())
    RETURNING id`;
  const [staff] = await h.db.sql<{ id: string }[]>`SELECT id FROM staff LIMIT 1`;
  const [c] = await h.db.sql<
    { id: string }[]
  >`SELECT id FROM collections WHERE slug = 'g10-kitchens'`;
  const [it] = await h.db.sql<{ id: string }[]>`
    INSERT INTO collection_items (collection_id, studio_design_id, position, added_by_staff_id)
    VALUES (${c!.id}, ${d!.id}, 0, ${staff!.id}) RETURNING id`;
  return { design: d!.id, asset: a!.id, licence: l!.id, item: it!.id, file: f };
}

function invite(phone: string, role: string) {
  return as(owner.token).post(`/home-projects/${projectId}/members`, { phone, role });
}

async function join(who: Who, role: string, seq: number) {
  ProjectMember.parse((await invite(phoneOf(seq), role).expect(201)).body);
  const mine = SpineProjectList.parse((await as(who.token).get('/me/projects').expect(200)).body);
  const row = mine.data.find((p) => p.id === projectId)!;
  expect(row).toMatchObject({ role, name: 'Home project', asset_count: 0 });
  await as(who.token).post(`/me/project-invites/${row.invite_id}/accept`).expect(200);
}

beforeAll(async () => {
  h = await createHarness({ valkeyDb: 7 });
  const make = memberFactory(h, PREFIX);
  owner = await make('Asha Rao', 'homeowner'); // seq 0
  editor = await make('Ravi Kumar', 'professional'); // seq 1
  commenter = await make('Meera Shah', 'homeowner'); // seq 2
  await h.valkey.flushdb();
  viewer = await make('Kabir Das', 'homeowner'); // seq 3
  stranger = await make('Stranger Person', 'homeowner'); // seq 4
  gone = await make('Gone Member', 'homeowner'); // seq 5
  await h.valkey.flushdb();
  await setFlag('features.plan_studio', true);
  await setFlag('features.project_spine', true);
  await setFlag('features.design_collections', true);
  await h.db.sql`UPDATE settings SET value = '10'::jsonb WHERE key = 'projects.max_members'`;
  const [src] = await h.db.sql<{ id: string }[]>`
    INSERT INTO content_sources (channel, name) VALUES ('tatva_editorial', 'Tatva editorial G-10') RETURNING id`;
  licenceSource = src!.id;
  const [s] = await h.db.sql<{ id: string }[]>`
    INSERT INTO staff (email, name, role) VALUES ('g10@example.test', 'Curator', 'ops') RETURNING id`;
  const [kitchen] = await h.db.sql<{ id: string }[]>`
    SELECT id FROM taxonomy_nodes WHERE kind = 'rooms' AND slug = 'kitchen' AND parent_id IS NULL`;
  await h.db.sql`UPDATE taxonomy_nodes SET status = 'live' WHERE id = ${kitchen!.id}`;
  await h.db.sql`
    INSERT INTO collections (slug, title, kind, primary_node_id, status, published_at, created_by_staff_id)
    VALUES ('g10-kitchens', 'Kitchens', 'taxonomy', ${kitchen!.id}, 'live', now(), ${s!.id})`;
  projectId = HomeProjectDetail.parse(
    (await as(owner.token).post('/home-projects', { name: 'Our flat' }).expect(201)).body,
  ).id;
  await join(editor, 'editor', 1);
  await join(commenter, 'commenter', 2);
  await join(viewer, 'viewer', 3);
  await join(gone, 'viewer', 5);
});
afterAll(async () => {
  await h?.close();
});

describe('route table', () => {
  it('names every project route with its need', () => {
    const routes = h.app
      .get(RouteCatalogue)
      .routes()
      .filter(
        (r) =>
          /^\/api\/v1\/home-projects\/:id\/(assets|members|cover|jobs|people|steps|approvals)/.test(
            r.path,
          ) ||
          /^\/api\/v1\/me\/(project-invites|projects|library)/.test(r.path) ||
          r.path === '/api/v1/collections/items/:id/save-to-project',
      )
      .map((r) => `${r.method} ${r.path.replace('/api/v1', '')}`)
      .sort();
    expect(routes).toEqual(Object.keys(PROJECT_ROUTE_NEEDS).sort());
  });
});

describe('the switch', () => {
  it('off answers 404 FEATURE_OFF on every new route; the older home-project routes keep working', async () => {
    await setFlag('features.project_spine', false);
    const off = await as(owner.token).get('/me/projects').expect(404);
    expect(codeOf(off.body)).toBe('FEATURE_OFF');
    await as(owner.token).get(`/home-projects/${projectId}/assets`).expect(404);
    await as(owner.token).get(`/home-projects/${projectId}`).expect(200);
    await setFlag('features.project_spine', true);
  });
});

describe('access matrix', () => {
  let assetId: string;

  it('reads: every role views assets and members; a stranger gets 404 PROJECT_NOT_FOUND', async () => {
    for (const who of [owner, editor, commenter, viewer]) {
      await as(who.token).get(`/home-projects/${projectId}/assets`).expect(200);
      const m = ProjectMemberList.parse(
        (await as(who.token).get(`/home-projects/${projectId}/members`).expect(200)).body,
      );
      expect(m.owner_first_name).toBe('Asha');
      expect(m.data.every((x) => x.phone_last4 === null)).toBe(true);
    }
    for (const p of [`/home-projects/${projectId}/assets`, `/home-projects/${projectId}/members`]) {
      const r = await as(stranger.token).get(p).expect(404);
      expect(codeOf(r.body)).toBe('PROJECT_NOT_FOUND');
    }
    // W0.03: every member reads the project (brief and requirements); its writes stay the owner's.
    await as(editor.token).get(`/home-projects/${projectId}`).expect(200);
    await as(editor.token).patch(`/home-projects/${projectId}`, { name: 'Mine now' }).expect(404);
    await as(editor.token).get(`/home-projects/${projectId}/steps`).expect(200);
    await as(stranger.token).get(`/home-projects/${projectId}/steps`).expect(404);
  });

  it('writes: owner and editor add assets; commenter, viewer and stranger get 404', async () => {
    const lib = await libraryItem('Sage L-shaped kitchen');
    for (const who of [commenter, viewer, stranger]) {
      const r = await as(who.token)
        .post(
          `/home-projects/${projectId}/assets`,
          { kind: 'studio_design', studio_design_id: lib.design },
          randomUUID(),
        )
        .expect(404);
      expect(codeOf(r.body)).toBe('PROJECT_NOT_FOUND');
    }
    const created = ProjectAsset.parse(
      (
        await as(editor.token)
          .post(
            `/home-projects/${projectId}/assets`,
            { kind: 'studio_design', studio_design_id: lib.design },
            randomUUID(),
          )
          .expect(201)
      ).body,
    );
    assetId = created.id;
    expect(created).toMatchObject({
      kind: 'studio_design',
      available: true,
      credit: 'Photo: Tatva Environment',
      made_with_ai: false,
    });
    expect(created.provenance).toMatchObject({
      origin: 'studio',
      licence_id: lib.licence,
      rights: { allowed_display: true },
    });
    expect(created.added_by_first_name).toBe('Ravi');
    // The same design again returns the existing asset.
    const again = await as(owner.token)
      .post(
        `/home-projects/${projectId}/assets`,
        { kind: 'studio_design', studio_design_id: lib.design },
        randomUUID(),
      )
      .expect(200);
    expect(again.body.id).toBe(assetId);
    // Provenance and the AI label are never taken from the body.
    await as(owner.token)
      .post(
        `/home-projects/${projectId}/assets`,
        {
          kind: 'studio_design',
          studio_design_id: lib.design,
          made_with_ai: true,
          provenance: { origin: 'upload' },
        },
        randomUUID(),
      )
      .expect(400);
    // No idempotency key: refused.
    await as(owner.token)
      .post(`/home-projects/${projectId}/assets`, { kind: 'board', board_id: randomUUID() })
      .expect(400);
  });

  it('renames and removes: editor yes; commenter and viewer 404', async () => {
    for (const who of [commenter, viewer, stranger])
      await as(who.token)
        .patch(`/home-projects/${projectId}/assets/${assetId}`, { title: 'Mine' })
        .expect(404);
    const r = ProjectAsset.parse(
      (
        await as(editor.token)
          .patch(`/home-projects/${projectId}/assets/${assetId}`, { title: 'Our kitchen idea' })
          .expect(200)
      ).body,
    );
    expect(r.title).toBe('Our kitchen idea');
    for (const who of [commenter, viewer, stranger])
      await as(who.token).del(`/home-projects/${projectId}/assets/${assetId}`).expect(404);
  });

  it('members: only the owner invites, changes roles and removes; an editor gets 404', async () => {
    await as(editor.token)
      .post(`/home-projects/${projectId}/members`, { phone: phoneOf(9), role: 'viewer' })
      .expect(404);
    const list = ProjectMemberList.parse(
      (await as(owner.token).get(`/home-projects/${projectId}/members`).expect(200)).body,
    );
    const kabir = list.data.find((m) => m.first_name === 'Kabir')!;
    await as(editor.token)
      .patch(`/home-projects/${projectId}/members/${kabir.id}`, { role: 'editor' })
      .expect(404);
    await as(editor.token).del(`/home-projects/${projectId}/members/${kabir.id}`).expect(404);
    expect(
      ProjectMember.parse(
        (
          await as(owner.token)
            .patch(`/home-projects/${projectId}/members/${kabir.id}`, { role: 'commenter' })
            .expect(200)
        ).body,
      ).role,
    ).toBe('commenter');
    await as(owner.token)
      .patch(`/home-projects/${projectId}/members/${kabir.id}`, { role: 'viewer' })
      .expect(200);
  });

  it('a deleted account loses access', async () => {
    await h.db.sql`UPDATE users SET deleted_at = now() WHERE id = ${gone.userId}`;
    const r = await as(gone.token).get(`/home-projects/${projectId}/assets`);
    // W0.07 (AC-07): was [401, 404]; the session still authenticates, and project access treats a
    // deleted account as not a member, so the project answers 404.
    expect(r.status).toBe(404);
    await h.db.sql`UPDATE users SET deleted_at = NULL WHERE id = ${gone.userId}`;
  });
});

describe('save to project from collections, rights and the library', () => {
  it('a saved collection item appears as an asset with provenance; a second save returns it', async () => {
    const lib = await libraryItem('Walnut island kitchen');
    const key = randomUUID();
    const first = SaveToProjectResult.parse(
      (
        await as(owner.token)
          .post(`/collections/items/${lib.item}/save-to-project`, { project_id: projectId }, key)
          .expect(200)
      ).body,
    );
    expect(first.already_present).toBe(false);
    const replay = await as(owner.token)
      .post(`/collections/items/${lib.item}/save-to-project`, { project_id: projectId }, key)
      .expect(200);
    expect(replay.headers['idempotent-replayed']).toBe('true');
    const twice = SaveToProjectResult.parse(
      (
        await as(owner.token)
          .post(
            `/collections/items/${lib.item}/save-to-project`,
            { project_id: projectId },
            randomUUID(),
          )
          .expect(200)
      ).body,
    );
    expect(twice).toEqual({ ...first, already_present: true });
    await as(viewer.token)
      .post(
        `/collections/items/${lib.item}/save-to-project`,
        { project_id: projectId },
        randomUUID(),
      )
      .expect(404);
    const list = ProjectAssetList.parse(
      (
        await as(viewer.token)
          .get(`/home-projects/${projectId}/assets?kind=studio_design`)
          .expect(200)
      ).body,
    );
    const saved = list.data.find((a) => a.id === first.asset_id)!;
    expect(saved.provenance).toMatchObject({
      origin: 'collection',
      collection_item_id: lib.item,
      licence_id: lib.licence,
    });
    expect(saved.source_kind).toBe('collection');
    expect(list.viewer_role).toBe('viewer');

    // Rights on use: the snapshot stays, the live check refuses once the asset may no longer be shown.
    expect(await mayUse(h.db.db, lib.design, 'display')).toBe(true);
    expect(await mayUse(h.db.db, lib.design, 'ai')).toBe(false);
    await h.db
      .sql`UPDATE library_assets SET expires_at = now() - interval '1 minute' WHERE id = ${lib.asset}`;
    expect(await mayUse(h.db.db, lib.design, 'display')).toBe(false);
    const after = ProjectAssetList.parse(
      (await as(owner.token).get(`/home-projects/${projectId}/assets`).expect(200)).body,
    );
    const gone = after.data.find((a) => a.id === first.asset_id)!;
    expect(gone).toMatchObject({ available: false, file_id: null, credit: null });
    expect(gone.provenance.rights?.allowed_display).toBe(true);
  });

  it('a Studio version and a plan sit in the same project; the library filters by kind and "Made with AI"', async () => {
    const f = randomUUID();
    await h.db
      .sql`INSERT INTO files (id, owner_user_id, purpose, storage_key, mime, size_bytes, upload_completed_at)
                   VALUES (${f}, ${owner.userId}, 'ai_input', ${`incoming/${f}`}, 'image/jpeg', 10, now())`;
    const [dp] = await h.db.sql<{ id: string }[]>`
      INSERT INTO design_projects (owner_user_id, title, room_type) VALUES (${owner.userId}, 'Bedroom', 'bedroom') RETURNING id`;
    const [orig] = await h.db.sql<{ id: string }[]>`
      INSERT INTO redesign_versions (project_id, user_id, number, kind, file_id, original_file_id, made_with_ai)
      VALUES (${dp!.id}, ${owner.userId}, 1, 'original', ${f}, ${f}, false) RETURNING id`;
    const g = randomUUID();
    await h.db
      .sql`INSERT INTO files (id, owner_user_id, purpose, storage_key, mime, size_bytes, upload_completed_at)
                   VALUES (${g}, ${owner.userId}, 'ai_input', ${`incoming/${g}`}, 'image/jpeg', 10, now())`;
    const [ai] = await h.db.sql<{ id: string }[]>`
      INSERT INTO redesign_versions (project_id, user_id, number, kind, file_id, original_file_id, made_with_ai, source_version_id)
      VALUES (${dp!.id}, ${owner.userId}, 2, 'ai_redesign', ${g}, ${f}, true, ${orig!.id}) RETURNING id`;
    const [plan] = await h.db.sql<{ id: string }[]>`
      INSERT INTO home_plans (owner_user_id, project_id, title, current_version)
      VALUES (${owner.userId}, ${projectId}, 'Ground floor', 1) RETURNING id`;
    await h.db
      .sql`INSERT INTO home_plan_versions (plan_id, version, scene, findings, errors, warnings, status, created_by)
                   VALUES (${plan!.id}, 1, '{}'::jsonb, '[]'::jsonb, 0, 0, 'user_edited', ${owner.userId})`;
    const version = ProjectAsset.parse(
      (
        await as(owner.token)
          .post(
            `/home-projects/${projectId}/assets`,
            { kind: 'redesign_version', redesign_version_id: ai!.id },
            randomUUID(),
          )
          .expect(201)
      ).body,
    );
    expect(version).toMatchObject({ made_with_ai: true, title: 'Bedroom, version 2', file_id: g });
    // Another member's version is not theirs to link.
    await as(editor.token)
      .post(
        `/home-projects/${projectId}/assets`,
        { kind: 'redesign_version', redesign_version_id: orig!.id },
        randomUUID(),
      )
      .expect(404);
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
    expect(planAsset).toMatchObject({
      kind: 'plan_version',
      title: 'Ground floor',
      provenance: { measurement_state: 'estimated' },
    });
    const kinds = ProjectAssetList.parse(
      (await as(owner.token).get(`/home-projects/${projectId}/assets`).expect(200)).body,
    ).counts;
    expect(kinds).toMatchObject({ studio_design: 2, redesign_version: 1, plan_version: 1 });
    // Canvas and video come in G-13 and G-18.
    const no = await as(owner.token)
      .post(
        `/home-projects/${projectId}/assets`,
        { kind: 'canvas_document', canvas_document_id: randomUUID() },
        randomUUID(),
      )
      .expect(422);
    expect(codeOf(no.body)).toBe('ASSET_KIND_MISMATCH');

    const ai1 = ProjectAssetList.parse(
      (await as(viewer.token).get('/me/library?made_with_ai=true').expect(200)).body,
    );
    expect(ai1.data.map((a) => a.id)).toEqual([version.id]);
    const strangers = ProjectAssetList.parse(
      (await as(stranger.token).get('/me/library').expect(200)).body,
    );
    expect(strangers.data).toEqual([]);
    await as(stranger.token).get(`/me/library?project_id=${projectId}`).expect(404);
    const projects = SpineProjectList.parse(
      (await as(owner.token).get('/me/projects').expect(200)).body,
    );
    expect(projects.data.find((p) => p.id === projectId)).toMatchObject({
      role: 'owner',
      name: 'Our flat',
      asset_count: 4,
    });
  });
});

describe('MVP-T15: a board belongs to the home project', () => {
  it('the owner attaches their board once; members read it; strangers and other people cannot', async () => {
    await setFlag('features.boards', true);
    const board = (
      await as(owner.token).post('/boards', { name: 'Kitchen ideas' }, randomUUID()).expect(201)
    ).body as { id: string };
    // Someone else's board cannot be attached, even by an editor of the project.
    expect(
      codeOf(
        (
          await as(editor.token)
            .post(
              `/home-projects/${projectId}/assets`,
              { kind: 'board', board_id: board.id },
              randomUUID(),
            )
            .expect(404)
        ).body,
      ),
    ).toBe('PROJECT_NOT_FOUND');
    // A viewer may not add, and a stranger does not see the project.
    await as(viewer.token)
      .post(
        `/home-projects/${projectId}/assets`,
        { kind: 'board', board_id: board.id },
        randomUUID(),
      )
      .expect(404);
    await as(stranger.token)
      .post(
        `/home-projects/${projectId}/assets`,
        { kind: 'board', board_id: board.id },
        randomUUID(),
      )
      .expect(404);
    const added = ProjectAsset.parse(
      (
        await as(owner.token)
          .post(
            `/home-projects/${projectId}/assets`,
            { kind: 'board', board_id: board.id },
            randomUUID(),
          )
          .expect(201)
      ).body,
    );
    expect(added).toMatchObject({ kind: 'board', ref_id: board.id, title: 'Kitchen ideas' });
    // Attaching again (a new key) returns the same row.
    const again = await as(owner.token)
      .post(
        `/home-projects/${projectId}/assets`,
        { kind: 'board', board_id: board.id },
        randomUUID(),
      )
      .expect(200);
    expect(again.body.id).toBe(added.id);
    // Every member reads it in the project's boards; a stranger reads nothing.
    for (const who of [owner, editor, commenter, viewer]) {
      const list = ProjectAssetList.parse(
        (await as(who.token).get(`/home-projects/${projectId}/assets?kind=board`).expect(200)).body,
      );
      expect(list.data.map((a) => a.ref_id)).toContain(board.id);
    }
    await as(stranger.token).get(`/home-projects/${projectId}/assets?kind=board`).expect(404);
    // Taking it out keeps the board.
    await as(viewer.token).del(`/home-projects/${projectId}/assets/${added.id}`).expect(404);
    await as(owner.token).del(`/home-projects/${projectId}/assets/${added.id}`).expect(204);
    const after = ProjectAssetList.parse(
      (await as(owner.token).get(`/home-projects/${projectId}/assets?kind=board`).expect(200)).body,
    );
    expect(after.data.map((a) => a.ref_id)).not.toContain(board.id);
    await as(owner.token).get(`/boards/${board.id}`).expect(200);
  });
});

describe('invitations, leaving and removal', () => {
  it('a number with no account keeps only a hash and four digits and attaches on sign-in', async () => {
    const pending = ProjectMember.parse((await invite(phoneOf(6), 'commenter').expect(201)).body);
    expect(pending).toMatchObject({ pending_account: true, phone_last4: phoneOf(6).slice(-4) });
    const [row] = await h.db.sql<{ invited_phone_hash: string }[]>`
      SELECT invited_phone_hash FROM project_members WHERE id = ${pending.id}`;
    expect(row!.invited_phone_hash).toMatch(/^[0-9a-f]{64}$/);
    // Someone invited before they had an account sees the invitation once they sign in.
    const latePhone = '9752100000';
    const early = ProjectMember.parse((await invite(latePhone, 'viewer').expect(201)).body);
    await h.valkey.flushdb();
    const late = await memberFactory(h, '97521')('Lata Iyer', 'homeowner');
    const mine = SpineProjectList.parse(
      (await as(late.token).get('/me/projects').expect(200)).body,
    );
    expect(mine.data).toEqual([
      expect.objectContaining({ id: projectId, invite_id: early.id, role: 'viewer' }),
    ]);
    await as(late.token).get(`/home-projects/${projectId}/assets`).expect(404);
    await as(late.token).post(`/me/project-invites/${early.id}/accept`).expect(200);
    await as(late.token).get(`/home-projects/${projectId}/assets`).expect(200);
    const [after] = await h.db.sql<{ invited_phone_hash: string | null }[]>`
      SELECT invited_phone_hash FROM project_members WHERE id = ${early.id}`;
    expect(after!.invited_phone_hash).toBeNull();
    await as(owner.token).del(`/home-projects/${projectId}/members/${early.id}`).expect(204);
    const again = await invite(phoneOf(1), 'viewer').expect(409);
    expect(codeOf(again.body)).toBe('PLAN_MEMBER_EXISTS');
    const own = await invite(phoneOf(0), 'viewer').expect(422);
    expect(codeOf(own.body)).toBe('PLAN_INVITE_OWN_NUMBER');
    await as(owner.token).del(`/home-projects/${projectId}/members/${pending.id}`).expect(204);
  });

  it('the member limit refuses with MEMBER_LIMIT_REACHED', async () => {
    const [n] = await h.db.sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM project_members WHERE project_id = ${projectId} AND status IN ('invited', 'active')`;
    await h.db
      .sql`UPDATE settings SET value = ${String(n!.n)}::jsonb WHERE key = 'projects.max_members'`;
    const r = await invite(phoneOf(8), 'viewer').expect(422);
    expect(codeOf(r.body)).toBe('MEMBER_LIMIT_REACHED');
    await h.db.sql`UPDATE settings SET value = '10'::jsonb WHERE key = 'projects.max_members'`;
  });

  it('a member leaves; the owner removes another, who is told; both lose access', async () => {
    const list = ProjectMemberList.parse(
      (await as(owner.token).get(`/home-projects/${projectId}/members`).expect(200)).body,
    );
    const meera = list.data.find((m) => m.first_name === 'Meera')!;
    const kabir = list.data.find((m) => m.first_name === 'Kabir')!;
    await as(commenter.token).del(`/home-projects/${projectId}/members/${kabir.id}`).expect(404);
    await as(commenter.token).del(`/home-projects/${projectId}/members/${meera.id}`).expect(204);
    await as(commenter.token).get(`/home-projects/${projectId}/assets`).expect(404);
    await as(owner.token).del(`/home-projects/${projectId}/members/${kabir.id}`).expect(204);
    await as(viewer.token).get(`/home-projects/${projectId}/assets`).expect(404);
    const notices = await h.db.sql<{ event_code: string; user_id: string }[]>`
      SELECT event_code, user_id FROM notifications WHERE event_code IN ('NTF-86', 'NTF-87', 'NTF-88') ORDER BY created_at`;
    expect(notices.filter((x) => x.event_code === 'NTF-86').length).toBeGreaterThanOrEqual(4);
    expect(
      notices.filter((x) => x.event_code === 'NTF-87' && x.user_id === owner.userId).length,
    ).toBeGreaterThanOrEqual(4);
    expect(notices.filter((x) => x.event_code === 'NTF-88').map((x) => x.user_id)).toContain(
      viewer.userId,
    );
    const statuses = await h.db.sql<{ id: string; status: string }[]>`
      SELECT id, status FROM project_members WHERE id IN (${meera.id}, ${kabir.id}) ORDER BY status`;
    expect(statuses.map((s) => s.status)).toEqual(['left', 'removed']);
    const audit = await h.db.sql<{ action: string }[]>`
      SELECT action FROM audit_log WHERE entity_id = ${projectId} AND action LIKE 'project_member.%'`;
    expect(new Set(audit.map((a) => a.action))).toEqual(
      new Set([
        'project_member.invite',
        'project_member.accept',
        'project_member.role_change',
        'project_member.leave',
        'project_member.remove',
      ]),
    );
  });

  it('an invitee declines; nobody else may answer', async () => {
    const m = ProjectMember.parse((await invite(phoneOf(4), 'viewer').expect(201)).body);
    await as(editor.token).post(`/me/project-invites/${m.id}/accept`).expect(404);
    expect(
      ProjectMember.parse(
        (await as(stranger.token).post(`/me/project-invites/${m.id}/decline`).expect(200)).body,
      ).status,
    ).toBe('declined');
    await as(stranger.token).post(`/me/project-invites/${m.id}/accept`).expect(404);
  });
});
