import { randomUUID } from 'node:crypto';
import { getTableColumns, getTableName } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { LIBRARY_HOLDER_USER_ID } from './index';
import { seed } from './migrator';
import * as schema from './schema';
import { createTempDatabase } from './testing/temp-database';

/**
 * G-05 (migration 0071, seed 068): the collections tables mirror `schema.ts`; exactly one item
 * source; slugs unique per family and per parent; the write guard (unpublished, member post,
 * licence without display, AI concept without the label) and the read view (expiry, withdrawal,
 * dates, unpublished collection) both refuse; the seed creates the launch taxonomy as draft.
 */
type Temp = Awaited<ReturnType<typeof createTempDatabase>>;
let temp: Temp;
let staffId: string;

beforeAll(async () => {
  temp = await createTempDatabase();
  await seed(temp.sql);
  const [s] = await temp.sql<{ id: string }[]>`
    INSERT INTO staff (email, name, role) VALUES ('curator@example.test', 'Curator', 'ops') RETURNING id`;
  staffId = s!.id;
});
afterAll(async () => {
  await temp?.drop?.();
});

async function source(): Promise<string> {
  const [s] = await temp.sql<{ id: string }[]>`
    INSERT INTO content_sources (channel, name) VALUES ('tatva_editorial', ${`Tatva ${randomUUID()}`}) RETURNING id`;
  return s!.id;
}

async function licence(sourceId: string, o: { display?: boolean; expiresAt?: string | null } = {}) {
  const [l] = await temp.sql<{ id: string }[]>`
    INSERT INTO content_licences (source_id, licence_type, rights_holder, allowed_display,
                                  allowed_commercial, allowed_edit, attribution_required,
                                  attribution_text, starts_at, expires_at, review_due_at)
    VALUES (${sourceId}, 'tatva-assignment', 'Tatva Environment', ${o.display ?? true}, true, false, true,
            'Photo: Tatva', ${new Date(Date.now() - 86_400_000).toISOString()}, ${o.expiresAt ?? null},
            ${new Date(Date.now() + 180 * 86_400_000).toISOString()})
    RETURNING id`;
  return l!.id;
}

async function file(kind: 'tatva_owned' | 'ai_output' = 'tatva_owned'): Promise<string> {
  const id = randomUUID();
  await temp.sql`
    INSERT INTO files (id, owner_user_id, purpose, storage_key, mime, size_bytes, width, height, scan_status,
                       moderation_status, exif_stripped, upload_completed_at, source_kind, rights, variants)
    VALUES (${id}, ${LIBRARY_HOLDER_USER_ID}, 'library_asset', ${`files/${id}/original.jpg`}, 'image/jpeg', 1000,
            2400, 1600, 'clean', 'approved', true, now(), ${kind},
            ${kind === 'tatva_owned' ? '{"licence_id":"tatva-assignment"}' : null}::jsonb,
            ${JSON.stringify({ display: `files/${id}/display.jpg` })}::jsonb)`;
  return id;
}

/** A published library design with its asset; `display` false makes the licence non-displayable. */
async function libraryDesign(o: { display?: boolean; status?: string } = {}) {
  const src = await source();
  const lic = await licence(src, { display: o.display });
  const f = await file();
  const [d] = await temp.sql<{ id: string }[]>`
    INSERT INTO studio_designs (source_kind, file_id, category_id, title, attribution, status, published_at)
    VALUES ('licensed', ${f}, (SELECT id FROM studio_categories WHERE slug = 'modular-kitchens'),
            'A sage L-shaped kitchen', '{"label":"tatva_editorial"}'::jsonb, 'published', now())
    RETURNING id`;
  const [a] = await temp.sql<{ id: string }[]>`
    INSERT INTO library_assets (status, source_id, licence_id, file_id, title, category_id, checklist,
                                studio_design_id, published_at)
    VALUES (${o.status ?? 'published'}::library_asset_status, ${src}, ${lic}, ${f}, 'A sage L-shaped kitchen',
            (SELECT id FROM studio_categories WHERE slug = 'modular-kitchens'), '{}'::jsonb, ${d!.id}, now())
    RETURNING id`;
  return { design: d!.id, asset: a!.id, licence: lic, file: f };
}

