import { Inject, Injectable } from '@nestjs/common';
import type {
  AdminCollection,
  AdminCollectionDetail,
  AdminCollectionItem,
  AdminCollectionList,
  AdminCollectionListQuery,
  AdminTaxonomyNode,
  AdminTaxonomyNodeList,
  CollectionCreate,
  CollectionItemAdd,
  CollectionItemPatch,
  CollectionPatch,
  ErrorCode,
  ExpiryList,
  IngestionOverview,
  ReorderRequest,
  SpecFieldList,
  TaggingQueue,
  TaxonomyNodeCreate,
  TaxonomyNodePatch,
} from '@tatva/contracts';
import type { DbHandle } from '@tatva/db';
import type { Queue } from 'bullmq';
import { sql } from 'drizzle-orm';
import type { Redis } from 'ioredis';
import type { StaffActor } from '../../common/access/current-user.decorator';
import { AuditService } from '../../common/audit/audit.service';
import type { Tx } from '../../common/database/transaction';
import { ApiError } from '../../common/errors/api-error';
import { ENV, type Env } from '../../config/env';
import { DB, MAINTENANCE_JOBS, VALKEY } from '../../infra/infra.module';
import { CHECK_VIOLATION, pgCode, UNIQUE_VIOLATION } from '../library/library-shared';
import { FeatureFlagsService } from '../settings/feature-flags.service';
import { SETTING } from '../settings/keys';
import { SettingsService } from '../settings/settings.service';

/** The worker's hourly sitemap job (apps/worker jobs/sitemap.ts). */
const SITEMAP_REFRESH_JOB = 'sitemap-refresh';
/** The write guard's messages (0071) that are API error codes. */
const GUARD_CODES: ErrorCode[] = [
  'LICENCE_NOT_DISPLAYABLE',
  'COLLECTION_ITEM_NOT_PUBLISHED',
  'COLLECTION_ITEM_NOT_ALLOWED',
  'COLLECTION_ITEM_AI_LABEL',
];

type Row = Record<string, unknown>;
const iso = (v: unknown) => (v == null ? null : new Date(v as string).toISOString());
const rows = (r: unknown) => r as Row[];

/**
 * G-06: the staff Collections workspace (API_PLAN section 2, admin rows). Every write runs in one
 * transaction with its audit row and the staff reason. The write guard on `collection_items`
 * (0071) is the licence check; its refusals are mapped to their error codes here. After a
 * change that alters what the public can see, the facet cache is cleared, the design search text is
 * rebuilt and a sitemap refresh is queued.
 */
@Injectable()
export class CollectionsAdminService {
  constructor(
    @Inject(DB) private readonly db: DbHandle,
    @Inject(VALKEY) private readonly valkey: Redis,
    @Inject(MAINTENANCE_JOBS) private readonly maintenance: Queue,
    @Inject(ENV) private readonly env: Env,
    private readonly features: FeatureFlagsService,
    private readonly settings: SettingsService,
    private readonly audit: AuditService,
  ) {}

  private async assertOn(): Promise<void> {
    if (!(await this.features.isOn('design_collections_admin'))) throw new ApiError('FEATURE_OFF');
  }

  private minLive(): Promise<number> {
    return this.settings.get(
      SETTING.collectionsMinLiveItems.key,
      SETTING.collectionsMinLiveItems.schema,
    );
  }

  private static mapError(err: unknown): never {
    // Drizzle wraps the Postgres error; the guard's code is in the cause's message.
    const e = err as { message?: string; cause?: { message?: string; constraint_name?: string } };
    const msg = `${e?.message ?? ''} ${e?.cause?.message ?? ''} ${e?.cause?.constraint_name ?? ''}`;
    const code = pgCode(err);
    if (code === CHECK_VIOLATION) {
      const hit = GUARD_CODES.find((c) => msg.includes(c));
      if (hit) throw new ApiError(hit);
    }
    if (code === UNIQUE_VIOLATION) {
      if (/collection_items_(design|asset)_uq/.test(msg))
        throw new ApiError('COLLECTION_ITEM_EXISTS');
      throw new ApiError('VALIDATION_FAILED', { fields: [{ path: 'slug', rule: 'unique' }] });
    }
    if (code === '23503') throw new ApiError('NOT_FOUND');
    throw err;
  }

