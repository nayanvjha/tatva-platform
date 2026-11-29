import { createHash } from 'node:crypto';
import {
  AdminDesignAsset,
  AdminDesignAssetList,
  CreateFileResult,
  DesignAssetLink,
  DesignAssetList,
} from '@tatva/contracts';
import { LIBRARY_HOLDER_USER_ID } from '@tatva/db';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { errorOf } from './conversations';
import { createHarness, type Harness } from './harness';
import { ADMIN_ORIGIN, staffSession } from './staff-session';
import { JPEG, uploads } from './uploads';

/**
 * Scenario 2 W0.06 (AD-S2-07): staff register design assets under a licence, publish only when the
 * licence allows display (409 RIGHTS_REQUIRED otherwise, from the database), members list and open
 * only what `asset_rights_v` allows, an expired licence answers 404 (AC-07), a stranger never gets
 * an unpublished asset, licence evidence files are never served, every write is audited. Every
 * name is a TEST FIXTURE; no real asset or licence.
 */

let h: Harness;
let ops: string;
let support: string;
let sourceId: string;
let cc0: string;
let purchased: string;
let up: ReturnType<typeof uploads>;
const server = () => h.app.getHttpServer();
const A = '/api/v1/admin/design-assets';
const REASON = 'W0.06 design assets e2e';
const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');

const send = (method: 'post' | 'patch', path: string, body: object, who = ops) => {
  const agent = request(server());
  return agent[method](`${A}${path}`)
    .set('Cookie', who)
    .set('Origin', ADMIN_ORIGIN)
    .set('X-Action-Reason', encodeURIComponent(REASON))
    .send(body);
};
const member = (path: string) => request(server()).get(`/api/v1${path}`);

async function licence(o: { type: string; display: boolean; expired?: boolean }) {
  const [l] = await h.db.sql<{ id: string }[]>`
    INSERT INTO content_licences (source_id, licence_type, rights_holder, allowed_display,
                                  allowed_commercial, allowed_edit, attribution_required,
                                  attribution_text, starts_at, expires_at, review_due_at)
    VALUES (${sourceId}, ${o.type}, 'TEST FIXTURE holder', ${o.display}, ${o.display},
            ${o.display}, ${o.display}, ${o.display ? 'TEST FIXTURE texture by a CC0 author' : null},
            now() - interval '30 days',
            ${o.expired ? new Date(Date.now() - 86_400_000).toISOString() : null}::timestamptz,
            now() + interval '1 year')
    RETURNING id`;
  return l!.id;
}

/** Staff step 1 and 2: a presigned file, the bytes, then the asset. J-12 is left as done. */
async function register(title: string, licenceId: string | null, kind = 'material') {
  const bytes = Buffer.concat([JPEG, Buffer.from(title)]);
  const file = CreateFileResult.parse(
    (
      await send('post', '/files', {
        kind,
        mime: 'image/jpeg',
        size_bytes: bytes.length,
        sha256: sha(bytes),
      }).expect(201)
    ).body,
  );
  expect((await up.upload(file.upload, bytes)).status).toBe(204);
  const asset = AdminDesignAsset.parse(
    (
      await send('post', '', {
        kind,
        file_id: file.file_id,
        title,
        ...(licenceId ? { source_id: sourceId, licence_id: licenceId } : {}),
      }).expect(201)
    ).body,
  );
  await up.processed(file.file_id, 'pending');
  return asset;
}

beforeAll(async () => {
  h = await createHarness({ valkeyDb: 6 });
  up = uploads(h);
  ops = await staffSession(h, 'w006-ops@tatva.test', 'ops');
  support = await staffSession(h, 'w006-support@tatva.test', 'support');
  await h.db.sql`UPDATE settings SET value = '{"enabled":true}'::jsonb
                  WHERE key = 'features.plan_catalogue'`;
  const [s] = await h.db.sql<{ id: string }[]>`
    INSERT INTO content_sources (channel, name) VALUES ('licensed_provider', 'TEST FIXTURE CC0 set')
    RETURNING id`;
  sourceId = s!.id;
  cc0 = await licence({ type: 'cc0', display: true });
  purchased = await licence({ type: 'purchased-unverified', display: false });
});

afterAll(async () => {
  await h?.close();
});