async function aiDesign(): Promise<string> {
  const f = await file('ai_output');
  const [d] = await temp.sql<{ id: string }[]>`
    INSERT INTO studio_designs (source_kind, file_id, category_id, title, attribution, status, published_at)
    VALUES ('ai_concept', ${f}, (SELECT id FROM studio_categories WHERE slug = 'pooja-corners'),
            'An AI pooja corner concept', '{"label":"ai_concept"}'::jsonb, 'published', now())
    RETURNING id`;
  return d!.id;
}

async function collection(
  status = 'live',
  slug = `c-${randomUUID().slice(0, 8)}`,
): Promise<string> {
  const [c] = await temp.sql<{ id: string }[]>`
    INSERT INTO collections (slug, title, status, published_at, created_by_staff_id)
    VALUES (${slug}, 'Sage kitchens', ${status}, ${status === 'draft' ? null : new Date().toISOString()}, ${staffId})
    RETURNING id`;
  return c!.id;
}

const addDesign = (collectionId: string, designId: string, madeWithAi = false) =>
  temp.sql<{ id: string }[]>`
    INSERT INTO collection_items (collection_id, studio_design_id, position, made_with_ai, added_by_staff_id)
    VALUES (${collectionId}, ${designId}, 0, ${madeWithAi}, ${staffId}) RETURNING id`;

const visible = async (itemId: string) =>
  (await temp.sql`SELECT 1 FROM collection_items_visible WHERE item_id = ${itemId}`).length === 1;

describe('schema parity (0071)', () => {
  it('mirrors every column of the five tables in schema.ts', async () => {
    for (const table of [
      schema.taxonomyNodes,
      schema.collectionSpecFields,
      schema.collections,
      schema.collectionItems,
      schema.collectionItemNodes,
    ]) {
      const name = getTableName(table);
      const rows = await temp.sql<{ column_name: string }[]>`
        SELECT column_name FROM information_schema.columns WHERE table_schema = 'public' AND table_name = ${name}`;
      expect(
        Object.values(getTableColumns(table) as Record<string, { name: string }>)
          .map((c) => c.name)
          .sort(),
      ).toEqual(rows.map((r) => r.column_name).sort());
    }
    expect(schema.M38_COLLECTION_TABLES).toHaveLength(5);
  });
});

describe('constraints', () => {
  it('an item needs exactly one source', async () => {
    const c = await collection();
    const lib = await libraryDesign();
    await expect(
      temp.sql`INSERT INTO collection_items (collection_id, position, added_by_staff_id) VALUES (${c}, 0, ${staffId})`,
    ).rejects.toThrow(/collection_items_source_ck/);
    await expect(
      temp.sql`INSERT INTO collection_items (collection_id, studio_design_id, library_asset_id, position, added_by_staff_id)
               VALUES (${c}, ${lib.design}, ${lib.asset}, 0, ${staffId})`,
    ).rejects.toThrow(/collection_items_source_ck/);
  });

  it('slugs are unique within a family at the top and among siblings, and a clash fails loudly', async () => {
    await expect(
      temp.sql`INSERT INTO taxonomy_nodes (kind, slug, title) VALUES ('rooms', 'kitchen', 'Kitchen again')`,
    ).rejects.toThrow(/taxonomy_nodes_root_slug_uq/);
    // The same slug in another family, or under another parent, is fine.
    await temp.sql`INSERT INTO taxonomy_nodes (kind, slug, title) VALUES ('guides', 'kitchen', 'Kitchen guides')`;
    const [kitchen] = await temp.sql<{ id: string }[]>`
      SELECT id FROM taxonomy_nodes WHERE kind = 'rooms' AND slug = 'kitchen' AND parent_id IS NULL`;
    await expect(
      temp.sql`INSERT INTO taxonomy_nodes (kind, slug, title, parent_id) VALUES ('rooms', 'island', 'Island', ${kitchen!.id})`,
    ).rejects.toThrow(/taxonomy_nodes_child_slug_uq/);
    await expect(
      temp.sql`INSERT INTO taxonomy_nodes (kind, slug, title) VALUES ('kitchens', 'x', 'X')`,
    ).rejects.toThrow(/taxonomy_nodes_kind_ck/);
  });

  it('only a retired node names a replacement', async () => {
    const [n] = await temp.sql<{ id: string }[]>`
      INSERT INTO taxonomy_nodes (kind, slug, title) VALUES ('styles', 'old-style', 'Old style') RETURNING id`;
    const [r] = await temp.sql<
      { id: string }[]
    >`SELECT id FROM taxonomy_nodes WHERE kind = 'styles' AND slug = 'japandi'`;
    await expect(
      temp.sql`UPDATE taxonomy_nodes SET replacement_id = ${r!.id} WHERE id = ${n!.id}`,
    ).rejects.toThrow(/taxonomy_nodes_retired_ck/);
    await temp.sql`UPDATE taxonomy_nodes SET status = 'retired', replacement_id = ${r!.id} WHERE id = ${n!.id}`;
  });
});

