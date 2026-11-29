import { createHash, randomUUID } from 'node:crypto';
import {
  ErrorEnvelope,
  MATCH_LABEL_TEXT,
  RedesignProducts,
  RedesignShortlist,
  RoomRedesign,
} from '@tatva/contracts';
import { LIBRARY_HOLDER_USER_ID } from '@tatva/db';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from './harness';
import { bearer, memberFactory } from './member';

/**
 * EC-010 product-aware redesign (TATVA-DOCS/36 Prompt 010, spec 12.5). Products come only from
 * approved records with a photo under a written permission in force; a chosen product's photo goes
 * to the model only when the permission allows changes (D-EC-1002); "Exact product" is read from
 * the run's stored reference files. Every card is a stored, visible record; no price or total.
 * Room photos and catalogue photos are written as database rows (no file storage is needed), and
 * J-30 is stood in for by marking runs done. Every name is a TEST FIXTURE.
 */

let h: Harness;
let ho: { token: string; userId: string };
let other: { token: string; userId: string };
let routes: Record<string, Record<string, unknown>>;
let providers: Record<string, Record<string, unknown>>;
let changePermission: string;
const ids: Record<string, string> = {};
const photos: Record<string, string> = {};

const server = () => h.app.getHttpServer();
const code = (body: unknown) => ErrorEnvelope.parse(body).error;
const sha = () => createHash('sha256').update(randomUUID()).digest('hex');
const setting = (key: string, value: unknown) =>
  h.db
    .sql`INSERT INTO settings (key, value, description) VALUES (${key}, ${JSON.stringify(value)}::jsonb, 'test')
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`;
const api = (method: 'get' | 'post', path: string, token: string) => {
  const agent = request(server());
  return agent[method](`/api/v1${path}`).set(bearer(token)).set('Idempotency-Key', randomUUID());
};

async function file(owner: string, purpose: string): Promise<string> {
  const [f] = await h.db.sql<{ id: string }[]>`
    INSERT INTO files (owner_user_id, purpose, storage_key, mime, size_bytes, scan_status,
                       moderation_status, exif_stripped, width, height, sha256, variants)
    VALUES (${owner}, ${purpose}::file_purpose, ${`test-ec010/${randomUUID()}`}, 'image/jpeg', 1000,
            'clean'::scan_status, 'approved'::moderation_status, true, 2000, 1500, ${sha()},
            ${JSON.stringify({ display: 'test-ec010/d', thumb: 'test-ec010/t' })}::jsonb)
    RETURNING id`;
  return f!.id;
}

/** A saved room of two photos (main view first), written as EC-008 leaves it. */
async function room(userId: string): Promise<{ setId: string; fileIds: string[] }> {
  const fileIds = [await file(userId, 'ai_input'), await file(userId, 'ai_input')];
  const [set] = await h.db.sql<{ id: string }[]>`
    INSERT INTO room_photo_sets (user_id) VALUES (${userId}) RETURNING id`;
  for (const [i, f] of fileIds.entries())
    await h.db.sql`
      INSERT INTO room_photo_set_files (set_id, file_id, position, is_main, checks)
      VALUES (${set!.id}, ${f}, ${i}, ${i === 0}, '{}'::jsonb)`;
  return { setId: set!.id, fileIds };
}

async function product(o: {
  key: string;
  maker: string;
  source: string;
  name: string;
  category: string;
  styles?: string[];
  colours?: string[];
  width?: number;
  review?: string;
  photoPermission?: string;
}) {
  const [p] = await h.db.sql<{ id: string }[]>`
    INSERT INTO catalogue_products (maker_id, slug, name, category, styles, colours, review_state,
                                    source_id)
    VALUES (${o.maker}, ${o.key}, ${o.name}, ${o.category}, ${o.styles ?? []}, ${o.colours ?? []},
            ${o.review ?? 'approved'}, ${o.source})
    RETURNING id`;
  await h.db.sql`
    INSERT INTO catalogue_variants (product_id, code, label, width_mm, depth_mm, height_mm,
                                    front_access, size_provenance, size_evidence_ref)
    VALUES (${p!.id}, 'v0', 'TEST FIXTURE size', ${o.width ?? 1000}, 600, 800, 'none',
            'manufacturer_confirmed', 'TEST FIXTURE spec sheet')`;
  ids[o.key] = p!.id;
  if (o.photoPermission) {
    photos[o.key] = await file(LIBRARY_HOLDER_USER_ID, 'library_asset');
    await h.db.sql`
      INSERT INTO catalogue_product_images (product_id, file_id, permission_id, alt_text)
      VALUES (${p!.id}, ${photos[o.key]!}, ${o.photoPermission}, 'TEST FIXTURE photo')`;
  }
}

