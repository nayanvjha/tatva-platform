import { Inject, Injectable } from '@nestjs/common';
import type {
  LibraryDesign,
  LibraryDesignDetail,
  StudioCategoryList,
  StudioDesign,
  StudioDesignDetail,
  StudioDesignList,
  StudioDesignsQuery,
  StudioFeedItem,
  StudioFeedList,
  StudioSearchBody,
  StudioSearchResult,
  StudioStatus,
} from '@tatva/contracts';
import { extractChips, SEARCH_CAPS } from '@tatva/core';
import { sql, type SQL } from 'drizzle-orm';
import type { DbHandle } from '@tatva/db';
import type { Actor } from '../../common/access/access.guard';
import {
  ServerEventsService,
  type ServerEventActor,
} from '../../common/analytics/server-events.service';
import { ApiError } from '../../common/errors/api-error';
import { decodeCursor, encodeCursor, inputHash } from '../../common/pagination/cursor';
import { ENV, type Env } from '../../config/env';
import { DB } from '../../infra/infra.module';
import { familyName, hexToLab } from '../boards/palette';
import { colourFamilies } from '../boards/views';
import { FEED_WORK_MEM } from '../ideas/ideas.query';
import { IdeasSearchService } from '../ideas/ideas-search.service';
import { IdeasService } from '../ideas/ideas.service';
import { LibraryReader } from '../library/library-reader';
import { SETTING } from '../settings/keys';
import { SettingsService } from '../settings/settings.service';
import type { IdeaRow } from '../ideas/ideas.query';
import {
  designsForPhotosQuery,
  type DesignForPhotoRow,
  studioCategoriesQuery,
  studioCategoryExistsQuery,
  studioDetailQuery,
  studioFeedQuery,
  studioIdeaDesignsQuery,
  studioMixedPageQuery,
  studioSearchQuery,
  type MixedRow,
  type StudioDetailRow,
  type StudioSearchPosition,
  type StudioFilters,
  type StudioPosition,
  type StudioRow,
} from './studio.query';

/**
 * Design Studio Phase 1 Discovery (28-DESIGN-STUDIO doc 09). `features.studio` off answers 404 on
 * every route but `status`. A design is visible only while its photo is in the `ideas` view and
 * neither side has blocked the other; every other case is the same 404 (DS-03).
 */
@Injectable()
export class StudioService {
  private readonly cursorKey: Buffer | null;

  constructor(
    @Inject(DB) private readonly db: DbHandle,
    @Inject(ENV) env: Env,
    private readonly settings: SettingsService,
    private readonly ideas: IdeasService,
    private readonly events: ServerEventsService,
    private readonly ideaSearch: IdeasSearchService,
    private readonly library: LibraryReader,
  ) {
    this.cursorKey = env.DISCOVERY_CURSOR_KEY
      ? Buffer.from(env.DISCOVERY_CURSOR_KEY, 'base64')
      : null;
  }

  async status(): Promise<StudioStatus> {
    const flag = await this.settings.get(SETTING.studioFeatures.key, SETTING.studioFeatures.schema);
    return { enabled: flag.enabled };
  }

  private async assertOn(notFound: 'NOT_FOUND' | 'STUDIO_DESIGN_NOT_FOUND' = 'NOT_FOUND') {
    if (!(await this.status()).enabled) throw new ApiError(notFound);
  }

  async categories(): Promise<StudioCategoryList> {
    await this.assertOn();
    const rows = (await this.db.db.execute(studioCategoriesQuery)) as unknown as {
      slug: string;
      name: string;
      descriptor: string | null;
    }[];
    return { data: rows.map((r) => ({ slug: r.slug, name: r.name, descriptor: r.descriptor })) };
  }

