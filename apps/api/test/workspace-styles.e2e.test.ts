import { createHash, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  ErrorEnvelope,
  RoomPhotoSet,
  STYLE_SLUGS,
  WorkspaceProject,
  WorkspaceRun,
  WorkspaceStyleList,
} from '@tatva/contracts';
import { VASTU_GUIDANCE_LINE } from '@tatva/design';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from './harness';
import { bearer, memberFactory } from './member';

/**
 * ARD 07 (prompt 07 section I): the workspace style library, preference memory and the Vastu
 * panel. The harness is the ARD 06 one. Below, the ARD 06 header:
 *
 * ARD 06: generation with compiler 2, the concept payload (names, why lines, checks, versions) and
 * Improve (`POST /workspace/projects/:id/prompt-assist`). Based on the 03C harness: the API e2e
 * stands in for J-30 by writing the spec, outputs and versions as the worker does (the worker path
 * itself is tested in `apps/worker/test/ard-workspace-generate.test.ts`).
 *
 * ARD 03C: the AI Redesign workspace API. Photos are file rows written as J-12 leaves them (clean
 * `ai_input`), so no test here writes to object storage (local SeaweedFS hangs). J-30 is stood in
 * for by writing `ai_run_outputs` and the run status as the worker does; the worker's own finish
 * (use returned, reservation released) is tested in `apps/worker/test/ard-use-return.test.ts`.
 */

let h: Harness;
let third: { token: string; userId: string };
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
const api = (
  method: 'get' | 'post' | 'patch' | 'delete',
  path: string,
  token: string,
  key?: string,
) => {
  const agent = request(server());
  return agent[method](`/api/v1${path}`)
    .set(bearer(token))
    .set('Idempotency-Key', key ?? randomUUID());
};

/** A photo as J-12 leaves it: `ai_input`, clean, a distinct sha256. */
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
            ${JSON.stringify({ original: key, display: key, thumb: key })}::jsonb, 'clean', 'pending', true, now(),
            ${purpose === 'ai_output' ? 'ai_output' : 'user_upload'})`;
  return id;
}

async function room(
  token: string,
  owner: string,
  n = 2,
): Promise<{ setId: string; files: string[] }> {
  const files: string[] = [];
  for (let i = 0; i < n; i++) files.push(await photo(owner));
  const set = RoomPhotoSet.parse(
    (await api('post', '/rooms/photo-sets', token).send({ file_ids: files }).expect(201)).body,
  );
  return { setId: set.id, files };
}

async function newProject(
  m: { token: string; userId: string },
  extra: Record<string, unknown> = {},
): Promise<WorkspaceProject> {
  const { setId } = await room(m.token, m.userId);
  const res = await api('post', '/workspace/projects', m.token)
    .send({ source_photo_set_id: setId, ...extra })
    .expect(201);
  return WorkspaceProject.parse(res.body);
}

/** AI processing consent (memberFactory records the general notices only). */
async function aiConsent(token: string, action: 'given' | 'withdrawn' = 'given') {
  const res = await api('post', '/me/consents', token).send({
    action,
    consents: [{ notice_id: aiNotice, purposes: ['ai_processing'] }],
  });
  if (res.status >= 300)
    throw new Error(`consent ${action} ${res.status}: ${JSON.stringify(res.body)}`);
}

const generate = (token: string, projectId: string, body: Record<string, unknown>) =>
  api('post', `/workspace/projects/${projectId}/generations`, token).send(body);

beforeAll(async () => {
  h = await createHarness({ valkeyDb: 7 });
  const member = memberFactory(h, '98771');
  ho = await member('Meera Iyer', 'homeowner');
  other = await member('Arjun Nair', 'homeowner');
  third = await member('Kavya Rao', 'homeowner');
  const [n] = await h.db.sql<
    { id: string }[]
  >`SELECT id FROM legal_notices WHERE kind = 'ai_processing'`;
  aiNotice = n!.id;
  // The AI notice is current only while the AI area is on.
  await setting('features.ai', { enabled: true });
  for (const m of [ho, other, third]) await aiConsent(m.token);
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

const spec = (labels: { label: string; slug: string | null; materials: string[] }[]) =>
  labels.map((l, i) => ({
    index: i + 1,
    label: l.label,
    style_slug: l.slug,
    palette: ['#efe8dc', '#c8a27a', `#${String(i).repeat(6)}`],
    materials: l.materials,
    furniture_language: ['low seating'],
    lighting: ['warm lamps'],
    why: [{ text: `${l.materials[0]} sets the tone.`, cites: ['direction.materials'] }],
  }));