  /** What the public can see changed: clear facet counts, rebuild search text, refresh sitemaps. */
  private async published(designIds: string[]): Promise<void> {
    try {
      let cursor = '0';
      do {
        const [next, keys] = await this.valkey.scan(
          cursor,
          'MATCH',
          'collections:facets:v1:*',
          'COUNT',
          200,
        );
        cursor = next;
        if (keys.length) await this.valkey.del(...keys);
      } while (cursor !== '0');
    } catch {
      // The cache expires in a minute anyway.
    }
    if (designIds.length)
      await this.db.sql`
        UPDATE studio_designs SET search_text = coalesce(studio_search_text(id), '') WHERE id = ANY(${designIds}::uuid[])`;
    await this.maintenance
      .add(SITEMAP_REFRESH_JOB, {}, { jobId: `sitemap-refresh-${Math.floor(Date.now() / 60_000)}` })
      .catch(() => undefined);
  }

  // ---- taxonomy -------------------------------------------------------------------------------

  private static node(r: Row): AdminTaxonomyNode {
    return {
      id: r.id as string,
      kind: r.kind as AdminTaxonomyNode['kind'],
      slug: r.slug as string,
      path: r.path as string,
      parent_id: (r.parent_id as string | null) ?? null,
      title: r.title as string,
      description: (r.description as string | null) ?? null,
      seo_title: (r.seo_title as string | null) ?? null,
      seo_description: (r.seo_description as string | null) ?? null,
      position: Number(r.position),
      status: r.status as AdminTaxonomyNode['status'],
      replacement_id: (r.replacement_id as string | null) ?? null,
      synonyms: (r.synonyms as string[]) ?? [],
      live_items: Number(r.live_items),
      filed_items: Number(r.filed_items),
      spec_field_count: Number(r.spec_field_count),
    };
  }

  private nodeSql(where: string) {
    return `
      SELECT n.*, CASE WHEN p.id IS NULL THEN n.kind || '/' || n.slug ELSE p.kind || '/' || p.slug || '/' || n.slug END AS path,
             (SELECT count(DISTINCT v.design_id)::int FROM collection_items_visible v
                JOIN collection_item_nodes cin ON cin.item_id = v.item_id
               WHERE cin.node_id = n.id OR cin.node_id IN (SELECT c.id FROM taxonomy_nodes c WHERE c.parent_id = n.id)) AS live_items,
             (SELECT count(*)::int FROM collection_item_nodes cin WHERE cin.node_id = n.id) AS filed_items,
             (SELECT count(*)::int FROM collection_spec_fields f WHERE f.node_id = n.id) AS spec_field_count
        FROM taxonomy_nodes n LEFT JOIN taxonomy_nodes p ON p.id = n.parent_id
       WHERE ${where}`;
  }

  async nodes(): Promise<AdminTaxonomyNodeList> {
    await this.assertOn();
    const r = await this.db.sql.unsafe<Row[]>(
      `${this.nodeSql('TRUE')} ORDER BY n.kind, coalesce(p.position, n.position), p.id NULLS FIRST, n.position, n.slug`,
    );
    return {
      data: r.map((x) => CollectionsAdminService.node(x)),
      min_live_items: await this.minLive(),
    };
  }

  private async nodeById(id: string): Promise<AdminTaxonomyNode> {
    const [r] = await this.db.sql.unsafe<Row[]>(this.nodeSql('n.id = $1'), [id]);
    if (!r) throw new ApiError('TAXONOMY_NODE_NOT_FOUND');
    return CollectionsAdminService.node(r);
  }

  async createNode(
    staff: StaffActor,
    body: TaxonomyNodeCreate,
    reason: string,
  ): Promise<AdminTaxonomyNode> {
    await this.assertOn();
    if (body.parent_id) {
      const parent = await this.nodeById(body.parent_id);
      if (parent.parent_id)
        throw new ApiError('VALIDATION_FAILED', {
          fields: [{ path: 'parent_id', rule: 'two_levels' }],
        });
      if (parent.kind !== body.kind)
        throw new ApiError('VALIDATION_FAILED', {
          fields: [{ path: 'kind', rule: 'parent_kind' }],
        });
    }
    let created: string;
    try {
      created = await this.db.db.transaction(async (tx) => {
        const [r] = rows(
          await tx.execute(sql`
            INSERT INTO taxonomy_nodes (kind, slug, title, parent_id, description, position, synonyms)
            VALUES (${body.kind}, ${body.slug}, ${body.title}, ${body.parent_id ?? null}, ${body.description ?? null},
                    ${body.position ?? 0},
                    ARRAY(SELECT jsonb_array_elements_text(${JSON.stringify(body.synonyms ?? [])}::jsonb)))
            RETURNING id`),
        );
        await this.write(
          tx,
          staff,
          reason,
          'taxonomy.node.create',
          'taxonomy_node',
          r!.id as string,
          null,
          {
            kind: body.kind,
            slug: body.slug,
            status: 'draft',
          },
        );
        return r!.id as string;
      });
    } catch (err) {
      CollectionsAdminService.mapError(err);
    }
    return this.nodeById(created);
  }