const shortlist = async (token: string, q: string) =>
  RedesignShortlist.parse(
    (await api('get', `/rooms/redesigns/shortlist?${q}`, token).expect(200)).body,
  );
const start = (token: string, body: Record<string, unknown>) =>
  api('post', '/rooms/redesigns', token).send(body);
const productsOf = async (token: string, runId: string) =>
  RedesignProducts.parse(
    (await api('get', `/rooms/redesigns/${runId}/products`, token).expect(200)).body,
  );
const run = async (runId: string) =>
  (
    await h.db.sql<
      { input_file_ids: string[]; reference_file_ids: string[]; params: { instruction: string } }[]
    >`SELECT input_file_ids, reference_file_ids, params FROM ai_runs WHERE id = ${runId}`
  )[0]!;
/** As J-30 leaves a finished run: one stored variation, status done. */
async function finish(userId: string, runId: string): Promise<string> {
  const out = await file(userId, 'ai_input');
  await h.db.sql`INSERT INTO ai_run_outputs (run_id, variant_index, file_id)
                 VALUES (${runId}, 0, ${out})`;
  await h.db.sql`UPDATE ai_runs SET status = 'done', images_out = 1, finished_at = now()
                  WHERE id = ${runId}`;
  return out;
}

beforeAll(async () => {
  h = await createHarness({ valkeyDb: 12 });
  const member = memberFactory(h, '9882');
  ho = await member('Kavya Rao', 'homeowner');
  other = await member('Rohan Das', 'homeowner');
  const [n] = await h.db.sql<
    { id: string }[]
  >`SELECT id FROM legal_notices WHERE kind = 'ai_processing'`;
  await setting('features.ai', { enabled: true });
  for (const p of [ho, other]) {
    await api('post', '/me/consents', p.token)
      .send({ action: 'given', consents: [{ notice_id: n!.id, purposes: ['ai_processing'] }] })
      .expect(201);
  }
  const [r] = await h.db.sql<{ value: Record<string, Record<string, unknown>> }[]>`
    SELECT value FROM settings WHERE key = 'ai.routes'`;
  routes = r!.value;
  const [pv] = await h.db.sql<{ value: Record<string, Record<string, unknown>> }[]>`
    SELECT value FROM settings WHERE key = 'ai.providers'`;
  providers = pv!.value;

  const [sup] = await h.db.sql<{ id: string }[]>`
    INSERT INTO catalogue_suppliers (slug, name, status, verified_at)
    VALUES ('test-ec010-supplier', 'TEST FIXTURE supplier', 'active', now()) RETURNING id`;
  const [src] = await h.db.sql<{ id: string }[]>`
    INSERT INTO catalogue_sources (kind, name, supplier_id)
    VALUES ('supplier_sheet', 'TEST FIXTURE ec010 sheet', ${sup!.id}) RETURNING id`;
  // One permission allows the photos to be changed (so the AI may use them); one allows display only.
  const [change] = await h.db.sql<{ id: string }[]>`
    INSERT INTO catalogue_source_permissions (source_id, granted_by_name, granted_on, evidence_ref,
      allow_display, allow_download, allow_transform, allow_commercial)
    VALUES (${src!.id}, 'TEST FIXTURE owner', '2026-01-01', 'TEST FIXTURE letter A', true, false,
            true, true) RETURNING id`;
  changePermission = change!.id;
  const [display] = await h.db.sql<{ id: string }[]>`
    INSERT INTO catalogue_source_permissions (source_id, granted_by_name, granted_on, evidence_ref,
      allow_display, allow_download, allow_transform, allow_commercial)
    VALUES (${src!.id}, 'TEST FIXTURE owner', '2026-01-01', 'TEST FIXTURE letter B', true, false,
            false, true) RETURNING id`;
  const [m] = await h.db.sql<{ id: string }[]>`
    INSERT INTO catalogue_makers (slug, name) VALUES ('test-ec010-maker', 'TEST Ec010 Maker')
    RETURNING id`;
  const base = { maker: m!.id, source: src!.id };
  await product({
    ...base,
    key: 'velvet',
    name: 'TEST Velvet sofa',
    category: 'sofa',
    styles: ['test-ec010-modern'],
    colours: ['green'],
    width: 2100,
    photoPermission: changePermission,
  });
  await product({
    ...base,
    key: 'linen',
    name: 'TEST Linen sofa',
    category: 'sofa',
    colours: ['beige'],
    width: 1800,
    photoPermission: display!.id,
  });
  await product({
    ...base,
    key: 'table',
    name: 'TEST Oak coffee table',
    category: 'coffee_table',
    width: 900,
    photoPermission: changePermission,
  });
  // Never offered: no photo; in review; and a fitted unit is a concept only in a makeover.
  await product({ ...base, key: 'rug', name: 'TEST Jute rug', category: 'rug' });
  await product({
    ...base,
    key: 'review',
    name: 'TEST Waiting TV unit',
    category: 'tv_unit',
    review: 'in_review',
    photoPermission: changePermission,
  });
  await h.db.sql`
    INSERT INTO styles (slug, name, status, introduced_in)
    VALUES ('test-ec010-modern', 'TEST Modern', 'active',
            (SELECT max(version) FROM taxonomy_versions))`;
});