describe('the write guard (trigger)', () => {
  it('refuses a licence without display, an unpublished design, a member post and an unlabelled AI concept', async () => {
    const c = await collection();
    const noDisplay = await libraryDesign({ display: false });
    await expect(addDesign(c, noDisplay.design)).rejects.toThrow(/LICENCE_NOT_DISPLAYABLE/);
    await expect(
      temp.sql`INSERT INTO collection_items (collection_id, library_asset_id, position, added_by_staff_id)
               VALUES (${c}, ${noDisplay.asset}, 0, ${staffId})`,
    ).rejects.toThrow(/LICENCE_NOT_DISPLAYABLE/);
    const draft = await libraryDesign();
    await temp.sql`UPDATE studio_designs SET status = 'hidden' WHERE id = ${draft.design}`;
    await expect(addDesign(c, draft.design)).rejects.toThrow(/COLLECTION_ITEM_NOT_PUBLISHED/);
    const ai = await aiDesign();
    await expect(addDesign(c, ai, false)).rejects.toThrow(/COLLECTION_ITEM_AI_LABEL/);
    const [ok] = await addDesign(c, ai, true);
    expect(ok!.id).toBeTruthy();
    await expect(
      temp.sql`UPDATE collection_items SET made_with_ai = false WHERE id = ${ok!.id}`,
    ).rejects.toThrow(/COLLECTION_ITEM_AI_LABEL/);
  });

  it('accepts a displayable library design by either reference', async () => {
    const c = await collection();
    const lib = await libraryDesign();
    const [byDesign] = await addDesign(c, lib.design);
    const [byAsset] = await temp.sql<{ id: string }[]>`
      INSERT INTO collection_items (collection_id, library_asset_id, position, added_by_staff_id)
      VALUES (${await collection()}, ${lib.asset}, 0, ${staffId}) RETURNING id`;
    expect(await visible(byDesign!.id)).toBe(true);
    expect(await visible(byAsset!.id)).toBe(true);
  });
});

describe('the read rule (view)', () => {
  it('hides items when the asset expires or is removed, the design is hidden, or the collection is not live', async () => {
    const c = await collection();
    const lib = await libraryDesign();
    const [item] = await addDesign(c, lib.design);
    expect(await visible(item!.id)).toBe(true);
    // Licence terms are immutable (a new licence is a re-link); the asset's own expiry hides at once.
    await temp.sql`UPDATE library_assets SET expires_at = now() - interval '1 minute' WHERE id = ${lib.asset}`;
    expect(await visible(item!.id)).toBe(false);
    await temp.sql`UPDATE library_assets SET expires_at = NULL WHERE id = ${lib.asset}`;
    expect(await visible(item!.id)).toBe(true);
    await temp.sql`UPDATE library_assets SET status = 'removed', removed_at = now() WHERE id = ${lib.asset}`;
    expect(await visible(item!.id)).toBe(false);
    await temp.sql`UPDATE library_assets SET status = 'published', removed_at = NULL WHERE id = ${lib.asset}`;
    expect(await visible(item!.id)).toBe(true);
    await temp.sql`UPDATE studio_designs SET status = 'hidden' WHERE id = ${lib.design}`;
    expect(await visible(item!.id)).toBe(false);
    await temp.sql`UPDATE studio_designs SET status = 'published' WHERE id = ${lib.design}`;
    await temp.sql`UPDATE collections SET status = 'unpublished', unpublished_at = now() WHERE id = ${c}`;
    expect(await visible(item!.id)).toBe(false);
  });

  it('a seasonal collection shows only inside its dates', async () => {
    const [c] = await temp.sql<{ id: string }[]>`
      INSERT INTO collections (slug, title, kind, status, published_at, starts_at, ends_at, created_by_staff_id)
      VALUES ('diwali-lighting', 'Diwali lighting', 'seasonal', 'live', now(), now() + interval '1 day',
              now() + interval '10 days', ${staffId})
      RETURNING id`;
    const [item] = await addDesign(c!.id, (await libraryDesign()).design);
    expect(await visible(item!.id)).toBe(false);
    await temp.sql`UPDATE collections SET starts_at = now() - interval '1 day' WHERE id = ${c!.id}`;
    expect(await visible(item!.id)).toBe(true);
  });
});

