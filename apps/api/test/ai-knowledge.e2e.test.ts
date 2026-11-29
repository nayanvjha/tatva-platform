import {
  AdminKnowledgeList,
  AdminKnowledgeRow,
  ErrorEnvelope,
  KnowledgeSearchResult,
} from '@tatva/contracts';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { KnowledgeService } from '../src/modules/knowledge/knowledge.service';
import { createHarness, type Harness } from './harness';
import { ADMIN_ORIGIN, staffSession } from './staff-session';

/**
 * AI3-04 Tatva knowledge engine: `KnowledgeService.search` ranking, filters, the active-only rule
 * and empty queries against the real migrated and seeded database; `get`; and the staff console
 * routes `/admin/ai/knowledge` (draft, edit, one-step review, activation, audit rows).
 */
let h: Harness;
let ops: string;
let sup: string;
let support: string;
let knowledge: KnowledgeService;
const server = () => h.app.getHttpServer();
const code = (body: unknown) => ErrorEnvelope.parse(body).error;
const REASON = 'Knowledge check';
const admin = (cookie: string, method: 'get' | 'post' | 'patch', path: string) => {
  const agent = request(server());
  const t = agent[method](`/api/v1/admin/ai/knowledge${path}`)
    .set('Cookie', cookie)
    .set('Origin', ADMIN_ORIGIN);
  return method === 'get' ? t : t.set('X-Action-Reason', encodeURIComponent(REASON));
};

/** A staff-written principle row straight into the table (status and arrays as given). */
async function principle(
  key: string,
  body: string,
  opts: {
    title?: string;
    status?: string;
    region?: string | null;
    room_types?: string[];
    styles?: string[];
    materials?: string[];
    budget_band?: string | null;
  } = {},
) {
  const status = opts.status ?? 'active';
  const reviewed = status === 'active' || status === 'approved';
  const [staff] = await h.db.sql<
    { id: string }[]
  >`SELECT id FROM staff ORDER BY created_at LIMIT 1`;
  await h.db.sql`
    INSERT INTO knowledge_items (kind, key, region, version, title, body, basis, room_types, styles,
                                 materials, budget_band, status, source_kind, reviewed_by, reviewed_at)
    VALUES ('principle', ${key}, ${opts.region ?? null}, 1, ${opts.title ?? 'Finish note'}, ${body},
            'assumption', ${opts.room_types ?? []}, ${opts.styles ?? []}, ${opts.materials ?? []},
            ${opts.budget_band ?? null}, ${status}::ai_rule_status, 'staff',
            ${reviewed ? staff!.id : null}, ${reviewed ? new Date().toISOString() : null})`;
}

const keys = (hits: { key: string }[]) => hits.map((x) => x.key);

beforeAll(async () => {
  h = await createHarness({ valkeyDb: 13 });
  ops = await staffSession(h, 'ops-knowledge@tatva.test', 'ops');
  sup = await staffSession(h, 'founder-knowledge@tatva.test', 'super_admin');
  support = await staffSession(h, 'support-knowledge@tatva.test', 'support');
  knowledge = h.app.get(KnowledgeService);
  await principle('zellige-title', 'Glazed handmade tile for one wall.', { title: 'Zellige tile' });
  await principle('zellige-body', 'A zellige finish for one wall.');
  // Two rows with the same words: only their filters differ.
  await principle('aa-quartzite', 'Quartzite slab note.', {});
  await principle('zz-quartzite', 'Quartzite slab note.', {
    room_types: ['bathroom'],
    styles: ['japandi'],
    materials: ['marble', 'brass'],
    budget_band: 'premium',
  });
  await principle('quartzite-draft', 'Quartzite slab note.', { status: 'draft' });
  await principle('quartzite-retired', 'Quartzite slab note.', { status: 'retired' });
  await principle('quartzite-hr', 'Quartzite slab note.', { region: 'IN-HR' });
});

afterAll(async () => {
  await h?.close();
});

