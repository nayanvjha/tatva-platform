import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { LIBRARY_HOLDER_USER_ID } from '@tatva/db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from './harness';

/**
 * G-09 task 7: the launch rights check (`scripts/content/launch-check.mjs`) on a real database:
 * a live library item passes; a never-list source cannot even be registered; a file whose storage
 * key is a third-party address is reported; per-node counts against the thin-page rule.
 */
interface Report {
  min_live_items: number;
  unlabelled: unknown[];
  never_list: unknown[];
  external_files: string[];
  nodes: { path: string; status: string; live_items: number; meets_rule: boolean }[];
}
let h: Harness;
let check: { runChecks: (sql: unknown) => Promise<Report>; ok: (r: Report) => boolean };

beforeAll(async () => {
  h = await createHarness({ valkeyDb: 14 });
  check = (await import(
    join(__dirname, '../../../scripts/content/launch-check.mjs')
  )) as typeof check;
});
afterAll(async () => {
  await h?.close();
});

describe('launch rights check (G-09)', () => {
  it('passes a live, licensed item filed under a node, and counts it', async () => {
    const [staff] = await h.db.sql<
      { id: string }[]
    >`INSERT INTO staff (email, name, role) VALUES ('rights@example.test', 'R', 'ops') RETURNING id`;
    const [src] = await h.db.sql<
      { id: string }[]
    >`INSERT INTO content_sources (channel, name) VALUES ('tatva_editorial', 'Tatva editorial') RETURNING id`;
    const [lic] = await h.db.sql<{ id: string }[]>`
      INSERT INTO content_licences (source_id, licence_type, rights_holder, allowed_commercial, allowed_edit, attribution_required,
                                    attribution_text, starts_at, review_due_at)
      VALUES (${src!.id}, 'tatva-assignment', 'Tatva', true, false, true, 'Tatva', now() - interval '1 day', now() + interval '90 days') RETURNING id`;
    const f = randomUUID();
    await h.db.sql`
      INSERT INTO files (id, owner_user_id, purpose, storage_key, mime, size_bytes, scan_status, moderation_status, exif_stripped,
                         upload_completed_at, source_kind, rights, variants)
      VALUES (${f}, ${LIBRARY_HOLDER_USER_ID}, 'library_asset', ${`files/${f}/o.jpg`}, 'image/jpeg', 1, 'clean', 'approved', true, now(),
              'tatva_owned', '{"licence_id":"tatva-assignment"}'::jsonb,
              ${JSON.stringify({ display: `files/${f}/display.jpg` })}::jsonb)`;
    const [d] = await h.db.sql<{ id: string }[]>`
      INSERT INTO studio_designs (source_kind, file_id, category_id, title, attribution, status, published_at)
      VALUES ('licensed', ${f}, (SELECT id FROM studio_categories WHERE slug = 'pooja-corners'), 'A teak pooja unit',
              '{"label":"tatva_editorial"}'::jsonb, 'published', now()) RETURNING id`;
    await h.db.sql`
      INSERT INTO library_assets (status, source_id, licence_id, file_id, title, category_id, checklist, studio_design_id, published_at)
      VALUES ('published', ${src!.id}, ${lic!.id}, ${f}, 'A teak pooja unit', (SELECT id FROM studio_categories WHERE slug = 'pooja-corners'),
              '{}'::jsonb, ${d!.id}, now())`;
    const [c] = await h.db.sql<{ id: string }[]>`
      INSERT INTO collections (slug, title, status, published_at, created_by_staff_id) VALUES ('pooja', 'Pooja', 'live', now(), ${staff!.id}) RETURNING id`;
    const [item] = await h.db.sql<{ id: string }[]>`
      INSERT INTO collection_items (collection_id, studio_design_id, position, added_by_staff_id) VALUES (${c!.id}, ${d!.id}, 0, ${staff!.id}) RETURNING id`;
    await h.db.sql`
      INSERT INTO collection_item_nodes (item_id, node_id) SELECT ${item!.id}, id FROM taxonomy_nodes WHERE kind = 'modular' AND slug = 'pooja-room'`;
    const r = await check.runChecks(h.db.sql);
    expect(check.ok(r)).toBe(true);
    expect(r.nodes.find((n) => n.path === 'modular/pooja-room')).toEqual({
      path: 'modular/pooja-room',
      status: 'draft',
      live_items: 1,
      meets_rule: false,
    });
  });

  it('a never-list source cannot be registered, so no item can come from one', async () => {
    await expect(
      h.db
        .sql`INSERT INTO content_sources (channel, name) VALUES ('licensed_provider', 'Pinterest boards')`,
    ).rejects.toThrow(/content_sources_never_ck/);
  });

  it('reports a file whose storage key is a third-party address', async () => {
    const f = randomUUID();
    await h.db.sql`
      INSERT INTO files (id, owner_user_id, purpose, storage_key, mime, size_bytes)
      VALUES (${f}, ${LIBRARY_HOLDER_USER_ID}, 'library_asset', 'https://example.com/photo.jpg', 'image/jpeg', 1)`;
    const r = await check.runChecks(h.db.sql);
    expect(r.external_files).toContain(f);
    expect(check.ok(r)).toBe(false);
    await h.db.sql`DELETE FROM files WHERE id = ${f}`;
  });
});
