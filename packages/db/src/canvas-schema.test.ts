import { getTableColumns, getTableName } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { seed } from './migrator';
import * as schema from './schema';
import { createTempDatabase } from './testing/temp-database';

/** G-13 (0076, 0077, seed 075): parity, the type and props checks, the asset FK, the file guard, the seed. */
type Temp = Awaited<ReturnType<typeof createTempDatabase>>;
let temp: Temp;
let owner: string;
let doc: string;

beforeAll(async () => {
  temp = await createTempDatabase();
  await seed(temp.sql);
  const [u] = await temp.sql<{ id: string }[]>`
    INSERT INTO users (phone, name, status, active_role) VALUES ('+919800014001', 'Asha', 'active', 'homeowner') RETURNING id`;
  owner = u!.id;
  const [d] = await temp.sql<
    { id: string }[]
  >`INSERT INTO canvas_documents (owner_user_id, title) VALUES (${owner}, 'C') RETURNING id`;
  doc = d!.id;
});
afterAll(async () => {
  await temp?.drop?.();
});

describe('0077', () => {
  it('mirrors both tables and lists them; canvas_asset is a file purpose', async () => {
    for (const table of [schema.canvasDocuments, schema.canvasElements]) {
      const cols = (
        await temp.sql<{ c: string }[]>`
        SELECT column_name AS c FROM information_schema.columns WHERE table_name = ${getTableName(table)}`
      ).map((r) => r.c);
      const mirrored: string[] = Object.values(getTableColumns(table)).map(
        (c: { name: string }) => c.name,
      );
      expect(mirrored.sort()).toEqual(cols.sort());
    }
    expect(schema.M41_CANVAS_TABLES).toEqual(['canvas_documents', 'canvas_elements']);
    const [p] = await temp.sql<
      { ok: boolean }[]
    >`SELECT 'canvas_asset' = ANY (enum_range(NULL::file_purpose)::text[]) AS ok`;
    expect(p!.ok).toBe(true);
  });

  it('checks type, props size, kind and board link; elements cascade with the document', async () => {
    const add = (type: string, props = '{}') =>
      temp.sql`INSERT INTO canvas_elements (document_id, type, z, x, y, w, h, props, created_by)
               VALUES (${doc}, ${type}, 1, 0, 0, 1, 1, ${props}::jsonb, ${owner})`;
    await expect(add('photo')).rejects.toThrow(/canvas_elements_type_ck/);
    await expect(add('text', JSON.stringify({ text: 'x'.repeat(17000) }))).rejects.toThrow(
      /canvas_elements_props_ck/,
    );
    await add('sticky', '{"text":"hi"}');
    await expect(
      temp.sql`INSERT INTO canvas_documents (owner_user_id, title, kind) VALUES (${owner}, 'K', 'scroll')`,
    ).rejects.toThrow(/canvas_documents_kind_ck/);
    const [b] = await temp.sql<
      { id: string }[]
    >`INSERT INTO boards (owner_user_id, name) VALUES (${owner}, 'B') RETURNING id`;
    await expect(
      temp.sql`INSERT INTO canvas_documents (owner_user_id, title, source_board_id) VALUES (${owner}, 'K', ${b!.id})`,
    ).rejects.toThrow(/canvas_documents_board_ck/);
    const [d2] = await temp.sql<
      { id: string }[]
    >`INSERT INTO canvas_documents (owner_user_id, title) VALUES (${owner}, 'Gone') RETURNING id`;
    await temp.sql`INSERT INTO canvas_elements (document_id, type, z, x, y, w, h, created_by) VALUES (${d2!.id}, 'shape', 1, 0, 0, 1, 1, ${owner})`;
    await temp.sql`DELETE FROM canvas_documents WHERE id = ${d2!.id}`;
    const [n] = await temp.sql<
      { n: number }[]
    >`SELECT count(*)::int AS n FROM canvas_elements WHERE document_id = ${d2!.id}`;
    expect(n!.n).toBe(0);
  });

  it("the file guard counts a live element's picture; the seed stores the switch off and the limits", async () => {
    const [f] = await temp.sql<{ id: string }[]>`
      INSERT INTO files (owner_user_id, purpose, storage_key, mime, size_bytes) VALUES (${owner}, 'canvas_asset', 'k', 'image/png', 1) RETURNING id`;
    const owned = async () =>
      (await temp.sql<{ v: boolean }[]>`SELECT ai_file_is_owned_by_project(${f!.id}) AS v`)[0]!.v;
    expect(await owned()).toBe(false);
    await temp.sql`INSERT INTO canvas_elements (document_id, type, z, x, y, w, h, file_id, created_by) VALUES (${doc}, 'image', 2, 0, 0, 1, 1, ${f!.id}, ${owner})`;
    expect(await owned()).toBe(true);
    const rows = Object.fromEntries(
      (
        await temp.sql<{ key: string; value: unknown }[]>`
      SELECT key, value FROM settings WHERE key IN ('features.canvas_web', 'canvas.limits')`
      ).map((r) => [r.key, r.value]),
    );
    expect(rows).toEqual({
      'features.canvas_web': { enabled: false },
      'canvas.limits': { elements_per_document: 2000, ops_per_batch: 200, props_bytes: 16384 },
    });
  });
});
