import { Inject, Injectable } from '@nestjs/common';
import {
  RECENTLY_VIEWED_KEEP,
  RECENTLY_VIEWED_SHOW,
  type FeedScope,
  type Idea,
  type IdeaDetail,
  type IdeaImage,
  type IdeaList,
  type IdeasQuery,
  type RecentIdeas,
  type TrendingIdeas,
} from '@tatva/contracts';
import type { DbHandle, schema } from '@tatva/db';
import type { Actor } from '../../common/access/access.guard';
import {
  ServerEventsService,
  type ServerEventActor,
} from '../../common/analytics/server-events.service';
import { decodeCursor, encodeCursor, inputHash } from '../../common/pagination/cursor';
import { ApiError } from '../../common/errors/api-error';
import { ENV, type Env } from '../../config/env';
import { DB } from '../../infra/infra.module';
import { colourFamilies } from '../boards/views';
import { familyName, hexToLab } from '../boards/palette';
import { publicImageVersion, servedVariant, type PublicVariant } from '../discovery/image-version';
import { CanvasPreferencesService } from '../homeowner/canvas-preferences.service';
import { InterestsService } from '../homeowner/interests.service';
import { SETTING } from '../settings/keys';
import { SettingsService } from '../settings/settings.service';
import {
  detailQuery,
  FEED_WORK_MEM,
  feedOrderQuery,
  feedQuery,
  recentlyViewedQuery,
  seedVisibleQuery,
  trendingQuery,
  stylesActiveQuery,
  type FeedPosition,
  type FeedScopeWithInterests,
  type IdeaFilters,
  type IdeaRow,
} from './ideas.query';

type DetailRow = IdeaRow & {
  category_id_k: string;
  category_slug: string;
  category_name: string;
  locality_id_k: string | null;
  locality_slug: string | null;
  locality_name: string | null;
  dominant_colours: schema.DominantColour[] | null;
  position_count: string | number;
  position_index: string | number;
};

const ROOM_ALT: Record<string, string> = {
  living: 'Living room',
  bedroom: 'Bedroom',
  master_bedroom: 'Master bedroom',
  kids_bedroom: "Kids' bedroom",
  kitchen: 'Kitchen',
  dining: 'Dining',
  bathroom: 'Bathroom',
  balcony: 'Balcony',
  study: 'Study',
  pooja: 'Pooja room',
  foyer: 'Foyer',
  utility: 'Utility',
  other: 'Room',
};

/**
 * MB-4 Ideas feed and detail. `features.canvas` off answers 404 on every route. Eligibility is the
 * `ideas` view only; ineligible, unknown and blocked ideas all answer the same 404.
 */
@Injectable()
export class IdeasService {
  private readonly cursorKey: Buffer | null;

  constructor(
    @Inject(DB) private readonly db: DbHandle,
    @Inject(ENV) private readonly env: Env,
    private readonly settings: SettingsService,
    private readonly prefs: CanvasPreferencesService,
    private readonly interests: InterestsService,
    private readonly events: ServerEventsService,
  ) {
    this.cursorKey = env.DISCOVERY_CURSOR_KEY
      ? Buffer.from(env.DISCOVERY_CURSOR_KEY, 'base64')
      : null;
  }

  async assertOn(notFound: 'NOT_FOUND' | 'IDEA_NOT_FOUND' = 'NOT_FOUND'): Promise<void> {
    const flag = await this.settings.get(SETTING.canvasFeatures.key, SETTING.canvasFeatures.schema);
    if (!flag.enabled) throw new ApiError(notFound);
  }

  async list(actor: Actor | undefined, query: IdeasQuery): Promise<IdeaList> {
    const page = await this.feedPage(actor, query, { scope: 'ideas', studioCategory: null });
    return {
      data: page.rows.map((r) => this.toIdea(r)),
      next_cursor: page.next,
      meta: page.meta,
    };
  }

