import { createHash, randomUUID } from 'node:crypto';
import {
  ConceptSimilarProducts,
  RoomPhotoSet,
  VASTU_INTERPRETATIONS_NOTE,
  WorkspaceProject,
  WorkspaceRoomOptions,
  WorkspaceRun,
} from '@tatva/contracts';
import { LIBRARY_HOLDER_USER_ID } from '@tatva/db';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from './harness';
import { bearer, memberFactory } from './member';

/**
 * RR-7 and RR-8 (Room Redesign v2): the room options route (budget band, the wall's direction and
 * the Vastu guidance for it) and the "Similar products" route of a concept. The project payload
 * stays as installed phones parse it. J-30 is stood in for by writing the spec, outputs and
 * versions as the worker does (as `workspace-generate.e2e.test.ts`). Every name is a TEST FIXTURE.
 */

let h: Harness;
let ho: { token: string; userId: string };
let other: { token: string; userId: string };
let routes: Record<string, Record<string, unknown>>;
let providers: Record<string, Record<string, unknown>>;
let aiNotice: string;

const server = () => h.app.getHttpServer();
const setting = (key: string, value: unknown) =>
  h.db
    .sql`INSERT INTO settings (key, value, description) VALUES (${key}, ${JSON.stringify(value)}::jsonb, 'test')
           ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`;
const api = (method: 'get' | 'post' | 'patch', path: string, token: string) => {
  const agent = request(server());
  return agent[method](`/api/v1${path}`).set(bearer(token)).set('Idempotency-Key', randomUUID());
};
const sha = (s: string) => createHash('sha256').update(s).digest('hex');

async function photo(
  owner: string,
  purpose: 'ai_input' | 'ai_output' | 'library_asset' = 'ai_input',
): Promise<string> {
  const id = randomUUID();
  const key = `files/${id}/display.jpg`;
  await h.db.sql`
    INSERT INTO files (id, owner_user_id, purpose, visibility, storage_key, mime, size_bytes, width, height, sha256,
                       variants, scan_status, moderation_status, exif_stripped, upload_completed_at, source_kind)
    VALUES (${id}, ${owner}, ${purpose}::file_purpose, 'private', ${key}, 'image/jpeg', 2048, 2000, 1500,
            ${sha(id)}, ${JSON.stringify({ original: key, display: key, thumb: key })}::jsonb, 'clean',
            'approved', true, now(), ${purpose === 'ai_output' ? 'ai_output' : 'user_upload'})`;
  return id;
}

async function newProject(m: { token: string; userId: string }): Promise<WorkspaceProject> {
  const files = [await photo(m.userId), await photo(m.userId)];
  const set = RoomPhotoSet.parse(
    (await api('post', '/rooms/photo-sets', m.token).send({ file_ids: files }).expect(201)).body,
  );
  const res = await api('post', '/workspace/projects', m.token)
    .send({ source_photo_set_id: set.id })
    .expect(201);
  return WorkspaceProject.parse(res.body);
}

const generate = (token: string, projectId: string, body: Record<string, unknown>) =>
  api('post', `/workspace/projects/${projectId}/generations`, token).send(body);
const options = async (token: string, projectId: string) =>
  WorkspaceRoomOptions.parse(
    (await api('get', `/workspace/projects/${projectId}/room-options`, token).expect(200)).body,
  );
const setOptions = async (token: string, projectId: string, body: Record<string, unknown>) =>
  WorkspaceRoomOptions.parse(
    (
      await api('patch', `/workspace/projects/${projectId}/room-options`, token)
        .send(body)
        .expect(200)
    ).body,
  );
const project = async (token: string, projectId: string) =>
  WorkspaceProject.parse(
    (await api('get', `/workspace/projects/${projectId}`, token).expect(200)).body,
  );
const controlsOf = async (runId: string) => {
  const [r] = await h.db.sql<{ params: unknown }[]>`SELECT params FROM ai_runs WHERE id = ${runId}`;
  const params = (typeof r!.params === 'string' ? JSON.parse(r!.params) : r!.params) as {
    controls: { prompt_text: string };
  };
  return params.controls;
};