/** What J-30 leaves for a compiler 3 run (spec, outputs, versions), as the ARD 06 suite does. */
async function workerResult(
  owner: string,
  projectId: string,
  runId: string,
  directions: ReturnType<typeof spec>,
): Promise<string[]> {
  const [run] = await h.db.sql<{ params: Record<string, unknown> | string }[]>`
    SELECT params FROM ai_runs WHERE id = ${runId}`;
  const params = (
    typeof run!.params === 'string' ? JSON.parse(run!.params) : run!.params
  ) as Record<string, unknown>;
  const stored = {
    spec_version: 1,
    ...(params.controls as Record<string, unknown>),
    directions,
    nonce: params.nonce,
    source: 'brief',
  };
  const [s] = await h.db.sql<{ id: string }[]>`
    INSERT INTO workspace_specs (project_id, user_id, spec, compiler_version, prompt_version, instruction_hash)
    VALUES (${projectId}, ${owner}, ${JSON.stringify(stored)}::jsonb, '3', 'c3', ${'b'.repeat(64)}) RETURNING id`;
  const ids: string[] = [];
  for (let i = 0; i < directions.length; i++) {
    const fileId = await photo(owner, 'ai_output');
    const [o] = await h.db.sql<{ id: string }[]>`
      INSERT INTO ai_run_outputs (run_id, variant_index, file_id, concept_label)
      VALUES (${runId}, ${i}, ${fileId}, ${directions[i]!.label}) RETURNING id`;
    await h.db.sql`
      INSERT INTO redesign_versions (project_id, user_id, number, kind, file_id, original_file_id, made_with_ai, run_id, spec_id)
      SELECT ${projectId}, ${owner}, COALESCE(max(number), 0) + 1, 'ai_redesign', ${fileId}, ${fileId}, true, ${runId}, ${s!.id}
        FROM redesign_versions WHERE project_id = ${projectId}`;
    ids.push(o!.id);
  }
  await h.db.sql`
    UPDATE ai_runs SET status = 'done', spec_id = ${s!.id}, images_out = ${directions.length},
           finished_at = now(), reserved_paise = 0 WHERE id = ${runId}`;
  return ids;
}

const project = async (m: { token: string; userId: string }, id: string) =>
  WorkspaceProject.parse((await api('get', `/workspace/projects/${id}`, m.token).expect(200)).body);

