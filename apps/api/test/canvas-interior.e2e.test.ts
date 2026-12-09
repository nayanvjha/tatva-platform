import { randomUUID } from 'node:crypto';
import {
  CanvasDocument,
  CanvasImportList,
  CanvasOpResult,
  ErrorEnvelope,
  HomeProjectDetail,
  SpineProjectList,
} from '@tatva/contracts';
import { LIBRARY_HOLDER_USER_ID } from '@tatva/db';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from './harness';
import { bearer, memberFactory } from './member';

/**
 * G-14: the canvas interior sources on the real AppModule: the switch, finishes and board swatches
 * as swatch elements, a palette from a picture's colours, a plan snapshot (owner only), the import
 * panel lists, the locked credit, and the canvas file route (viewers see pictures on the document;
 * a picture not on it is refused).
 */
let h: Harness;
let owner: { token: string; userId: string };
let viewer: { token: string; userId: string };
let stranger: { token: string; userId: string };
let projectId: string;
let doc: string;
const PREFIX = '97541';
const server = () => h.app.getHttpServer();
const codeOf = (body: unknown) => ErrorEnvelope.parse(body).error.code;
const setFlag = (key: string, enabled: boolean) =>
  h.db.sql`UPDATE settings SET value = ${JSON.stringify({ enabled })}::jsonb WHERE key = ${key}`;
const as = (t: string) => ({
  get: (p: string) => request(server()).get(`/api/v1${p}`).set(bearer(t)),
  post: (p: string, b: object = {}, key?: string) => {
    const r = request(server()).post(`/api/v1${p}`).set(bearer(t));
    return (key ? r.set('Idempotency-Key', key) : r).send(b);
  },
});
const version = async () =>
  (
    await h.db.sql<{ version: number }[]>`SELECT version FROM canvas_documents WHERE id = ${doc}`
  )[0]!.version;

let strangerProjectId: string;

async function file(ownerId: string, purpose = 'canvas_asset'): Promise<string> {
  const f = randomUUID();
  await h.db.sql`
    INSERT INTO files (id, owner_user_id, purpose, visibility, storage_key, mime, size_bytes, width, height, sha256, scan_status, moderation_status, exif_stripped, upload_completed_at, variants)
    VALUES (${f}, ${ownerId}, ${purpose}::file_purpose, 'private', ${`files/${f}/x.jpg`}, 'image/jpeg', 10, 1200, 900, ${'b'.repeat(64)}, 'clean', 'pending', true, now(),
            ${JSON.stringify({ display: `files/${f}/display.jpg`, thumb: `files/${f}/thumb.jpg` })}::jsonb)`;
  return f;
}

beforeAll(async () => {
  h = await createHarness({ valkeyDb: 13 });
  const make = memberFactory(h, PREFIX);
  owner = await make('Asha Rao', 'homeowner');
  viewer = await make('Kabir Das', 'homeowner');
  await h.valkey.flushdb();
  stranger = await make('Neha Jain', 'homeowner');
  await setFlag('features.plan_studio', true);
  await setFlag('features.project_spine', true);
  await setFlag('features.canvas_web', true);
  await setFlag('features.canvas_interior_tools', true);
  projectId = HomeProjectDetail.parse(
    (await as(owner.token).post('/home-projects', { name: 'Our flat' }).expect(201)).body,
  ).id;
  // W0.03: every canvas belongs to a project, so the stranger's own canvases sit in their own one.
  strangerProjectId = HomeProjectDetail.parse(
    (await as(stranger.token).post('/home-projects', { name: 'My flat' }).expect(201)).body,
  ).id;
  await as(owner.token)
    .post(`/home-projects/${projectId}/members`, { phone: `${PREFIX}00001`, role: 'viewer' })
    .expect(201);
  const mine = SpineProjectList.parse(
    (await as(viewer.token).get('/me/projects').expect(200)).body,
  );
  await as(viewer.token)
    .post(`/me/project-invites/${mine.data.find((p) => p.id === projectId)!.invite_id}/accept`)
    .expect(200);
  doc = CanvasDocument.parse(
    (
      await as(owner.token)
        .post(
          '/canvas/documents',
          { title: 'Living room', home_project_id: projectId },
          randomUUID(),
        )
        .expect(201)
    ).body,
  ).id;
});
afterAll(async () => {
  await h?.close();
});