  async patchNode(
    staff: StaffActor,
    id: string,
    body: TaxonomyNodePatch,
    reason: string,
  ): Promise<AdminTaxonomyNode> {
    await this.assertOn();
    const before = await this.nodeById(id);
    let action = 'taxonomy.node.update';
    if (body.status && body.status !== before.status) {
      if (body.status === 'live') {
        // The thin-page rule (07 section 11 rule 4): enough live items before it is linked.
        const min = await this.minLive();
        if (before.live_items < min)
          throw new ApiError('COLLECTION_THIN', {
            min_live_items: min,
            live_items: before.live_items,
          });
        action = 'taxonomy.node.publish';
      } else if (body.status === 'retired') {
        const replacement = body.replacement_id ?? null;
        if (before.filed_items > 0 && !replacement)
          throw new ApiError('TAXONOMY_IN_USE', { filed_items: before.filed_items });
        if (replacement) {
          const r = await this.nodeById(replacement);
          if (r.id === id || r.status !== 'live')
            throw new ApiError('VALIDATION_FAILED', {
              fields: [{ path: 'replacement_id', rule: 'live_other_node' }],
            });
        }
        action = 'taxonomy.node.retire';
      } else {
        action = 'taxonomy.node.unpublish';
      }
    }
    await this.db.db.transaction(async (tx) => {
      const set: ReturnType<typeof sql>[] = [];
      const put = (col: string, v: unknown) => set.push(sql`${sql.raw(col)} = ${v}`);
      if (body.title !== undefined) put('title', body.title);
      if (body.description !== undefined) put('description', body.description);
      if (body.seo_title !== undefined) put('seo_title', body.seo_title);
      if (body.seo_description !== undefined) put('seo_description', body.seo_description);
      if (body.position !== undefined) put('position', body.position);
      if (body.synonyms !== undefined)
        set.push(
          sql`synonyms = ARRAY(SELECT jsonb_array_elements_text(${JSON.stringify(body.synonyms)}::jsonb))`,
        );
      if (body.status !== undefined) put('status', body.status);
      if (body.status === 'retired') put('replacement_id', body.replacement_id ?? null);
      else if (body.status !== undefined) put('replacement_id', null);
      await tx.execute(sql`UPDATE taxonomy_nodes SET ${sql.join(set, sql`, `)} WHERE id = ${id}`);
      if (body.status === 'retired' && body.replacement_id) {
        // Items filed under the retired node move to its replacement (no orphan, 07 section 3.1).
        await tx.execute(sql`
          INSERT INTO collection_item_nodes (item_id, node_id)
          SELECT item_id, ${body.replacement_id}::uuid FROM collection_item_nodes WHERE node_id = ${id}
          ON CONFLICT DO NOTHING`);
        await tx.execute(sql`DELETE FROM collection_item_nodes WHERE node_id = ${id}`);
      }
      await this.write(
        tx,
        staff,
        reason,
        action,
        'taxonomy_node',
        id,
        { status: before.status },
        { ...body },
      );
    });
    await this.published([]);
    return this.nodeById(id);
  }

  async specFields(id: string): Promise<SpecFieldList> {
    await this.assertOn();
    await this.nodeById(id);
    const r = await this.db.sql<Row[]>`
      SELECT key, label, type, options FROM collection_spec_fields WHERE node_id = ${id} ORDER BY position, key`;
    return {
      data: r.map((x) => ({
        key: x.key as string,
        label: x.label as string,
        type: x.type as SpecFieldList['data'][number]['type'],
        options: (x.options as string[]) ?? [],
      })),
    };
  }

  async putSpecFields(
    staff: StaffActor,
    id: string,
    body: SpecFieldList,
    reason: string,
  ): Promise<SpecFieldList> {
    await this.assertOn();
    await this.nodeById(id);
    const keys = body.data.map((f) => f.key);
    if (new Set(keys).size !== keys.length)
      throw new ApiError('VALIDATION_FAILED', { fields: [{ path: 'data', rule: 'unique_key' }] });
    await this.db.db.transaction(async (tx) => {
      await tx.execute(sql`DELETE FROM collection_spec_fields WHERE node_id = ${id}`);
      for (const [i, f] of body.data.entries())
        await tx.execute(sql`
          INSERT INTO collection_spec_fields (node_id, key, label, type, options, position)
          VALUES (${id}, ${f.key}, ${f.label}, ${f.type}, ${JSON.stringify(f.options)}::jsonb, ${i})`);
      await this.write(
        tx,
        staff,
        reason,
        'taxonomy.spec_fields.update',
        'taxonomy_node',
        id,
        null,
        { keys },
      );
    });
    return this.specFields(id);
  }

