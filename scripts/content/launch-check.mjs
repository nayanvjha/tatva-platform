#!/usr/bin/env node
// G-09 task 7: the launch rights check, read only. Run against a database (local, or staging when
// the founder asks; never writes anything):
//   DATABASE_URL=postgres://... node scripts/content/launch-check.mjs
// Checks:
//   1. every live collection item (the one read rule, `collection_items_visible`) has a displayable
//      licence (library), an eligible professional photo (idea), or is an AI concept marked
//      "Made with AI";
//   2. no collection item's image came from a source on the never list (Pinterest, Instagram, Houzz);
//   3. no `files` row points at a third-party address (a storage key is a Tatva key, never a URL);
//   4. per live node: live items against the thin-page rule (`collections.min_live_items`, a target).
// Exit 1 when check 1, 2 or 3 finds a problem.

export const NEVER = /(pinterest|instagram|houzz)/i;

/** Runs the four checks with a postgres.js `sql`; returns the report. */
export async function runChecks(sql) {
  const [{ min }] = await sql`
    SELECT coalesce((SELECT (value #>> '{}')::int FROM settings WHERE key = 'collections.min_live_items'), 12) AS min`;
  const unlabelled = await sql`
    SELECT v.item_id, v.source_kind FROM collection_items_visible v
     WHERE (v.source_kind = 'ai_concept' AND NOT v.made_with_ai)
        OR (v.source_kind = 'licensed' AND v.licence_id IS NULL)
        OR (v.source_kind = 'idea' AND v.professional_id IS NULL)
        OR v.source_kind NOT IN ('ai_concept', 'licensed', 'idea')`;
  const never = await sql`
    SELECT ci.id AS item_id, cs.name FROM collection_items ci
      LEFT JOIN library_assets la0 ON la0.id = ci.library_asset_id
      JOIN studio_designs d ON d.id = coalesce(ci.studio_design_id, la0.studio_design_id)
      JOIN library_assets la ON la.studio_design_id = d.id
      JOIN content_sources cs ON cs.id = la.source_id
     WHERE cs.name ~* '(pinterest|instagram|houzz)'`;
  const external = await sql`SELECT id FROM files WHERE storage_key ~* '^(https?:)?//' LIMIT 50`;
  const nodes = await sql`
    SELECT CASE WHEN p.id IS NULL THEN n.kind || '/' || n.slug ELSE p.kind || '/' || p.slug || '/' || n.slug END AS path,
           n.status,
           (SELECT count(DISTINCT v.design_id)::int FROM collection_items_visible v
              JOIN collection_item_nodes cin ON cin.item_id = v.item_id
             WHERE cin.node_id = n.id OR cin.node_id IN (SELECT c.id FROM taxonomy_nodes c WHERE c.parent_id = n.id)) AS live_items
      FROM taxonomy_nodes n LEFT JOIN taxonomy_nodes p ON p.id = n.parent_id
     WHERE n.status <> 'retired'
     ORDER BY 1`;
  return {
    min_live_items: Number(min),
    unlabelled: unlabelled.map((r) => ({ ...r })),
    never_list: never.map((r) => ({ ...r })),
    external_files: external.map((r) => r.id),
    nodes: nodes.map((r) => ({
      path: r.path,
      status: r.status,
      live_items: Number(r.live_items),
      meets_rule: Number(r.live_items) >= Number(min),
    })),
  };
}

export function ok(report) {
  return (
    report.unlabelled.length === 0 &&
    report.never_list.length === 0 &&
    report.external_files.length === 0
  );
}

async function main() {
  const url = process.env.DATABASE_URL;
  if (!url) {
    console.error('Set DATABASE_URL (read only use). Nothing was checked.');
    process.exit(2);
  }
  const { default: postgres } = await import('postgres');
  const sql = postgres(url, { max: 1, onnotice: () => undefined });
  try {
    await sql`SET default_transaction_read_only = on`;
    const r = await runChecks(sql);
    const live = r.nodes.filter((n) => n.status === 'live');
    console.log(
      `Rights check: ${r.unlabelled.length} unlabelled or unlicensed live items, ${r.never_list.length} from never-list sources, ${r.external_files.length} external file addresses.`,
    );
    console.log(
      `Nodes: ${r.nodes.length} (live ${live.length}); thin-page rule ${r.min_live_items} live items (a target).`,
    );
    for (const n of r.nodes)
      console.log(
        `  ${n.status.padEnd(7)} ${String(n.live_items).padStart(3)} ${n.meets_rule ? 'meets' : 'below'}  ${n.path}`,
      );
    process.exit(ok(r) ? 0 : 1);
  } finally {
    await sql.end({ timeout: 5 });
  }
}

if (import.meta.url === `file://${process.argv[1]}`) main();
