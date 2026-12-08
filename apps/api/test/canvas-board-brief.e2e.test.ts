import { randomUUID } from 'node:crypto';
import {
  AiProviderError,
  BoardBrief,
  BoardBriefList,
  BoardBriefStarted,
  CanvasDocument,
  CanvasDocumentFull,
  ErrorEnvelope,
  HomeProjectDetail,
  RequirementList,
  SpineProjectList,
} from '@tatva/contracts';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { CapabilityRun } from '../src/modules/ai/call-capability';
import { createHarness, type Harness } from './harness';
import { bearer, memberFactory } from './member';

/**
 * Scenario 2 W2.02: Make a brief from a project canvas on the real AppModule with the fake adapter.
 * AC-01 citations, AC-02 unknown and hidden sources removed, AC-03 no sizes, AC-04 viewer 403 with no
 * run, AC-05 switch off, AC-06 Use this brief adds Open board rows, AC-07 a member picture goes as
 * words only while D-RW-01 is unrecorded, AC-08 a provider timeout stores no draft, AC-09 a canvas
 * outside a project is 409. Also: editing makes a version, a stale version is 409, an approved brief
 * is read only, `home_projects.brief` is untouched and the brief is linked as a project asset.
 */
let h: Harness;
let owner: { token: string; userId: string };
let viewer: { token: string; userId: string };
let projectId: string;
let doc: string;
const PREFIX = '97561';
const server = () => h.app.getHttpServer();
const codeOf = (body: unknown) => ErrorEnvelope.parse(body).error.code;
const setting = (key: string, value: unknown) =>
  h.db
    .sql`INSERT INTO settings (key, value, description) VALUES (${key}, ${JSON.stringify(value)}::jsonb, 'test')
           ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`;
const as = (t: string) => ({
  get: (p: string) => request(server()).get(`/api/v1${p}`).set(bearer(t)),
  post: (p: string, b: object = {}) =>
    request(server())
      .post(`/api/v1${p}`)
      .set(bearer(t))
      .set('Idempotency-Key', randomUUID())
      .send(b),
  patch: (p: string, b: object) => request(server()).patch(`/api/v1${p}`).set(bearer(t)).send(b),
});
/**
 * Ids with no runs of digits: the planted answer in a note passes through the personal-details filter,
 * which would read a long run of digits in a random id as a phone number.
 */
const letterId = () => {
  const c = [...randomUUID().replace(/[0-9]/g, (d) => 'abcdefabcd'[Number(d)]!)];
  c[14] = '4';
  c[19] = 'a';
  return c.join('');
};
const el = (type: string, props: Record<string, unknown>, o: Record<string, unknown> = {}) => ({
  id: letterId(),
  type,
  parent_id: null,
  z: 1,
  x: 0,
  y: 0,
  w: 200,
  h: 200,
  rotation: 0,
  props,
  locked: false,
  ...o,
});

const swatch = el('swatch', { name: 'Terracotta', hex: '#C2410C' });
const sofa = el('product', { name: 'Sofa 2100 mm wide in oak' });
const note = el('sticky', { text: 'We want a calm reading corner' });
const hidden = el('sticky', { text: 'A secret note' }, { hidden: true });
let picture: string;
let version = 1;

async function ops(d: string, list: object[]) {
  const full = CanvasDocumentFull.parse(
    (await as(owner.token).get(`/canvas/documents/${d}`).expect(200)).body,
  ).document;
  const r = await as(owner.token).post(`/canvas/documents/${d}/ops`, {
    base_version: full.version,
    ops: list,
  });
  expect(r.status, JSON.stringify(r.body)).toBe(200);
}

async function runs(): Promise<number> {
  const [r] = await h.db.sql<{ n: number }[]>`
    SELECT count(*)::int AS n FROM ai_runs WHERE params @> '{"kind":"board_brief"}'::jsonb`;
  return r!.n;
}