describe('seed 068', () => {
  it('creates the launch taxonomy as draft, with children and spec fields, and no budget node', async () => {
    const rows = await temp.sql<{ kind: string; roots: number; children: number }[]>`
      SELECT kind, count(*) FILTER (WHERE parent_id IS NULL)::int AS roots,
             count(*) FILTER (WHERE parent_id IS NOT NULL)::int AS children
        FROM taxonomy_nodes WHERE status = 'draft' AND kind <> 'guides' AND slug <> 'old-style'
       GROUP BY kind ORDER BY kind`;
    expect(Object.fromEntries(rows.map((r) => [r.kind, [r.roots, r.children]]))).toEqual({
      colours: [10, 0],
      homes: [10, 0],
      materials: [15, 0],
      modular: [6, 4],
      rooms: [11, 8],
      styles: [18, 0],
      surfaces: [10, 4],
    });
    const [live] = await temp.sql<
      { n: number }[]
    >`SELECT count(*)::int AS n FROM taxonomy_nodes WHERE status = 'live'`;
    expect(live!.n).toBe(0);
    const [kitchen] = await temp.sql<{ n: number; cat: string | null; syn: string[] }[]>`
      SELECT (SELECT count(*)::int FROM collection_spec_fields f WHERE f.node_id = n.id) AS n,
             (SELECT slug FROM studio_categories WHERE id = n.studio_category_id) AS cat, n.synonyms AS syn
        FROM taxonomy_nodes n WHERE kind = 'rooms' AND slug = 'kitchen' AND parent_id IS NULL`;
    expect(kitchen).toEqual({ n: 11, cat: 'modular-kitchens', syn: ['rasoi', 'modular kitchen'] });
    const [pooja] = await temp.sql<{ syn: string[] }[]>`
      SELECT synonyms AS syn FROM taxonomy_nodes WHERE kind = 'modular' AND slug = 'pooja-room'`;
    expect(pooja!.syn).toContain('mandir');
    const [japandi] = await temp.sql<{ style: string | null }[]>`
      SELECT (SELECT slug FROM styles WHERE id = n.style_id) AS style FROM taxonomy_nodes n WHERE kind = 'styles' AND slug = 'japandi'`;
    expect(japandi!.style).toBe('japandi');
    const [greens] = await temp.sql<{ tag: string | null }[]>`
      SELECT (SELECT slug FROM tags WHERE id = n.tag_id) AS tag FROM taxonomy_nodes n WHERE kind = 'colours' AND slug = 'greens'`;
    expect(greens!.tag).toBe('sage');
  });

  it('search text v2 adds node titles and synonyms of collection items', async () => {
    const c = await collection();
    const lib = await libraryDesign();
    const [item] = await addDesign(c, lib.design);
    await temp.sql`
      INSERT INTO collection_item_nodes (item_id, node_id)
      SELECT ${item!.id}, id FROM taxonomy_nodes WHERE kind = 'modular' AND slug = 'pooja-room'`;
    const [t] = await temp.sql<{ t: string }[]>`SELECT studio_search_text(${lib.design}) AS t`;
    expect(t!.t).toContain('pooja room');
    expect(t!.t).toContain('mandir');
  });
});

describe('J-15 guard (G-05 task 4)', () => {
  it('a collection cover counts as owned, so the purge keeps its bytes', async () => {
    const f = await file();
    const [before] = await temp.sql<
      { owned: boolean }[]
    >`SELECT ai_file_is_owned_by_project(${f}) AS owned`;
    expect(before!.owned).toBe(false);
    await temp.sql`
      INSERT INTO collections (slug, title, cover_file_id, created_by_staff_id)
      VALUES ('with-cover', 'With a cover', ${f}, ${staffId})`;
    const [after] = await temp.sql<
      { owned: boolean }[]
    >`SELECT ai_file_is_owned_by_project(${f}) AS owned`;
    expect(after!.owned).toBe(true);
  });
});