  // ---- collections ----------------------------------------------------------------------------

  private static collection(r: Row): AdminCollection {
    return {
      id: r.id as string,
      slug: r.slug as string,
      title: r.title as string,
      dek: (r.dek as string | null) ?? null,
      kind: r.kind as AdminCollection['kind'],
      status: r.status as AdminCollection['status'],
      primary_node_id: (r.primary_node_id as string | null) ?? null,
      cover_file_id: (r.cover_file_id as string | null) ?? null,
      rule: (r.rule as Record<string, unknown> | null) ?? null,
      starts_at: iso(r.starts_at),
      ends_at: iso(r.ends_at),
      published_at: iso(r.published_at),
      unpublished_at: iso(r.unpublished_at),
      item_count: Number(r.item_count),
      visible_count: Number(r.visible_count),
      updated_at: iso(r.updated_at)!,
    };
  }

  private collectionSql(where: string) {
    return `
      SELECT c.*, (SELECT count(*)::int FROM collection_items i WHERE i.collection_id = c.id) AS item_count,
             (SELECT count(*)::int FROM collection_items i
                LEFT JOIN library_assets la ON la.id = i.library_asset_id
                JOIN studio_designs d ON d.id = coalesce(i.studio_design_id, la.studio_design_id)
                LEFT JOIN library_designs_eligible lde ON lde.design_id = d.id
                LEFT JOIN ideas_eligible ie ON ie.idea_id = d.portfolio_image_id
               WHERE i.collection_id = c.id AND d.status = 'published'
                 AND (d.source_kind <> 'licensed' OR lde.design_id IS NOT NULL)
                 AND (d.source_kind <> 'idea' OR ie.idea_id IS NOT NULL)
                 AND d.source_kind <> 'member_post'
                 AND (d.source_kind <> 'ai_concept' OR i.made_with_ai)) AS visible_count
        FROM collections c WHERE ${where}`;
  }

  async list(q: AdminCollectionListQuery): Promise<AdminCollectionList> {
    await this.assertOn();
    const r = q.status
      ? await this.db.sql.unsafe<Row[]>(
          `${this.collectionSql('c.status = $1')} ORDER BY c.updated_at DESC`,
          [q.status],
        )
      : await this.db.sql.unsafe<Row[]>(`${this.collectionSql('TRUE')} ORDER BY c.updated_at DESC`);
    return {
      data: r.map((x) => CollectionsAdminService.collection(x)),
      min_live_items: await this.minLive(),
    };
  }

  private async collectionRow(id: string): Promise<AdminCollection> {
    const [r] = await this.db.sql.unsafe<Row[]>(this.collectionSql('c.id = $1'), [id]);
    if (!r) throw new ApiError('COLLECTION_NOT_FOUND');
    return CollectionsAdminService.collection(r);
  }

  async detail(id: string): Promise<AdminCollectionDetail> {
    await this.assertOn();
    const collection = await this.collectionRow(id);
    const r = await this.db.sql<Row[]>`
      SELECT i.id, i.position, i.pinned, i.made_with_ai, i.studio_design_id, i.library_asset_id, i.spec,
             d.id AS design_id, d.title, coalesce(d.file_id, pi.file_id) AS file_id,
             EXISTS (SELECT 1 FROM collection_items_listed v WHERE v.item_id = i.id)
               OR (c.status <> 'live' AND EXISTS (
                     SELECT 1 FROM studio_designs dd WHERE dd.id = d.id AND dd.status = 'published')) AS visible,
             coalesce((SELECT array_agg(node_id) FROM collection_item_nodes WHERE item_id = i.id), '{}') AS node_ids
        FROM collection_items i
        JOIN collections c ON c.id = i.collection_id
        LEFT JOIN library_assets la ON la.id = i.library_asset_id
        LEFT JOIN studio_designs d ON d.id = coalesce(i.studio_design_id, la.studio_design_id)
        LEFT JOIN portfolio_images pi ON pi.id = d.portfolio_image_id
       WHERE i.collection_id = ${id}
       ORDER BY i.position, i.created_at`;
    const items: AdminCollectionItem[] = r.map((x) => ({
      id: x.id as string,
      position: Number(x.position),
      pinned: Boolean(x.pinned),
      made_with_ai: Boolean(x.made_with_ai),
      studio_design_id: (x.studio_design_id as string | null) ?? null,
      library_asset_id: (x.library_asset_id as string | null) ?? null,
      design_id: (x.design_id as string | null) ?? null,
      title: (x.title as string | null) ?? null,
      file_id: (x.file_id as string | null) ?? null,
      visible: Boolean(x.visible),
      node_ids: (x.node_ids as string[]) ?? [],
      spec: (x.spec as AdminCollectionItem['spec']) ?? {},
    }));
    return { collection, items };
  }