describe('KnowledgeService.search', () => {
  it('finds seeded knowledge by words: material, style and palette rows', async () => {
    expect((await knowledge.search({ text: 'oak', kind: 'material' }))[0]).toMatchObject({
      kind: 'material',
      key: 'oak',
      basis: 'assumption',
      budget_band: 'mid',
      version: 1,
    });
    expect(keys(await knowledge.search({ text: 'japandi', kind: 'style' }))).toEqual(['japandi']);
    const walls = await knowledge.search({ text: 'walls', kind: 'palette' });
    expect(keys(walls)[0]).toBe('role.main');
    const hit = (await knowledge.search({ text: 'oak' }))[0]!;
    expect(hit.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(hit.score).toBeGreaterThan(0);
  });

  it('ranks a title match above a body-only match, and breaks ties by key', async () => {
    expect(keys(await knowledge.search({ text: 'zellige', kind: 'principle' }))).toEqual([
      'zellige-title',
      'zellige-body',
    ]);
    expect(keys(await knowledge.search({ text: 'quartzite', kind: 'principle' }))).toEqual([
      'aa-quartzite',
      'zz-quartzite',
    ]);
  });

  it('boosts room type, style, shared materials and budget band, without penalising empty rows', async () => {
    for (const f of [
      { room_type: 'bathroom' },
      { style: 'japandi' },
      { materials: ['brass'] },
      { budget_band: 'premium' as const },
    ]) {
      const hits = await knowledge.search({ text: 'quartzite', kind: 'principle', ...f });
      expect(keys(hits), JSON.stringify(f)).toEqual(['zz-quartzite', 'aa-quartzite']);
    }
    const [plain] = await knowledge.search({ text: 'quartzite', kind: 'principle' });
    const two = await knowledge.search({
      text: 'quartzite',
      kind: 'principle',
      materials: ['marble', 'brass'],
    });
    const one = await knowledge.search({
      text: 'quartzite',
      kind: 'principle',
      materials: ['brass'],
    });
    expect(two[0]!.score).toBeGreaterThan(one[0]!.score);
    expect(two.find((x) => x.key === 'aa-quartzite')!.score).toBeCloseTo(plain!.score, 6);
  });

  it('returns only active rows, general ones unless a region is asked, and honours limit', async () => {
    const all = keys(await knowledge.search({ text: 'quartzite' }));
    expect(all).toEqual(['aa-quartzite', 'zz-quartzite']);
    const hr = await knowledge.search({ text: 'quartzite', region: 'IN-HR' });
    expect(keys(hr)[0]).toBe('quartzite-hr');
    expect(keys(hr)).not.toContain('quartzite-draft');
    expect(keys(hr)).not.toContain('quartzite-retired');
    expect(await knowledge.search({ text: 'quartzite', limit: 1 })).toHaveLength(1);
    expect(await knowledge.search({ text: 'quartzite', kind: 'material' })).toEqual([]);
  });

  it('empty, blank and stop-word queries give nothing, unless a filter matches', async () => {
    expect(await knowledge.search({ text: '' })).toEqual([]);
    expect(await knowledge.search({ text: '   ' })).toEqual([]);
    expect(await knowledge.search({ text: 'the' })).toEqual([]);
    expect(await knowledge.search({ text: 'zzqqnotaword' })).toEqual([]);
    const byStyle = await knowledge.search({ text: 'the', style: 'japandi', limit: 20 });
    expect(byStyle.every((x) => x.styles.includes('japandi'))).toBe(true);
    // Equal boosts: ordered by kind (enum order), then key.
    expect(byStyle.map((x) => `${x.kind}/${x.key}`)).toEqual([
      'style/japandi',
      'lighting/style.japandi',
      'principle/zz-quartzite',
    ]);
  });

  it('get finds the active item, the regional one first, else null', async () => {
    expect(await knowledge.get('material', 'oak')).toMatchObject({ key: 'oak', region: null });
    expect(await knowledge.get('material', 'no-such-card')).toBeNull();
    expect(await knowledge.get('principle', 'quartzite-draft')).toBeNull();
    expect(await knowledge.get('principle', 'quartzite-hr', 'IN-HR')).toMatchObject({
      region: 'IN-HR',
    });
    expect(await knowledge.get('principle', 'quartzite-hr')).toBeNull();
  });
});

describe('/admin/ai/knowledge', () => {
  it('lists for Ops and Super admin, filters, searches, and refuses Support', async () => {
    const styles = AdminKnowledgeList.parse(
      (await admin(ops, 'get', '?kind=style').expect(200)).body,
    ).data;
    expect(styles).toHaveLength(15);
    expect(styles.every((r) => r.status === 'active' && r.source_kind === 'seed')).toBe(true);
    const drafts = AdminKnowledgeList.parse(
      (await admin(sup, 'get', '?status=draft').expect(200)).body,
    ).data;
    expect(keys(drafts)).toEqual(['quartzite-draft']);
    const found = KnowledgeSearchResult.parse(
      (await admin(ops, 'get', '/search?text=oak&kind=material&materials=oak,cane').expect(200))
        .body,
    ).data;
    expect(found[0]!.key).toBe('oak');
    expect(code((await admin(support, 'get', '').expect(403)).body).code).toBe(
      'STAFF_ROLE_REQUIRED',
    );
    expect(code((await admin(ops, 'get', '/material/no-such-card').expect(404)).body).code).toBe(
      'NOT_FOUND',
    );
    await admin(ops, 'get', '?kind=nonsense').expect(400);
  });

  it('drafts, edits, reviews and activates a new oak version; search then serves it; every write audited', async () => {
    const draftBody = {
      title: 'Oak',
      body: 'Oak: matte or oiled finish. Use for storage fronts and bed frames. Staff wording.',
      basis: 'expert',
      source_id: 'Staff review 27 Nov 2026',
      materials: ['oak'],
      tags: ['material', 'oak'],
      budget_band: 'mid',
    };
    // Standard text and missing reasons are refused.
    const bis = await admin(ops, 'post', '/material/oak/versions')
      .send({ ...draftBody, body: 'Oak as BIS grades it.' })
      .expect(400);
    expect(code(bis.body).code).toBe('VALIDATION_FAILED');
    await admin(ops, 'post', '/material/oak/versions')
      .unset('X-Action-Reason')
      .send(draftBody)
      .expect(400);

    const v2 = AdminKnowledgeRow.parse(
      (await admin(ops, 'post', '/material/oak/versions').send(draftBody).expect(201)).body,
    );
    expect(v2).toMatchObject({
      version: 2,
      status: 'draft',
      source_kind: 'staff',
      basis: 'expert',
    });

    const edited = AdminKnowledgeRow.parse(
      (
        await admin(ops, 'patch', `/items/${v2.id}`)
          .send({ body: 'Oak: matte or oiled finish. Use for storage fronts and bed frames.' })
          .expect(200)
      ).body,
    );
    expect(edited.body).not.toContain('Staff wording');

    const step = (cookie: string, to: string) =>
      admin(cookie, 'post', `/items/${v2.id}/status`).send({ to });
    expect(code((await step(sup, 'active').expect(409)).body).details).toMatchObject({
      reason: 'not_next_step',
    });
    await step(ops, 'tested').expect(200);
    // Past draft the row is fixed.
    expect(
      code((await admin(ops, 'patch', `/items/${v2.id}`).send({ title: 'Oak 2' }).expect(409)).body)
        .details,
    ).toMatchObject({ reason: 'not_draft' });
    expect(code((await step(ops, 'approved').expect(403)).body).code).toBe('STAFF_ROLE_REQUIRED');
    const approved = AdminKnowledgeRow.parse((await step(sup, 'approved').expect(200)).body);
    expect(approved.reviewed_by).toBeTruthy();
    // Still version 1 until activation.
    expect((await knowledge.get('material', 'oak'))!.version).toBe(1);
    await step(sup, 'active').expect(200);

    const versions = AdminKnowledgeList.parse(
      (await admin(ops, 'get', '/material/oak').expect(200)).body,
    ).data;
    expect(versions.map((r) => [r.version, r.status])).toEqual([
      [2, 'active'],
      [1, 'retired'],
    ]);
    const now = await knowledge.search({ text: 'oak', kind: 'material' });
    expect(now[0]).toMatchObject({ key: 'oak', version: 2, basis: 'expert' });

    const audit = await h.db.sql<{ action: string; reason: string; entity_id: string }[]>`
      SELECT action, reason, entity_id FROM audit_log WHERE entity_type = 'knowledge_items'
       ORDER BY created_at, id`;
    expect(audit.map((a) => a.action)).toEqual([
      'ai.knowledge_draft',
      'ai.knowledge_edit',
      'ai.knowledge_status',
      'ai.knowledge_status',
      'ai.knowledge_status',
    ]);
    expect(audit.every((a) => a.reason === REASON && a.entity_id === v2.id)).toBe(true);

    await step(sup, 'retired').expect(200);
    expect(await knowledge.get('material', 'oak')).toBeNull();
  });
});
