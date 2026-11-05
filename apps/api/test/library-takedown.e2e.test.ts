import { randomUUID } from 'node:crypto';
import {
  CreateFileResult,
  ErrorEnvelope,
  LibraryAsset,
  LibraryAssetDetail,
  LibraryAssetList,
  LibraryBulkResult,
  LibraryDesignDetail,
  LibraryDuplicateList,
  LibraryLicence,
  LibrarySource,
  RemovalRequest,
  StudioFeedList,
} from '@tatva/contracts';
import { keys, REMOVAL_PURGE_JOB, removalPurgeJobId } from '@tatva/storage';
import type { Queue } from 'bullmq';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MEDIA_JOBS } from '../src/infra/infra.module';
import { LibraryAssetsService } from '../src/modules/library/library-assets.service';
import { createHarness, type Harness } from './harness';
import { bearer, memberFactory } from './member';
import { portfolioKit } from './portfolio';
import { ADMIN_ORIGIN, staffSession } from './staff-session';
import { JPEG, sha, uploads } from './uploads';

/**
 * Track C Part 3, TC3.5 (D-TC-53 to D-TC-55, F-18) against the real database, Valkey and the
 * SeaweedFS stand-in: the asset list filters, counts and paging; bulk moves; the duplicates list
 * and clearing a duplicate mark; takedown through the existing removal requests (open hides the
 * design from feed, detail and related at once; removed fingerprints and purges; a rejection puts
 * it back only when every publish rule holds); and the two F-18 locks (no AI input, no crop path).
 */

let h: Harness;
const cookies: Record<'ops' | 'support', string> = { ops: '', support: '' };
const server = () => h.app.getHttpServer();
const REASON = 'TC3.5 e2e reason for the audit log';
const BASE = '/api/v1/admin/studio/library';
const ADMIN = '/api/v1/admin';

const send = (
  who: 'ops' | 'support',
  method: 'post' | 'patch',
  path: string,
  body: object = {},
  reason: string | null = REASON,
) => {
  const agent = request(server());
  const req = agent[method](path).set('Cookie', cookies[who]).set('Origin', ADMIN_ORIGIN);
  if (reason !== null) req.set('X-Action-Reason', encodeURIComponent(reason));
  return req.send(body);
};
const lib = {
  get: (path: string, who: 'ops' | 'support' = 'ops') =>
    request(server()).get(`${BASE}${path}`).set('Cookie', cookies[who]),
  post: (path: string, body: object = {}, who: 'ops' | 'support' = 'ops') =>
    send(who, 'post', `${BASE}${path}`, body),
  patch: (path: string, body: object = {}) => send('ops', 'patch', `${BASE}${path}`, body),
};
const codeOf = (body: unknown) => ErrorEnvelope.parse(body).error;
const later = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString();
const CHECKLIST = {
  people_shown: false,
  model_release: false,
  no_watermark: true,
  interior: true,
  not_ai_stock: true,
};

let seq = 0;
/** Distinct bytes per upload, so only the pairs a test makes are duplicates. */
const bytes = () => Buffer.concat([JPEG, Buffer.from(`tc35-${(seq += 1)}-${randomUUID()}`)]);

async function source(channel: string, name: string): Promise<LibrarySource> {
  return LibrarySource.parse((await lib.post('/sources', { channel, name }).expect(201)).body);
}

async function licence(sourceId: string, over: object = {}): Promise<LibraryLicence> {
  return LibraryLicence.parse(
    (
      await lib
        .post('/licences', {
          source_id: sourceId,
          licence_type: 'tatva-assignment',
          rights_holder: 'Tatva Environment',
          allowed_commercial: true,
          allowed_edit: true,
          attribution_required: true,
          attribution_text: 'Photo for Tatva (test image)',
          review_due_at: later(180),
          ...over,
        })
        .expect(201)
    ).body,
  );
}

const move = (id: string, to_status: string, checklist?: object) =>
  lib.post(`/assets/${id}/transition`, { to_status, checklist });

