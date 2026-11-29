import { Inject, Injectable } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { designSlug } from '@tatva/contracts';
import type {
  CollectionDetailResponse,
  CollectionFacets,
  CollectionItemCard,
  CollectionItemDetail,
  CollectionItemsQuery,
  CollectionItemsResponse,
  CollectionListQuery,
  CollectionListResponse,
  CollectionsHome,
  CollectionSummary,
  DesignViewRequest,
  HomeSectionKey,
  SaveToBoardRequest,
  SaveToBoardResult,
  TaxonomyKind,
  TaxonomyNode,
  TaxonomyNodeTree,
  TaxonomyNodesQuery,
} from '@tatva/contracts';
import type { DbHandle } from '@tatva/db';
import type { Redis } from 'ioredis';
import { decodeCursor, encodeCursor, inputHash } from '../../common/pagination/cursor';
import { ApiError } from '../../common/errors/api-error';
import { ENV, type Env } from '../../config/env';
import { DB, VALKEY } from '../../infra/infra.module';
import { FeatureFlagsService } from '../settings/feature-flags.service';
import { SETTING } from '../settings/keys';
import { SettingsService } from '../settings/settings.service';
import {
  CARD_COLUMNS,
  facetQuery,
  filtersFrom,
  itemsQuery,
  type ItemFilters,
  type Position,
} from './collections.query';

/** J-54 writes the Trending ranking here (design ids, best first); absent below the threshold. */
export const TRENDING_KEY = 'collections:trending:v1';

/** Facet counts are cached briefly (07 section 11 rule 2): a minute, keyed by collection and filters. */
export const FACET_TTL_S = 60;

interface NodeRow {
  id: string;
  kind: TaxonomyKind;
  slug: string;
  title: string;
  description: string | null;
  position: number;
  parent_id: string | null;
  status: 'draft' | 'live' | 'retired';
  replacement_id: string | null;
}

interface ItemRow {
  item_id: string;
  design_id: string;
  title: string;
  file_id: string;
  made_with_ai: boolean;
  source_kind: string;
  pinned: boolean;
  attribution_text: string | null;
  professional_id: string | null;
  professional_name: string | null;
  portfolio_image_id?: string | null;
  room_size?: string | null;
  style_title?: string | null;
  k1: number;
  k2: number;
  k3: number;
}

/**
 * G-05: the public collections reads (API_PLAN section 2). Every item passes the one read rule
 * (`collection_items_visible`). The whole module answers 404 FEATURE_OFF while
 * `features.design_collections` is off.
 */
@Injectable()
export class CollectionsService {
  private readonly cursorKey: Buffer | null;

  constructor(
    @Inject(DB) private readonly db: DbHandle,
    @Inject(VALKEY) private readonly valkey: Redis,
    @Inject(ENV) env: Env,
    private readonly features: FeatureFlagsService,
    private readonly settings: SettingsService,
  ) {
    this.cursorKey = env.DISCOVERY_CURSOR_KEY
      ? Buffer.from(env.DISCOVERY_CURSOR_KEY, 'base64')
      : null;
  }

  async assertOn(): Promise<void> {
    if (!(await this.features.isOn('design_collections'))) throw new ApiError('FEATURE_OFF');
  }

  private key(): Buffer {
    // Locally the key may be unset (D-P8-54); deployed environments refuse to boot without it.
    if (!this.cursorKey) throw new ApiError('SERVICE_UNAVAILABLE');
    return this.cursorKey;
  }

  private async nodes(): Promise<NodeRow[]> {
    return this.db.sql<NodeRow[]>`
      SELECT id, kind, slug, title, description, position, parent_id, status, replacement_id
        FROM taxonomy_nodes ORDER BY kind, position, slug`;
  }

  /** `kind/slug[/child]` for a node, from the full node list. */
  private static path(n: NodeRow, byId: Map<string, NodeRow>): string {
    const parent = n.parent_id ? byId.get(n.parent_id) : null;
    return parent ? `${parent.kind}/${parent.slug}/${n.slug}` : `${n.kind}/${n.slug}`;
  }

