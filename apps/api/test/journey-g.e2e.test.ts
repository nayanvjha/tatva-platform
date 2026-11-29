import { randomUUID } from 'node:crypto';
import {
  CanvasDocumentFull,
  CanvasExport,
  CanvasOpResult,
  HomeProjectDetail,
  ProjectAssetList,
  SaveToProjectResult,
} from '@tatva/contracts';
import { LIBRARY_HOLDER_USER_ID } from '@tatva/db';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type DevLogSmsSender } from '../src/modules/auth/sms/dev-log.sender';
import { SMS_SENDER } from '../src/modules/auth/sms/sms-sender';
import { createHarness, type Harness } from './harness';
import { bearer, memberFactory } from './member';

/**
 * G-27: the product journey as one API test on a real migrated database (TEST_STRATEGY 4.1):
 * Discover, Save, Open (the project asset), Send to Canvas, Edit board, Export, then account deletion.
 * Steps not run here, and why (never faked):
 * - Generate variation: needs the worker's J-30 run inline, which the API harness does not run; the
 *   run itself is covered on the fake adapter in apps/worker (ard-run, g24-credits).
 * - Generate video: SKIPPED by the founder (G-18 to G-20, 26 Nov 2026).
 * - The export file itself: the canvas-export render runs in the worker; here the export is queued.
 */
let h: Harness;
let owner: { token: string; userId: string };
const server = () => h.app.getHttpServer();
const as = (t: string) => ({
  get: (p: string) => request(server()).get(`/api/v1${p}`).set(bearer(t)),
  post: (p: string, b: object = {}, key?: string) => {
    const r = request(server()).post(`/api/v1${p}`).set(bearer(t));
    return (key ? r.set('Idempotency-Key', key) : r).send(b);
  },
});
const setFlag = (key: string, enabled: boolean) =>
  h.db
    .sql`INSERT INTO settings (key, value, description) VALUES (${key}, ${JSON.stringify({ enabled })}::jsonb, 'test')
           ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`;
let item: string;
let projectId: string;

beforeAll(async () => {
  h = await createHarness({ valkeyDb: 10 });
  owner = await memberFactory(h, '97527')('Journey Member', 'homeowner');
  for (const f of [
    'features.plan_studio',
    'features.project_spine',
    'features.design_collections',
    'features.canvas_web',
    'features.canvas_export',
  ])
    await setFlag(f, true);
  const [src] = await h.db.sql<{ id: string }[]>`
    INSERT INTO content_sources (channel, name) VALUES ('tatva_editorial', 'Tatva editorial G-27') RETURNING id`;
  const [s] = await h.db.sql<{ id: string }[]>`
    INSERT INTO staff (email, name, role) VALUES ('g27@example.test', 'Curator', 'ops') RETURNING id`;
  const [kitchen] = await h.db.sql<{ id: string }[]>`
    SELECT id FROM taxonomy_nodes WHERE kind = 'rooms' AND slug = 'kitchen' AND parent_id IS NULL`;
  await h.db.sql`UPDATE taxonomy_nodes SET status = 'live' WHERE id = ${kitchen!.id}`;
  const [c] = await h.db.sql<{ id: string }[]>`
    INSERT INTO collections (slug, title, kind, primary_node_id, status, published_at, created_by_staff_id)
    VALUES ('g27-kitchens', 'Kitchens', 'taxonomy', ${kitchen!.id}, 'live', now(), ${s!.id}) RETURNING id`;
  const f = randomUUID();
  await h.db.sql`
    INSERT INTO files (id, owner_user_id, purpose, storage_key, mime, size_bytes, width, height, scan_status,
                       moderation_status, exif_stripped, upload_completed_at, source_kind, rights, variants, sha256)
    VALUES (${f}, ${LIBRARY_HOLDER_USER_ID}, 'library_asset', ${`files/${f}/original.jpg`}, 'image/jpeg', 1000,
            2400, 1600, 'clean', 'approved', true, now(), 'tatva_owned', '{"licence_id":"tatva-assignment"}'::jsonb,
            ${JSON.stringify({ display: `files/${f}/display.jpg`, thumb: `files/${f}/thumb.jpg` })}::jsonb, ${'c'.repeat(64)})`;
  const [l] = await h.db.sql<{ id: string }[]>`
    INSERT INTO content_licences (source_id, licence_type, rights_holder, allowed_display, allowed_commercial,
                                  allowed_edit, attribution_required, attribution_text, starts_at, review_due_at)
    VALUES (${src!.id}, 'tatva-assignment', 'Tatva Environment', true, true, false, true,
            'Photo: Tatva Environment', now() - interval '1 day', now() + interval '180 days') RETURNING id`;
  const [d] = await h.db.sql<{ id: string }[]>`
    INSERT INTO studio_designs (source_kind, file_id, category_id, title, attribution, status, published_at)
    VALUES ('licensed', ${f}, (SELECT id FROM studio_categories WHERE slug = 'modular-kitchens'), 'Walnut island kitchen',
            '{"label":"tatva_editorial"}'::jsonb, 'published', now()) RETURNING id`;
  await h.db.sql`
    INSERT INTO library_assets (status, source_id, licence_id, file_id, title, category_id, checklist, studio_design_id, published_at)
    VALUES ('published', ${src!.id}, ${l!.id}, ${f}, 'Walnut island kitchen',
            (SELECT id FROM studio_categories WHERE slug = 'modular-kitchens'), '{}'::jsonb, ${d!.id}, now())`;
  const [it] = await h.db.sql<{ id: string }[]>`
    INSERT INTO collection_items (collection_id, studio_design_id, position, added_by_staff_id)
    VALUES (${c!.id}, ${d!.id}, 0, ${s!.id}) RETURNING id`;
  item = it!.id;
});
afterAll(async () => {
  await h?.close();
});