/** Created in `licensed`, uploaded, measured and moved on as J-12 would; returns ids. */
async function uploadedAsset(l: LibraryLicence, content = bytes()) {
  const asset = LibraryAsset.parse(
    (
      await lib
        .post('/assets', {
          status: 'licensed',
          source_id: l.source_id,
          licence_id: l.id,
          content_kind: 'editorial',
        })
        .expect(201)
    ).body,
  );
  const created = CreateFileResult.parse(
    (
      await lib
        .post(`/assets/${asset.id}/upload`, {
          mime: 'image/jpeg',
          size_bytes: content.length,
          sha256: sha(content),
        })
        .expect(201)
    ).body,
  );
  expect((await uploads(h).upload(created.upload, content)).status).toBe(204);
  await lib.post(`/assets/${asset.id}/upload/complete`).expect(200);
  const variants = {
    original: keys.variant(created.file_id, 'original'),
    display: keys.variant(created.file_id, 'display'),
    thumb: keys.variant(created.file_id, 'thumb'),
  };
  const store = uploads(h).storage;
  for (const key of Object.values(variants)) await store.write(key, content, 'image/jpeg');
  await h.db.sql`
    UPDATE files SET scan_status = 'clean', exif_stripped = true, width = 2400, height = 1600,
           variants = ${JSON.stringify(variants)}::jsonb,
           variants_meta = ${JSON.stringify({ display: { w: 2048, h: 1365, bytes: content.length } })}::jsonb
     WHERE id = ${created.file_id}`;
  await h.app
    .get(LibraryAssetsService)
    .systemTransition(asset.id, 'metadata_pending', 'J-12 finished (test stand-in)');
  return { id: asset.id, fileId: created.file_id, sha: sha(content) };
}

async function describedAsset(l: LibraryLicence, title: string, category = 'pooja-corners') {
  const a = await uploadedAsset(l);
  await lib.patch(`/assets/${a.id}`, { title, category_slug: category }).expect(200);
  await move(a.id, 'under_review').expect(200);
  return a;
}

async function publishedAsset(l: LibraryLicence, title: string, category = 'pooja-corners') {
  const a = await describedAsset(l, title, category);
  await move(a.id, 'approved', CHECKLIST).expect(200);
  const done = LibraryAsset.parse((await move(a.id, 'published').expect(200)).body);
  return { ...a, designId: done.studio_design_id! };
}

const assetOf = async (id: string) =>
  LibraryAssetDetail.parse((await lib.get(`/assets/${id}`).expect(200)).body).asset;
const feedIds = async () =>
  StudioFeedList.parse(
    (await request(server()).get('/api/v1/studio/feed?limit=50').expect(200)).body,
  ).data.map((i) => i.design.id);
const libraryDetail = (designId: string) =>
  request(server()).get(`/api/v1/studio/library-designs/${designId}`);
const designStatus = async (designId: string) =>
  (
    await h.db.sql<
      { status: string }[]
    >`SELECT status::text FROM studio_designs WHERE id = ${designId}`
  )[0]!.status;

let editorial: LibrarySource;
let editorialLicence: LibraryLicence;

beforeAll(async () => {
  h = await createHarness({ valkeyDb: 11 });
  cookies.ops = await staffSession(h, 'tc35-ops@tatva.test', 'ops');
  cookies.support = await staffSession(h, 'tc35-support@tatva.test', 'support');
  await h.db
    .sql`UPDATE settings SET value = '{"enabled":true}'::jsonb WHERE key = 'features.studio'`;
  editorial = await source('tatva_editorial', 'Tatva editorial');
  editorialLicence = await licence(editorial.id);
});

afterAll(async () => {
  await h?.close();
});