  async tree(q: TaxonomyNodesQuery): Promise<TaxonomyNodeTree> {
    await this.assertOn();
    const all = await this.nodes();
    const byId = new Map(all.map((n) => [n.id, n]));
    const leaf = (n: NodeRow) => ({
      id: n.id,
      kind: n.kind,
      slug: n.slug,
      path: CollectionsService.path(n, byId),
      title: n.title,
      description: n.description,
      position: n.position,
    });
    const data: TaxonomyNode[] = all
      .filter((n) => n.parent_id === null && n.status === 'live' && (!q.kind || n.kind === q.kind))
      .map((n) => ({
        ...leaf(n),
        children: all.filter((c) => c.parent_id === n.id && c.status === 'live').map(leaf),
      }));
    const retired = all
      .filter((n) => n.status === 'retired' && (!q.kind || n.kind === q.kind))
      .map((n) => {
        const r = n.replacement_id ? byId.get(n.replacement_id) : undefined;
        return {
          path: CollectionsService.path(n, byId),
          replacement_path: r && r.status === 'live' ? CollectionsService.path(r, byId) : null,
        };
      });
    return { data, retired };
  }

  /** A node by `kind/slug[/child]`, live only; a retired one answers its replacement (301 on the web). */
  private async nodeByPath(path: string): Promise<NodeRow> {
    const [kind, a, b] = path.split('/');
    const all = await this.nodes();
    const root = all.find((n) => n.kind === kind && n.slug === a && n.parent_id === null);
    const node = b ? all.find((n) => n.parent_id === root?.id && n.slug === b) : root;
    if (!node || node.status === 'draft') throw new ApiError('TAXONOMY_NODE_NOT_FOUND');
    if (node.status === 'retired') {
      const byId = new Map(all.map((n) => [n.id, n]));
      const r = node.replacement_id ? byId.get(node.replacement_id) : undefined;
      throw new ApiError('TAXONOMY_NODE_NOT_FOUND', {
        replacement: r && r.status === 'live' ? CollectionsService.path(r, byId) : null,
      });
    }
    return node;
  }

  private summarySql(where: string) {
    return `
      SELECT c.id, c.slug, c.title, c.dek, c.kind, c.cover_file_id, c.published_at, c.primary_node_id,
             (SELECT count(*)::int FROM collection_items_visible v WHERE v.collection_id = c.id) AS item_count,
             CASE WHEN n.id IS NULL THEN NULL
                  WHEN p.id IS NULL THEN n.kind || '/' || n.slug
                  ELSE p.kind || '/' || p.slug || '/' || n.slug END AS node_path
        FROM collections c
        LEFT JOIN taxonomy_nodes n ON n.id = c.primary_node_id AND n.status = 'live'
        LEFT JOIN taxonomy_nodes p ON p.id = n.parent_id
       WHERE c.status = 'live' AND c.published_at IS NOT NULL
         AND (c.starts_at IS NULL OR c.starts_at <= now()) AND (c.ends_at IS NULL OR c.ends_at > now())
         AND ${where}`;
  }

  private static summary(r: Record<string, unknown>): CollectionSummary {
    return {
      id: r.id as string,
      slug: r.slug as string,
      title: r.title as string,
      dek: (r.dek as string | null) ?? null,
      kind: r.kind as CollectionSummary['kind'],
      node_path: (r.node_path as string | null) ?? null,
      cover_file_id: (r.cover_file_id as string | null) ?? null,
      item_count: r.item_count as number,
      published_at: new Date(r.published_at as string).toISOString(),
    };
  }

