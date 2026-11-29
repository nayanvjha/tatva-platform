import {
  CreateFileResult,
  LibraryAsset,
  LibraryAssetDetail,
  LibraryAssetList,
  LibraryImportStarted,
  LibraryLicence,
  LibrarySource,
  StudioDesignList,
} from '@tatva/contracts';
import { LIBRARY_HOLDER_USER_ID } from '@tatva/db';
import { LIBRARY_IMPORT_JOB, libraryImportJobId, MEDIA_QUEUE } from '@tatva/storage';
import { Queue } from 'bullmq';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { MAINTENANCE_JOBS } from '../src/infra/infra.module';
import { LibraryAssetsService } from '../src/modules/library/library-assets.service';
import { errorOf } from './conversations';
import { createHarness, type Harness } from './harness';
import { bearer, memberFactory } from './member';
import { ADMIN_ORIGIN, staffSession, type StaffRole } from './staff-session';
import { JPEG, sha, uploads } from './uploads';

/**
 * The content library in the admin realm (Track C Part 3, TC3.2; D-TC-42 to D-TC-45, D-TC-52,
 * D-TC-57, D-TC-58) against the real database and the SeaweedFS stand-in: roles, reasons, one
 * audit row per write, the library event and server event per move, sources and licences, the
 * research reference never fetched, the holder-owned upload with the rights snapshot, and the whole
 * path from research reference to a published Studio design with the external switch off.
 */

let h: Harness;
const cookies: Partial<Record<StaffRole | 'ops2', string>> = {};
const staffIds: Partial<Record<StaffRole | 'ops2', string>> = {};
const server = () => h.app.getHttpServer();
const REASON = 'TC3.2 e2e reason for the audit log';
const BASE = '/api/v1/admin/studio/library';

type Who = StaffRole | 'ops2';
const admin = (who: Who) => ({
  get: (path: string) => request(server()).get(`${BASE}${path}`).set('Cookie', cookies[who]!),
  write: (
    method: 'post' | 'patch' | 'delete',
    path: string,
    body: object = {},
    reason: string | null = REASON,
  ) => {
    const agent = request(server());
    const req = agent[method](`${BASE}${path}`)
      .set('Cookie', cookies[who]!)
      .set('Origin', ADMIN_ORIGIN);
    if (reason !== null) req.set('X-Action-Reason', encodeURIComponent(reason));
    return req.send(body);
  },
});

const setting = (key: string, value: object) =>
  h.db.sql`UPDATE settings SET value = ${JSON.stringify(value)}::jsonb WHERE key = ${key}`;

const audits = (action: string, entityId: string) =>
  h.db.sql<{ reason: string; actor_id: string | null }[]>`
    SELECT reason, actor_id FROM audit_log WHERE action = ${action} AND entity_id = ${entityId}`;

const libraryEvents = (assetId: string) =>
  h.db.sql<{ from_status: string | null; to_status: string; actor_type: string }[]>`
    SELECT from_status::text, to_status::text, actor_type FROM library_asset_events
     WHERE asset_id = ${assetId} ORDER BY id`;

const serverEvents = (assetId: string) =>
  h.db.sql<{ props: Record<string, unknown>; actor_type: string; forward_state: string }[]>`
    SELECT props, actor_type, forward_state FROM analytics_events
     WHERE name = 'library_asset_transitioned' AND entity_id = ${assetId} ORDER BY occurred_at, event_id`;

const later = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString();

async function source(
  channel = 'tatva_editorial',
  name = 'Tatva editorial',
): Promise<LibrarySource> {
  const res = await admin('ops').write('post', '/sources', { channel, name }).expect(201);
  return LibrarySource.parse(res.body);
}