describe('assets list filters, counts and paging (D-TC-55)', () => {
  it('filters by status, channel, source, category and expiry, with counts per status', async () => {
    const creator = await source('creator_direct', 'Asha Creator Studio');
    const soon = await licence(creator.id, {
      licence_type: 'creator-agreement',
      creator_name: 'Asha Rao',
      expires_at: later(10),
    });
    const a = await publishedAsset(editorialLicence, 'Filter living corner', 'living-rooms');
    const b = await describedAsset(soon, 'Filter creator niche');
    const list = async (q: string) =>
      LibraryAssetList.parse((await lib.get(`/assets${q}`, 'support').expect(200)).body);

    const all = await list('');
    expect(all.counts.published).toBeGreaterThanOrEqual(1);
    expect(all.counts.under_review).toBeGreaterThanOrEqual(1);
    expect(Object.keys(all.counts)).toHaveLength(13);
    expect(all.total).toBe(Object.values(all.counts).reduce((x, y) => x + y, 0));

    const published = await list('?status=published');
    expect(published.data.every((r) => r.status === 'published')).toBe(true);
    expect(published.total).toBe(published.counts.published);
    // The counts ignore the status filter, so every tab keeps its number.
    expect(published.counts).toEqual(all.counts);

    const byChannel = await list('?channel=creator_direct');
    expect(byChannel.data.map((r) => r.id)).toEqual([b.id]);
    expect(byChannel.counts.under_review).toBe(1);
    expect((await list(`?source_id=${creator.id}`)).data.map((r) => r.id)).toEqual([b.id]);
    expect((await list('?category=living-rooms')).data.map((r) => r.id)).toEqual([a.id]);

    // Expiring: published assets whose own or licence expiry falls inside the window.
    await lib.patch(`/assets/${a.id}`, { expires_at: later(20) }).expect(200);
    expect((await list('?expiring_days=30')).data.map((r) => r.id)).toEqual([a.id]);
    expect((await list('?expiring_days=5')).data).toEqual([]);
    await lib.get('/assets?expiring_days=91').expect(400);
    await lib.get('/assets?status=nonsense').expect(400);
  });

  it('pages by 50 with the total', async () => {
    await h.db.sql`
      INSERT INTO library_assets (status, research_notes)
      SELECT 'research_reference', 'paging row ' || g FROM generate_series(1, 55) g`;
    const one = LibraryAssetList.parse(
      (await lib.get('/assets?status=research_reference').expect(200)).body,
    );
    const two = LibraryAssetList.parse(
      (await lib.get('/assets?status=research_reference&page=2').expect(200)).body,
    );
    expect(one.data).toHaveLength(50);
    expect(one.total).toBeGreaterThanOrEqual(55);
    expect(two.page).toBe(2);
    expect(two.data.length).toBe(one.total - 50);
    const ids = new Set([...one.data, ...two.data].map((r) => r.id));
    expect(ids.size).toBe(one.total);
  });
});