describe('the product journey (G-27, API form)', () => {
  it('1 Discover: the live collection lists the design with its licence credit', async () => {
    const res = await as(owner.token).get('/collections/g27-kitchens/items').expect(200);
    const text = JSON.stringify(res.body);
    expect(text).toContain('Walnut island kitchen');
    expect(text).toContain('Photo: Tatva Environment');
  });

  it('2 Save, 3 Open: saved into a project as an asset with collection provenance', async () => {
    projectId = HomeProjectDetail.parse(
      (await as(owner.token).post('/home-projects', { name: 'Journey flat' }).expect(201)).body,
    ).id;
    const saved = SaveToProjectResult.parse(
      (
        await as(owner.token)
          .post(
            `/collections/items/${item}/save-to-project`,
            { project_id: projectId },
            randomUUID(),
          )
          .expect(200)
      ).body,
    );
    const list = ProjectAssetList.parse(
      (await as(owner.token).get(`/home-projects/${projectId}/assets`).expect(200)).body,
    );
    const asset = list.data.find((a) => a.id === saved.asset_id)!;
    expect(asset).toMatchObject({ source_kind: 'collection' });
    expect(asset.provenance).toMatchObject({ origin: 'collection', collection_item_id: item });
  });

  it('5 Send to Canvas, 6 Edit board, 8 Export: placed on a project canvas, moved, and an export queued', async () => {
    const list = ProjectAssetList.parse(
      (await as(owner.token).get(`/home-projects/${projectId}/assets`).expect(200)).body,
    );
    const assetId = list.data[0]!.id;
    const created = await as(owner.token).post(
      '/canvas/documents',
      { title: 'Kitchen board', home_project_id: projectId },
      randomUUID(),
    );
    if (created.status !== 201) throw new Error(JSON.stringify(created.body));
    const doc = created.body as { id: string };
    const placed = CanvasOpResult.parse(
      (
        await as(owner.token)
          .post(`/canvas/documents/${doc.id}/import`, {
            source: 'project_asset',
            asset_id: assetId,
            x: 40,
            y: 40,
          })
          .expect(201)
      ).body,
    );
    const full = CanvasDocumentFull.parse(
      (await as(owner.token).get(`/canvas/documents/${doc.id}`).expect(200)).body,
    );
    const el = full.elements.find((e) => e.type === 'image')!;
    expect(el).toBeTruthy();
    const moved = CanvasOpResult.parse(
      (
        await as(owner.token)
          .post(`/canvas/documents/${doc.id}/ops`, {
            base_version: placed.version,
            ops: [{ op: 'update', id: el.id, fields: { x: 120 } }],
          })
          .expect(200)
      ).body,
    );
    expect(moved.version).toBe(placed.version + 1);
    const exp = CanvasExport.parse(
      (
        await as(owner.token)
          .post(`/canvas/documents/${doc.id}/exports`, { format: 'pdf', scope: { kind: 'board' } })
          .expect(202)
      ).body,
    );
    expect(exp).toMatchObject({ status: 'queued', format: 'pdf' });
  });

  it('ends with account deletion requested (J-10 runs in the worker; its own suite proves nothing is left)', async () => {
    // Deletion is a step-up action: a fresh code to the member's phone first.
    await request(server())
      .post('/api/v1/auth/otp/request')
      .set(bearer(owner.token))
      .send({ purpose: 'step_up', step_up_action: 'deletion_request' })
      .expect(202);
    const code = h.app.get<DevLogSmsSender>(SMS_SENDER).sent.at(-1)!.code;
    const res = await as(owner.token).post(
      '/me/deletion-request',
      { otp_code: code },
      randomUUID(),
    );
    // W0.07 (AC-07): was any of [200, 201, 202]; POST /me/deletion-request is @HttpCode(201).
    if (res.status !== 201) throw new Error(JSON.stringify(res.body));
  });
});
