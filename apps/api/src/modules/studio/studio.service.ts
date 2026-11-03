import { Inject, Injectable } from '@nestjs/common';
import type {
  StudioCategoryList,
  StudioDesign,
  StudioDesignDetail,
  StudioDesignList,
  StudioDesignsQuery,
  StudioStatus,
} from '@tatva/contracts';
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
import { IdeasService } from '../ideas/ideas.service';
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
  type StudioDetailRow,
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