afterAll(async () => {
  await h?.close();
});

beforeEach(async () => {
  const rl = await h.valkey.keys('rl:*');
  if (rl.length) await h.valkey.del(...rl);
  await setting('features.ai', { enabled: true });
  await setting('features.plan_catalogue', { enabled: true });
  await setting('features.flags', { overrides: {} });
  await setting('ai.capabilities', {
    room_analysis: true,
    design_brief: false,
    room_redesign: true,
    moodboard: false,
  });
  await setting('ai.routes', routes);
  await setting('ai.providers', providers);
  await h.db
    .sql`UPDATE ai_runs SET status = 'cancelled' WHERE status IN ('queued', 'running', 'partial')`;
});

describe('shortlist (EC-010, EC-R-05b)', () => {
  it('is 404 while product matching is off, and for a saved room of another member', async () => {
    const { setId } = await room(ho.userId);
    await setting('features.flags', { overrides: { product_matching: false } });
    await api('get', `/rooms/redesigns/shortlist?set_id=${setId}&room=living`, ho.token).expect(
      404,
    );
    await setting('features.flags', { overrides: {} });
    await api('get', `/rooms/redesigns/shortlist?set_id=${setId}&room=living`, other.token).expect(
      404,
    );
  });

  it('asks for a room when the reading gave none', async () => {
    const { setId } = await room(ho.userId);
    const s = await shortlist(ho.token, `set_id=${setId}`);
    expect(s).toMatchObject({ room: null, room_needed: true, categories: [] });
  });

  it('offers approved products with a permitted photo, style first, and says what has none', async () => {
    const { setId } = await room(ho.userId);
    const [style] = await h.db.sql<{ id: string }[]>`
      SELECT id FROM styles WHERE slug = 'test-ec010-modern'`;
    const s = await shortlist(
      ho.token,
      `set_id=${setId}&room=living&budget=moderate&style_id=${style!.id}&colour=green`,
    );
    expect(s.room_needed).toBe(false);
    expect(s.categories.map((c) => c.category)).toEqual([
      'sofa',
      'coffee_table',
      'tv_unit',
      'rug',
      'console_table',
      'bookshelf',
    ]);
    const sofas = s.categories.find((c) => c.category === 'sofa')!.products;
    expect(sofas.map((p) => p.card.name)).toEqual(['TEST Velvet sofa', 'TEST Linen sofa']);
    expect(sofas[0]).toMatchObject({ reasons: ['style', 'colour'], usable_in_image: true });
    expect(sofas[1]).toMatchObject({ reasons: [], usable_in_image: false });
    // No photo, or still in review: never offered. The item will be drawn by AI, and says so.
    expect(s.categories.find((c) => c.category === 'rug')).toMatchObject({
      products: [],
      without_product: 'approximation',
    });
    expect(s.categories.find((c) => c.category === 'tv_unit')!.products).toEqual([]);
    expect(JSON.stringify(s)).not.toMatch(/paise|amount|₹|"price":/);
    expect(s.price_display).toBe('not_shown');
  });

  it('cuts categories by how much change, and treats fitted units as concepts', async () => {
    const { setId } = await room(ho.userId);
    const light = await shortlist(ho.token, `set_id=${setId}&room=living&budget=refresh`);
    expect(light.categories.map((c) => c.category)).toEqual(['rug']);
    const kept = await shortlist(
      ho.token,
      `set_id=${setId}&room=living&budget=makeover&keep_furniture=true`,
    );
    expect(kept.categories.map((c) => c.category)).toEqual(['rug']);
    const kitchen = await shortlist(ho.token, `set_id=${setId}&room=kitchen&budget=makeover`);
    expect(kitchen.categories.find((c) => c.category === 'kitchen_base')).toMatchObject({
      without_product: 'concept',
    });
    const some = await shortlist(ho.token, `set_id=${setId}&room=kitchen&budget=moderate`);
    expect(some.categories.map((c) => c.category)).toEqual(['appliance']);
  });

  it('leaves out products wider than the width given', async () => {
    const { setId } = await room(ho.userId);
    const s = await shortlist(ho.token, `set_id=${setId}&room=living&max_width_mm=2000`);
    const sofas = s.categories.find((c) => c.category === 'sofa')!.products;
    expect(sofas.map((p) => p.card.name)).toEqual(['TEST Linen sofa']);
    expect(sofas[0]!.reasons).toEqual(['fits_width']);
  });
});

