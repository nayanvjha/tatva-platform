import { Inject, Injectable } from '@nestjs/common';
import type { Category, Locality, Service, StyleList, TagList } from '@tatva/contracts';
import { categoryListedSql, type DbHandle, schema } from '@tatva/db';
import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import { ApiError } from '../../common/errors/api-error';
import type { Tx } from '../../common/database/transaction';
import { DB } from '../../infra/infra.module';
import { SETTING } from '../settings/keys';
import { SettingsService } from '../settings/settings.service';

type Runner = DbHandle['db'] | Tx;
type CategoryRow = typeof schema.categories.$inferSelect;

export const toCategory = (c: CategoryRow): Category => ({
  id: c.id,
  slug: c.slug,
  name: c.name,
  description: c.description,
  sort_order: c.sortOrder,
  requires_registration: c.requiresRegistration ?? null,
  version: c.version,
});

export const toService = (s: typeof schema.services.$inferSelect): Service => ({
  id: s.id,
  category_id: s.categoryId,
  slug: s.slug,
  name: s.name,
  sort_order: s.sortOrder,
});

export const toLocality = (l: typeof schema.localities.$inferSelect): Locality => ({
  id: l.id,
  slug: l.slug,
  name: l.name,
  zone: l.zone,
  sort_order: l.sortOrder,
});

/**
 * Categories, services and localities are data (CATEGORY-001): every read goes to the database,
 * so an admin change is live on the next request; HTTP caching adds at most 60 s.
 */
@Injectable()
export class TaxonomyService {
  constructor(
    @Inject(DB) private readonly db: DbHandle,
    private readonly settings: SettingsService,
  ) {}

  /**
   * GET /taxonomy/tags (MB-2): the latest published vocabulary version and the tags active in it
   * (introduced at or before it, not retired by it, status active), in kind then sort order.
   */
  async activeTags(): Promise<TagList> {
    const sql = this.db.sql;
    const [v] = await sql<{ version: number | null }[]>`
      SELECT max(version) AS version FROM taxonomy_versions`;
    const version = v?.version ?? 0;
    const rows = await sql<
      {
        id: string;
        kind: TagList['tags'][number]['kind'];
        slug: string;
        name: string;
        sort_order: number;
        meta: Record<string, unknown>;
      }[]
    >`
      SELECT id, kind, slug::text AS slug, name, sort_order, meta
        FROM tags
       WHERE status = 'active' AND introduced_in <= ${version}
         AND (retired_in IS NULL OR retired_in > ${version})
       ORDER BY kind, sort_order, name`;
    return { version, tags: rows.map((r) => ({ ...r })) };
  }

  /** GET /taxonomy/styles (MB-4): active styles only, in sort order; empty while all are draft. */
  async activeStyles(): Promise<StyleList> {
    const rows = await this.db.sql<
      { id: string; slug: string; name: string; descriptor: string | null }[]
    >`SELECT id, slug::text AS slug, name, descriptor FROM styles
       WHERE status = 'active' ORDER BY sort_order, name`;
    return { data: rows.map((r) => ({ ...r })) };
  }

  async activeCategories(): Promise<Category[]> {
    const rows = await this.db.db
      .select()
      .from(schema.categories)
      .where(eq(schema.categories.status, 'active'))
      .orderBy(asc(schema.categories.sortOrder), asc(schema.categories.name));
    return rows.map(toCategory);
  }

  /** Active categories with enough public professionals to be listed (D-P8-07). */
  async listedCategories(): Promise<Category[]> {
    const launch = await this.settings.get(
      SETTING.discoveryLaunch.key,
      SETTING.discoveryLaunch.schema,
    );
    const rows = await this.db.db
      .select()
      .from(schema.categories)
      .where(sql.raw(categoryListedSql('categories', launch.min_public_per_category)))
      .orderBy(asc(schema.categories.sortOrder), asc(schema.categories.name));
    return rows.map(toCategory);
  }

  async servicesOf(categoryId: string): Promise<Service[]> {
    const [category] = await this.db.db
      .select({ status: schema.categories.status })
      .from(schema.categories)
      .where(eq(schema.categories.id, categoryId));
    if (category?.status !== 'active') throw new ApiError('NOT_FOUND');
    const rows = await this.db.db
      .select()
      .from(schema.services)
      .where(and(eq(schema.services.categoryId, categoryId), eq(schema.services.active, true)))
      .orderBy(asc(schema.services.sortOrder), asc(schema.services.name));
    return rows.map(toService);
  }

  async activeLocalities(): Promise<Locality[]> {
    const rows = await this.db.db
      .select()
      .from(schema.localities)
      .where(and(eq(schema.localities.citySlug, 'gurugram'), eq(schema.localities.active, true)))
      .orderBy(asc(schema.localities.sortOrder), asc(schema.localities.name));
    return rows.map(toLocality);
  }

  async categoriesByIds(ids: string[], runner: Runner = this.db.db): Promise<CategoryRow[]> {
    if (ids.length === 0) return [];
    return runner.select().from(schema.categories).where(inArray(schema.categories.id, ids));
  }
}