describe('style library (ARD 07)', () => {
  it('signed out: exactly fifteen styles plus Auto, in library order, each with 3 to 5 swatch colours', async () => {
    const res = await request(server()).get('/api/v1/workspace/styles').expect(200);
    const list = WorkspaceStyleList.parse(res.body);
    expect(list.items.map((s) => s.slug)).toEqual([...STYLE_SLUGS]);
    expect(list.auto.label).toBe('Auto');
    for (const s of list.items) {
      expect(s.swatch.length).toBeGreaterThanOrEqual(3);
      expect(s.swatch.length).toBeLessThanOrEqual(5);
      expect(s.swatch_label.split(', ')).toHaveLength(s.swatch.length);
    }
    expect(list.items.find((s) => s.slug === 'minimal')!.display_name).toBe('Minimalist');
  });

  it('the Ideas and taxonomy style lists keep the same count before and after the seed', async () => {
    const count = async () =>
      (
        (await request(server()).get('/api/v1/taxonomy/styles').expect(200)).body as {
          data: unknown[];
        }
      ).data.length;
    const [active] = await h.db.sql<
      { n: number }[]
    >`SELECT count(*)::int AS n FROM styles WHERE status = 'active'`;
    const before = await count();
    const seed = readFileSync(
      join(
        __dirname,
        '..',
        '..',
        '..',
        'packages',
        'db',
        'seeds',
        '064_ard_design_intelligence.sql',
      ),
      'utf8',
    );
    await h.db.sql.unsafe(seed);
    expect(await count()).toBe(before);
    const [after] = await h.db.sql<
      { n: number }[]
    >`SELECT count(*)::int AS n FROM styles WHERE status = 'active'`;
    expect(after!.n).toBe(active!.n);
    const [draft] = await h.db.sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM styles WHERE spec IS NOT NULL AND status = 'draft'`;
    expect(draft!.n).toBeGreaterThanOrEqual(12);
  });

  it('room types: the fixed list, Indian rooms first', async () => {
    const res = await request(server()).get('/api/v1/workspace/room-types').expect(200);
    const values = (res.body as { items: { value: string }[] }).items.map((i) => i.value);
    expect(values.slice(0, 8)).toContain('pooja');
    expect(values).toHaveLength(14);
  });

  it('a draft workspace style can be chosen; its slug and the stored preferences go into the run', async () => {
    const p = await newProject(third);
    const list = WorkspaceStyleList.parse(
      (await request(server()).get('/api/v1/workspace/styles')).body,
    );
    const japandi = list.items.find((s) => s.slug === 'japandi')!;
    const run = WorkspaceRun.parse(
      (
        await generate(third.token, p.id, {
          settings: { style_id: japandi.id },
          concepts: 2,
        }).expect(202)
      ).body,
    );
    const [r] = await h.db.sql<
      { params: unknown }[]
    >`SELECT params FROM ai_runs WHERE id = ${run.run_id}`;
    const params = (typeof r!.params === 'string' ? JSON.parse(r!.params) : r!.params) as {
      controls: { style_slug: string; preferences: unknown };
      style_name: string;
    };
    expect(params.controls.style_slug).toBe('japandi');
    expect(params.style_name).toBe('Japandi');
    expect(params.controls.preferences).toEqual({
      liked_styles: [],
      disliked_styles: [],
      liked_materials: [],
      avoid_materials: [],
      colour_mood: null,
    });
    await h.db.sql`UPDATE ai_runs SET status = 'cancelled' WHERE id = ${run.run_id}`;
  });
});

describe('preference memory (ARD 07)', () => {
  it('keep adds the style and top two materials; a later run carries them; PATCH keeps them; Clear empties them', async () => {
    const p = await newProject(ho);
    const run = WorkspaceRun.parse(
      (await generate(ho.token, p.id, { settings: {}, concepts: 2 }).expect(202)).body,
    );
    const outputs = await workerResult(
      ho.userId,
      p.id,
      run.run_id,
      spec([
        { label: 'Art Deco', slug: 'art-deco', materials: ['brass', 'onyx', 'burl-wood'] },
        { label: 'Rustic', slug: 'rustic', materials: ['fieldstone', 'clay-brick'] },
      ]),
    );
    const shown = (await project(ho, p.id)).runs.find((r) => r.run_id === run.run_id)!;
    expect(shown.concepts[0]!.style_slug).toBe('art-deco');
    expect(shown.concepts[0]!.why[0]!.cites).toEqual(['direction.materials']);
    const kept = WorkspaceProject.parse(
      (
        await api(
          'post',
          `/workspace/projects/${p.id}/versions/${outputs[0]}/keep`,
          ho.token,
        ).expect(200)
      ).body,
    );
    expect(kept.settings.preferences).toMatchObject({
      liked_styles: ['art-deco'],
      liked_materials: ['brass', 'onyx'],
    });
    // A routine save without preferences keeps them.
    const saved = WorkspaceProject.parse(
      (
        await api('patch', `/workspace/projects/${p.id}`, ho.token)
          .send({ settings: { room_type: 'living' } })
          .expect(200)
      ).body,
    );
    expect(saved.settings.preferences?.liked_styles).toEqual(['art-deco']);
    // The next generation freezes them into the spec (Auto then ranks art-deco first: worker test).
    const next = WorkspaceRun.parse(
      (
        await generate(ho.token, p.id, {
          settings: { room_type: 'living' },
          concepts: 2,
          regenerate: true,
        }).expect(202)
      ).body,
    );
    const [r] = await h.db.sql<
      { params: unknown }[]
    >`SELECT params FROM ai_runs WHERE id = ${next.run_id}`;
    expect(JSON.stringify(r!.params)).toContain('"liked_styles":["art-deco"]');
    await h.db.sql`UPDATE ai_runs SET status = 'cancelled' WHERE id = ${next.run_id}`;
    // Clear: an explicit edit with empty lists.
    const cleared = WorkspaceProject.parse(
      (
        await api('patch', `/workspace/projects/${p.id}`, ho.token)
          .send({
            settings: {
              room_type: 'living',
              preferences: {
                liked_styles: [],
                disliked_styles: [],
                liked_materials: [],
                avoid_materials: [],
                colour_mood: null,
                updated_at: new Date().toISOString(),
              },
            },
          })
          .expect(200)
      ).body,
    );
    expect(cleared.settings.preferences?.liked_styles).toEqual([]);
    expect(cleared.settings.preferences?.liked_materials).toEqual([]);
  });

  it('"Wrong style" feedback adds a disliked style', async () => {
    const p = await newProject(other);
    const run = WorkspaceRun.parse(
      (await generate(other.token, p.id, { settings: {}, concepts: 2 }).expect(202)).body,
    );
    const outputs = await workerResult(
      other.userId,
      p.id,
      run.run_id,
      spec([
        { label: 'Industrial', slug: 'industrial', materials: ['concrete', 'black-steel'] },
        { label: 'Biophilic', slug: 'biophilic', materials: ['bamboo', 'rattan'] },
      ]),
    );
    await api('patch', `/ai/runs/${run.run_id}/outputs/${outputs[0]}`, other.token)
      .send({ feedback: 'wrong_style' })
      .expect(200);
    expect((await project(other, p.id)).settings.preferences?.disliked_styles).toEqual([
      'industrial',
    ]);
  });
});

describe('Vastu guidance (ARD 07)', () => {
  it('only when on, always with the guidance line, labelled lines for the room, none for others', async () => {
    const p = await newProject(third);
    expect(p.vastu).toBeNull();
    const patch = (settings: Record<string, unknown>) =>
      api('patch', `/workspace/projects/${p.id}`, third.token).send({ settings }).expect(200);
    const kitchen = WorkspaceProject.parse(
      (await patch({ room_type: 'kitchen_modular', vastu: 'on' })).body,
    );
    expect(kitchen.vastu!.footer).toBe(VASTU_GUIDANCE_LINE);
    expect(kitchen.vastu!.lines[0]).toBe(
      'Commonly cited in Vastu: Kitchen in the south-east part of the home.',
    );
    expect(kitchen.vastu!.lines.at(-1)).toBe(
      'Tatva cannot tell directions from a photo, so this is not checked.',
    );
    const living = WorkspaceProject.parse((await patch({ room_type: 'living', vastu: 'on' })).body);
    expect(living.vastu).toEqual({ lines: [], footer: VASTU_GUIDANCE_LINE });
    const off = WorkspaceProject.parse(
      (await patch({ room_type: 'kitchen_modular', vastu: 'off' })).body,
    );
    expect(off.vastu).toBeNull();
  });
});