describe('switch', () => {
  it('the new sources answer 404 FEATURE_OFF while the interior tools are off; uploads still work', async () => {
    await setFlag('features.canvas_interior_tools', false);
    const r = await as(owner.token)
      .post(`/canvas/documents/${doc}/import`, {
        source: 'catalogue_finish',
        finish_id: randomUUID(),
        x: 0,
        y: 0,
      })
      .expect(404);
    expect(codeOf(r.body)).toBe('FEATURE_OFF');
    expect(
      codeOf(
        (
          await as(owner.token)
            .get(`/canvas/documents/${doc}/import-candidates?tab=boards`)
            .expect(404)
        ).body,
      ),
    ).toBe('FEATURE_OFF');
    await as(owner.token).get(`/canvas/documents/${doc}/import-candidates?tab=uploads`).expect(200);
    await setFlag('features.canvas_interior_tools', true);
  });
});

describe('sources', () => {
  it('a catalogue finish becomes a named swatch with its family', async () => {
    const [f] = await h.db.sql<{ id: string }[]>`
      INSERT INTO catalogue_finishes (slug, label, family, tone, swatch_hex) VALUES ('g14-oak', 'Natural oak', 'wood', 'light', '#C8A27A') RETURNING id`;
    const r = CanvasOpResult.parse(
      (
        await as(owner.token)
          .post(`/canvas/documents/${doc}/import`, {
            source: 'catalogue_finish',
            finish_id: f!.id,
            x: 10,
            y: 10,
          })
          .expect(201)
      ).body,
    );
    expect(r.elements[0]).toMatchObject({
      type: 'swatch',
      props: { name: 'Natural oak', hex: '#c8a27a', family: 'wood' },
    });
    const list = CanvasImportList.parse(
      (
        await as(owner.token)
          .get(`/canvas/documents/${doc}/import-candidates?tab=catalogue`)
          .expect(200)
      ).body,
    );
    expect(list.data.find((c) => c.id === f!.id)).toMatchObject({
      source: 'catalogue_finish',
      hex: '#C8A27A',
    });
  });

  it('a board swatch needs the board owner', async () => {
    const [b] = await h.db.sql<
      { id: string }[]
    >`INSERT INTO boards (owner_user_id, name) VALUES (${owner.userId}, 'Ideas') RETURNING id`;
    const [i] = await h.db.sql<{ id: string }[]>`
      INSERT INTO board_items (board_id, kind, swatch, added_by_user_id) VALUES (${b!.id}, 'colour_swatch', '{"hex":"#A3B18A","name":"Sage"}'::jsonb, ${owner.userId}) RETURNING id`;
    const r = CanvasOpResult.parse(
      (
        await as(owner.token)
          .post(`/canvas/documents/${doc}/import`, {
            source: 'board_item',
            item_id: i!.id,
            x: 0,
            y: 0,
          })
          .expect(201)
      ).body,
    );
    expect(r.elements[0]).toMatchObject({
      type: 'swatch',
      props: { hex: '#a3b18a', name: 'Sage' },
    });
    const own = await as(stranger.token)
      .post(
        '/canvas/documents',
        { title: 'Mine', home_project_id: strangerProjectId },
        randomUUID(),
      )
      .expect(201);
    await as(stranger.token)
      .post(`/canvas/documents/${own.body.id as string}/import`, {
        source: 'board_item',
        item_id: i!.id,
        x: 0,
        y: 0,
      })
      .expect(404);
  });

  it('MVP-T14: every board item kind places with its picture and credit, or a clear refusal', async () => {
    const [b] = await h.db.sql<{ id: string }[]>`
      INSERT INTO boards (owner_user_id, name) VALUES (${owner.userId}, 'Every kind') RETURNING id`;
    const item = async (kind: string, cols: Record<string, unknown> = {}) => {
      const [i] = await h.db.sql<{ id: string }[]>`
        INSERT INTO board_items (board_id, kind, added_by_user_id, note_text, label_text, file_id, studio_design_id)
        VALUES (${b!.id}, ${kind}::board_item_kind, ${owner.userId}, ${(cols.note as string) ?? null},
                ${(cols.label as string) ?? null}, ${(cols.file as string) ?? null}, ${(cols.design as string) ?? null})
        RETURNING id`;
      return i!.id;
    };
    const place = (id: string) =>
      as(owner.token).post(`/canvas/documents/${doc}/import`, {
        source: 'board_item',
        item_id: id,
        x: 0,
        y: 0,
      });
    // An own photo: an image that keeps where it came from.
    const photoFile = await file(owner.userId, 'board_photo');
    const photo = await item('own_photo', { file: photoFile });
    expect(CanvasOpResult.parse((await place(photo).expect(201)).body).elements[0]).toMatchObject({
      type: 'image',
      props: { file_id: photoFile, source: { kind: 'board_item', id: photo } },
    });
    // A note and a label become notes on the canvas.
    for (const [kind, cols, text] of [
      ['note', { note: 'Warm light in the evening' }, 'Warm light in the evening'],
      ['label', { label: 'Kitchen' }, 'Kitchen'],
    ] as const) {
      const id = await item(kind, cols);
      expect(CanvasOpResult.parse((await place(id).expect(201)).body).elements[0]).toMatchObject({
        type: 'sticky',
        props: { text },
      });
    }
    // A library design: its picture with its licence credit, locked.
    const [src] = await h.db.sql<{ id: string }[]>`
      INSERT INTO content_sources (channel, name) VALUES ('tatva_editorial', 'Tatva editorial T14') RETURNING id`;
    const [lic] = await h.db.sql<{ id: string }[]>`
      INSERT INTO content_licences (source_id, licence_type, rights_holder, allowed_display, allowed_commercial,
                                    allowed_edit, attribution_required, attribution_text, starts_at, review_due_at)
      VALUES (${src!.id}, 'tatva-assignment', 'Tatva Environment', true, true, false, true,
              'Photo: Tatva Environment', now() - interval '1 day', now() + interval '180 days')
      RETURNING id`;
    const lf = randomUUID();
    await h.db.sql`
      INSERT INTO files (id, owner_user_id, purpose, storage_key, mime, size_bytes, width, height, scan_status,
                         moderation_status, exif_stripped, upload_completed_at, source_kind, rights, variants)
      VALUES (${lf}, ${LIBRARY_HOLDER_USER_ID}, 'library_asset', ${`files/${lf}/original.jpg`}, 'image/jpeg', 1000,
              2400, 1600, 'clean', 'approved', true, now(), 'tatva_owned', '{"licence_id":"tatva-assignment"}'::jsonb,
              ${JSON.stringify({ display: `files/${lf}/display.jpg` })}::jsonb)`;
    const [d] = await h.db.sql<{ id: string }[]>`
      INSERT INTO studio_designs (source_kind, file_id, category_id, title, attribution, status, published_at)
      VALUES ('licensed', ${lf}, (SELECT id FROM studio_categories WHERE slug = 'modular-kitchens'), 'Sage kitchen',
              '{"label":"tatva_editorial"}'::jsonb, 'published', now())
      RETURNING id`;
    await h.db.sql`
      INSERT INTO library_assets (status, source_id, licence_id, file_id, title, category_id, checklist,
                                  studio_design_id, published_at)
      VALUES ('published', ${src!.id}, ${lic!.id}, ${lf}, 'Sage kitchen',
              (SELECT id FROM studio_categories WHERE slug = 'modular-kitchens'), '{}'::jsonb, ${d!.id}, now())`;
    const design = await item('library_design', { design: d!.id });
    expect(CanvasOpResult.parse((await place(design).expect(201)).body).elements[0]).toMatchObject({
      type: 'image',
      props: { file_id: lf, credit: 'Photo: Tatva Environment', credit_locked: true },
    });
    // The import list shows its picture and credit too.
    const list = CanvasImportList.parse(
      (
        await as(owner.token)
          .get(`/canvas/documents/${doc}/import-candidates?tab=boards`)
          .expect(200)
      ).body,
    );
    expect(list.data.find((c) => c.id === design)).toMatchObject({
      file_id: lf,
      credit: 'Photo: Tatva Environment',
    });
    // Once the design expires from the library, it is refused with the kind, never placed.
    await h.db
      .sql`UPDATE library_assets SET expires_at = now() - interval '1 minute' WHERE studio_design_id = ${d!.id}`;
    const gone = await place(design).expect(422);
    expect(codeOf(gone.body)).toBe('BOARD_ITEM_KIND_UNAVAILABLE');
    expect((gone.body as { error: { details?: unknown } }).error.details).toMatchObject({
      kind: 'library_design',
      reason: 'unavailable',
    });
    // An item with nothing to place says so.
    const empty = await place(await item('idea')).expect(422);
    expect((empty.body as { error: { details?: unknown } }).error.details).toMatchObject({
      kind: 'idea',
      reason: 'not_supported',
    });
  });

  it('a palette from a picture places 3 to 7 named swatches; too few colours is refused', async () => {
    const f = await file(owner.userId);
    await h.db.sql`
      INSERT INTO file_features (file_id, dominant_colours)
      VALUES (${f}, '[{"hex":"#a3b18a","weight":0.4},{"hex":"#a5b38c","weight":0.3},{"hex":"#f2efe8","weight":0.2},{"hex":"#3a3530","weight":0.1}]'::jsonb)`;
    const r = CanvasOpResult.parse(
      (
        await as(owner.token)
          .post(`/canvas/documents/${doc}/import`, { source: 'palette', file_id: f, x: 0, y: 400 })
          .expect(201)
      ).body,
    );
    expect(r.elements.map((e) => e.props.hex)).toEqual(['#a3b18a', '#f2efe8', '#3a3530']);
    expect(
      r.elements.every((e) => typeof e.props.name === 'string' && e.props.name.length > 0),
    ).toBe(true);
    const g = await file(owner.userId);
    await h.db
      .sql`INSERT INTO file_features (file_id, dominant_colours) VALUES (${g}, '[{"hex":"#000000","weight":1}]'::jsonb)`;
    expect(
      codeOf(
        (
          await as(owner.token)
            .post(`/canvas/documents/${doc}/import`, { source: 'palette', file_id: g, x: 0, y: 0 })
            .expect(400)
        ).body,
      ),
    ).toBe('VALIDATION_FAILED');
  });

  it("a plan snapshot needs the plan owner and the caller's own canvas picture", async () => {
    const [p] = await h.db.sql<
      { id: string }[]
    >`INSERT INTO home_plans (owner_user_id, title) VALUES (${owner.userId}, 'Ground floor') RETURNING id`;
    const f = await file(owner.userId);
    const r = CanvasOpResult.parse(
      (
        await as(owner.token)
          .post(`/canvas/documents/${doc}/import`, {
            source: 'plan_snapshot',
            plan_id: p!.id,
            file_id: f,
            x: 0,
            y: 0,
          })
          .expect(201)
      ).body,
    );
    expect(r.elements[0]).toMatchObject({
      type: 'plan_snapshot',
      w: 600,
      h: 450,
      props: { plan_id: p!.id, title: 'Ground floor', file_id: f },
    });
    const sf = await file(stranger.userId);
    const own = await as(stranger.token)
      .post(
        '/canvas/documents',
        { title: 'Mine', home_project_id: strangerProjectId },
        randomUUID(),
      )
      .expect(201);
    await as(stranger.token)
      .post(`/canvas/documents/${own.body.id as string}/import`, {
        source: 'plan_snapshot',
        plan_id: p!.id,
        file_id: sf,
        x: 0,
        y: 0,
      })
      .expect(404);
  });
});