  /**
   * One page of the published Ideas feed: the rows, the next cursor and the meta. `GET /ideas`
   * (scope `ideas`) and the one Canvas feed (scope `canvas`, TC-2 D-TC-09 to D-TC-11) share it, so
   * order, page size and cursor keys are the same for equal filters; the scope keeps the two routes'
   * cursors apart, and only the Canvas feed may add a Studio category.
   */
  async feedPage(
    actor: Actor | undefined,
    query: IdeasQuery,
    opts: { scope: 'ideas' | 'canvas'; studioCategory: string | null },
  ): Promise<{ rows: IdeaRow[]; next: string | null; meta: IdeaList['meta'] }> {
    await this.assertOn();
    const key = this.cursorKey;
    // Locally the key may be unset (D-P8-54); deployed environments refuse to boot without it.
    if (!key) throw new ApiError('SERVICE_UNAVAILABLE');
    const feed = await this.settings.get(SETTING.ideasFeed.key, SETTING.ideasFeed.schema);
    const filters: IdeaFilters = {
      rooms: [...new Set(query.room ?? [])].sort(),
      styles: [...new Set(query.style ?? [])].sort(),
      category: query.category ?? null,
      localities: [...new Set(query.locality ?? [])].sort(),
      pairsOnly: query.pairs_only ?? false,
      // EC-007: only when asked, so the cursor hash of an untagged request is unchanged.
      ...(query.home_type ? { homeType: query.home_type } : {}),
      ...(query.budget ? { budget: query.budget } : {}),
      ...(query.room_size ? { roomSize: query.room_size } : {}),
    };
    const viewer = actor?.kind === 'user' ? actor.userId : null;
    // MB-7 (prompt 08 section 5.2): preferences only when the app asks for them, only for a
    // homeowner, only while `features.canvas_prefs` is on (scopeFor returns null when it is off).
    // TC-6a (D-TC-94): `prefs=2` adds the chosen materials and colour families (ST-05), only while
    // `features.community` is on (InterestsService.scopeFor returns null when it is off).
    const homeowner =
      actor?.kind === 'user' && actor.activeRole === 'homeowner' ? actor.userId : null;
    const scope: FeedScopeWithInterests | null = !homeowner
      ? null
      : query.prefs === '1'
        ? await this.prefs.scopeFor(homeowner)
        : query.prefs === '2'
          ? await this.interests.scopeFor(homeowner)
          : null;
    // The cursor is bound to the normalised filters and to the scope that produced the page, so a
    // cursor from one scope cannot continue another. A page that widened is bound to its own
    // "widened from" input, so later pages continue the whole feed and never widen again.
    const hashFor = (
      applied: FeedScopeWithInterests | null,
      widenedFrom: FeedScopeWithInterests | null = null,
    ) =>
      inputHash({
        scope: opts.scope,
        ...(opts.studioCategory ? { studio_category: opts.studioCategory } : {}),
        ...filters,
        ...(applied ? { prefs: applied } : {}),
        ...(widenedFrom ? { widened_from: widenedFrom } : {}),
      });
    let after: FeedPosition | null = null;
    let depth = 0;
    let applied = scope;
    let widened = false;
    if (query.cursor) {
      let pos;
      try {
        pos = decodeCursor(key, query.cursor, hashFor(scope));
      } catch (err) {
        if (!scope) throw err;
        pos = decodeCursor(key, query.cursor, hashFor(null, scope));
        applied = null;
        widened = true;
      }
      const [isMain, proNewest, publishedAt, d] = pos.k;
      if (
        typeof isMain !== 'number' ||
        typeof proNewest !== 'string' ||
        typeof publishedAt !== 'string'
      ) {
        throw new ApiError('INVALID_CURSOR');
      }
      after = { isMain: isMain === 1, proNewest, publishedAt, id: pos.id };
      depth = typeof d === 'number' ? d : 1;
    }
    const limit = query.limit ?? feed.page_size;
    // J-23 (TC14.3, D-TC-106): the same page from the materialised order keys while the switch is on.
    const order = await this.settings.get(
      SETTING.ideasFeedOrder.key,
      SETTING.ideasFeedOrder.schema,
    );
    const pageFilters = opts.studioCategory
      ? { ...filters, studioCategory: opts.studioCategory }
      : filters;
    const run = (s: FeedScopeWithInterests | null, size = limit) =>
      this.db.db.transaction(async (tx) => {
        await tx.execute(FEED_WORK_MEM);
        return (await tx.execute(
          order.enabled
            ? feedOrderQuery(pageFilters, viewer, after, size, s)
            : feedQuery(pageFilters, viewer, after, size, s),
        )) as unknown as IdeaRow[];
      });
    let rows = await run(applied);
    if (!query.cursor && applied) {
      const min = await this.settings.get(
        SETTING.ideasPrefsMinFirstPage.key,
        SETTING.ideasPrefsMinFirstPage.schema,
      );
      if (rows.slice(0, limit).length < min) {
        rows = await run(null);
        applied = null;
        widened = true;
      }
    }
    const hash = widened ? hashFor(null, scope) : hashFor(applied);
    const page = rows.slice(0, limit);
    const last = page.at(-1);
    const next =
      rows.length > limit && last
        ? encodeCursor(
            key,
            {
              k: [last.is_main ? 1 : 0, last.pro_newest_k, last.published_k, depth + 1],
              id: last.idea_id,
            },
            hash,
          )
        : null;
    const [active] = (await this.db.db.execute(stylesActiveQuery)) as unknown as {
      active: boolean;
    }[];
    // `total` only decides `thin_supply` on a first page. The order-key page carries no count: a
    // short first page is the whole filtered set, a page at the threshold or over it is not thin, and
    // only a requested page smaller than the threshold needs a capped second read.
    let total = Number(rows[0]?.total ?? 0);
    if (order.enabled && !query.cursor) {
      const min = feed.thin_supply_min_per_room;
      total =
        rows.length <= limit || rows.length >= min
          ? rows.length
          : (await run(applied, Math.max(min - 1, 0))).length;
    }
    const thin = !query.cursor && total < feed.thin_supply_min_per_room;
    await this.impression(actor, {
      page_size: page.length,
      prefs_active: applied !== null,
      widened,
      cursor_depth: depth,
    });
    return {
      rows: page,
      next,
      meta: {
        thin_supply: thin,
        styles_active: active?.active === true && !thin,
        scope: publicScope(scope),
        widened,
        // Only for `prefs=2`, so builds that parse this shape strictly never see the key (D-FO-06).
        ...(query.prefs === '2'
          ? {
              interests: scope?.interests
                ? {
                    material_ids: [...scope.interests.material_ids],
                    colour_family_ids: [...scope.interests.colour_family_ids],
                  }
                : null,
            }
          : {}),
      },
    };
  }