  async list(q: CollectionListQuery): Promise<CollectionListResponse> {
    await this.assertOn();
    const key = this.key();
    const node = q.node ? await this.nodeByPath(q.node) : null;
    const hash = inputHash({ scope: 'collections', node: node?.id ?? null, kind: q.kind ?? null });
    const params: (string | number)[] = [];
    const add = (v: string | number) => (params.push(v), `$${params.length}`);
    const where = ['TRUE'];
    if (node) where.push(`c.primary_node_id = ${add(node.id)}`);
    if (q.kind) where.push(`c.kind = ${add(q.kind)}`);
    if (q.cursor) {
      const pos = decodeCursor(key, q.cursor, hash);
      const [at] = pos.k;
      if (typeof at !== 'string') throw new ApiError('INVALID_CURSOR');
      where.push(`(c.published_at, c.id) < (${add(at)}::timestamptz, ${add(pos.id)}::uuid)`);
    }
    const limit = q.limit ?? (await this.pageSize());
    const rows = await this.db.sql.unsafe<Record<string, unknown>[]>(
      `${this.summarySql(where.join(' AND '))} ORDER BY c.published_at DESC, c.id DESC LIMIT ${add(limit + 1)}`,
      params,
    );
    const page = rows.slice(0, limit).map((r) => CollectionsService.summary(r));
    const last = page.at(-1);
    return {
      data: page,
      next_cursor:
        rows.length > limit && last
          ? encodeCursor(key, { k: [last.published_at], id: last.id }, hash)
          : null,
    };
  }

  private async pageSize(): Promise<number> {
    return this.settings.get(SETTING.collectionsPageSize.key, SETTING.collectionsPageSize.schema);
  }

  private async collectionBySlug(slug: string): Promise<CollectionSummary> {
    const [row] = await this.db.sql.unsafe<Record<string, unknown>[]>(
      this.summarySql('c.slug = $1'),
      [slug],
    );
    if (!row) throw new ApiError('COLLECTION_NOT_FOUND');
    return CollectionsService.summary(row);
  }

  async detail(slug: string, q: CollectionItemsQuery): Promise<CollectionDetailResponse> {
    await this.assertOn();
    const collection = await this.collectionBySlug(slug);
    return { collection, items: await this.itemsOf(collection, q) };
  }

  async items(slug: string, q: CollectionItemsQuery): Promise<CollectionItemsResponse> {
    await this.assertOn();
    return this.itemsOf(await this.collectionBySlug(slug), q);
  }

  private static card(r: ItemRow): CollectionItemCard {
    const source =
      r.source_kind === 'idea'
        ? 'professional'
        : r.source_kind === 'ai_concept'
          ? 'ai_concept'
          : 'library';
    return {
      id: r.item_id,
      design_id: r.design_id,
      title: r.title,
      file_id: r.file_id,
      made_with_ai: r.made_with_ai,
      // 07 section 5: "Photo: {credit}" for licensed and professional items, none for AI originals.
      credit:
        source === 'ai_concept'
          ? null
          : source === 'professional'
            ? r.professional_name
              ? `Photo: ${r.professional_name}`
              : null
            : r.attribution_text
              ? `Photo: ${r.attribution_text.replace(/^Photo:\s*/i, '')}`
              : null,
      source,
      pinned: r.pinned,
      slug: designSlug(r.title),
      portfolio_image_id: r.portfolio_image_id ?? null,
      // 07 section 5: room size with its measurement label (Estimated: a typed or read size, never
      // site verified here), then the style.
      chips: [r.room_size ? `${r.room_size} · Estimated` : null, r.style_title ?? null].filter(
        (c): c is string => Boolean(c),
      ),
    };
  }