describe('credit and files', () => {
  it('a locked credit cannot be changed or removed', async () => {
    const f = await file(owner.userId);
    const el = randomUUID();
    await h.db.sql`
      INSERT INTO canvas_elements (id, document_id, type, z, x, y, w, h, rotation, props, file_id, locked, field_versions, created_by)
      VALUES (${el}, ${doc}, 'image', 99, 0, 0, 100, 100, 0, ${JSON.stringify({ file_id: f, credit: 'Photo: A Studio', credit_locked: true })}::jsonb, ${f}, false, '{}'::jsonb, ${owner.userId})`;
    const v = await version();
    const r = await as(owner.token)
      .post(`/canvas/documents/${doc}/ops`, {
        base_version: v,
        ops: [
          {
            op: 'update',
            id: el,
            fields: { props: { file_id: f, credit: 'Mine now', credit_locked: true } },
          },
        ],
      })
      .expect(400);
    expect(ErrorEnvelope.parse(r.body).error.details).toMatchObject({
      issues: [{ rule: 'credit_locked' }],
    });
    await as(owner.token)
      .post(`/canvas/documents/${doc}/ops`, {
        base_version: v,
        ops: [{ op: 'update', id: el, fields: { x: 20 } }],
      })
      .expect(200);
  });

  it('a viewer gets a picture on the document; a picture not on it and a stranger are refused', async () => {
    const f = await file(owner.userId);
    await as(owner.token)
      .post(`/canvas/documents/${doc}/import`, { source: 'file', file_id: f, x: 0, y: 0 })
      .expect(201);
    await as(viewer.token).get(`/canvas/documents/${doc}/files/${f}?variant=thumb`).expect(302);
    await as(stranger.token).get(`/canvas/documents/${doc}/files/${f}`).expect(404);
    const other = await file(owner.userId);
    await as(viewer.token).get(`/canvas/documents/${doc}/files/${other}`).expect(404);
  });
});