beforeAll(async () => {
  h = await createHarness({ valkeyDb: 12 });
  const make = memberFactory(h, PREFIX);
  owner = await make('Meera Iyer', 'homeowner');
  viewer = await make('Arjun Shah', 'homeowner');
  await h.valkey.flushdb();
  await setting('features.plan_studio', { enabled: true });
  await setting('features.project_spine', { enabled: true });
  await setting('features.canvas_web', { enabled: true });
  await setting('features.board_brief', { enabled: true });
  await setting('features.ai', { enabled: true });
  await setting('ai.capabilities', {
    room_analysis: true,
    design_brief: true,
    room_redesign: false,
    moodboard: true,
  });
  const [n] = await h.db.sql<
    { id: string }[]
  >`SELECT id FROM legal_notices WHERE kind = 'ai_processing'`;
  await as(owner.token)
    .post('/me/consents', {
      action: 'given',
      consents: [{ notice_id: n!.id, purposes: ['ai_processing'] }],
    })
    .expect(201);
  projectId = HomeProjectDetail.parse(
    (await as(owner.token).post('/home-projects', { name: 'Our flat' }).expect(201)).body,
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
        .post('/canvas/documents', { title: 'Living room', home_project_id: projectId })
        .expect(201)
    ).body,
  ).id;
  // A member's own upload (no Tatva AI rights recorded; D-RW-01 not recorded).
  const f = randomUUID();
  await h.db.sql`
    INSERT INTO files (id, owner_user_id, purpose, visibility, storage_key, mime, size_bytes, width, height, sha256, scan_status, moderation_status, exif_stripped, upload_completed_at)
    VALUES (${f}, ${owner.userId}, 'canvas_asset', 'private', ${`files/${f}/x.jpg`}, 'image/jpeg', 10, 1600, 1200, ${'b'.repeat(64)}, 'clean', 'pending', true, now())`;
  const placed = (
    await as(owner.token)
      .post(`/canvas/documents/${doc}/import`, { source: 'file', file_id: f, x: 10, y: 10 })
      .expect(201)
  ).body as { elements: { id: string }[] };
  picture = placed.elements[0]!.id;
  await ops(
    doc,
    [swatch, sofa, note, hidden].map((element) => ({ op: 'create', element })),
  );
});

afterAll(async () => {
  vi.restoreAllMocks();
  await h?.close();
});