  private async itemsOf(
    collection: CollectionSummary,
    q: CollectionItemsQuery,
  ): Promise<CollectionItemsResponse> {
    const key = this.key();
    const f = filtersFrom(q);
    const sort = q.sort ?? 'recommended';
    // A cursor is bound to the collection, the filters and the sort (400 INVALID_CURSOR otherwise).
    const hash = inputHash({ scope: 'collection_items', collection: collection.id, sort, ...f });
    let after: Position | null = null;
    if (q.cursor) {
      const pos = decodeCursor(key, q.cursor, hash);
      if (pos.k.length !== 3 || pos.k.some((x) => typeof x !== 'number'))
        throw new ApiError('INVALID_CURSOR');
      after = { k: pos.k as [number, number, number], id: pos.id };
    }
    const limit = q.limit ?? (await this.pageSize());
    const page = !q.cursor && q.page ? q.page : null;
    const built = itemsQuery(collection.id, f, sort, after, limit, page ? (page - 1) * limit : 0);
    const rows = await this.db.sql.unsafe<ItemRow[]>(built.text, built.params as never[]);
    const last = rows.slice(0, limit).at(-1);
    const next =
      rows.length > limit && last
        ? encodeCursor(
            key,
            { k: [Number(last.k1), Number(last.k2), Number(last.k3)], id: last.item_id },
            hash,
          )
        : null;
    let pageCount: number | null = null;
    if (page) {
      const [c] = await this.db.sql.unsafe<{ n: number }[]>(
        `SELECT count(*)::int AS n FROM collection_items_visible v WHERE v.collection_id = $1`,
        [collection.id],
      );
      pageCount = Math.ceil((c?.n ?? 0) / limit);
      // Past the last page answers 404 (the web links back to page 1).
      if (page > Math.max(1, pageCount)) throw new ApiError('NOT_FOUND', { page_count: pageCount });
    }
    return {
      data: rows.slice(0, limit).map((r) => CollectionsService.card(r)),
      next_cursor: next,
      facets: await this.facets(collection, f),
      page_count: pageCount,
    };
  }

  private async facets(collection: CollectionSummary, f: ItemFilters): Promise<CollectionFacets> {
    const cacheKey = `collections:facets:v1:${inputHash({ c: collection.id, ...f })}`;
    const cached = await this.valkey.get(cacheKey).catch(() => null);
    if (cached) return JSON.parse(cached) as CollectionFacets;
    const [node] = collection.node_path
      ? await this.db.sql<{ id: string }[]>`
          SELECT n.id FROM taxonomy_nodes n LEFT JOIN taxonomy_nodes p ON p.id = n.parent_id
           WHERE (CASE WHEN p.id IS NULL THEN n.kind || '/' || n.slug ELSE p.kind || '/' || p.slug || '/' || n.slug END)
                 = ${collection.node_path}`
      : [];
    const run = async (facet: 'node' | 'style' | 'colour' | 'material') => {
      const b = facetQuery(collection.id, f, facet, node?.id ?? null);
      const rows = await this.db.sql.unsafe<{ slug: string; title: string; count: number }[]>(
        b.text,
        b.params as never[],
      );
      return rows.map((r) => ({ slug: r.slug, title: r.title, count: r.count }));
    };
    const [nodes, style, colour, material] = await Promise.all([
      run('node'),
      run('style'),
      run('colour'),
      run('material'),
    ]);
    const facets = { nodes, style, colour, material };
    await this.valkey
      .set(cacheKey, JSON.stringify(facets), 'EX', FACET_TTL_S)
      .catch(() => undefined);
    return facets;
  }