  async create(
    staff: StaffActor,
    body: CollectionCreate,
    reason: string,
  ): Promise<AdminCollection> {
    await this.assertOn();
    let id: string;
    try {
      id = await this.db.db.transaction(async (tx) => {
        const [r] = rows(
          await tx.execute(sql`
            INSERT INTO collections (slug, title, dek, kind, primary_node_id, starts_at, ends_at, rule, created_by_staff_id)
            VALUES (${body.slug}, ${body.title}, ${body.dek ?? null}, ${body.kind}, ${body.primary_node_id ?? null},
                    ${body.starts_at ?? null}, ${body.ends_at ?? null},
                    ${body.rule ? JSON.stringify(body.rule) : null}::jsonb, ${staff.staffId})
            RETURNING id`),
        );
        await this.write(
          tx,
          staff,
          reason,
          'collections.create',
          'collection',
          r!.id as string,
          null,
          {
            slug: body.slug,
            kind: body.kind,
          },
        );
        return r!.id as string;
      });
    } catch (err) {
      if (pgCode(err) === CHECK_VIOLATION)
        throw new ApiError('VALIDATION_FAILED', {
          fields: [{ path: 'kind', rule: 'kind_fields' }],
        });
      CollectionsAdminService.mapError(err);
    }
    return this.collectionRow(id);
  }

  private assertFresh(current: AdminCollection, expected: string | undefined): void {
    if (expected && Date.parse(expected) !== Date.parse(current.updated_at))
      throw new ApiError('COLLECTION_STALE', { current });
  }

  async patch(
    staff: StaffActor,
    id: string,
    body: CollectionPatch,
    reason: string,
  ): Promise<AdminCollection> {
    await this.assertOn();
    const before = await this.collectionRow(id);
    this.assertFresh(before, body.expected_updated_at);
    if (body.status === 'scheduled' && !body.published_at)
      throw new ApiError('VALIDATION_FAILED', {
        fields: [{ path: 'published_at', rule: 'required_to_schedule' }],
      });
    try {
      await this.db.db.transaction(async (tx) => {
        const set: ReturnType<typeof sql>[] = [];
        const put = (col: string, v: unknown) => set.push(sql`${sql.raw(col)} = ${v}`);
        if (body.title !== undefined) put('title', body.title);
        if (body.dek !== undefined) put('dek', body.dek);
        if (body.primary_node_id !== undefined) put('primary_node_id', body.primary_node_id);
        if (body.cover_file_id !== undefined) put('cover_file_id', body.cover_file_id);
        if (body.starts_at !== undefined) put('starts_at', body.starts_at);
        if (body.ends_at !== undefined) put('ends_at', body.ends_at);
        if (body.rule !== undefined)
          set.push(sql`rule = ${body.rule ? JSON.stringify(body.rule) : null}::jsonb`);
        if (body.status !== undefined) put('status', body.status);
        if (body.published_at !== undefined) put('published_at', body.published_at);
        if (body.unpublished_at !== undefined) put('unpublished_at', body.unpublished_at);
        await tx.execute(sql`UPDATE collections SET ${sql.join(set, sql`, `)} WHERE id = ${id}`);
        const { expected_updated_at: _e, ...after } = body;
        await this.write(
          tx,
          staff,
          reason,
          body.status === 'scheduled' ? 'collections.schedule' : 'collections.update',
          'collection',
          id,
          { status: before.status },
          after,
        );
      });
    } catch (err) {
      if (pgCode(err) === CHECK_VIOLATION)
        throw new ApiError('VALIDATION_FAILED', { fields: [{ path: 'status', rule: 'dates' }] });
      CollectionsAdminService.mapError(err);
    }
    if (before.status === 'live') await this.published([]);
    return this.collectionRow(id);
  }

  async publish(staff: StaffActor, id: string, reason: string): Promise<AdminCollection> {
    await this.assertOn();
    const before = await this.collectionRow(id);
    const min = await this.minLive();
    if (before.visible_count < min)
      throw new ApiError('COLLECTION_THIN', {
        min_live_items: min,
        visible_items: before.visible_count,
      });
    await this.db.db.transaction(async (tx) => {
      await tx.execute(sql`
        UPDATE collections SET status = 'live', published_at = coalesce(published_at, now()), unpublished_at = NULL
         WHERE id = ${id}`);
      await this.write(
        tx,
        staff,
        reason,
        'collections.publish',
        'collection',
        id,
        { status: before.status },
        { status: 'live' },
      );
    });
    await this.published(await this.designsOf(id));
    return this.collectionRow(id);
  }

