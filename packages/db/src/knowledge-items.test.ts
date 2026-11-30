import { getTableColumns } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { seed } from './migrator';
import { M44_KNOWLEDGE_TABLES, knowledgeItems } from './schema';
import { createTempDatabase } from './testing/temp-database';

/** Migration 0089 and seed 094: the Tatva knowledge engine (AI3-04). */
type TempDb = Awaited<ReturnType<typeof createTempDatabase>>;
let temp: TempDb;
let staffId: string;
beforeAll(async () => {
  temp = await createTempDatabase();
  const [s] = await temp.sql<{ id: string }[]>`
    INSERT INTO staff (email, name, role) VALUES ('knowledge@example.test', 'Knowledge', 'ops') RETURNING id`;
  staffId = s!.id;
});
afterAll(async () => temp?.drop());

const item = (
  key: string,
  version: number,
  opts: { status?: string; region?: string | null; reviewer?: string | null; tags?: string[] } = {},
) => temp.sql`
  INSERT INTO knowledge_items (kind, key, region, version, title, body, basis, tags, status,
                               source_kind, reviewed_by, reviewed_at)
  VALUES ('principle', ${key}, ${opts.region ?? null}, ${version}, 'Test note', 'A calm test body',
          'assumption', ${opts.tags ?? []}, ${opts.status ?? 'draft'}::ai_rule_status, 'staff',
          ${opts.reviewer ?? null}, ${opts.reviewer ? new Date().toISOString() : null})`;

describe('0089 knowledge items', () => {
  it('seeds the material, palette, style and lighting rows active with basis assumption', async () => {
    const rows = await temp.sql<{ kind: string; n: number }[]>`
      SELECT kind::text, count(*)::int AS n FROM knowledge_items
       WHERE status = 'active' AND basis = 'assumption' AND source_kind = 'seed' AND version = 1
       GROUP BY kind ORDER BY kind::text`;
    const by = Object.fromEntries(rows.map((r) => [r.kind, r.n]));
    expect(by.palette).toBe(5);
    expect(by.style).toBe(15);
    expect(by.lighting).toBe(15);
    expect(by.material).toBeGreaterThan(20);
    const [total] = await temp.sql<{ n: number }[]>`SELECT count(*)::int AS n FROM knowledge_items`;
    expect(total!.n).toBe(Object.values(by).reduce((a, b) => a + b, 0));
    const [oak] = await temp.sql<{ budget_band: string; materials: string[]; region: null }[]>`
      SELECT budget_band, materials, region FROM knowledge_items WHERE kind = 'material' AND key = 'oak'`;
    expect(oak).toEqual({ budget_band: 'mid', materials: ['oak'], region: null });
  });

  it('fills the generated tsv over title, body and tags, and it is searchable', async () => {
    const hits = await temp.sql<{ key: string }[]>`
      SELECT key FROM knowledge_items
       WHERE kind = 'style' AND tsv @@ websearch_to_tsquery('english', 'japandi')`;
    expect(hits.map((h) => h.key)).toEqual(['japandi']);
    await item('tag-only', 1, { tags: ['zellige'] });
    const [t] = await temp.sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM knowledge_items
       WHERE key = 'tag-only' AND tsv @@ websearch_to_tsquery('english', 'zellige')`;
    expect(t!.n).toBe(1);
    await expect(
      temp.sql`UPDATE knowledge_items SET tsv = ''::tsvector WHERE key = 'tag-only'`,
    ).rejects.toThrow(/can only be updated to DEFAULT/);
  });

  it('is idempotent and never undoes a staff change', async () => {
    const [before] = await temp.sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM knowledge_items WHERE source_kind = 'seed'`;
    await temp.sql`UPDATE knowledge_items SET status = 'retired' WHERE kind = 'material' AND key = 'oak'`;
    await seed(temp.sql);
    const [oak] = await temp.sql<{ status: string }[]>`
      SELECT status::text FROM knowledge_items WHERE kind = 'material' AND key = 'oak'`;
    expect(oak!.status).toBe('retired');
    const [after] = await temp.sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM knowledge_items WHERE source_kind = 'seed'`;
    expect(after!.n).toBe(before!.n);
  });

  it('keeps one active version per kind, key and region, null region included', async () => {
    await item('one-active', 1, { status: 'active', reviewer: staffId });
    await expect(item('one-active', 2, { status: 'active', reviewer: staffId })).rejects.toThrow(
      /knowledge_items_one_active_uq/,
    );
    await item('one-active', 2, { status: 'active', reviewer: staffId, region: 'IN-HR' });
    await expect(item('one-active', 1)).rejects.toThrow(/knowledge_items_key_uq/);
  });

  it('needs a reviewer past tested for staff rows, and checks key, region, band and text', async () => {
    await expect(item('no-reviewer', 1, { status: 'approved' })).rejects.toThrow(
      /knowledge_items_reviewer_ck/,
    );
    await expect(item('Bad Key', 1)).rejects.toThrow(/knowledge_items_key_ck/);
    await expect(item('bad-region', 1, { region: 'india' })).rejects.toThrow(
      /knowledge_items_region_ck/,
    );
    await expect(item('bad-version', 0)).rejects.toThrow(/knowledge_items_version_ck/);
    await expect(
      temp.sql`UPDATE knowledge_items SET budget_band = 'luxury' WHERE key = 'tag-only'`,
    ).rejects.toThrow(/knowledge_items_band_ck/);
    await expect(
      temp.sql`UPDATE knowledge_items SET body = '' WHERE key = 'tag-only'`,
    ).rejects.toThrow(/knowledge_items_text_ck/);
  });

  it('is mirrored column for column in the Drizzle schema', async () => {
    expect(M44_KNOWLEDGE_TABLES).toEqual(['knowledge_items']);
    const rows = await temp.sql<{ column_name: string }[]>`
      SELECT column_name FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = 'knowledge_items'`;
    const drizzle = Object.values(getTableColumns(knowledgeItems)).map((c) => c.name);
    expect(drizzle.sort()).toEqual(rows.map((r) => r.column_name).sort());
  });

  it('lets the app read and write, the worker read, and the AI role read and insert', async () => {
    const grants = await temp.sql<{ grantee: string; privilege_type: string }[]>`
      SELECT grantee, privilege_type FROM information_schema.role_table_grants
       WHERE table_name = 'knowledge_items'
         AND grantee IN ('tatva_app', 'tatva_worker', 'tatva_ai', 'tatva_admin')
       ORDER BY grantee, privilege_type`;
    expect(grants).toEqual([
      { grantee: 'tatva_admin', privilege_type: 'INSERT' },
      { grantee: 'tatva_admin', privilege_type: 'SELECT' },
      { grantee: 'tatva_admin', privilege_type: 'UPDATE' },
      { grantee: 'tatva_ai', privilege_type: 'INSERT' },
      { grantee: 'tatva_ai', privilege_type: 'SELECT' },
      { grantee: 'tatva_app', privilege_type: 'INSERT' },
      { grantee: 'tatva_app', privilege_type: 'SELECT' },
      { grantee: 'tatva_app', privilege_type: 'UPDATE' },
      { grantee: 'tatva_worker', privilege_type: 'SELECT' },
    ]);
  });
});