  async item(id: string): Promise<CollectionItemDetail> {
    await this.assertOn();
    const [row] = await this.db.sql<
      (ItemRow & {
        summary: string | null;
        spec: Record<string, unknown>;
        slug: string;
        ctitle: string;
        collection_id: string;
      })[]
    >`
      SELECT v.item_id, v.design_id, v.title, v.file_id, v.made_with_ai, v.source_kind, v.pinned,
             v.attribution_text, v.professional_id, v.summary, v.spec, v.collection_id,${this.db.sql.unsafe(CARD_COLUMNS)},
             c.slug, c.title AS ctitle, 0 AS k1, 0 AS k2, 0 AS k3
        FROM collection_items_visible v JOIN collections c ON c.id = v.collection_id
       WHERE v.item_id = ${id}`;
    if (!row) throw new ApiError('COLLECTION_ITEM_NOT_FOUND');
    const nodes = await this.db.sql<{ path: string; title: string }[]>`
      SELECT CASE WHEN p.id IS NULL THEN n.kind || '/' || n.slug ELSE p.kind || '/' || p.slug || '/' || n.slug END AS path,
             n.title
        FROM collection_item_nodes cin JOIN taxonomy_nodes n ON n.id = cin.node_id
        LEFT JOIN taxonomy_nodes p ON p.id = n.parent_id
       WHERE cin.item_id = ${id} AND n.status = 'live'
       ORDER BY n.kind, n.position`;
    // Spec labels come from the fields of the item's nodes; AI-read values wait for staff (G-06).
    const fields = await this.db.sql<{ key: string; label: string; position: number }[]>`
      SELECT DISTINCT ON (f.key) f.key, f.label, f.position
        FROM collection_item_nodes cin JOIN collection_spec_fields f ON f.node_id = cin.node_id
       WHERE cin.item_id = ${id}
       ORDER BY f.key, f.position`;
    const spec = fields
      .sort((a, b) => a.position - b.position)
      .flatMap((fd) => {
        const v = row.spec[fd.key] as { value?: unknown; state?: unknown } | undefined;
        if (!v || typeof v.value !== 'string' || !v.value.trim()) return [];
        if (v.state !== 'stated' && v.state !== 'staff') return [];
        return [
          { key: fd.key, label: fd.label, value: v.value, state: v.state as 'stated' | 'staff' },
        ];
      });
    const card = CollectionsService.card(row);
    // Similar by facets (07 section 8.1 item 8): shares a node, newest first, never the item itself.
    const similar = await this.db.sql<ItemRow[]>`
      SELECT DISTINCT ON (v.design_id) v.item_id, v.design_id, v.title, v.file_id, v.made_with_ai, v.source_kind,
             v.pinned, v.attribution_text, v.professional_id,${this.db.sql.unsafe(CARD_COLUMNS)}, 0 AS k1, 0 AS k2, 0 AS k3
        FROM collection_items_visible v
        JOIN collection_item_nodes cin ON cin.item_id = v.item_id
       WHERE cin.node_id IN (SELECT node_id FROM collection_item_nodes WHERE item_id = ${id})
         AND v.design_id <> ${row.design_id}
       ORDER BY v.design_id, v.published_at DESC
       LIMIT 12`;
    return {
      item: card,
      summary: row.summary,
      collection: { slug: row.slug, title: row.ctitle },
      nodes,
      spec,
      label: card.made_with_ai ? 'Made with Tatva AI' : (card.credit ?? ''),
      similar: similar.map((r) => CollectionsService.card(r)),
    };
  }

  // ---- G-07: home, views, save ------------------------------------------------------------------

  private cardsSql(where: string, order: string, limit: number) {
    return `
      SELECT DISTINCT ON (v.design_id) v.item_id, v.design_id, v.title, v.file_id, v.made_with_ai, v.source_kind,
             v.pinned, v.attribution_text, v.professional_id,${CARD_COLUMNS},
             v.published_at, 0 AS k1, 0 AS k2, 0 AS k3
        FROM collection_items_visible v
        JOIN collections c ON c.id = v.collection_id
       WHERE ${where}
       ORDER BY v.design_id, ${order}
       LIMIT ${Math.max(1, Math.min(48, limit)) * 4}`;
  }

  private async cards(
    where: string,
    params: unknown[],
    limit: number,
    sortKey: (r: ItemRow & { published_at: string }) => number,
  ) {
    const rows = await this.db.sql.unsafe<(ItemRow & { published_at: string })[]>(
      this.cardsSql(where, 'v.published_at DESC', limit),
      params as never[],
    );
    return rows
      .sort((a, b) => sortKey(a) - sortKey(b))
      .slice(0, limit)
      .map((r) => CollectionsService.card(r));
  }