  async unpublish(staff: StaffActor, id: string, reason: string): Promise<AdminCollection> {
    await this.assertOn();
    const before = await this.collectionRow(id);
    await this.db.db.transaction(async (tx) => {
      await tx.execute(
        sql`UPDATE collections SET status = 'unpublished', unpublished_at = now() WHERE id = ${id}`,
      );
      await this.write(
        tx,
        staff,
        reason,
        'collections.unpublish',
        'collection',
        id,
        { status: before.status },
        { status: 'unpublished' },
      );
    });
    await this.published(await this.designsOf(id));
    return this.collectionRow(id);
  }

  private async designsOf(id: string): Promise<string[]> {
    const r = await this.db.sql<{ id: string }[]>`
      SELECT DISTINCT coalesce(i.studio_design_id, la.studio_design_id) AS id
        FROM collection_items i LEFT JOIN library_assets la ON la.id = i.library_asset_id
       WHERE i.collection_id = ${id} AND coalesce(i.studio_design_id, la.studio_design_id) IS NOT NULL`;
    return r.map((x) => x.id);
  }

  private async writeNodes(tx: Tx, itemId: string, nodeIds: string[]): Promise<void> {
    await tx.execute(sql`DELETE FROM collection_item_nodes WHERE item_id = ${itemId}`);
    for (const n of [...new Set(nodeIds)])
      await tx.execute(
        sql`INSERT INTO collection_item_nodes (item_id, node_id) VALUES (${itemId}, ${n})`,
      );
  }

  private static mergeSpec(
    current: Record<string, unknown>,
    input: CollectionItemAdd['spec'],
  ): Record<string, unknown> {
    const next = { ...current };
    for (const [k, v] of Object.entries(input ?? {})) {
      if (v === null) delete next[k];
      else next[k] = v;
    }
    return next;
  }

  async addItem(
    staff: StaffActor,
    id: string,
    body: CollectionItemAdd,
    reason: string,
  ): Promise<AdminCollectionDetail> {
    await this.assertOn();
    await this.collectionRow(id);
    try {
      await this.db.db.transaction(async (tx) => {
        const [pos] = rows(
          await tx.execute(
            sql`SELECT coalesce(max(position) + 1, 0)::int AS p FROM collection_items WHERE collection_id = ${id}`,
          ),
        );
        const [r] = rows(
          await tx.execute(sql`
            INSERT INTO collection_items (collection_id, studio_design_id, library_asset_id, position, made_with_ai, pinned,
                                          spec, added_by_staff_id)
            VALUES (${id}, ${body.studio_design_id ?? null}, ${body.library_asset_id ?? null}, ${pos!.p as number},
                    ${body.made_with_ai ?? false}, ${body.pinned ?? false},
                    ${JSON.stringify(CollectionsAdminService.mergeSpec({}, body.spec))}::jsonb, ${staff.staffId})
            RETURNING id`),
        );
        if (body.node_ids?.length) await this.writeNodes(tx, r!.id as string, body.node_ids);
        await this.write(tx, staff, reason, 'collections.item.add', 'collection', id, null, {
          item_id: r!.id,
          studio_design_id: body.studio_design_id ?? null,
          library_asset_id: body.library_asset_id ?? null,
        });
      });
    } catch (err) {
      CollectionsAdminService.mapError(err);
    }
    await this.published(await this.designsOf(id));
    return this.detail(id);
  }

  private async itemRow(collectionId: string, itemId: string): Promise<Row> {
    const [r] = await this.db.sql<Row[]>`
      SELECT * FROM collection_items WHERE id = ${itemId} AND collection_id = ${collectionId}`;
    if (!r) throw new ApiError('COLLECTION_ITEM_NOT_FOUND');
    return r;
  }

  async patchItem(
    staff: StaffActor,
    id: string,
    itemId: string,
    body: CollectionItemPatch,
    reason: string,
  ): Promise<AdminCollectionDetail> {
    await this.assertOn();
    const before = await this.itemRow(id, itemId);
    const spec = CollectionsAdminService.mergeSpec(
      (before.spec as Record<string, unknown>) ?? {},
      body.spec,
    );
    // A confirmed suggestion: an `ai_read` value moved to `staff` (07 section 8.2).
    const confirmed = Object.entries(body.spec ?? {})
      .filter(
        ([k, v]) =>
          v?.state === 'staff' &&
          (before.spec as Record<string, { state?: string }>)?.[k]?.state === 'ai_read',
      )
      .map(([k]) => k);
    try {
      await this.db.db.transaction(async (tx) => {
        await tx.execute(sql`
          UPDATE collection_items SET pinned = ${body.pinned ?? before.pinned}, made_with_ai = ${body.made_with_ai ?? before.made_with_ai},
                 spec = ${JSON.stringify(spec)}::jsonb
           WHERE id = ${itemId}`);
        if (body.node_ids) await this.writeNodes(tx, itemId, body.node_ids);
        await this.write(
          tx,
          staff,
          reason,
          confirmed.length ? 'collections.item.confirm' : 'collections.item.update',
          'collection',
          id,
          null,
          {
            item_id: itemId,
            ...(confirmed.length ? { confirmed } : {}),
            changed: Object.keys(body),
          },
        );
      });
    } catch (err) {
      CollectionsAdminService.mapError(err);
    }
    await this.published(await this.designsOf(id));
    return this.detail(id);
  }