describe('bulk moves (D-TC-55)', () => {
  it('moves category and status per id, refuses per id, and audits each write', async () => {
    const x = await describedAsset(editorialLicence, 'Bulk one');
    const y = await describedAsset(editorialLicence, 'Bulk two');
    const live = await publishedAsset(editorialLicence, 'Bulk live');
    const res = LibraryBulkResult.parse(
      (
        await lib
          .post('/assets/bulk', { ids: [x.id, y.id, live.id], category_slug: 'living-rooms' })
          .expect(200)
      ).body,
    );
    expect(res).toMatchObject({ done: 3, refused: 0 });
    expect((await assetOf(x.id)).category_id).toBe((await assetOf(live.id)).category_id);
    // The live design follows its asset's category.
    const [d] = await h.db.sql<{ slug: string }[]>`
      SELECT c.slug::text FROM studio_designs d JOIN studio_categories c ON c.id = d.category_id
       WHERE d.id = ${live.designId}`;
    expect(d!.slug).toBe('living-rooms');

    // Approve needs the checklist and a re-link needs a new licence: both refused per id.
    const moves = LibraryBulkResult.parse(
      (await lib.post('/assets/bulk', { ids: [x.id, live.id], to_status: 'approved' }).expect(200))
        .body,
    );
    expect(moves.data.find((r) => r.id === x.id)).toMatchObject({
      ok: false,
      code: 'LIBRARY_TRANSITION_REFUSED',
      missing: ['checklist'],
    });
    const relink = LibraryBulkResult.parse(
      (await lib.post('/assets/bulk', { ids: [live.id], to_status: 'under_review' }).expect(200))
        .body,
    );
    expect(relink.data[0]).toMatchObject({ ok: false, missing: ['licence_change'] });
    expect((await assetOf(live.id)).status).toBe('published');

    const reject = LibraryBulkResult.parse(
      (await lib.post('/assets/bulk', { ids: [x.id, y.id], to_status: 'rejected' }).expect(200))
        .body,
    );
    expect(reject).toMatchObject({ done: 2, refused: 0 });
    const final = LibraryBulkResult.parse(
      (await lib.post('/assets/bulk', { ids: [x.id], category_slug: 'pooja-corners' }).expect(200))
        .body,
    );
    expect(final.data[0]).toMatchObject({ ok: false, code: 'INVALID_STATE', missing: ['final'] });

    const audits = await h.db.sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM audit_log
       WHERE action = 'library.bulk' AND entity_id = ANY(${[x.id, y.id, live.id]}::uuid[])`;
    // Three category moves and two status moves.
    expect(audits[0]!.n).toBe(5);
  });

  it('takes 1 to 200 distinct ids, needs a change, Operations and a reason', async () => {
    const ids = (n: number) => Array.from({ length: n }, () => randomUUID());
    await lib.post('/assets/bulk', { ids: ids(201), to_status: 'rejected' }).expect(400);
    await lib.post('/assets/bulk', { ids: [], to_status: 'rejected' }).expect(400);
    const same = randomUUID();
    await lib.post('/assets/bulk', { ids: [same, same], to_status: 'rejected' }).expect(400);
    await lib.post('/assets/bulk', { ids: ids(1) }).expect(400);
    const unknown = LibraryBulkResult.parse(
      (await lib.post('/assets/bulk', { ids: ids(200), to_status: 'rejected' }).expect(200)).body,
    );
    expect(unknown.refused).toBe(200);
    expect(unknown.data[0]!.code).toBe('LIBRARY_ASSET_NOT_FOUND');
    await lib.post('/assets/bulk', { ids: ids(1), to_status: 'rejected' }, 'support').expect(403);
    await send(
      'ops',
      'post',
      `${BASE}/assets/bulk`,
      { ids: ids(1), to_status: 'rejected' },
      null,
    ).expect(400);
    await lib.post('/assets/bulk', { ids: ids(1), category_slug: 'no-such-room' }).expect(404);
  });
});

describe('duplicates (D-TC-54)', () => {
  it('pairs library files with library files, portfolio files and removed content', async () => {
    const pk = portfolioKit(h, '98771');
    const pro = await pk.professional('Duplicate Pro');
    const project = await pk.published(pro.token, 1, 'Duplicate source room');
    const [portfolioFile] = await h.db.sql<{ file_id: string; sha256: string }[]>`
      SELECT pi.file_id, f.sha256 FROM portfolio_images pi JOIN files f ON f.id = pi.file_id
       WHERE pi.project_id = ${project.id}`;
    const exact = await uploadedAsset(editorialLicence);
    // Give the library file the portfolio file's bytes fingerprint: an exact pair.
    await h.db.sql`UPDATE files SET sha256 = ${portfolioFile!.sha256} WHERE id = ${exact.fileId}`;
    // Two library files a few bits apart by pHash: a near pair, both ways.
    const n1 = await uploadedAsset(editorialLicence);
    const n2 = await uploadedAsset(editorialLicence);
    await h.db.sql`UPDATE files SET phash = 1234567890123 WHERE id = ${n1.fileId}`;
    await h.db.sql`UPDATE files SET phash = 1234567890120 WHERE id = ${n2.fileId}`;
    const page = LibraryDuplicateList.parse(
      (await lib.get('/duplicates', 'support').expect(200)).body,
    );
    const pairOf = (asset: string, other: string) =>
      page.data.find((p) => p.asset_id === asset && p.other_id === other);
    expect(pairOf(exact.id, portfolioFile!.file_id)).toMatchObject({
      other_kind: 'portfolio',
      match: 'exact',
      distance: 0,
      other_asset_id: null,
      marked: false,
    });
    expect(pairOf(n1.id, n2.fileId)).toMatchObject({
      other_kind: 'library',
      match: 'near',
      distance: 2,
      other_asset_id: n2.id,
    });
    expect(pairOf(n2.id, n1.fileId)).toBeDefined();
    expect(page.total).toBe(page.data.length);
  });

  it('a duplicate mark holds approval until staff clear it, with the reason audited', async () => {
    const a = await describedAsset(editorialLicence, 'Marked duplicate');
    await h.db.sql`
      UPDATE library_assets SET quality = ${JSON.stringify({ duplicate_of: randomUUID() })}::jsonb
       WHERE id = ${a.id}`;
    const refused = await move(a.id, 'approved', CHECKLIST).expect(409);
    expect(codeOf(refused.body).details).toMatchObject({ missing: ['duplicate'] });
    await lib.post(`/assets/${a.id}/clear-duplicate`, {}, 'support').expect(403);
    const cleared = LibraryAsset.parse(
      (await lib.post(`/assets/${a.id}/clear-duplicate`).expect(200)).body,
    );
    expect(cleared.quality).not.toHaveProperty('duplicate_of');
    expect(cleared.quality).toHaveProperty('duplicate_cleared');
    const again = await lib.post(`/assets/${a.id}/clear-duplicate`).expect(409);
    expect(codeOf(again.body).details).toMatchObject({ reason: 'not_marked' });
    const [audit] = await h.db.sql<{ reason: string }[]>`
      SELECT reason FROM audit_log WHERE action = 'library.duplicate_clear' AND entity_id = ${a.id}`;
    expect(audit!.reason).toBe(REASON);
    await move(a.id, 'approved', CHECKLIST).expect(200);
  });
});

describe('takedown through removal requests (D-TC-53)', () => {
  const openRemoval = async (fileId: string, kind = 'rights_holder') =>
    RemovalRequest.parse(
      (
        await send('ops', 'post', `${ADMIN}/removal-requests`, {
          target_kind: 'file',
          target_id: fileId,
          kind,
        }).expect(201)
      ).body,
    );
  const resolve = (id: string, body: object) =>
    send('ops', 'post', `${ADMIN}/removal-requests/${id}/resolve`, body);

  it('opening hides the design everywhere at once; removed fingerprints and purges, original kept', async () => {
    const target = await publishedAsset(editorialLicence, 'Takedown pooja niche');
    const neighbour = await publishedAsset(editorialLicence, 'Neighbour pooja niche');
    expect(await feedIds()).toContain(target.designId);
    const related = LibraryDesignDetail.parse(
      (await libraryDetail(neighbour.designId).expect(200)).body,
    );
    expect(related.related.map((r) => r.design.id)).toContain(target.designId);

    const req = await openRemoval(target.fileId);
    expect((await assetOf(target.id)).status).toBe('takedown_requested');
    expect(await designStatus(target.designId)).toBe('hidden');
    expect(await feedIds()).not.toContain(target.designId);
    await libraryDetail(target.designId).expect(404);
    const after = LibraryDesignDetail.parse(
      (await libraryDetail(neighbour.designId).expect(200)).body,
    );
    expect(after.related.map((r) => r.design.id)).not.toContain(target.designId);
    await request(server()).get(`/api/v1/public/images/${target.fileId}/display`).expect(404);
    const [opened] = await h.db.sql<{ after: Record<string, unknown> }[]>`
      SELECT after FROM audit_log WHERE action = 'removal.create' AND entity_id = ${req.id}`;
    expect(opened!.after).toMatchObject({
      library_asset_id: target.id,
      library_from: 'published',
      library_to: 'takedown_requested',
    });

    const done = await resolve(req.id, { resolution: 'removed' }).expect(200);
    expect(RemovalRequest.parse(done.body).resolution).toBe('removed');
    const removed = await assetOf(target.id);
    expect(removed.status).toBe('removed');
    expect(removed.removed_at).not.toBeNull();
    expect(await designStatus(target.designId)).toBe('hidden');
    const [file] = await h.db.sql<{ moderation_status: string; storage_key: string }[]>`
      SELECT moderation_status::text, storage_key FROM files WHERE id = ${target.fileId}`;
    expect(file!.moderation_status).toBe('removed');
    const fps = await h.db.sql<{ sha256: string }[]>`
      SELECT sha256 FROM removed_fingerprints WHERE removal_request_id = ${req.id}`;
    expect(fps.map((f) => f.sha256)).toEqual([target.sha]);
    const job = await h.app.get<Queue>(MEDIA_JOBS).getJob(removalPurgeJobId(req.id, target.fileId));
    expect(job?.name).toBe(REMOVAL_PURGE_JOB);
    // The purge removes derivatives only; the original stays private until counsel sets retention.
    expect(await uploads(h).storage.head(file!.storage_key)).toBeTruthy();
    const events = await h.db.sql<{ from_status: string; to_status: string; actor_type: string }[]>`
      SELECT from_status::text, to_status::text, actor_type FROM library_asset_events
       WHERE asset_id = ${target.id} AND from_status IN ('published', 'takedown_requested')
       ORDER BY id`;
    expect(events).toEqual([
      { from_status: 'published', to_status: 'takedown_requested', actor_type: 'system' },
      { from_status: 'takedown_requested', to_status: 'removed', actor_type: 'staff' },
    ]);
    const [resolved] = await h.db.sql<{ after: Record<string, unknown> }[]>`
      SELECT after FROM audit_log WHERE action = 'removal.resolve' AND entity_id = ${req.id}`;
    expect(resolved!.after).toMatchObject({ files_removed: 1, library_to: 'removed' });
    // A removed asset is final: no move brings it back.
    await move(target.id, 'published').expect(409);
    // The removed file's own takedown is not listed as a duplicate of itself.
    const dupes = LibraryDuplicateList.parse((await lib.get('/duplicates').expect(200)).body);
    expect(dupes.data.some((p) => p.asset_id === target.id)).toBe(false);
  });

  it('a rejection or withdrawal puts it back when every rule holds', async () => {
    const a = await publishedAsset(editorialLicence, 'Rejected takedown corner');
    const first = await openRemoval(a.fileId);
    expect(await feedIds()).not.toContain(a.designId);
    await resolve(first.id, { resolution: 'rejected_with_reason' }).expect(400);
    await resolve(first.id, {
      resolution: 'rejected_with_reason',
      note: 'The sender holds no rights in this photo.',
    }).expect(200);
    expect((await assetOf(a.id)).status).toBe('published');
    expect(await designStatus(a.designId)).toBe('published');
    expect(await feedIds()).toContain(a.designId);
    await libraryDetail(a.designId).expect(200);
    const [file] = await h.db.sql<{ moderation_status: string }[]>`
      SELECT moderation_status::text FROM files WHERE id = ${a.fileId}`;
    expect(file!.moderation_status).toBe('approved');

    const second = await openRemoval(a.fileId, 'other');
    expect(await designStatus(a.designId)).toBe('hidden');
    await resolve(second.id, { resolution: 'withdrawn' }).expect(200);
    expect((await assetOf(a.id)).status).toBe('published');
    const fps = await h.db.sql`
      SELECT 1 FROM removed_fingerprints WHERE removal_request_id IN (${first.id}, ${second.id})`;
    expect(fps).toHaveLength(0);
  });

  it('a rejection leaves it waiting when a publish rule no longer holds', async () => {
    const shortLicence = await licence(editorial.id, { starts_at: later(-30) });
    const a = await publishedAsset(shortLicence, 'Lapsed licence corner');
    const req = await openRemoval(a.fileId);
    // The licence ends while the request is open (expires_at may only move earlier).
    await lib.patch(`/licences/${shortLicence.id}`, { expires_at: later(-1) }).expect(200);
    await resolve(req.id, { resolution: 'withdrawn' }).expect(200);
    expect((await assetOf(a.id)).status).toBe('takedown_requested');
    expect(await designStatus(a.designId)).toBe('hidden');
    const [audit] = await h.db.sql<{ after: Record<string, unknown> }[]>`
      SELECT after FROM audit_log WHERE action = 'removal.resolve' AND entity_id = ${req.id}`;
    expect(audit!.after).toMatchObject({
      library_to: 'takedown_requested',
      library_restore_missing: ['licence_expired'],
    });
  });

  it('removal of an asset not yet public rejects it; other files are untouched by the hooks', async () => {
    const a = await describedAsset(editorialLicence, 'Never published corner');
    const req = await openRemoval(a.fileId);
    expect((await assetOf(a.id)).status).toBe('under_review');
    await resolve(req.id, { resolution: 'removed' }).expect(200);
    expect((await assetOf(a.id)).status).toBe('rejected');
    const [file] = await h.db.sql<{ moderation_status: string }[]>`
      SELECT moderation_status::text FROM files WHERE id = ${a.fileId}`;
    expect(file!.moderation_status).toBe('removed');
  });
});

describe('the asset image on ADM-31', () => {
  it('every staff role reads a library file by a signed link, audited with the access reason', async () => {
    const a = await publishedAsset(editorialLicence, 'Signed link corner');
    for (const who of ['ops', 'support'] as const) {
      const res = await request(server())
        .get(`${ADMIN}/files/${a.fileId}`)
        .set('Cookie', cookies[who])
        .set('X-Access-Reason', encodeURIComponent('Library asset page'))
        .expect(200);
      expect(res.body).toMatchObject({ mime: 'image/jpeg', width: 2400, height: 1600 });
    }
    const audits = await h.db.sql`
      SELECT 1 FROM audit_log WHERE action = 'file.read_private' AND entity_id = ${a.fileId}`;
    expect(audits).toHaveLength(2);
  });
});

describe('F-18 locks: no AI input, no crop path', () => {
  it('a library file is never an AI input, for any member', async () => {
    const a = await uploadedAsset(editorialLicence);
    const member = memberFactory(h, '98772');
    const ho = await member('Library AI Homeowner', 'homeowner');
    const setting = (key: string, value: unknown) =>
      h.db.sql`INSERT INTO settings (key, value, description)
               VALUES (${key}, ${JSON.stringify(value)}::jsonb, 'test')
               ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`;
    await setting('features.ai', { enabled: true });
    await setting('ai.capabilities', {
      room_analysis: true,
      design_brief: false,
      room_redesign: false,
      moodboard: false,
    });
    const [notice] = await h.db.sql<{ id: string }[]>`
      SELECT id FROM legal_notices WHERE kind = 'ai_processing'`;
    await request(server())
      .post('/api/v1/me/consents')
      .set(bearer(ho.token))
      .set('Idempotency-Key', randomUUID())
      .send({ action: 'given', consents: [{ notice_id: notice!.id, purposes: ['ai_processing'] }] })
      .expect(201);
    const res = await request(server())
      .post('/api/v1/ai/room-photos')
      .set(bearer(ho.token))
      .set('Idempotency-Key', randomUUID())
      .send({ file_id: a.fileId })
      .expect(404);
    expect(codeOf(res.body).code).toBe('NOT_FOUND');
    const [file] = await h.db.sql<{ deleted_at: Date | null }[]>`
      SELECT deleted_at FROM files WHERE id = ${a.fileId}`;
    expect(file!.deleted_at).toBeNull();
    await setting('features.ai', { enabled: false });
  });

  it('a library file cannot join a portfolio, so no crop is ever rendered from it', async () => {
    const a = await uploadedAsset(editorialLicence);
    const pk = portfolioKit(h, '98773');
    const pro = await pk.professional('Crop Pro');
    const project = await pk.project(pro.token, { title: 'Crop attempt room' });
    const res = await pk.attachRaw(pro.token, project.id, { file_id: a.fileId });
    expect(codeOf(res.body).code).toBe('FILE_NOT_READY');
    const uses = await h.db.sql`SELECT 1 FROM portfolio_images WHERE file_id = ${a.fileId}`;
    expect(uses).toHaveLength(0);
  });
});