  private nodeItemsWhere(kind: string, slug: string) {
    return `EXISTS (SELECT 1 FROM collection_item_nodes cin JOIN taxonomy_nodes n ON n.id = cin.node_id
                     WHERE cin.item_id = v.item_id AND n.status = 'live' AND n.kind = '${kind}' AND n.slug = '${slug}')`;
  }

  /** Live editorial collections with their real count of visible items, newest first (path `c/{slug}`). */
  private async editorialTiles() {
    const rows = await this.db.sql.unsafe<{ path: string; title: string; item_count: number }[]>(
      `SELECT 'c/' || c.slug AS path, c.title, count(DISTINCT v.design_id)::int AS item_count
         FROM collections c
         JOIN collection_items_visible v ON v.collection_id = c.id
        WHERE c.status = 'live' AND c.kind = 'editorial'
          AND (c.starts_at IS NULL OR c.starts_at <= now()) AND (c.ends_at IS NULL OR c.ends_at > now())
        GROUP BY c.id
        ORDER BY max(c.published_at) DESC, c.title`,
    );
    return rows.map((r) => ({ path: r.path, title: r.title, item_count: r.item_count }));
  }

  private async tiles(kind: string, byViews: boolean) {
    // Live top-level nodes of a family with their real count of live items; rooms by real views in 30 days.
    const rows = await this.db.sql.unsafe<
      { path: string; title: string; item_count: number; views: number }[]
    >(
      `SELECT n.kind || '/' || n.slug AS path, n.title, count(DISTINCT v.design_id)::int AS item_count,
              (SELECT count(*)::int FROM design_views dv WHERE dv.day > current_date - 30 AND dv.design_id IN (
                 SELECT v2.design_id FROM collection_items_visible v2 JOIN collection_item_nodes c2 ON c2.item_id = v2.item_id
                  WHERE c2.node_id = n.id OR c2.node_id IN (SELECT id FROM taxonomy_nodes WHERE parent_id = n.id))) AS views
         FROM taxonomy_nodes n
         JOIN collection_item_nodes cin ON cin.node_id = n.id OR cin.node_id IN (SELECT id FROM taxonomy_nodes WHERE parent_id = n.id)
         JOIN collection_items_visible v ON v.item_id = cin.item_id
        WHERE n.kind = $1 AND n.parent_id IS NULL AND n.status = 'live'
        GROUP BY n.id
        ORDER BY n.position`,
      [kind],
    );
    const list = byViews ? rows.filter((r) => r.views > 0).sort((a, b) => b.views - a.views) : rows;
    return list.map((r) => ({ path: r.path, title: r.title, item_count: r.item_count }));
  }