  async list(actor: Actor | undefined, query: StudioDesignsQuery): Promise<StudioDesignList> {
    await this.assertOn();
    const key = this.cursorKey;
    // Locally the key may be unset (D-P8-54); deployed environments refuse to boot without it.
    if (!key) throw new ApiError('SERVICE_UNAVAILABLE');
    const feed = await this.settings.get(SETTING.studioFeed.key, SETTING.studioFeed.schema);
    const filters: StudioFilters = {
      category: query.category ?? null,
      rooms: [...new Set(query.room ?? [])].sort(),
      styles: [...new Set(query.style ?? [])].sort(),
    };
    if (filters.category) await this.assertCategory(filters.category, 'category');
    // The cursor is bound to the normalised filters, so a cursor from one filter set cannot
    // continue another (400 INVALID_CURSOR).
    const hash = inputHash({ scope: 'studio', ...filters });
    let after: StudioPosition | null = null;
    let depth = 0;
    if (query.cursor) {
      const pos = decodeCursor(key, query.cursor, hash);
      const [publishedAt, d] = pos.k;
      if (typeof publishedAt !== 'string') throw new ApiError('INVALID_CURSOR');
      after = { publishedAt, id: pos.id };
      depth = typeof d === 'number' ? d : 1;
    }
    const limit = query.limit ?? feed.page_size;
    const viewer = actor?.kind === 'user' ? actor.userId : null;
    const rows = await this.read(studioFeedQuery(filters, viewer, after, limit));
    const page = rows.slice(0, limit);
    const last = page.at(-1);
    const next =
      rows.length > limit && last
        ? encodeCursor(key, { k: [last.design_published_k, depth + 1], id: last.design_id }, hash)
        : null;
    await this.served(actor, {
      page_size: page.length,
      cursor_depth: depth,
      filtered: filters.category !== null || filters.rooms.length > 0 || filters.styles.length > 0,
    });
    return { data: page.map((r) => this.toDesign(r)), next_cursor: next };
  }

  async detail(actor: Actor | undefined, id: string): Promise<StudioDesignDetail> {
    await this.assertOn('STUDIO_DESIGN_NOT_FOUND');
    const viewer = actor?.kind === 'user' ? actor.userId : null;
    const [row] = (await this.read(studioDetailQuery(id, viewer))) as StudioDetailRow[];
    if (!row) throw new ApiError('STUDIO_DESIGN_NOT_FOUND');
    const feed = await this.settings.get(SETTING.studioFeed.key, SETTING.studioFeed.schema);
    const related =
      feed.related_limit > 0
        ? (
            await this.read(
              studioFeedQuery(
                { category: row.category_slug, rooms: [], styles: [] },
                viewer,
                null,
                feed.related_limit,
                row.design_id,
              ),
            )
          ).slice(0, feed.related_limit)
        : [];
    const families = await colourFamilies(this.db.db);
    const colours = (row.dominant_colours ?? []).slice(0, 6).map((c) => ({
      hex: c.hex,
      weight: c.weight,
      name: families.length > 0 ? familyName(hexToLab(c.hex), families) : null,
    }));
    return { ...this.toDesign(row), colours, related: related.map((r) => this.toDesign(r)) };
  }

  /**
   * `GET /studio/feed` (TC3.3, D-TC-46): idea designs and library designs in one published order.
   * An idea item is exactly what `GET /studio/designs` serves for the same filters; a library item
   * passes every gate of `library_designs_eligible` (D-TC-47). A style filter leaves library designs
   * out (they carry no style). The cursor scope is `studio_feed`, so a cursor from another route is
   * refused here and one from here is refused there.
   */
  async feed(actor: Actor | undefined, query: StudioDesignsQuery): Promise<StudioFeedList> {
    await this.assertOn();
    const key = this.cursorKey;
    if (!key) throw new ApiError('SERVICE_UNAVAILABLE');
    const settings = await this.settings.get(SETTING.studioFeed.key, SETTING.studioFeed.schema);
    const filters: StudioFilters = {
      category: query.category ?? null,
      rooms: [...new Set(query.room ?? [])].sort(),
      styles: [...new Set(query.style ?? [])].sort(),
    };
    if (filters.category) await this.assertCategory(filters.category, 'category');
    const hash = inputHash({ scope: 'studio_feed', ...filters });
    let after: StudioPosition | null = null;
    let depth = 0;
    if (query.cursor) {
      const pos = decodeCursor(key, query.cursor, hash);
      const [publishedAt, d] = pos.k;
      if (typeof publishedAt !== 'string') throw new ApiError('INVALID_CURSOR');
      after = { publishedAt, id: pos.id };
      depth = typeof d === 'number' ? d : 1;
    }
    const limit = query.limit ?? settings.page_size;
    const viewer = actor?.kind === 'user' ? actor.userId : null;
    const { rows, items } = await this.mixed(filters, viewer, after, limit);
    const last = rows.slice(0, limit).at(-1);
    const next =
      rows.length > limit && last
        ? encodeCursor(key, { k: [last.design_published_k, depth + 1], id: last.design_id }, hash)
        : null;
    await this.served(actor, {
      page_size: items.length,
      cursor_depth: depth,
      filtered: filters.category !== null || filters.rooms.length > 0 || filters.styles.length > 0,
    });
    return { data: items, next_cursor: next };
  }