/** What J-30 leaves: the spec with one direction per label, outputs and versions. */
async function workerResult(
  owner: string,
  projectId: string,
  runId: string,
  directions: { label: string; style_slug: string | null; materials: string[] }[],
): Promise<string[]> {
  const [run] = await h.db.sql<{ params: Record<string, unknown> | string }[]>`
    SELECT params FROM ai_runs WHERE id = ${runId}`;
  const params = (
    typeof run!.params === 'string' ? JSON.parse(run!.params) : run!.params
  ) as Record<string, unknown>;
  const spec = {
    spec_version: 1,
    ...(params.controls as Record<string, unknown>),
    directions: directions.map((d, i) => ({
      index: i + 1,
      label: d.label,
      style_slug: d.style_slug,
      palette: ['#efe8dc', '#c8a27a', '#111111'],
      materials: d.materials,
      furniture_language: ['low seating'],
      lighting: ['warm lamps'],
      why: [`Reason for ${d.label}.`],
    })),
    nonce: params.nonce,
    source: 'brief',
  };
  const [s] = await h.db.sql<{ id: string }[]>`
    INSERT INTO workspace_specs (project_id, user_id, spec, compiler_version, prompt_version, instruction_hash)
    VALUES (${projectId}, ${owner}, ${JSON.stringify(spec)}::jsonb, '2', 'c2', ${'a'.repeat(64)}) RETURNING id`;
  const ids: string[] = [];
  for (const [i, d] of directions.entries()) {
    const fileId = await photo(owner, 'ai_output');
    const [o] = await h.db.sql<{ id: string }[]>`
      INSERT INTO ai_run_outputs (run_id, variant_index, file_id, concept_label)
      VALUES (${runId}, ${i}, ${fileId}, ${d.label}) RETURNING id`;
    ids.push(o!.id);
  }
  await h.db.sql`
    UPDATE ai_runs SET status = 'done', spec_id = ${s!.id}, images_out = ${directions.length},
           finished_at = now(), reserved_paise = 0
     WHERE id = ${runId}`;
  return ids;
}

// ---- catalogue fixtures ------------------------------------------------------------------------

const productIds: Record<string, string> = {};

async function product(o: {
  key: string;
  maker: string;
  source: string;
  name: string;
  category: string;
  styles?: string[];
  materials?: string[];
  permission: string;
  provenance?: 'manufacturer_confirmed' | 'demo_template';
}) {
  const [p] = await h.db.sql<{ id: string }[]>`
    INSERT INTO catalogue_products (maker_id, slug, name, category, styles, materials, colours,
                                    review_state, source_id)
    VALUES (${o.maker}, ${o.key}, ${o.name}, ${o.category}, ${o.styles ?? []},
            ${o.materials ?? []}, ${[]}, 'approved', ${o.source})
    RETURNING id`;
  const provenance = o.provenance ?? 'manufacturer_confirmed';
  await h.db.sql`
    INSERT INTO catalogue_variants (product_id, code, label, width_mm, depth_mm, height_mm,
                                    front_access, size_provenance, size_evidence_ref)
    VALUES (${p!.id}, 'v0', 'TEST FIXTURE size', 1600, 2000, 400, 'none', ${provenance},
            ${provenance === 'demo_template' ? null : 'TEST FIXTURE spec sheet'})`;
  const file = await photo(LIBRARY_HOLDER_USER_ID, 'library_asset');
  await h.db.sql`
    INSERT INTO catalogue_product_images (product_id, file_id, permission_id, alt_text)
    VALUES (${p!.id}, ${file}, ${o.permission}, 'TEST FIXTURE photo')`;
  productIds[o.key] = p!.id;
}