  async removeItem(
    staff: StaffActor,
    id: string,
    itemId: string,
    reason: string,
  ): Promise<AdminCollectionDetail> {
    await this.assertOn();
    const before = await this.itemRow(id, itemId);
    const designs = await this.designsOf(id);
    await this.db.db.transaction(async (tx) => {
      await tx.execute(sql`DELETE FROM collection_items WHERE id = ${itemId}`);
      await this.write(
        tx,
        staff,
        reason,
        'collections.item.remove',
        'collection',
        id,
        {
          item_id: itemId,
          studio_design_id: before.studio_design_id ?? null,
          library_asset_id: before.library_asset_id ?? null,
        },
        null,
      );
    });
    await this.published(designs);
    return this.detail(id);
  }

  async reorder(
    staff: StaffActor,
    id: string,
    body: ReorderRequest,
    reason: string,
  ): Promise<AdminCollectionDetail> {
    await this.assertOn();
    const current = (await this.detail(id)).items.map((i) => i.id);
    if (body.expected && JSON.stringify(body.expected) !== JSON.stringify(current))
      throw new ApiError('COLLECTION_STALE', { current });
    if (
      body.item_ids.length !== current.length ||
      [...body.item_ids].sort().join() !== [...current].sort().join()
    )
      throw new ApiError('VALIDATION_FAILED', {
        fields: [{ path: 'item_ids', rule: 'same_items' }],
      });
    await this.db.db.transaction(async (tx) => {
      for (const [i, itemId] of body.item_ids.entries())
        await tx.execute(sql`UPDATE collection_items SET position = ${i} WHERE id = ${itemId}`);
      await this.write(
        tx,
        staff,
        reason,
        'collections.item.reorder',
        'collection',
        id,
        { order: current },
        { order: body.item_ids },
      );
    });
    await this.published([]);
    return this.detail(id);
  }

  // ---- tagging, expiry, ingestion -------------------------------------------------------------

  async tagging(): Promise<TaggingQueue> {
    await this.assertOn();
    const tagging = await this.settings.get(SETTING.aiTagging.key, SETTING.aiTagging.schema);
    // No fake suggestions outside local and test (master plan rule 5).
    const fakeOk = this.env.APP_ENV === 'local' || this.env.APP_ENV === 'test';
    const r = await this.db.sql<Row[]>`
      SELECT i.id AS item_id, c.id AS collection_id, c.title AS collection_title, d.title,
             coalesce(d.file_id, pi.file_id) AS file_id,
             coalesce((SELECT array_agg(node_id) FROM collection_item_nodes WHERE item_id = i.id), '{}') AS node_ids,
             coalesce((SELECT array_agg(k) FROM jsonb_each(i.spec) e(k, v) WHERE v ->> 'state' = 'ai_read'), '{}') AS ai_read_keys,
             coalesce((SELECT jsonb_agg(jsonb_strip_nulls(jsonb_build_object('key', k, 'value', v ->> 'value', 'band', v ->> 'band')))
                         FROM jsonb_each(i.spec) e(k, v) WHERE v ->> 'state' = 'ai_read'), '[]'::jsonb) AS ai_read_values,
             ff.tag_suggestions, ff.tagger_model
        FROM collection_items i
        JOIN collections c ON c.id = i.collection_id
        LEFT JOIN library_assets la ON la.id = i.library_asset_id
        LEFT JOIN studio_designs d ON d.id = coalesce(i.studio_design_id, la.studio_design_id)
        LEFT JOIN portfolio_images pi ON pi.id = d.portfolio_image_id
        LEFT JOIN file_features ff ON ff.file_id = coalesce(d.file_id, pi.file_id)
       WHERE NOT EXISTS (SELECT 1 FROM collection_item_nodes WHERE item_id = i.id)
          OR EXISTS (SELECT 1 FROM jsonb_each(i.spec) e(k, v) WHERE v ->> 'state' = 'ai_read')
       ORDER BY c.updated_at DESC, i.position
       LIMIT 200`;
    const usable = (model: unknown) =>
      typeof model === 'string' && (fakeOk || !/^fake/i.test(model));
    return {
      suggestions: tagging.enabled ? 'available' : 'not_set_up',
      data: r.map((x) => ({
        item_id: x.item_id as string,
        collection_id: x.collection_id as string,
        collection_title: x.collection_title as string,
        title: (x.title as string | null) ?? null,
        file_id: (x.file_id as string | null) ?? null,
        node_ids: (x.node_ids as string[]) ?? [],
        ai_read_keys: (x.ai_read_keys as string[]) ?? [],
        ai_read_values: (x.ai_read_values as { key: string; value: string; band?: string }[]) ?? [],
        suggestions:
          tagging.enabled && usable(x.tagger_model)
            ? ((x.tag_suggestions as { tags?: string[] } | null)?.tags ?? []).map((slug) => ({
                slug,
                confidence: null,
              }))
            : [],
      })),
    };
  }