  /**
   * `GET /studio/library-designs/:id` (TC3.3): one library design while every gate holds, with its
   * colours and more in its category (both kinds). Anything else is the same 404 as any design.
   */
  async libraryDetail(actor: Actor | undefined, id: string): Promise<LibraryDesignDetail> {
    await this.assertOn('STUDIO_DESIGN_NOT_FOUND');
    const found = await this.library.one(id);
    if (!found) throw new ApiError('STUDIO_DESIGN_NOT_FOUND');
    const settings = await this.settings.get(SETTING.studioFeed.key, SETTING.studioFeed.schema);
    const viewer = actor?.kind === 'user' ? actor.userId : null;
    const related =
      settings.related_limit > 0
        ? (
            await this.mixed(
              { category: found.design.category.slug, rooms: [], styles: [] },
              viewer,
              null,
              settings.related_limit,
              id,
            )
          ).items.slice(0, settings.related_limit)
        : [];
    const families = await colourFamilies(this.db.db);
    const colours = found.colours.slice(0, 6).map((c) => ({
      hex: c.hex,
      weight: c.weight,
      name: families.length > 0 ? familyName(hexToLab(c.hex), families) : null,
    }));
    return { ...found.design, colours, related };
  }

  /** One mixed page: the keyset rows (limit + 1) and the page's items, each shaped by its kind. */
  private async mixed(
    filters: StudioFilters,
    viewer: string | null,
    after: StudioPosition | null,
    limit: number,
    exclude: string | null = null,
  ): Promise<{ rows: MixedRow[]; items: StudioFeedItem[] }> {
    const library =
      filters.styles.length > 0
        ? null
        : this.library.candidates({ category: filters.category, rooms: filters.rooms });
    const rows = await this.readRows<MixedRow>(
      studioMixedPageQuery(filters, viewer, library, after, limit, exclude),
    );
    const page = rows.slice(0, limit);
    const ideaIds = page.filter((r) => r.kind === 'idea').map((r) => r.design_id);
    const libraryIds = page.filter((r) => r.kind === 'library').map((r) => r.design_id);
    const ideaRows =
      ideaIds.length > 0
        ? await this.readRows<StudioRow>(studioIdeaDesignsQuery(ideaIds, viewer))
        : [];
    const ideas = new Map(ideaRows.map((r) => [r.design_id, this.toDesign(r)]));
    const libraries: Map<string, LibraryDesign> = await this.library.designs(libraryIds);
    // A design that left between the two reads is dropped, never shown half-shaped.
    const items = page.flatMap((r): StudioFeedItem[] => {
      if (r.kind === 'idea') {
        const design = ideas.get(r.design_id);
        return design ? [{ kind: 'idea_design', design }] : [];
      }
      const design = libraries.get(r.design_id);
      return design ? [{ kind: 'library_design', design }] : [];
    });
    return { rows, items };
  }

  /** As `read`, for any row shape: the Ideas sort memory, local to the transaction. */
  private readRows<T>(query: SQL): Promise<T[]> {
    return this.db.db.transaction(async (tx) => {
      await tx.execute(FEED_WORK_MEM);
      return (await tx.execute(query)) as unknown as T[];
    });
  }