  /**
   * MB-7 (21/12 M-03): one `idea_impression` row per feed page served, never per tile. A guest row
   * stores no user id; members' rows follow analytics consent when J-20 forwards (P15).
   */
  private async impression(
    actor: Actor | undefined,
    props: { page_size: number; prefs_active: boolean; widened: boolean; cursor_depth: number },
  ): Promise<void> {
    const who: ServerEventActor =
      actor?.kind === 'user' ? { userId: actor.userId, role: actor.activeRole } : { guest: true };
    await this.db.db.transaction((tx) => this.events.write(tx, who, 'idea_impression', props));
  }

  /**
   * TC-6a (D-TC-93): 404 `IDEA_NOT_FOUND` unless the viewer may open this idea (eligible and not
   * blocked either way), as C-02 decides; used by "Not for me".
   */
  async assertVisible(actor: Actor | undefined, id: string): Promise<void> {
    await this.assertOn('IDEA_NOT_FOUND');
    const viewer = actor?.kind === 'user' ? actor.userId : null;
    const [row] = (await this.db.db.execute(seedVisibleQuery(id, viewer))) as unknown as unknown[];
    if (!row) throw new ApiError('IDEA_NOT_FOUND');
  }

  async detail(actor: Actor | undefined, id: string): Promise<IdeaDetail> {
    await this.assertOn('IDEA_NOT_FOUND');
    const viewer = actor?.kind === 'user' ? actor.userId : null;
    const rows = await this.db.db.transaction(async (tx) => {
      await tx.execute(FEED_WORK_MEM);
      return (await tx.execute(detailQuery(id, viewer))) as unknown as DetailRow[];
    });
    const row = rows[0];
    if (!row) throw new ApiError('IDEA_NOT_FOUND');
    // EC-007: a signed-in member's view feeds their "Recently viewed" (newest 50 kept).
    if (viewer) await this.recordView(viewer, id);
    const families = await colourFamilies(this.db.db);
    const colours = (row.dominant_colours ?? []).slice(0, 6).map((c) => ({
      hex: c.hex,
      weight: c.weight,
      name: families.length > 0 ? familyName(hexToLab(c.hex), families) : null,
    }));
    return {
      ...this.toIdea(row),
      colours,
      position: { index: Number(row.position_index), count: Number(row.position_count) },
      category: { id: row.category_id_k, slug: row.category_slug, name: row.category_name },
      locality:
        row.locality_id_k && row.locality_slug && row.locality_name
          ? { id: row.locality_id_k, slug: row.locality_slug, name: row.locality_name }
          : null,
    };
  }