  /**
   * `GET /collections/home` (07 section 4): every section from real data; a section below its
   * minimum is left out, never padded. Featured needs staff homepage slots (G-25), so it is absent.
   */
  async home(): Promise<CollectionsHome> {
    await this.assertOn();
    const min = await this.settings.get(
      SETTING.collectionsHomeMinimums.key,
      SETTING.collectionsHomeMinimums.schema,
    );
    const need = (k: HomeSectionKey) => min[k] ?? 6;
    const out: CollectionsHome['sections'] = [];
    const push = (
      key: HomeSectionKey,
      title: string,
      items: CollectionItemCard[],
      tiles: CollectionsHome['sections'][number]['tiles'],
      href: string | null,
    ) => {
      const n = items.length || tiles.length;
      if (n >= need(key)) out.push({ key, title, items, tiles, href });
    };
    const trending = JSON.parse(
      (await this.valkey.get(TRENDING_KEY).catch(() => null)) ?? '[]',
    ) as string[];
    if (trending.length) {
      const rank = new Map(trending.map((id, i) => [id, i]));
      const items = await this.cards(
        'v.design_id = ANY($1::uuid[])',
        [trending],
        12,
        (r) => rank.get(r.design_id) ?? 999,
      );
      push('trending', 'Trending', items, [], null);
    }
    push(
      'recent',
      'Recently added',
      await this.cards('TRUE', [], 12, (r) => -Date.parse(r.published_at)),
      [],
      null,
    );
    // Every live editorial collection as a tile; shown from one collection unless a minimum is stored.
    const editorial = await this.editorialTiles();
    if (editorial.length >= (min.collections ?? 1))
      out.push({
        key: 'collections',
        title: 'Collections',
        items: [],
        tiles: editorial,
        href: null,
      });
    push(
      'editors_picks',
      "Editor's picks",
      await this.cards(
        `v.pinned AND c.kind = 'editorial'`,
        [],
        12,
        (r) => -Date.parse(r.published_at),
      ),
      [],
      null,
    );
    push(
      'popular_rooms',
      'Popular rooms',
      [],
      await this.tiles('rooms', true),
      '/collections/rooms',
    );
    push('styles', 'Styles', [], await this.tiles('styles', false), '/collections/styles');
    push('colours', 'Colour', [], await this.tiles('colours', false), '/collections/colours');
    push(
      'materials',
      'Material',
      [],
      await this.tiles('materials', false),
      '/collections/materials',
    );
    push(
      'space_saving',
      'Space saving',
      await this.cards(
        this.nodeItemsWhere('rooms', 'space-saving'),
        [],
        12,
        (r) => -Date.parse(r.published_at),
      ),
      [],
      '/collections/rooms/space-saving',
    );
    // Luxury is the staff-tagged Luxe style, never a price (07 section 4).
    push(
      'luxury',
      'Luxury',
      await this.cards(
        this.nodeItemsWhere('styles', 'luxe'),
        [],
        12,
        (r) => -Date.parse(r.published_at),
      ),
      [],
      '/collections/styles/luxe',
    );
    push(
      'seasonal',
      'In season',
      await this.cards(`c.kind = 'seasonal'`, [], 12, (r) => -Date.parse(r.published_at)),
      [],
      null,
    );
    return { sections: out };
  }

  /**
   * `POST /collections/items/{id}/views`: one row per design, viewer and day. A member counts by
   * their id; a visitor by the sha256 of the random id their browser made (never an IP).
   */
  async recordView(actorUserId: string | null, id: string, body: DesignViewRequest): Promise<void> {
    await this.assertOn();
    const [row] = await this.db.sql<
      { design_id: string }[]
    >`SELECT design_id FROM collection_items_visible WHERE item_id = ${id}`;
    if (!row) throw new ApiError('COLLECTION_ITEM_NOT_FOUND');
    let key: string;
    if (actorUserId) key = `u:${actorUserId}`;
    else if (body.session_id)
      key = `a:${createHash('sha256').update(body.session_id).digest('hex')}`;
    else return;
    await this.db.sql`
      INSERT INTO design_views (design_id, viewer_key, user_id)
      VALUES (${row.design_id}, ${key}, ${actorUserId})
      ON CONFLICT DO NOTHING`;
  }

  /** The board item this design becomes: an Ideas photo, or a library design. AI concepts cannot be saved to boards yet. */
  async boardItemFor(
    id: string,
  ): Promise<
    { kind: 'idea'; portfolio_image_id: string } | { kind: 'library_design'; design_id: string }
  > {
    await this.assertOn();
    const [row] = await this.db.sql<
      { design_id: string; source_kind: string; portfolio_image_id: string | null }[]
    >`
      SELECT design_id, source_kind, portfolio_image_id FROM collection_items_visible WHERE item_id = ${id}`;
    if (!row) throw new ApiError('COLLECTION_ITEM_NOT_FOUND');
    if (row.source_kind === 'idea' && row.portfolio_image_id)
      return { kind: 'idea', portfolio_image_id: row.portfolio_image_id };
    if (row.source_kind === 'licensed') return { kind: 'library_design', design_id: row.design_id };
    throw new ApiError('BOARD_ITEM_KIND_UNAVAILABLE', { kind: row.source_kind });
  }
}