  /**
   * ST-03 Studio search (TC2.3, D-TC-13), on the MB-5 engine: dictionary chips become filters (room
   * and style on the design's photo, trade and area too), the rest is matched by trigram word
   * similarity against `studio_designs.search_text`. The cursor is bound to the folded filters and
   * the text (scope `studio_search`); the text is never logged and the event carries counts only.
   */
  async search(actor: Actor | undefined, body: StudioSearchBody): Promise<StudioSearchResult> {
    await this.assertOn();
    const key = this.cursorKey;
    if (!key) throw new ApiError('SERVICE_UNAVAILABLE');
    const extraction = extractChips(body.q, await this.ideaSearch.loadDictionary());
    const f = body.filters ?? {};
    if (f.category) await this.assertCategory(f.category, 'filters.category');
    const unique = <T extends string>(v: readonly T[]) => [...new Set(v)].sort();
    const filters: StudioFilters = {
      category: f.category ?? null,
      rooms: unique([...(f.room ?? []), ...extraction.rooms]).slice(0, SEARCH_CAPS.rooms),
      styles: unique([...(f.style ?? []), ...extraction.styles]).slice(0, SEARCH_CAPS.styles),
      trade: extraction.category,
      localities: unique(extraction.localities).slice(0, SEARCH_CAPS.areas),
    };
    const text = extraction.text;
    const hash = inputHash({ scope: 'studio_search', f: filters, t: text });
    let after: StudioSearchPosition | null = null;
    if (body.cursor) {
      const pos = decodeCursor(key, body.cursor, hash);
      const [score, publishedAt] = pos.k;
      if (typeof score !== 'string' || typeof publishedAt !== 'string') {
        throw new ApiError('INVALID_CURSOR');
      }
      after = { score, publishedAt, id: pos.id };
    }
    const [cfg, feed] = await Promise.all([
      this.settings.get(SETTING.ideasSearch.key, SETTING.ideasSearch.schema),
      this.settings.get(SETTING.studioFeed.key, SETTING.studioFeed.schema),
    ]);
    const limit = body.limit ?? feed.page_size;
    const viewer = actor?.kind === 'user' ? actor.userId : null;
    const rows = await this.ideaSearch.read(cfg.statement_timeout_ms, async (tx) => {
      if (text) {
        await tx.execute(sql`SELECT set_config('pg_trgm.word_similarity_threshold', ${String(cfg.word_similarity_threshold)}, true),
                                    set_config('pg_trgm.similarity_threshold', ${String(cfg.similarity_threshold)}, true)`);
      }
      return (await tx.execute(
        studioSearchQuery(filters, viewer, text, after, limit),
      )) as unknown as (StudioRow & { score_k: string; total: string | number })[];
    });
    const page = rows.slice(0, limit);
    const last = page.at(-1);
    const next =
      rows.length > limit && last
        ? encodeCursor(
            key,
            { k: [last.score_k, last.design_published_k], id: last.design_id },
            hash,
          )
        : null;
    const resultCount = Number(rows[0]?.total ?? 0);
    if (!body.cursor) {
      const who: ServerEventActor =
        actor?.kind === 'user' ? { userId: actor.userId, role: actor.activeRole } : { guest: true };
      // TC-4b (D-TC-66): the chip keys too, in the same transaction; never the text.
      await this.db.db.transaction(async (tx) => {
        await this.events.write(tx, who, 'studio_search_results', {
          result_count: resultCount,
          chip_count: extraction.chips.length,
        });
        await this.ideaSearch.chipsUsed(tx, who, 'studio', extraction.chips);
      });
    }
    return {
      data: page.map((r) => this.toDesign(r)),
      next_cursor: next,
      meta: {
        interpreted: extraction.chips,
        residual: extraction.residual,
        result_count: resultCount,
        truncated: false,
      },
    };
  }

  /** An active Studio category with this slug, or 400 VALIDATION_FAILED naming the field. */
  async assertCategory(slug: string, field: string): Promise<void> {
    const found = (await this.db.db.execute(
      studioCategoryExistsQuery(slug),
    )) as unknown as unknown[];
    if (found.length === 0) {
      throw new ApiError('VALIDATION_FAILED', { fields: [{ field, rule: 'unknown' }] });
    }
  }

  /**
   * The one Canvas feed (D-TC-10): each Ideas row with a published design becomes that design, in
   * place; the others stay plain ideas. One lookup for the whole page.
   */
  async withDesigns(
    rows: readonly IdeaRow[],
  ): Promise<({ kind: 'idea'; row: IdeaRow } | { kind: 'design'; design: StudioDesign })[]> {
    const found =
      rows.length === 0
        ? []
        : ((await this.db.db.execute(
            designsForPhotosQuery(rows.map((r) => r.idea_id)),
          )) as unknown as DesignForPhotoRow[]);
    const byPhoto = new Map(found.map((d) => [d.design_image_id, d]));
    return rows.map((row) => {
      const d = byPhoto.get(row.idea_id);
      return d
        ? { kind: 'design' as const, design: this.toDesign({ ...row, ...d }) }
        : { kind: 'idea' as const, row };
    });
  }

  /** The view's two windows need the Ideas sort memory (D-MB4-08), local to the transaction. */
  private read(query: ReturnType<typeof studioDetailQuery>): Promise<StudioRow[]> {
    return this.db.db.transaction(async (tx) => {
      await tx.execute(FEED_WORK_MEM);
      return (await tx.execute(query)) as unknown as StudioRow[];
    });
  }

  /** One `studio_feed_served` row per page served, never per tile; a guest row stores no user id. */
  private async served(
    actor: Actor | undefined,
    props: { page_size: number; cursor_depth: number; filtered: boolean },
  ): Promise<void> {
    const who: ServerEventActor =
      actor?.kind === 'user' ? { userId: actor.userId, role: actor.activeRole } : { guest: true };
    await this.db.db.transaction((tx) => this.events.write(tx, who, 'studio_feed_served', props));
  }

  toDesign(r: StudioRow): StudioDesign {
    const published =
      r.design_published_at instanceof Date
        ? r.design_published_at
        : new Date(r.design_published_at);
    return {
      id: r.design_id,
      title: r.design_title,
      summary: r.design_summary,
      category: { slug: r.category_slug, name: r.category_name },
      is_seed: r.design_is_seed === true,
      published_at: published.toISOString(),
      idea: this.ideas.toIdea(r),
    };
  }
}