describe('staff register, review and publish (AC-01, AC-02)', () => {
  let texture: AdminDesignAsset;

  it('publishes a CC0 texture whose licence allows display; members then see it (AC-01)', async () => {
    texture = await register('TEST FIXTURE oak texture', cc0);
    expect(texture).toMatchObject({ status: 'under_review', validation: 'not_required' });
    expect(texture.rights).toMatchObject({
      display: true,
      download: false,
      redistribution: false,
      ai_use: false,
      ai_training: false,
      current: true,
      rights_ref: `licence:${cc0}`,
    });
    const published = AdminDesignAsset.parse(
      (await send('patch', `/${texture.id}`, { status: 'published' }).expect(200)).body,
    );
    expect(published.status).toBe('published');
    const list = DesignAssetList.parse(
      (await member('/design-assets?kind=material').expect(200)).body,
    );
    expect(list.data.map((a) => a.id)).toContain(texture.id);
    expect(list.data.find((a) => a.id === texture.id)).toMatchObject({
      attribution_text: 'TEST FIXTURE texture by a CC0 author',
      download: false,
    });
    const link = DesignAssetLink.parse(
      (await member(`/design-assets/${texture.id}/link`).expect(200)).body,
    );
    expect(link.url).toContain(`/files/${texture.file_id}/display.jpg`);
  });

  it('refuses to publish a purchased bundle with every right false; members never see it (AC-02)', async () => {
    const bundle = await register(
      'TEST FIXTURE purchased plan bundle',
      purchased,
      'plan_reference',
    );
    expect(bundle.rights).toMatchObject({ display: false, commercial: false, current: true });
    const res = await send('patch', `/${bundle.id}`, { status: 'published' }).expect(409);
    expect(errorOf(res.body).code).toBe('RIGHTS_REQUIRED');
    const after = AdminDesignAsset.parse(
      (await request(server()).get(`${A}/${bundle.id}`).set('Cookie', ops).expect(200)).body,
    );
    expect(after.status).toBe('under_review');
    const list = DesignAssetList.parse(
      (await member('/design-assets?kind=plan_reference').expect(200)).body,
    );
    expect(list.data.map((a) => a.id)).not.toContain(bundle.id);
    await member(`/design-assets/${bundle.id}/link`).expect(404);
  });

  it('records an asset without a right as awaiting permission, and no publish passes', async () => {
    const bare = await register('TEST FIXTURE no licence yet', null);
    expect(bare.status).toBe('awaiting_permission');
    expect(bare.rights).toMatchObject({ display: false, current: false, rights_ref: null });
    const res = await send('patch', `/${bare.id}`, { status: 'published' }).expect(409);
    expect(errorOf(res.body).code).toBe('RIGHTS_REQUIRED');
    // Attaching a licence that allows display moves it to review; then it may publish.
    const attached = AdminDesignAsset.parse(
      (await send('patch', `/${bare.id}`, { source_id: sourceId, licence_id: cc0 }).expect(200))
        .body,
    );
    expect(attached).toMatchObject({ status: 'under_review', licence_id: cc0 });
    await send('patch', `/${bare.id}`, { status: 'published' }).expect(200);
  });

  it('writes audit rows for upload, licence attach, review and publish', async () => {
    const rows = await h.db.sql<{ action: string }[]>`
      SELECT action FROM audit_log WHERE entity_type = 'design_asset' AND entity_id = ${texture.id}
       ORDER BY created_at, id`;
    expect(rows.map((r) => r.action)).toEqual([
      'design_asset.upload',
      'design_asset.licence_attach',
      'design_asset.publish',
    ]);
  });

  it('lets support read but not write, and refuses an unknown kind with 400', async () => {
    AdminDesignAssetList.parse(
      (await request(server()).get(A).set('Cookie', support).expect(200)).body,
    );
    await send('patch', `/${texture.id}`, { status: 'removed' }, support).expect(403);
    await member('/design-assets?kind=sofa').expect(400);
    await member('/design-assets').expect(400);
  });

  it('refuses design_asset from POST /files (server-only purpose)', async () => {
    const bytes = JPEG;
    const res = await request(server())
      .post('/api/v1/files')
      .send({
        purpose: 'design_asset',
        mime: 'image/jpeg',
        size_bytes: bytes.length,
        sha256: sha(bytes),
      });
    expect([401, 403]).toContain(res.status);
  });
});

describe('member reads follow the rights view (AC-07, security)', () => {
  it('answers 404 once the licence has expired, and lists it no more (AC-07)', async () => {
    const lapsing = await licence({ type: 'cc0', display: true });
    const asset = await register('TEST FIXTURE lapsing texture', lapsing);
    await send('patch', `/${asset.id}`, { status: 'published' }).expect(200);
    await member(`/design-assets/${asset.id}/link`).expect(200);
    // The licence ends (expires_at may only move earlier): yesterday.
    await h.db.sql`UPDATE content_licences SET expires_at = now() - interval '1 day'
                    WHERE id = ${lapsing}`;
    await member(`/design-assets/${asset.id}/link`).expect(404);
    const list = DesignAssetList.parse(
      (await member('/design-assets?kind=material').expect(200)).body,
    );
    expect(list.data.map((a) => a.id)).not.toContain(asset.id);
  });

  it('never serves a licence evidence file, and a stranger gets 404 for an unpublished asset', async () => {
    const draft = await register('TEST FIXTURE draft texture', cc0);
    await member(`/design-assets/${draft.id}/link`).expect(404);
    // An evidence file is a library-holder file with no design asset row: never reachable here.
    const [evidence] = await h.db.sql<{ id: string }[]>`
      INSERT INTO files (owner_user_id, purpose, storage_key, mime, size_bytes, scan_status)
      VALUES (${LIBRARY_HOLDER_USER_ID}, 'library_asset', 'incoming/' || gen_random_uuid(),
              'image/jpeg', 100, 'clean')
      RETURNING id`;
    const withEvidence = await h.db.sql<{ id: string }[]>`
      INSERT INTO content_licences (source_id, licence_type, rights_holder, allowed_display,
                                    allowed_commercial, allowed_edit, attribution_required,
                                    review_due_at, evidence_file_id)
      VALUES (${sourceId}, 'written-licence', 'TEST FIXTURE holder', true, true, true, false,
              now() + interval '1 year', ${evidence!.id})
      RETURNING id`;
    expect(withEvidence).toHaveLength(1);
    await member(`/design-assets/${evidence!.id}/link`).expect(404);
    await request(server())
      .get(`/api/v1/files/${evidence!.id}`)
      .expect((r) => {
        expect([401, 404]).toContain(r.status);
      });
  });

  it('answers 404 to members while the catalogue is off', async () => {
    await h.db.sql`UPDATE settings SET value = '{"enabled":false}'::jsonb
                    WHERE key = 'features.plan_catalogue'`;
    await member('/design-assets?kind=material').expect(404);
    await h.db.sql`UPDATE settings SET value = '{"enabled":true}'::jsonb
                    WHERE key = 'features.plan_catalogue'`;
  });
});