describe('W2.02 board brief', () => {
  it('AC-04: a viewer is refused with 403 and no run is made', async () => {
    const before = await runs();
    const r = await as(viewer.token).post(`/canvas/documents/${doc}/interpret`, {}).expect(403);
    expect(codeOf(r.body)).toBe('FORBIDDEN');
    expect(await runs()).toBe(before);
  });

  it('AC-09: a canvas outside a project is 409 CANVAS_NOT_IN_PROJECT', async () => {
    // Canvases made today always have a project (W0.03); an older one may not.
    const [row] = await h.db.sql<{ id: string }[]>`
      INSERT INTO canvas_documents (owner_user_id, title) VALUES (${owner.userId}, 'Loose') RETURNING id`;
    const loose = row!.id;
    const r = await as(owner.token).post(`/canvas/documents/${loose}/interpret`, {}).expect(409);
    expect(codeOf(r.body)).toBe('CANVAS_NOT_IN_PROJECT');
  });

  it('AC-05: with the switch off the answer is AI_DISABLED capability_off and the board is unchanged', async () => {
    await setting('features.board_brief', { enabled: false });
    const before = CanvasDocumentFull.parse(
      (await as(owner.token).get(`/canvas/documents/${doc}`).expect(200)).body,
    ).document;
    const r = await as(owner.token).post(`/canvas/documents/${doc}/interpret`, {}).expect(503);
    expect(ErrorEnvelope.parse(r.body).error).toMatchObject({
      code: 'AI_DISABLED',
      details: { reason: 'capability_off' },
    });
    const after = CanvasDocumentFull.parse(
      (await as(owner.token).get(`/canvas/documents/${doc}`).expect(200)).body,
    ).document;
    expect(after.version).toBe(before.version);
    await setting('features.board_brief', { enabled: true });
  });

  it('AC-08: a provider timeout stores no draft and releases the reserve', async () => {
    const spy = vi
      .spyOn(CapabilityRun.prototype, 'call')
      .mockRejectedValueOnce(new AiProviderError('timeout'));
    const r = await as(owner.token).post(`/canvas/documents/${doc}/interpret`, {}).expect(503);
    expect(codeOf(r.body)).toBe('AI_DISABLED');
    spy.mockRestore();
    const [run] = await h.db.sql<{ status: string; output: unknown; error_code: string }[]>`
      SELECT status::text AS status, output, error_code FROM ai_runs
       WHERE params @> '{"kind":"board_brief"}'::jsonb ORDER BY created_at DESC LIMIT 1`;
    expect(run).toMatchObject({ status: 'failed', output: null, error_code: 'TIMED_OUT' });
    const list = BoardBriefList.parse(
      (await as(owner.token).get(`/canvas/documents/${doc}/briefs`).expect(200)).body,
    );
    expect(list.items).toEqual([]);
  });

  let brief: BoardBrief;
  it('AC-01, AC-03, AC-07: every field cites a visible item, sizes are cut, colours are measured, the picture went as words', async () => {
    const res = await as(owner.token).post(`/canvas/documents/${doc}/interpret`, {});
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    brief = BoardBriefStarted.parse(res.body).brief;
    const visible = new Set([picture, swatch.id, sofa.id, note.id]);
    expect(brief.fields.length).toBeGreaterThan(0);
    for (const f of brief.fields) {
      expect(f.source_ids.length).toBeGreaterThan(0);
      for (const id of f.source_ids) expect(visible.has(id)).toBe(true);
      expect(f.text).not.toMatch(/\d+\s*mm/);
    }
    expect(JSON.stringify(brief)).not.toContain(hidden.id);
    const palette = brief.fields.find((f) => f.kind === 'palette');
    expect(palette).toMatchObject({ hex: '#c2410c', source_ids: [swatch.id] });
    const furniture = brief.fields.find((f) => f.kind === 'furniture');
    expect(furniture?.text).toBe('Sofa wide in oak');
    expect(brief.words_only_ids).toEqual([picture]);
    const [run] = await h.db.sql<{ params: Record<string, unknown>; prompt_version: string }[]>`
      SELECT params, prompt_version FROM ai_runs WHERE id = ${brief.run_id}`;
    expect(run!.prompt_version).toBe('board-1');
    expect(run!.params).toMatchObject({
      words_only_rights_ids: [picture],
      image_ids: [],
    });
    expect(run!.params.element_ids as string[]).not.toContain(hidden.id);
    // Kept off the phone's run list (installed builds parse design_brief runs as design briefs).
    const mine = (await as(owner.token).get('/ai/runs').expect(200)).body as {
      data: { id: string }[];
    };
    expect(mine.data.map((x) => x.id)).not.toContain(brief.run_id);
    await as(owner.token)
      .patch(`/ai/briefs/${brief.run_id}`, { sections: { summary: 'x' } })
      .expect(404);
  });

  it('MVP-T9: an item whose id holds a run of digits is cited, not read as a phone number', async () => {
    // The last group is ten digits from 9: the phone rule matches the bare id. Server-made ids (the
    // imported picture) can look like this at random, which made this file fail now and then in CI.
    const digits = el(
      'sticky',
      { text: 'Cane chair by the window' },
      { id: '3f2b8c1e-4a5d-4e6f-9a7b-987654321012' },
    );
    await ops(doc, [{ op: 'create', element: digits }]);
    const res = await as(owner.token).post(`/canvas/documents/${doc}/interpret`, {});
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const r = BoardBriefStarted.parse(res.body);
    const cited = r.brief.fields.find((f) => f.source_ids.includes(digits.id));
    expect(cited?.text).toBe('Cane chair by the window');
    await ops(doc, [{ op: 'delete', id: digits.id }]);
  });

  it('AC-02: a field citing an item not on the board, or a hidden one, is removed; styles map to the list', async () => {
    const plant = el('sticky', {
      text: `[[fake:output]]${JSON.stringify({
        items: [
          { kind: 'style', text: 'Warm modern', source_ids: [swatch.id] },
          { kind: 'style', text: 'Moon base', source_ids: [swatch.id] },
          { kind: 'material', text: 'Brass', source_ids: [letterId()] },
          { kind: 'room', text: 'A secret', source_ids: [hidden.id] },
        ],
      })}[[/fake]]`,
    });
    await ops(doc, [{ op: 'create', element: plant }]);
    const res = await as(owner.token).post(`/canvas/documents/${doc}/interpret`, {});
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const r = BoardBriefStarted.parse(res.body);
    expect(r.brief.fields.map((f) => [f.kind, f.text])).toEqual([['style', 'Warm modern']]);
    const [style] = await h.db.sql<
      { id: string }[]
    >`SELECT id FROM styles WHERE slug = 'warm-modern'`;
    expect(r.brief.fields[0]!.style_id).toBe(style!.id);
    await ops(doc, [{ op: 'delete', id: plant.id }]);
  });

  it('edits make a version; a stale version is 409; approve; an approved brief is read only', async () => {
    const id = brief.fields[0]!.id;
    const edited = BoardBrief.parse(
      (
        await as(owner.token)
          .patch(`/canvas/documents/${doc}/brief/${brief.run_id}`, {
            version: 1,
            fields: [{ id, kept: false }],
          })
          .expect(200)
      ).body,
    );
    expect(edited).toMatchObject({ state: 'edited', version: 2 });
    await as(owner.token)
      .patch(`/canvas/documents/${doc}/brief/${brief.run_id}`, { version: 1, approve: true })
      .expect(409);
    await as(viewer.token)
      .patch(`/canvas/documents/${doc}/brief/${brief.run_id}`, { version: 2, approve: true })
      .expect(403);
    const approved = BoardBrief.parse(
      (
        await as(owner.token)
          .patch(`/canvas/documents/${doc}/brief/${brief.run_id}`, { version: 2, approve: true })
          .expect(200)
      ).body,
    );
    expect(approved).toMatchObject({ state: 'approved', version: 3 });
    const again = await as(owner.token)
      .patch(`/canvas/documents/${doc}/brief/${brief.run_id}`, {
        version: 3,
        fields: [{ id, text: 'Changed' }],
      })
      .expect(409);
    expect(codeOf(again.body)).toBe('BRIEF_APPROVED');
    // A viewer reads the approved brief only.
    const seen = BoardBriefList.parse(
      (await as(viewer.token).get(`/canvas/documents/${doc}/briefs`).expect(200)).body,
    );
    expect(seen.items.map((b) => b.run_id)).toEqual([brief.run_id]);
    brief = approved;
    version = approved.version;
  });

  it('AC-06: Use this brief adds the kept fields as Open board rows; none met; brief and project linked', async () => {
    // No requirements saved yet (a canvas-first project): the board rows still list.
    const [before] = await h.db.sql<
      { brief: unknown }[]
    >`SELECT brief FROM home_projects WHERE id = ${projectId}`;
    const used = BoardBrief.parse(
      (
        await as(owner.token)
          .patch(`/canvas/documents/${doc}/brief/${brief.run_id}`, { version, use: true })
          .expect(200)
      ).body,
    );
    expect(used.used).toBe(true);
    const list = RequirementList.parse(
      (await as(owner.token).get(`/home-projects/${projectId}/requirements`).expect(200)).body,
    );
    const board = list.rows.filter((r) => r.source === 'board');
    const kept = brief.fields.filter((f) => f.kept);
    expect(board.length).toBe(kept.length);
    for (const r of board) {
      expect(r.status).not.toBe('met');
      expect(r.element_ids?.length).toBeGreaterThan(0);
      expect(r.label).not.toMatch(/\d+\s*mm/);
    }
    const [after] = await h.db.sql<
      { brief: unknown }[]
    >`SELECT brief FROM home_projects WHERE id = ${projectId}`;
    expect(after!.brief).toEqual(before!.brief);
    const [asset] = await h.db.sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM project_assets a JOIN ai_run_outputs o ON o.id = a.ai_run_output_id
       WHERE a.project_id = ${projectId} AND o.run_id = ${brief.run_id} AND a.source_kind = 'canvas'`;
    expect(asset!.n).toBe(1);
  });
});