beforeAll(async () => {
  h = await createHarness({ valkeyDb: 13 });
  const member = memberFactory(h, '98771');
  ho = await member('Lakshmi Menon', 'homeowner');
  other = await member('Vikram Shah', 'homeowner');
  const [n] = await h.db.sql<
    { id: string }[]
  >`SELECT id FROM legal_notices WHERE kind = 'ai_processing'`;
  aiNotice = n!.id;
  await setting('features.ai', { enabled: true });
  for (const m of [ho, other])
    await api('post', '/me/consents', m.token)
      .send({ action: 'given', consents: [{ notice_id: aiNotice, purposes: ['ai_processing'] }] })
      .expect(201);
  const [r] = await h.db.sql<{ value: Record<string, Record<string, unknown>> }[]>`
    SELECT value FROM settings WHERE key = 'ai.routes'`;
  routes = {
    ...r!.value,
    room_redesign: { primary: 'fake', model_id: 'fake-image-1', region: 'local' },
    design_spec: { primary: 'fake', model_id: 'fake-text-1', region: 'local' },
  };
  const [p] = await h.db.sql<{ value: Record<string, Record<string, unknown>> }[]>`
    SELECT value FROM settings WHERE key = 'ai.providers'`;
  providers = { ...p!.value, fake: { enabled: true } };

  // A real (test) supplier sheet with a permission in force; Tatva's own source; the demo maker.
  const [sup] = await h.db.sql<{ id: string }[]>`
    INSERT INTO catalogue_suppliers (slug, name, status, verified_at)
    VALUES ('test-rr7-supplier', 'TEST FIXTURE rr7 supplier', 'active', now()) RETURNING id`;
  const [src] = await h.db.sql<{ id: string }[]>`
    INSERT INTO catalogue_sources (kind, name, supplier_id)
    VALUES ('supplier_sheet', 'TEST FIXTURE rr7 sheet', ${sup!.id}) RETURNING id`;
  const [perm] = await h.db.sql<{ id: string }[]>`
    INSERT INTO catalogue_source_permissions (source_id, granted_by_name, granted_on, evidence_ref,
      allow_display, allow_download, allow_transform, allow_commercial)
    VALUES (${src!.id}, 'TEST FIXTURE owner', '2026-01-01', 'TEST FIXTURE rr7 letter', true, false,
            false, true) RETURNING id`;
  const [own] = await h.db.sql<{ id: string }[]>`
    INSERT INTO catalogue_sources (kind, name) VALUES ('tatva_own', 'TEST FIXTURE rr7 own source')
    RETURNING id`;
  const [ownPerm] = await h.db.sql<{ id: string }[]>`
    INSERT INTO catalogue_source_permissions (source_id, granted_by_name, granted_on, evidence_ref,
      allow_display, allow_download, allow_transform, allow_commercial)
    VALUES (${own!.id}, 'TEST FIXTURE owner', '2026-01-01', 'TEST FIXTURE rr7 own letter', true,
            false, false, false) RETURNING id`;
  const [maker] = await h.db.sql<{ id: string }[]>`
    INSERT INTO catalogue_makers (slug, name) VALUES ('test-rr7-maker', 'TEST Rr7 Maker')
    RETURNING id`;
  const [demo] = await h.db.sql<{ id: string }[]>`
    SELECT id FROM catalogue_makers WHERE slug = 'tatva-demo'`;
  const real = { maker: maker!.id, source: src!.id, permission: perm!.id };
  await product({
    ...real,
    key: 'test-rr7-style-bed',
    name: 'TEST Japandi bed',
    category: 'bed',
    styles: ['japandi'],
  });
  await product({
    ...real,
    key: 'test-rr7-teak-table',
    name: 'TEST Teak side table',
    category: 'side_table',
    materials: ['solid_wood'],
  });
  // Never "similar": nothing in common; Tatva's own source; the demo maker.
  await product({ ...real, key: 'test-rr7-plain-bed', name: 'TEST Plain bed', category: 'bed' });
  await product({
    maker: maker!.id,
    source: own!.id,
    permission: ownPerm!.id,
    key: 'test-rr7-own-bed',
    name: 'TEST Own source bed',
    category: 'bed',
    styles: ['japandi'],
  });
  if (demo)
    await product({
      maker: demo.id,
      source: src!.id,
      permission: perm!.id,
      key: 'test-rr7-demo-bed',
      name: 'TEST Demo bed',
      category: 'bed',
      styles: ['japandi'],
      provenance: 'demo_template',
    });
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
    design_spec: true,
  });
  await setting('ai.routes', routes);
  await setting('ai.providers', providers);
  await setting('ai.kill_switch', false);
  await setting('ai.paused_capabilities', []);
  await setting('ai.workspace', {
    max_concepts: 4,
    max_references: 3,
    prompt_max_chars: 1000,
    edit_feather_px: 8,
  });
  await h.db.sql`DELETE FROM settings WHERE key IN ('ai.limits', 'ai.envelope_paise_month')`;
  await h.db
    .sql`UPDATE ai_runs SET status = 'cancelled' WHERE status IN ('queued', 'running', 'partial')`;
});