describe('a redesign with products (EC-010)', () => {
  it('sends only a photo whose permission allows changes, after the room, with category words only', async () => {
    const { setId, fileIds } = await room(ho.userId);
    const res = await start(ho.token, {
      set_id: setId,
      room: 'living',
      budget: 'moderate',
      product_ids: [ids.velvet!, ids.linen!],
    });
    expect(res.status, JSON.stringify(res.body)).toBe(202);
    const r = RoomRedesign.parse(res.body);
    const stored = await run(r.run.id);
    expect(stored.reference_file_ids).toEqual([photos.velvet]);
    expect(stored.input_file_ids).toEqual(fileIds);
    expect(stored.params.instruction).toContain('image 2 is a sofa');
    expect(stored.params.instruction).not.toMatch(/Velvet|Linen|Ec010 Maker|TEST/);
  });

  it('labels every item: exact only for a photo the run used, every card a stored record', async () => {
    const { setId } = await room(ho.userId);
    const r = RoomRedesign.parse(
      (
        await start(ho.token, {
          set_id: setId,
          room: 'living',
          budget: 'moderate',
          product_ids: [ids.velvet!, ids.linen!],
        }).expect(202)
      ).body,
    );
    await finish(ho.userId, r.run.id);
    const p = await productsOf(ho.token, r.run.id);
    const by = (label: string) => p.lines.filter((l) => l.label === label);
    expect(by('exact').map((l) => l.product!.name)).toEqual(['TEST Velvet sofa']);
    expect(by('similar').map((l) => l.product!.name)).toEqual([
      'TEST Linen sofa',
      'TEST Oak coffee table',
    ]);
    expect(by('approximation').map((l) => l.category)).toEqual([
      'tv_unit',
      'rug',
      'console_table',
      'bookshelf',
    ]);
    expect(by('similar')[0]!.note).toBe('Looks similar, not the same item');
    expect(by('approximation')[0]!.note).toBe('Drawn by Tatva AI. Not a real product.');
    expect(MATCH_LABEL_TEXT.exact).toBe('Exact product');
    // Spec 12.5 rule 1: every product card is a stored, approved, active record.
    for (const l of p.lines.filter((x) => x.product)) {
      const [rec] = await h.db.sql<{ name: string; review_state: string; status: string }[]>`
        SELECT name, review_state, status FROM catalogue_products WHERE id = ${l.product!.id}`;
      expect(rec).toEqual({ name: l.product!.name, review_state: 'approved', status: 'active' });
    }
    // Spec 12.5 rule 4: no price is shown, so there is no total; the unpriced lines are counted.
    expect(p).toMatchObject({ priced_lines: 0, total: null, unpriced_lines: 3 });
  });

  it('never says exact when the photo was not an input to the run (spec 12.5 rule 2)', async () => {
    const { setId } = await room(ho.userId);
    const r = RoomRedesign.parse(
      (
        await start(ho.token, {
          set_id: setId,
          room: 'living',
          product_ids: [ids.velvet!],
        }).expect(202)
      ).body,
    );
    await h.db.sql`UPDATE ai_runs SET reference_file_ids = '{}' WHERE id = ${r.run.id}`;
    const p = await productsOf(ho.token, r.run.id);
    expect(p.lines.some((l) => l.label === 'exact')).toBe(false);
    expect(p.lines.find((l) => l.product?.id === ids.velvet)!.label).toBe('similar');
  });

  it('refuses a product that is not listed, before anything is written', async () => {
    const { setId } = await room(ho.userId);
    for (const bad of [ids.rug!, ids.review!, randomUUID()]) {
      const res = await start(ho.token, { set_id: setId, room: 'living', product_ids: [bad] });
      expect(res.status).toBe(400);
      expect(code(res.body)).toMatchObject({ code: 'VALIDATION_FAILED' });
    }
    const [n] = await h.db.sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM room_redesigns r JOIN room_photo_sets s ON s.id = r.set_id
       WHERE s.id = ${setId}`;
    expect(n!.n).toBe(0);
    const tooMany = await start(ho.token, {
      set_id: setId,
      product_ids: [ids.velvet!, ids.linen!, ids.table!, ids.rug!],
    });
    expect(tooMany.status).toBe(400);
  });

  it('is 404 for products while matching is off; a redesign without products still starts', async () => {
    const { setId } = await room(ho.userId);
    await setting('features.flags', { overrides: { product_matching: false } });
    await start(ho.token, { set_id: setId, product_ids: [ids.velvet!] }).expect(404);
    const r = RoomRedesign.parse((await start(ho.token, { set_id: setId }).expect(202)).body);
    expect((await run(r.run.id)).reference_file_ids).toEqual([]);
    await api('get', `/rooms/redesigns/${r.run.id}/products`, ho.token).expect(404);
  });

  it('carries the products into a revision, or none when asked', async () => {
    const { setId } = await room(ho.userId);
    const r = RoomRedesign.parse(
      (
        await start(ho.token, {
          set_id: setId,
          room: 'living',
          product_ids: [ids.velvet!, ids.table!],
        }).expect(202)
      ).body,
    );
    const out = await finish(ho.userId, r.run.id);
    const child = RoomRedesign.parse(
      (
        await api('post', `/rooms/redesigns/${r.run.id}/revise`, ho.token)
          .send({ from_file_id: out, description: 'Warmer light', area: 'centre' })
          .expect(202)
      ).body,
    );
    const c = await run(child.run.id);
    expect(c.reference_file_ids).toEqual([photos.velvet, photos.table]);
    expect(c.input_file_ids).toEqual([out]);
    const out2 = await finish(ho.userId, child.run.id);
    const none = RoomRedesign.parse(
      (
        await api('post', `/rooms/redesigns/${child.run.id}/revise`, ho.token)
          .send({ from_file_id: out2, description: 'No products', product_ids: [] })
          .expect(202)
      ).body,
    );
    expect((await run(none.run.id)).reference_file_ids).toEqual([]);
  });

  it('another member cannot read the products of a redesign', async () => {
    const { setId } = await room(ho.userId);
    const r = RoomRedesign.parse(
      (await start(ho.token, { set_id: setId, room: 'living' }).expect(202)).body,
    );
    const res = await api('get', `/rooms/redesigns/${r.run.id}/products`, other.token).expect(404);
    expect(code(res.body).code).toBe('AI_RUN_NOT_FOUND');
  });

  it('hides a product whose permission ended, and counts it as no longer listed', async () => {
    const { setId } = await room(ho.userId);
    const r = RoomRedesign.parse(
      (
        await start(ho.token, {
          set_id: setId,
          room: 'living',
          product_ids: [ids.velvet!],
        }).expect(202)
      ).body,
    );
    await h.db.sql`UPDATE catalogue_source_permissions SET revoked_at = now(),
                     revoked_reason = 'TEST FIXTURE revoked' WHERE id = ${changePermission}`;
    const p = await productsOf(ho.token, r.run.id);
    expect(p.no_longer_listed).toBe(1);
    expect(p.lines.some((l) => l.product?.id === ids.velvet)).toBe(false);
  });
});