async function licence(sourceId: string, over: object = {}): Promise<LibraryLicence> {
  const res = await admin('ops')
    .write('post', '/licences', {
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
    .expect(201);
  return LibraryLicence.parse(res.body);
}

const move = (id: string, to_status: string, checklist?: object, who: Who = 'ops') =>
  admin(who).write('post', `/assets/${id}/transition`, { to_status, checklist });

const CHECKLIST = {
  people_shown: false,
  model_release: false,
  no_watermark: true,
  interior: true,
  not_ai_stock: true,
};

/** Presign, put the bytes, complete; then leave the file as J-12 would (clean, measured). */
async function uploadFor(assetId: string, size = { width: 2400, height: 1600 }) {
  const created = CreateFileResult.parse(
    (
      await admin('ops')
        .write('post', `/assets/${assetId}/upload`, {
          mime: 'image/jpeg',
          size_bytes: JPEG.length,
          sha256: sha(JPEG),
        })
        .expect(201)
    ).body,
  );
  const sent = await uploads(h).upload(created.upload, JPEG);
  expect(sent.status).toBe(204);
  const done = LibraryAsset.parse(
    (await admin('ops').write('post', `/assets/${assetId}/upload/complete`).expect(200)).body,
  );
  expect(done.status).toBe('uploaded');
  await h.db.sql`
    UPDATE files SET scan_status = 'clean', exif_stripped = true, width = ${size.width},
           height = ${size.height}
     WHERE id = ${created.file_id}`;
  // J-12's completion moves the asset on (wired into the worker in TC3.4); here the system move
  // is called the way the worker will call it.
  await h.app
    .get(LibraryAssetsService)
    .systemTransition(assetId, 'metadata_pending', 'J-12 finished (test stand-in)');
  return created.file_id;
}

/** A licensed asset on the licence, uploaded, described and approved. */
async function approvedAsset(
  licenceRow: LibraryLicence,
  title = 'A calm teak pooja niche',
  approver: Who = 'ops',
) {
  const created = LibraryAsset.parse(
    (
      await admin('ops')
        .write('post', '/assets', {
          status: 'licensed',
          source_id: licenceRow.source_id,
          licence_id: licenceRow.id,
          content_kind: 'editorial',
        })
        .expect(201)
    ).body,
  );
  await uploadFor(created.id);
  await admin('ops')
    .write('patch', `/assets/${created.id}`, { title, category_slug: 'pooja-corners' })
    .expect(200);
  await move(created.id, 'under_review').expect(200);
  await move(created.id, 'approved', CHECKLIST, approver).expect(200);
  return created.id;
}

async function memberDesignIds(): Promise<string[]> {
  const res = await request(server()).get('/api/v1/studio/designs?limit=50').expect(200);
  return StudioDesignList.parse(res.body).data.map((d) => d.id);
}

let memberToken: string;

beforeAll(async () => {
  h = await createHarness({ valkeyDb: 10 });
  cookies.super_admin = await staffSession(h, 'lib-founder@tatva.test', 'super_admin');
  cookies.ops = await staffSession(h, 'lib-ops@tatva.test', 'ops');
  cookies.ops2 = await staffSession(h, 'lib-ops2@tatva.test', 'ops');
  cookies.support = await staffSession(h, 'lib-support@tatva.test', 'support');
  const rows = await h.db.sql<{ id: string; email: string }[]>`
    SELECT id, email::text AS email FROM staff WHERE email LIKE 'lib-%'`;
  const byEmail = Object.fromEntries(rows.map((r) => [r.email, r.id]));
  staffIds.ops = byEmail['lib-ops@tatva.test'];
  staffIds.super_admin = byEmail['lib-founder@tatva.test'];
  memberToken = (await memberFactory(h, '98761')('Library Member', 'professional')).token;
  await setting('features.studio', { enabled: true });
});

afterAll(async () => {
  await h?.close();
});

describe('access (TC3.2)', () => {
  it('needs a staff session; Support reads, writes need Operations and a reason', async () => {
    expect((await request(server()).get(`${BASE}/assets`)).status).toBe(401);
    const app = await request(server()).get(`${BASE}/assets`).set(bearer(memberToken));
    expect(app.status).toBe(401);
    for (const path of ['/assets', '/sources', '/licences']) {
      await admin('support').get(path).expect(200);
    }
    const body = { channel: 'tatva_editorial', name: 'Support source' };
    const refused = await admin('support').write('post', '/sources', body).expect(403);
    expect(errorOf(refused.body).code).toBe('STAFF_ROLE_REQUIRED');
    const missing = await admin('ops').write('post', '/sources', body, null).expect(400);
    expect(errorOf(missing.body).code).toBe('VALIDATION_FAILED');
    const created = LibrarySource.parse(
      (await admin('super_admin').write('post', '/sources', body).expect(201)).body,
    );
    expect(await audits('library.source_create', created.id)).toEqual([
      { reason: REASON, actor_id: staffIds.super_admin },
    ]);
  });
});

describe('sources (D-TC-58)', () => {
  it('creates, pauses and ends a source, one audit row per write', async () => {
    const s = await source('licensed_provider', 'Pexels test');
    expect(s).toMatchObject({ channel: 'licensed_provider', status: 'active' });
    const paused = LibrarySource.parse(
      (await admin('ops').write('patch', `/sources/${s.id}`, { status: 'paused' }).expect(200))
        .body,
    );
    expect(paused.status).toBe('paused');
    await admin('ops').write('patch', `/sources/${s.id}`, { status: 'ended' }).expect(200);
    expect(await audits('library.source_update', s.id)).toHaveLength(2);
    expect(await audits('library.source_create', s.id)).toHaveLength(1);
  });

  it('refuses member and AI channels and never-list names with a named reason', async () => {
    for (const [channel, reason] of [
      ['member', 'channel_member'],
      ['ai_generated', 'channel_ai_generated'],
    ]) {
      const res = await admin('ops').write('post', '/sources', { channel, name: 'Refused' });
      expect(res.status).toBe(422);
      expect(errorOf(res.body)).toMatchObject({
        code: 'LIBRARY_CHANNEL_REFUSED',
        details: { reason },
      });
    }
    const never = await admin('ops').write('post', '/sources', {
      channel: 'licensed_provider',
      name: 'Pinterest boards',
    });
    expect(errorOf(never.body)).toMatchObject({
      code: 'LIBRARY_CHANNEL_REFUSED',
      details: { reason: 'never_list' },
    });
  });
});

describe('licences (D-TC-39, D-TC-41)', () => {
  it('creates a licence of each type and refuses NC, ND and never-list names or URLs', async () => {
    const s = await source('creator_direct', 'Creator test');
    for (const type of [
      'pixabay',
      'pexels',
      'unsplash',
      'cc-by-4.0',
      'cc-by-sa-4.0',
      'cc0',
      'pdm',
      'tatva-commission',
      'tatva-assignment',
      'written-licence',
      'contributor-agreement',
      'manufacturer-agreement',
      'creator-agreement',
    ]) {
      const l = await licence(s.id, { licence_type: type });
      expect(l.licence_type).toBe(type);
    }
    for (const type of ['cc-by-nc-4.0', 'cc-by-nd-4.0', 'pinterest']) {
      const res = await admin('ops').write('post', '/licences', {
        source_id: s.id,
        licence_type: type,
        rights_holder: 'Someone',
        allowed_commercial: true,
        allowed_edit: false,
        attribution_required: false,
        review_due_at: later(30),
      });
      expect(res.status).toBe(400);
    }
    const url = await admin('ops').write('post', '/licences', {
      source_id: s.id,
      licence_type: 'cc-by-4.0',
      rights_holder: 'Someone',
      original_source_url: 'https://www.instagram.com/p/abc',
      allowed_commercial: true,
      allowed_edit: false,
      attribution_required: true,
      attribution_text: 'Photo by Someone',
      review_due_at: later(30),
    });
    expect(errorOf(url.body)).toMatchObject({
      code: 'LIBRARY_CHANNEL_REFUSED',
      details: { reason: 'never_list' },
    });
  });

  it('only moves expiry earlier and edits the takedown contact; there is no delete route', async () => {
    const s = await source('creator_direct', 'Creator terms');
    const l = await licence(s.id, { expires_at: later(300) });
    const earlier = LibraryLicence.parse(
      (
        await admin('ops')
          .write('patch', `/licences/${l.id}`, {
            expires_at: later(200),
            takedown_contact: 'legal desk',
          })
          .expect(200)
      ).body,
    );
    expect(earlier.takedown_contact).toBe('legal desk');
    const laterRes = await admin('ops').write('patch', `/licences/${l.id}`, {
      expires_at: later(400),
    });
    expect(errorOf(laterRes.body).code).toBe('LICENCE_IMMUTABLE');
    const terms = await admin('ops').write('patch', `/licences/${l.id}`, {
      allowed_commercial: false,
    });
    expect(terms.status).toBe(400);
    const del = await admin('super_admin').write('delete', `/licences/${l.id}`);
    // W0.07 (AC-07): was [404, 405]; the licence path has PATCH but no DELETE, so the error filter
    // answers 405 METHOD_NOT_ALLOWED.
    expect(del.status).toBe(405);
    expect(await audits('library.licence_update', l.id)).toHaveLength(1);
  });
});

describe('assets (D-TC-57, D-TC-58)', () => {
  it('keeps a research reference URL as text and never fetches it', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    try {
      const url = 'https://in.pinterest.com/pin/123456789/';
      const created = LibraryAsset.parse(
        (
          await admin('ops')
            .write('post', '/assets', {
              status: 'research_reference',
              reference_url: url,
              research_notes: 'Brass bells over a teak niche',
            })
            .expect(201)
        ).body,
      );
      expect(created).toMatchObject({ status: 'research_reference', reference_url: url });
      const detail = LibraryAssetDetail.parse(
        (await admin('support').get(`/assets/${created.id}`).expect(200)).body,
      );
      expect(detail.asset.reference_url).toBe(url);
      expect(detail.events).toHaveLength(1);
      const calls = fetchSpy.mock.calls.map(([input]) =>
        typeof input === 'string' ? input : input instanceof URL ? input.href : input.url,
      );
      expect(calls.filter((u) => u.includes('pinterest'))).toEqual([]);
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it('creates and edits an asset, refuses ai_concept, and lists by status', async () => {
    const s = await source('licensed_provider', 'Provider assets');
    const l = await licence(s.id, { licence_type: 'pexels' });
    const ai = await admin('ops').write('post', '/assets', {
      status: 'licensed',
      source_id: s.id,
      licence_id: l.id,
      content_kind: 'ai_concept',
    });
    expect(errorOf(ai.body)).toMatchObject({
      code: 'LIBRARY_CHANNEL_REFUSED',
      details: { reason: 'ai_concept' },
    });
    const created = LibraryAsset.parse(
      (
        await admin('ops')
          .write('post', '/assets', {
            status: 'licensed',
            source_id: s.id,
            licence_id: l.id,
            content_kind: 'editorial',
            provider_asset_id: 'pexels-1',
          })
          .expect(201)
      ).body,
    );
    const edited = LibraryAsset.parse(
      (
        await admin('ops')
          .write('patch', `/assets/${created.id}`, {
            title: 'Lime plaster living room',
            room_type: 'living',
          })
          .expect(200)
      ).body,
    );
    expect(edited).toMatchObject({ title: 'Lime plaster living room', room_type: 'living' });
    const aiPatch = await admin('ops').write('patch', `/assets/${created.id}`, {
      content_kind: 'ai_concept',
    });
    expect(aiPatch.status).toBe(422);
    const list = LibraryAssetList.parse(
      (await admin('support').get(`/assets?status=licensed&source_id=${s.id}`).expect(200)).body,
    );
    expect(list.data.map((a) => a.id)).toEqual([created.id]);
    expect(await audits('library.asset_create', created.id)).toHaveLength(1);
    expect(await audits('library.asset_update', created.id)).toHaveLength(1);
    const missing = await admin('ops').get(`/assets/00000000-0000-4000-8000-000000000000`);
    expect(errorOf(missing.body).code).toBe('LIBRARY_ASSET_NOT_FOUND');
  });

  it('refuses a hotlink-only licence before licensed', async () => {
    const s = await source('licensed_provider', 'Hotlink provider');
    const l = await licence(s.id, { licence_type: 'unsplash', hotlink_only: true });
    const res = await admin('ops').write('post', '/assets', {
      status: 'licensed',
      source_id: s.id,
      licence_id: l.id,
      content_kind: 'editorial',
    });
    expect(res.status).toBe(409);
    expect(errorOf(res.body)).toMatchObject({
      code: 'LIBRARY_TRANSITION_REFUSED',
      details: { missing: ['licence_hotlink_only'] },
    });
  });
});

describe('upload (D-TC-52)', () => {
  it('makes a holder-owned library_asset file with the licence snapshot and queues J-12', async () => {
    const s = await source('tatva_editorial', 'Tatva editorial upload');
    const l = await licence(s.id);
    const asset = LibraryAsset.parse(
      (
        await admin('ops')
          .write('post', '/assets', {
            status: 'licensed',
            source_id: s.id,
            licence_id: l.id,
            content_kind: 'editorial',
          })
          .expect(201)
      ).body,
    );
    const early = await admin('ops').write('post', `/assets/${asset.id}/upload/complete`);
    expect(errorOf(early.body).code).toBe('INVALID_STATE');
    const fileId = await uploadFor(asset.id);
    const [file] = await h.db.sql<
      {
        owner_user_id: string;
        purpose: string;
        source_kind: string;
        rights: Record<string, unknown>;
      }[]
    >`SELECT owner_user_id, purpose::text, source_kind, rights FROM files WHERE id = ${fileId}`;
    expect(file).toMatchObject({
      owner_user_id: LIBRARY_HOLDER_USER_ID,
      purpose: 'library_asset',
      source_kind: 'tatva_owned',
    });
    expect(file!.rights).toMatchObject({
      licence_id: 'tatva-assignment',
      licence_record_id: l.id,
      author: 'Tatva Environment',
      attribution_text: 'Photo for Tatva (test image)',
      allowed_ai_features: false,
      allowed_ai_training: false,
      hotlink_only: false,
      model_release: { present: false },
    });
    const queue = new Queue(MEDIA_QUEUE, { connection: { url: process.env.VALKEY_URL! } });
    const jobs = await queue.getJobs(['waiting', 'delayed', 'active']);
    expect(jobs.filter((j) => j.data.fileId === fileId)).toHaveLength(1);
    await queue.close();
    expect(await audits('library.upload', asset.id)).toHaveLength(1);
    const detail = LibraryAssetDetail.parse(
      (await admin('support').get(`/assets/${asset.id}`).expect(200)).body,
    );
    expect(detail.file).toMatchObject({ id: fileId, rights_complete: true, rights_missing: [] });
  });

  it('refuses the purpose to a member', async () => {
    const res = await request(server())
      .post('/api/v1/files')
      .set(bearer(memberToken))
      .send({ purpose: 'library_asset', mime: 'image/jpeg', size_bytes: 10, sha256: sha(JPEG) });
    expect(res.status).toBe(403);
    expect(errorOf(res.body).code).toBe('FILE_PURPOSE_NOT_ALLOWED');
  });
});

describe('transitions (D-TC-42 to D-TC-45)', () => {
  it('takes a Tatva-owned asset from research reference to a published design with the external switch off', async () => {
    await setting('features.licensed_content', { enabled: false });
    const ref = LibraryAsset.parse(
      (
        await admin('ops')
          .write('post', '/assets', {
            status: 'research_reference',
            reference_url: 'https://example.com/teak-niche',
          })
          .expect(201)
      ).body,
    );
    const noSource = await move(ref.id, 'awaiting_permission').expect(409);
    expect(errorOf(noSource.body).details).toMatchObject({ missing: ['source'] });
    const s = await source('tatva_editorial', 'Tatva editorial path');
    await admin('ops').write('patch', `/assets/${ref.id}`, { source_id: s.id }).expect(200);
    await move(ref.id, 'awaiting_permission').expect(200);
    const noLicence = await move(ref.id, 'permission_granted').expect(409);
    expect(errorOf(noLicence.body).details).toMatchObject({ missing: ['licence'] });
    const l = await licence(s.id);
    await admin('ops').write('patch', `/assets/${ref.id}`, { licence_id: l.id }).expect(200);
    const noEvidence = await move(ref.id, 'permission_granted').expect(409);
    expect(errorOf(noEvidence.body).details).toMatchObject({ missing: ['licence_evidence'] });
    await admin('ops')
      .write('patch', `/sources/${s.id}`, { agreement_ref: 'Assignment TA-2026-01' })
      .expect(200);
    await move(ref.id, 'permission_granted').expect(200);
    await move(ref.id, 'licensed').expect(200);
    const systemOnly = await move(ref.id, 'uploaded').expect(409);
    expect(errorOf(systemOnly.body).details).toMatchObject({ missing: ['system_only'] });
    const fileId = await uploadFor(ref.id);
    const notReady = await move(ref.id, 'under_review').expect(409);
    expect(errorOf(notReady.body).details).toMatchObject({ missing: ['title', 'category'] });
    await admin('ops')
      .write('patch', `/assets/${ref.id}`, {
        title: 'A Teak Pooja Niche',
        summary: 'Brass bells and lime plaster',
        category_slug: 'pooja-corners',
      })
      .expect(200);
    await move(ref.id, 'under_review').expect(200);
    const noChecklist = await move(ref.id, 'approved').expect(409);
    expect(errorOf(noChecklist.body).details).toMatchObject({ missing: ['checklist'] });
    const noRelease = await move(ref.id, 'approved', {
      ...CHECKLIST,
      people_shown: true,
    }).expect(409);
    expect(errorOf(noRelease.body).details).toMatchObject({ missing: ['model_release'] });
    await move(ref.id, 'approved', CHECKLIST).expect(200);
    const published = LibraryAsset.parse((await move(ref.id, 'published').expect(200)).body);
    expect(published.status).toBe('published');
    expect(published.studio_design_id).not.toBeNull();

    const [design] = await h.db.sql<
      {
        source_kind: string;
        file_id: string;
        status: string;
        published_at: Date | null;
        attribution: Record<string, unknown>;
        search_text: string;
        title: string;
      }[]
    >`SELECT source_kind::text, file_id, status::text, published_at, attribution, search_text, title
        FROM studio_designs WHERE id = ${published.studio_design_id}`;
    expect(design).toMatchObject({
      source_kind: 'licensed',
      file_id: fileId,
      status: 'published',
      title: 'A Teak Pooja Niche',
    });
    expect(design!.published_at).not.toBeNull();
    expect(design!.attribution).toEqual({
      creator: 'Tatva Environment',
      licence_id: l.id,
      source_ref: null,
      consent_ref: 'Assignment TA-2026-01',
      label: 'tatva_editorial',
    });
    expect(design!.search_text).toContain('a teak pooja niche');
    const [eligible] = await h.db.sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM library_designs_eligible WHERE design_id = ${published.studio_design_id}`;
    expect(eligible!.n).toBe(1);
    // The frozen member route stays idea-only (D-TC-46).
    expect(await memberDesignIds()).not.toContain(published.studio_design_id);

    const trail = await libraryEvents(ref.id);
    expect(trail.map((e) => e.to_status)).toEqual([
      'research_reference',
      'awaiting_permission',
      'permission_granted',
      'licensed',
      'uploaded',
      'metadata_pending',
      'under_review',
      'approved',
      'published',
    ]);
    const sent = await serverEvents(ref.id);
    expect(sent).toHaveLength(8);
    for (const e of sent) {
      expect(Object.keys(e.props).sort()).toEqual(['asset_id', 'from_status', 'to_status']);
      expect(e.forward_state).toBe('never');
    }
    expect(sent.at(-1)!.props).toEqual({
      asset_id: ref.id,
      from_status: 'approved',
      to_status: 'published',
    });
    expect(await audits('library.transition', ref.id)).toHaveLength(8);
  });

  it('refuses an external file at publish while features.licensed_content is off', async () => {
    await setting('features.licensed_content', { enabled: false });
    const s = await source('creator_direct', 'Creator external');
    const l = await licence(s.id, {
      licence_type: 'creator-agreement',
      rights_holder: 'A creator',
      creator_name: 'A creator',
    });
    const id = await approvedAsset(l, 'An external creator kitchen');
    const res = await move(id, 'published').expect(409);
    expect(errorOf(res.body)).toMatchObject({
      code: 'LIBRARY_TRANSITION_REFUSED',
      details: {
        from_status: 'approved',
        to_status: 'published',
        missing: ['licensed_content_off'],
      },
    });
    const [n] = await h.db.sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM library_assets WHERE id = ${id} AND studio_design_id IS NULL`;
    expect(n!.n).toBe(1);
  });

  it('re-link moves a published asset to review and hides the design; re-publish updates the same row', async () => {
    const s = await source('tatva_editorial', 'Tatva relink');
    const first = await licence(s.id);
    const id = await approvedAsset(first, 'A sunny reading corner');
    const published = LibraryAsset.parse((await move(id, 'published').expect(200)).body);
    const designId = published.studio_design_id!;
    const second = await licence(s.id, { attribution_text: 'Photo for Tatva, second terms' });
    const relinked = LibraryAsset.parse(
      (
        await admin('ops')
          .write('post', `/assets/${id}/relink`, { licence_id: second.id })
          .expect(200)
      ).body,
    );
    expect(relinked).toMatchObject({ status: 'under_review', licence_id: second.id });
    const [hidden] = await h.db.sql<{ status: string }[]>`
      SELECT status::text FROM studio_designs WHERE id = ${designId}`;
    expect(hidden!.status).toBe('hidden');
    expect(await audits('library.asset_relink', id)).toHaveLength(1);
    await move(id, 'approved', CHECKLIST).expect(200);
    const again = LibraryAsset.parse((await move(id, 'published').expect(200)).body);
    expect(again.studio_design_id).toBe(designId);
    const designs = await h.db.sql<{ status: string; attribution: { licence_id: string } }[]>`
      SELECT status::text, attribution FROM studio_designs WHERE file_id = ${again.file_id}`;
    expect(designs).toHaveLength(1);
    expect(designs[0]).toMatchObject({
      status: 'published',
      attribution: { licence_id: second.id },
    });
    const [rights] = await h.db.sql<{ rights: { licence_record_id: string } }[]>`
      SELECT rights FROM files WHERE id = ${again.file_id}`;
    expect(rights!.rights.licence_record_id).toBe(second.id);
  });

  it('answers 409 with the missing list for every refusal, and keeps removed final', async () => {
    const s = await source('tatva_editorial', 'Tatva refusals');
    const l = await licence(s.id);
    const id = await approvedAsset(l, 'A narrow galley kitchen');
    const back = await move(id, 'licensed').expect(409);
    expect(errorOf(back.body).details).toMatchObject({ missing: ['edge_not_allowed'] });
    await move(id, 'published').expect(200);
    const skip = await move(id, 'expired').expect(409);
    expect(errorOf(skip.body).details).toMatchObject({ missing: ['system_only'] });
    const noReview = await move(id, 'under_review').expect(409);
    expect(errorOf(noReview.body).details).toMatchObject({ missing: ['relink_or_review_due'] });
    await move(id, 'removed').expect(200);
    const final = await move(id, 'published').expect(409);
    expect(errorOf(final.body).details).toMatchObject({ missing: ['final'] });
    const [row] = await h.db.sql<{ removed_at: Date | null; design: string }[]>`
      SELECT a.removed_at, d.status::text AS design FROM library_assets a
        JOIN studio_designs d ON d.id = a.studio_design_id WHERE a.id = ${id}`;
    expect(row!.removed_at).not.toBeNull();
    expect(row!.design).toBe('hidden');
  });

  it('with the two-person setting on, the approver cannot publish unless super admin (D-TC-45)', async () => {
    await setting('library.two_person', { enabled: true });
    try {
      const s = await source('tatva_editorial', 'Tatva two person');
      const l = await licence(s.id);
      const id = await approvedAsset(l, 'A quiet guest bedroom');
      const own = await move(id, 'published').expect(409);
      expect(errorOf(own.body).details).toMatchObject({ missing: ['two_person'] });
      await move(id, 'published', undefined, 'ops2').expect(200);

      // A super admin who approved may also publish.
      const second = await approvedAsset(l, 'A bright study nook', 'super_admin');
      await move(second, 'published', undefined, 'super_admin').expect(200);
    } finally {
      await setting('library.two_person', { enabled: false });
    }
  });
});

describe('the library holder user (D-TC-52)', () => {
  it('cannot ask for a sign-in code', async () => {
    const res = await request(server())
      .post('/api/v1/auth/otp/request')
      .send({ phone: '+910000099999' });
    expect(res.status).toBe(400);
    expect(errorOf(res.body).code).toBe('VALIDATION_FAILED');
  });

  it('is not in the people lists and no account action reaches it', async () => {
    const list = await request(server())
      .get('/api/v1/admin/users?status=suspended')
      .set('Cookie', cookies.super_admin!)
      .expect(200);
    expect(JSON.stringify(list.body)).not.toContain(LIBRARY_HOLDER_USER_ID);
    const people = (path: string) =>
      request(server())
        .post(`/api/v1/admin/users${path}`)
        .set('Cookie', cookies.super_admin!)
        .set('Origin', ADMIN_ORIGIN);
    const search = await people('/search').send({ user_id: LIBRARY_HOLDER_USER_ID }).expect(200);
    expect(search.body.data).toEqual([]);
    const record = await request(server())
      .get(`/api/v1/admin/users/${LIBRARY_HOLDER_USER_ID}`)
      .set('Cookie', cookies.super_admin!)
      .set('X-Access-Reason', encodeURIComponent(REASON));
    expect(record.status).toBe(404);
    for (const [path, body] of [
      ['reinstate', { note: 'Restore the library holder account' }],
      ['sessions/revoke', {}],
    ] as const) {
      const res = await people(`/${LIBRARY_HOLDER_USER_ID}/${path}`)
        .set('X-Action-Reason', encodeURIComponent(REASON))
        .send(body);
      expect(res.status, path).toBe(404);
    }
    const [holder] = await h.db.sql<{ status: string }[]>`
      SELECT status::text FROM users WHERE id = ${LIBRARY_HOLDER_USER_ID}`;
    expect(holder!.status).toBe('suspended');
  });
});

describe('the import route (TC3.4, D-TC-51)', () => {
  const body = (sourceId: string, licenceId: string) => ({
    source_id: sourceId,
    licence_id: licenceId,
    queries: ['pooja room'],
  });

  it('is super admin only, takes a reason, and answers 409 LIBRARY_IMPORT_REFUSED while the switch is off', async () => {
    await setting('features.licensed_content', { enabled: false });
    const s = await source('licensed_provider', 'Import provider');
    const l = await licence(s.id, {
      licence_type: 'pixabay',
      rights_holder: 'Pixabay contributors',
      attribution_text: 'Image from Pixabay',
    });
    for (const who of ['ops', 'support'] as const) {
      const res = await admin(who).write('post', '/import', body(s.id, l.id));
      expect(res.status, who).toBe(403);
      expect(errorOf(res.body).code).toBe('STAFF_ROLE_REQUIRED');
    }
    const noReason = await admin('super_admin').write('post', '/import', body(s.id, l.id), null);
    expect(noReason.status).toBe(400);
    const off = await admin('super_admin').write('post', '/import', body(s.id, l.id));
    expect(off.status).toBe(409);
    expect(errorOf(off.body)).toMatchObject({
      code: 'LIBRARY_IMPORT_REFUSED',
      details: { reason: 'licensed_content_off' },
    });
    const queue = h.app.get<Queue>(MAINTENANCE_JOBS);
    const jobs = await queue.getJobs(['waiting', 'delayed', 'active']);
    expect(jobs.filter((j) => j.name === LIBRARY_IMPORT_JOB)).toEqual([]);
  });

  it('with the switch on in the test, refuses unusable licences and queues one J-36 run otherwise', async () => {
    const s = await source('licensed_provider', 'Import provider two');
    const ok = await licence(s.id, {
      licence_type: 'pixabay',
      rights_holder: 'Pixabay contributors',
      attribution_text: 'Image from Pixabay',
    });
    const hotlink = await licence(s.id, {
      licence_type: 'unsplash',
      rights_holder: 'Unsplash contributors',
      attribution_text: 'Photo on Unsplash',
      hotlink_only: true,
    });
    const agreement = await licence(s.id, {
      licence_type: 'written-licence',
      rights_holder: 'A studio',
    });
    const editorial = await source('tatva_editorial', 'Import editorial');
    const tatva = await licence(editorial.id);
    await setting('features.licensed_content', { enabled: true });
    try {
      for (const [b, reason] of [
        [body(s.id, hotlink.id), 'licence_hotlink_only'],
        [body(s.id, agreement.id), 'licence_type_not_allowed'],
        [body(editorial.id, tatva.id), 'source_not_provider'],
        [body(s.id, tatva.id), 'licence_source_mismatch'],
      ] as const) {
        const res = await admin('super_admin').write('post', '/import', b);
        expect(res.status, reason).toBe(409);
        expect(errorOf(res.body).details).toMatchObject({ reason });
      }
      const started = await admin('super_admin')
        .write('post', '/import', { ...body(s.id, ok.id), cap: 5 })
        .expect(202);
      const runId = LibraryImportStarted.parse(started.body).run_id;
      const queue = h.app.get<Queue>(MAINTENANCE_JOBS);
      {
        const job = await queue.getJob(libraryImportJobId(runId));
        expect(job?.name).toBe(LIBRARY_IMPORT_JOB);
        expect(job?.data).toEqual({
          runId,
          sourceId: s.id,
          licenceId: ok.id,
          queries: ['pooja room'],
          cap: 5,
          staffId: staffIds.super_admin,
        });
        expect(job?.opts.attempts).toBe(1);
        await job?.remove();
      }
      expect(await audits('library.import_start', s.id)).toHaveLength(1);
    } finally {
      await setting('features.licensed_content', { enabled: false });
    }
  });
});