describe('RR-8 room options', () => {
  it('starts empty; the band and the facing survive a settings save and a generate, and the payload is unchanged', async () => {
    const p = await newProject(ho);
    expect(await options(ho.token, p.id)).toEqual({
      budget_band: null,
      wall_facing: null,
      vastu: null,
    });
    await setOptions(ho.token, p.id, { budget_band: 'mid', wall_facing: 'sw' });
    await api('patch', `/workspace/projects/${p.id}`, ho.token)
      .send({ settings: { room_type: 'bedroom_master', vastu: 'on', prompt: 'Calm' } })
      .expect(200);
    const after = await options(ho.token, p.id);
    expect(after.budget_band).toBe('mid');
    expect(after.wall_facing).toBe('sw');
    // The payload still parses strictly and its settings hold the draft only.
    const payload = await project(ho.token, p.id);
    expect(payload.settings.room_type).toBe('bedroom_master');
    expect(payload.settings.prompt).toBe('Calm');
    expect(JSON.stringify(payload.settings)).not.toMatch(/budget_band|wall_facing/);
    expect(payload.vastu?.lines.length).toBeGreaterThan(0);
    const run = WorkspaceRun.parse(
      (await generate(ho.token, p.id, { settings: payload.settings, concepts: 1 }).expect(202))
        .body,
    );
    expect((await options(ho.token, p.id)).wall_facing).toBe('sw');
    // No key on the request: the saved band is used, after the member's words.
    const controls = await controlsOf(run.run_id);
    expect(controls.prompt_text.startsWith('Calm Budget: mid range.')).toBe(true);
    const [redesign] = await h.db.sql<{ request: unknown }[]>`
      SELECT request FROM room_redesigns WHERE run_id = ${run.run_id}`;
    expect(JSON.stringify(redesign!.request)).not.toContain('Budget');
    expect(JSON.stringify((await project(ho.token, p.id)).settings)).not.toContain('Budget');
  });

  it('a band on the request wins and is saved; null asks for none; no amount is ever written', async () => {
    const p = await newProject(ho);
    const run = WorkspaceRun.parse(
      (
        await generate(ho.token, p.id, {
          settings: { prompt: 'Brighter' },
          concepts: 1,
          budget_band: 'premium',
        }).expect(202)
      ).body,
    );
    const words = (await controlsOf(run.run_id)).prompt_text;
    expect(words).toContain('Budget: premium.');
    expect(words).not.toMatch(/₹|Rs\.?\s?\d|rupee|price|lakh|—/i);
    expect((await options(ho.token, p.id)).budget_band).toBe('premium');
    await h.db.sql`UPDATE ai_runs SET status = 'cancelled' WHERE id = ${run.run_id}`;
    const none = WorkspaceRun.parse(
      (
        await generate(ho.token, p.id, {
          settings: { prompt: 'Brighter' },
          concepts: 1,
          budget_band: null,
        }).expect(202)
      ).body,
    );
    expect((await controlsOf(none.run_id)).prompt_text).toBe('Brighter');
    expect((await options(ho.token, p.id)).budget_band).toBeNull();
    // An older app's request has no key and is accepted unchanged.
    await h.db.sql`UPDATE ai_runs SET status = 'cancelled' WHERE id = ${none.run_id}`;
    await generate(ho.token, p.id, { settings: { prompt: 'Old app' }, concepts: 1 }).expect(202);
    await api('post', `/workspace/projects/${p.id}/generations`, ho.token)
      .send({ settings: {}, concepts: 1, budget_band: 'cheap' })
      .expect(400);
  });

  it('Vastu lines use the wall the member names, never the photo; Not sure asks; the note is always there', async () => {
    const p = await newProject(ho);
    await api('patch', `/workspace/projects/${p.id}`, ho.token)
      .send({ settings: { room_type: 'bedroom_guest', vastu: 'on' } })
      .expect(200);
    const unknown = (await options(ho.token, p.id)).vastu!;
    expect(unknown.facing).toBeNull();
    expect(unknown.note).toBe(VASTU_INTERPRETATIONS_NOTE);
    expect(unknown.lines.at(-1)).toContain('Say which way this wall faces');
    expect(unknown.lines.join(' ')).not.toMatch(/This wall faces/);

    const north = (await setOptions(ho.token, p.id, { wall_facing: 'n' })).vastu!;
    expect(north.facing).toBe('n');
    const text = north.lines.join('\n');
    expect(text).toContain('Windows and openings are preferred on the north and east');
    expect(text).toContain('This wall faces north, one of the directions it names.');
    expect(text).toContain('Heavy furniture and cupboards');
    expect(text).toContain('This wall faces north, not one of the directions it names.');
    // A bedroom gets the bed lines; the kitchen's hob line is not for this room.
    expect(text).toContain('head toward the north');
    expect(text).not.toContain('cook faces east');

    const ne = (await setOptions(ho.token, p.id, { wall_facing: 'ne' })).vastu!;
    expect(ne.lines.join('\n')).toContain(
      'Keep heavy furniture and storage out of the north-east. This wall faces north-east, the side it warns about.',
    );
    const unsure = (await setOptions(ho.token, p.id, { wall_facing: 'unsure' })).vastu!;
    expect(unsure.facing).toBe('unsure');
    expect(unsure.lines.at(-1)).toContain('Say which way this wall faces');
    const cleared = await setOptions(ho.token, p.id, { wall_facing: null });
    expect(cleared.wall_facing).toBeNull();
    for (const l of [...north.lines, ...ne.lines]) {
      expect(l.length).toBeLessThanOrEqual(240);
      expect(l).not.toContain('—');
    }
    // Vastu off: no guidance, the stored facing stays for later.
    await setOptions(ho.token, p.id, { wall_facing: 'e' });
    await api('patch', `/workspace/projects/${p.id}`, ho.token)
      .send({ settings: { room_type: 'bedroom_guest', vastu: 'off' } })
      .expect(200);
    const off = await options(ho.token, p.id);
    expect(off.vastu).toBeNull();
    expect(off.wall_facing).toBe('e');
  });

  it('400 on an empty or unknown body; 404 for another member', async () => {
    const p = await newProject(ho);
    await api('patch', `/workspace/projects/${p.id}/room-options`, ho.token).send({}).expect(400);
    await api('patch', `/workspace/projects/${p.id}/room-options`, ho.token)
      .send({ wall_facing: 'up' })
      .expect(400);
    await api('patch', `/workspace/projects/${p.id}/room-options`, ho.token)
      .send({ budget_band: 'mid', amount: 50000 })
      .expect(400);
    await api('get', `/workspace/projects/${p.id}/room-options`, other.token).expect(404);
    await api('patch', `/workspace/projects/${p.id}/room-options`, other.token)
      .send({ wall_facing: 'n' })
      .expect(404);
  });
});