  /** EC-007: upsert the view and keep only the newest `RECENTLY_VIEWED_KEEP` for this member. */
  private async recordView(viewer: string, ideaId: string): Promise<void> {
    await this.db.sql`
      INSERT INTO idea_views (user_id, portfolio_image_id) VALUES (${viewer}, ${ideaId})
      ON CONFLICT (user_id, portfolio_image_id) DO UPDATE SET viewed_at = now()`;
    await this.db.sql`
      DELETE FROM idea_views WHERE user_id = ${viewer} AND portfolio_image_id IN (
        SELECT portfolio_image_id FROM idea_views WHERE user_id = ${viewer}
         ORDER BY viewed_at DESC, portfolio_image_id DESC OFFSET ${RECENTLY_VIEWED_KEEP})`;
  }

  /** GET /ideas/recently-viewed (EC-007): the member's own, still visible, newest first. */
  async recentlyViewed(viewer: string): Promise<RecentIdeas> {
    await this.assertOn();
    const rows = (await this.db.db.execute(
      recentlyViewedQuery(viewer, RECENTLY_VIEWED_SHOW),
    )) as unknown as IdeaRow[];
    return { data: rows.map((r) => this.toIdea(r)) };
  }

  /** DELETE /ideas/recently-viewed (EC-007): the member clears their own history. */
  async clearRecentlyViewed(viewer: string): Promise<void> {
    await this.db.sql`DELETE FROM idea_views WHERE user_id = ${viewer}`;
  }

  /** GET /ideas/trending (EC-007): empty until enough different people reached an idea. */
  async trending(actor: Actor | undefined): Promise<TrendingIdeas> {
    await this.assertOn();
    const t = await this.settings.get(SETTING.ideasTrending.key, SETTING.ideasTrending.schema);
    const viewer = actor?.kind === 'user' ? actor.userId : null;
    const rows = (await this.db.db.execute(
      trendingQuery(viewer, t.window_days, t.min_people, t.limit),
    )) as unknown as IdeaRow[];
    return { data: rows.map((r) => this.toIdea(r)), window_days: t.window_days };
  }

  toIdea(r: IdeaRow): Idea {
    const published = r.published_at instanceof Date ? r.published_at : new Date(r.published_at);
    return {
      id: r.idea_id,
      project_id: r.project_id,
      project_title: r.project_title,
      professional: {
        id: r.professional_id,
        slug: r.pro_slug,
        display_name: r.pro_name,
        verified: true,
      },
      image: this.image(r),
      room_type: r.room_type,
      styles: (r.styles ?? []).slice(0, 2),
      caption: r.caption,
      is_main: r.is_main,
      pair:
        r.pair_role && r.pair_key && r.pair_with
          ? { key: r.pair_key, role: r.pair_role, with_image_id: r.pair_with }
          : null,
      published_at: published.toISOString(),
      is_sample: r.is_sample === true,
    };
  }

  /** Versioned addresses on the immutable public route (MB-2, D-MB2-08), never bucket keys. */
  private image(r: IdeaRow): IdeaImage {
    const file = r.file;
    const updated = Number(r.file_updated_ms);
    const url = (variant: PublicVariant): string | null => {
      const served = servedVariant(file.variants, variant);
      if (!file.variants[served]) return null;
      const meta = file.variants_meta[served as keyof typeof file.variants_meta];
      return `${this.env.PUBLIC_WEB_URL ?? ''}/api/v1/public/images/${file.id}/${variant}/${publicImageVersion(meta, updated)}`;
    };
    const servedDisplay = servedVariant(file.variants, 'display');
    const meta = file.variants_meta[servedDisplay as keyof typeof file.variants_meta];
    const room = r.room_type ? ROOM_ALT[r.room_type] : 'Room';
    return {
      file_id: file.id,
      display: url('display') ?? '',
      thumb: url('thumb'),
      w400: url('w400'),
      w800: url('w800'),
      width: meta?.w ?? r.width ?? null,
      height: meta?.h ?? r.height ?? null,
      placeholder_hash: r.placeholder_hash,
      alt: `${room} by ${r.pro_name}`,
    };
  }
}

/**
 * The MB-7 part of a scope as `meta.scope` carries it (rooms and styles only; FeedScope is strict).
 * A `prefs=2` scope with only materials or colours has no rooms or styles, so it reads as null.
 */
function publicScope(scope: FeedScopeWithInterests | null): FeedScope | null {
  if (!scope) return null;
  if (scope.room_types.length === 0 && scope.style_ids.length === 0) return null;
  return { room_types: [...scope.room_types], style_ids: [...scope.style_ids] };
}