  async expiry(): Promise<ExpiryList> {
    await this.assertOn();
    const days = await this.settings.get(
      SETTING.collectionsExpiryWarningDays.key,
      SETTING.collectionsExpiryWarningDays.schema,
    );
    const r = await this.db.sql<Row[]>`
      SELECT i.id AS item_id, c.id AS collection_id, c.title AS collection_title, d.title,
             least(la.expires_at, l.expires_at) AS expires_at,
             CASE WHEN EXISTS (SELECT 1 FROM collection_items_listed v WHERE v.item_id = i.id) THEN 'expiring' ELSE 'hidden' END AS state
        FROM collection_items i
        JOIN collections c ON c.id = i.collection_id
        LEFT JOIN library_assets la0 ON la0.id = i.library_asset_id
        JOIN studio_designs d ON d.id = coalesce(i.studio_design_id, la0.studio_design_id)
        LEFT JOIN library_assets la ON la.studio_design_id = d.id
        LEFT JOIN content_licences l ON l.id = la.licence_id
       WHERE c.status IN ('live', 'scheduled')
         AND (NOT EXISTS (SELECT 1 FROM collection_items_listed v WHERE v.item_id = i.id)
              OR least(la.expires_at, l.expires_at) <= now() + make_interval(days => ${days}))
       ORDER BY state, expires_at NULLS LAST`;
    return {
      warning_days: days,
      data: r.map((x) => ({
        item_id: x.item_id as string,
        collection_id: x.collection_id as string,
        collection_title: x.collection_title as string,
        title: (x.title as string | null) ?? null,
        expires_at: iso(x.expires_at),
        state: x.state as 'expiring' | 'hidden',
      })),
    };
  }

  async ingestion(): Promise<IngestionOverview> {
    await this.assertOn();
    const r = await this.db.sql<Row[]>`
      SELECT s.id, s.name, s.channel::text AS channel, s.status::text AS status,
             (SELECT count(*)::int FROM content_licences l WHERE l.source_id = s.id) AS licences,
             (SELECT count(*)::int FROM library_assets a WHERE a.source_id = s.id) AS assets_total,
             (SELECT count(*)::int FROM library_assets a WHERE a.source_id = s.id AND a.status = 'published') AS assets_published,
             (SELECT max(created_at) FROM audit_log al WHERE al.action = 'library.import_start'
                AND al.after ->> 'source_id' = s.id::text) AS last_import_at
        FROM content_sources s ORDER BY s.name`;
    const licensed = await this.settings
      .get(SETTING.licensedContent.key, SETTING.licensedContent.schema)
      .catch(() => ({ enabled: false }));
    return {
      sources: r.map((x) => ({
        id: x.id as string,
        name: x.name as string,
        channel: x.channel as string,
        status: x.status as string,
        licences: Number(x.licences),
        assets_total: Number(x.assets_total),
        assets_published: Number(x.assets_published),
        last_import_at: iso(x.last_import_at),
      })),
      // No real provider adapter exists: imports run through FixtureProvider (J-36) only.
      provider: 'fixture_only',
      imports_allowed: this.env.APP_ENV !== 'production' && licensed.enabled,
    };
  }

  private async write(
    tx: Tx,
    staff: StaffActor,
    reason: string,
    action: string,
    entityType: string,
    entityId: string,
    before: Record<string, unknown> | null,
    after: Record<string, unknown> | null,
  ): Promise<void> {
    await this.audit.write(tx, {
      actor: { actorType: 'staff', actorId: staff.staffId, reason },
      action,
      entityType,
      entityId,
      before,
      after,
    });
  }
}