describe('RR-7 similar products', () => {
  async function concept(direction: { style_slug: string | null; materials: string[] }) {
    const p = await newProject(ho);
    await api('patch', `/workspace/projects/${p.id}`, ho.token)
      .send({ settings: { room_type: 'bedroom_guest' } })
      .expect(200);
    const run = WorkspaceRun.parse(
      (
        await generate(ho.token, p.id, {
          settings: { room_type: 'bedroom_guest' },
          concepts: 1,
          regenerate: true,
        }).expect(202)
      ).body,
    );
    const [out] = await workerResult(ho.userId, p.id, run.run_id, [
      { label: 'Quiet Wood', ...direction },
    ]);
    return { projectId: p.id, outputId: out! };
  }
  const similar = async (c: { projectId: string; outputId: string }, token = ho.token) =>
    ConceptSimilarProducts.parse(
      (
        await api(
          'get',
          `/workspace/projects/${c.projectId}/concepts/${c.outputId}/products`,
          token,
        ).expect(200)
      ).body,
    );

  it('lists only real, approved products sharing the style or a material, labelled similar, with no price', async () => {
    const c = await concept({ style_slug: 'japandi', materials: ['teak', 'linen'] });
    const res = await similar(c);
    const names = res.products.map((x) => x.product.name);
    expect(names).toContain('TEST Japandi bed');
    expect(names).toContain('TEST Teak side table');
    expect(names).not.toContain('TEST Plain bed');
    expect(names).not.toContain('TEST Own source bed');
    expect(names).not.toContain('TEST Demo bed');
    expect(res.products.every((x) => x.label === 'similar')).toBe(true);
    expect(res.products.find((x) => x.product.name === 'TEST Japandi bed')!.reasons).toEqual([
      'style',
    ]);
    expect(res.products.find((x) => x.product.name === 'TEST Teak side table')!.reasons).toEqual([
      'material',
    ]);
    expect(res.price_display).toBe('not_shown');
    expect(JSON.stringify(res)).not.toMatch(/price_paise|mrp|₹|"price"/i);
  });

  it('is empty when nothing matches or product matching is off; 404 for another member or concept', async () => {
    const none = await concept({ style_slug: 'industrial', materials: ['concrete', 'velvet'] });
    expect((await similar(none)).products).toEqual([]);
    const c = await concept({ style_slug: 'japandi', materials: ['concrete', 'plaster'] });
    expect((await similar(c)).products.map((x) => x.product.name)).toEqual(['TEST Japandi bed']);
    await setting('features.flags', { overrides: { product_matching: false } });
    expect((await similar(c)).products).toEqual([]);
    await setting('features.flags', { overrides: {} });
    await api(
      'get',
      `/workspace/projects/${c.projectId}/concepts/${c.outputId}/products`,
      other.token,
    ).expect(404);
    await api(
      'get',
      `/workspace/projects/${c.projectId}/concepts/${randomUUID()}/products`,
      ho.token,
    ).expect(404);
  });
});
