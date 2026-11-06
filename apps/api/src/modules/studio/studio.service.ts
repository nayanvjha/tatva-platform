import { Inject, Injectable } from '@nestjs/common';
import type {
  LibraryDesign,
  LibraryDesignDetail,
  ProfessionalList,
  StudioCategoryList,
  StudioCategoryPage,
  StudioDesign,
  StudioDesignAttribution,
  StudioDesignCommunity,
  StudioDesignDetail,
  StudioDesignList,
  StudioDesignsQuery,
  StudioFeedItem,
  StudioFeedList,
  StudioFindBody,
  StudioFindDesigns,
  StudioFindPeople,
  StudioSearchBody,
  StudioSameMakerList,
  StudioSearchResult,
  StudioPreferences,
  StudioStatus,
} from '@tatva/contracts';
import {
  chipKey,
  chipKindCap,
  contentKind,
  reviewedBadge,
  siteVerifiedSizesBadge,
  tagFor,
  type ContentFacts,
  dictionaryChips,
  extractChips,
  phraseForm,
  SEARCH_CAPS,
  type SearchChip,
} from '@tatva/core';
import { sql, type SQL } from 'drizzle-orm';
import type { DbHandle } from '@tatva/db';
import type { Actor } from '../../common/access/access.guard';
import type { UserActor } from '../../common/access/current-user.decorator';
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
import { DiscoveryService } from '../discovery/discovery.service';
import { FEED_WORK_MEM } from '../ideas/ideas.query';
import { IdeasSearchService } from '../ideas/ideas-search.service';
import { IdeasService } from '../ideas/ideas.service';
import { LibraryReader, type LibraryFacts } from '../library/library-reader';
import { SETTING } from '../settings/keys';
import { SettingsService } from '../settings/settings.service';
import { facetPredicate } from './facets.query';
import { FacetsService } from './facets.service';
import type { IdeaRow } from '../ideas/ideas.query';
import {
  designsForPhotosQuery,
  type DesignForPhotoRow,
  studioCategoriesQuery,
  studioCategoryExistsQuery,
  studioCategoryPageQuery,
  studioDetailQuery,
  studioFeedQuery,
  studioFindQuery,
  studioIdeaDesignsQuery,
  studioMixedPageQuery,
  studioSearchQuery,
  studioDesignKindQuery,
  studioSameMakerQuery,
  studioSavedQuery,
  studioLibrarySavedQuery,
  type FindRow,
  type StudioKindRow,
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
    private readonly discovery: DiscoveryService,
    private readonly facets: FacetsService,
  ) {
    this.cursorKey = env.DISCOVERY_CURSOR_KEY
      ? Buffer.from(env.DISCOVERY_CURSOR_KEY, 'base64')
      : null;
  }

  // -------------------------------------------------------------------------------------------
  // "Real projects only" (TC-15, D-EV-03)

  /**
   * The filter for one request: the request's own value when it says, else a signed-in member's
   * remembered choice, else off. Returned as a spread so an off request adds no key at all.
   */
  private async realOnly(
    actor: Actor | undefined,
    explicit: boolean | undefined,
  ): Promise<{ realOnly?: true }> {
    let on = explicit;
    if (on === undefined && actor?.kind === 'user') {
      const [row] = (await this.db.db.execute(sql`
        SELECT real_projects_only FROM studio_preferences WHERE user_id = ${actor.userId}`)) as unknown as {
        real_projects_only: boolean;
      }[];
      on = row?.real_projects_only === true;
    }
    return on === true ? { realOnly: true } : {};
  }

  /** `GET /studio/preferences`: the member's choices; off when never set. */
  async preferences(actor: UserActor): Promise<StudioPreferences> {
    await this.assertOn();
    const [row] = (await this.db.db.execute(sql`
      SELECT real_projects_only FROM studio_preferences WHERE user_id = ${actor.userId}`)) as unknown as {
      real_projects_only: boolean;
    }[];
    return { real_projects_only: row?.real_projects_only === true };
  }

  /** `PUT /studio/preferences`: one row per member, written whole. */
  async putPreferences(actor: UserActor, body: StudioPreferences): Promise<StudioPreferences> {
    await this.assertOn();
    await this.db.db.execute(sql`
      INSERT INTO studio_preferences (user_id, real_projects_only)
      VALUES (${actor.userId}, ${body.real_projects_only})
      ON CONFLICT (user_id) DO UPDATE SET real_projects_only = EXCLUDED.real_projects_only`);
    return { real_projects_only: body.real_projects_only };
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
      ...(await this.realOnly(actor, query.real_projects_only)),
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
      filtered:
        filters.category !== null ||
        filters.rooms.length > 0 ||
        filters.styles.length > 0 ||
        filters.realOnly === true,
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
      ...(await this.realOnly(actor, query.real_projects_only)),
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
      filtered:
        filters.category !== null ||
        filters.rooms.length > 0 ||
        filters.styles.length > 0 ||
        filters.realOnly === true,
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

  // -------------------------------------------------------------------------------------------
  // The detail page (Track C Part 5, TC-5b; D-TC-78 to D-TC-86). Three reads beside the frozen
  // details, for both design kinds; each answers 404 exactly as the design's own detail does.
  // -------------------------------------------------------------------------------------------

  /**
   * Which kind of design this is, for this viewer: an idea design exactly when its detail query
   * returns a row (eligibility, active category, blocks both ways), a library design exactly when
   * the library reader returns one (every library gate). Anything else, an `ai_concept` or
   * `member_post` row included, is the same 404 as the detail routes; so is the Studio switched off.
   */
  /**
   * TC-6a (D-TC-93): 404 `STUDIO_DESIGN_NOT_FOUND` unless the viewer may open this design (idea or
   * library), exactly as its detail route decides; used by "Not for me".
   */
  async assertVisible(actor: Actor | undefined, id: string): Promise<void> {
    await this.visibleKind(actor, id);
  }

  private async visibleKind(
    actor: Actor | undefined,
    id: string,
  ): Promise<
    | { kind: 'idea'; row: StudioDetailRow; viewer: string | null }
    | { kind: 'library'; design: LibraryDesign; facts: LibraryFacts; viewer: string | null }
  > {
    await this.assertOn('STUDIO_DESIGN_NOT_FOUND');
    const viewer = actor?.kind === 'user' ? actor.userId : null;
    const [row] = (await this.read(studioDetailQuery(id, viewer))) as StudioDetailRow[];
    if (row) return { kind: 'idea', row, viewer };
    const found = await this.library.one(id);
    if (found) return { kind: 'library', design: found.design, facts: found.facts, viewer };
    throw new ApiError('STUDIO_DESIGN_NOT_FOUND');
  }

  /**
   * `GET /studio/designs/{id}/attribution` (D-TC-78 to D-TC-81): the kind from facts, its tag, who
   * made it, the rights line while `studio.rights_line` is on, and both badges from their facts
   * (none exists yet, so both are false). An AI concept is credited to no person.
   */
  async attribution(actor: Actor | undefined, id: string): Promise<StudioDesignAttribution> {
    const seen = await this.visibleKind(actor, id);
    const rights = await this.settings.get(
      SETTING.studioRightsLine.key,
      SETTING.studioRightsLine.schema,
    );
    let facts: ContentFacts;
    let isSample: boolean;
    if (seen.kind === 'idea') {
      const [k] = (await this.db.db.execute(
        studioDesignKindQuery(seen.row.design_id),
      )) as unknown as StudioKindRow[];
      facts = {
        studioSource: 'idea',
        fileSource: k?.file_source_kind ?? null,
        projectAiEdited: k?.ai_edited ?? null,
        libraryKind: null,
        channel: null,
        postKind: null,
      };
      // "Sample" on seed content (D-TC-77): a seed design, or a staging sample professional's
      // photo, which its tile already marks (D-FO-01); the detail now agrees (TC14.6 label suite).
      isSample = seen.row.design_is_seed === true || this.ideas.toIdea(seen.row).is_sample;
    } else {
      facts = {
        studioSource: 'licensed',
        fileSource: seen.facts.file_source_kind,
        projectAiEdited: null,
        libraryKind: seen.facts.content_kind,
        channel: seen.facts.channel,
        postKind: null,
      };
      isSample = seen.design.is_seed;
    }
    const kind = contentKind(facts);
    // An AI-edited project photo never reaches here (`ideas_eligible` leaves it out); if it ever
    // did, it is not shown at all rather than shown as a completed project.
    if (kind === null) throw new ApiError('STUDIO_DESIGN_NOT_FOUND');
    const designId = seen.kind === 'idea' ? seen.row.design_id : seen.design.id;
    let credit: StudioDesignAttribution['credit'];
    if (kind === 'ai_concept') {
      credit = { kind: 'ai' };
    } else if (seen.kind === 'idea') {
      const pro = this.ideas.toIdea(seen.row).professional;
      credit = { kind: 'professional', role: 'photo', name: pro.display_name, slug: pro.slug };
    } else {
      credit = {
        kind: 'source',
        source_name: seen.design.source_name,
        text: seen.design.attribution.text,
        url: seen.design.attribution.url,
      };
    }
    const rightsLine =
      !rights.enabled || kind === 'ai_concept'
        ? null
        : seen.kind === 'idea'
          ? rights.portfolio
          : rights.licensed;
    return {
      design_id: designId,
      content_kind: kind,
      tag: tagFor(kind, { ...facts, isSample }),
      credit,
      rights_line: rightsLine,
      // No Studio design links to a review or a design scene yet (F-25): both facts are absent.
      badges: { reviewed: reviewedBadge(null), site_verified_sizes: siteVerifiedSizesBadge(null) },
    };
  }

  /**
   * `GET /studio/designs/{id}/community` (D-TC-82): `saved` is whether the signed-in viewer has the
   * photo (or, from TC-15, the library design) on any of their own boards (the `GET /boards/saved-in`
   * rule); false for a guest or while boards are off. Likes and comments are constants until Phases 6 and 8.
   */
  async community(actor: Actor | undefined, id: string): Promise<StudioDesignCommunity> {
    const seen = await this.visibleKind(actor, id);
    let saved = false;
    if (seen.viewer) {
      const boards = await this.settings.get(
        SETTING.boardsFeatures.key,
        SETTING.boardsFeatures.schema,
      );
      if (boards.enabled) {
        // TC-15 (D-EV-02): a library design can be saved too, by its design id.
        const [row] = (await this.db.db.execute(
          seen.kind === 'idea'
            ? studioSavedQuery(seen.viewer, seen.row.idea_id)
            : studioLibrarySavedQuery(seen.viewer, seen.design.id),
        )) as unknown as { saved: boolean }[];
        saved = row?.saved === true;
      }
    }
    return { likes_count: 0, liked: false, comments_count: 0, saved };
  }

  /**
   * `GET /studio/designs/{id}/same-maker` (D-TC-86): up to `studio.feed.same_maker_limit` other idea
   * designs by the maker, other projects only, `ideas.related.per_project` per project. A library
   * design has no maker: an empty list.
   */
  async sameMaker(actor: Actor | undefined, id: string): Promise<StudioSameMakerList> {
    const seen = await this.visibleKind(actor, id);
    if (seen.kind === 'library') return { data: [] };
    const [feed, related] = await Promise.all([
      this.settings.get(SETTING.studioFeed.key, SETTING.studioFeed.schema),
      this.settings.get(SETTING.ideasRelated.key, SETTING.ideasRelated.schema),
    ]);
    const limit = Math.min(feed.same_maker_limit ?? 6, 12);
    if (limit === 0) return { data: [] };
    const rows = await this.read(
      studioSameMakerQuery(seen.row.design_id, seen.viewer, {
        perProject: related.per_project,
        limit,
      }),
    );
    return { data: rows.map((r) => this.toDesign(r)) };
  }

  /** One mixed page: the keyset rows (limit + 1) and the page's items, each shaped by its kind. */
  private async mixed(
    filters: StudioFilters,
    viewer: string | null,
    after: StudioPosition | null,
    limit: number,
    exclude: string | null = null,
  ): Promise<{ rows: MixedRow[]; items: StudioFeedItem[] }> {
    // A style filter or "Real projects only" leaves library designs out (TC-15, D-EV-03).
    const library =
      filters.styles.length > 0 || filters.realOnly === true
        ? null
        : this.library.candidates({ category: filters.category, rooms: filters.rooms });
    const rows = await this.readRows<MixedRow>(
      studioMixedPageQuery(filters, viewer, library, after, limit, exclude),
    );
    const items = await this.shape(rows.slice(0, limit), viewer);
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
      ...(await this.realOnly(actor, body.real_projects_only)),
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

  /**
   * `POST /studio/find` (TC-4b, D-TC-60 to D-TC-64): one search over idea and library designs with
   * chips, or verified professionals by business name (`scope: 'people'`). The designs scope folds
   * the text's chips and the sent chips (re-validated against the dictionary, unknown ones dropped
   * and counted) into filters under the search caps; tag chips join the text by name. The cursor
   * scope is `studio_find`, bound to the scope, filters and text. The text is never logged.
   */
  async find(
    actor: Actor | undefined,
    body: StudioFindBody,
  ): Promise<StudioFindDesigns | StudioFindPeople> {
    await this.assertOn();
    if (body.scope === 'people') return this.findPeople(actor, body);
    const key = this.cursorKey;
    if (!key) throw new ApiError('SERVICE_UNAVAILABLE');
    const dictionary = await this.ideaSearch.loadDictionary();
    const extraction = body.q ? extractChips(body.q, dictionary) : null;
    if (body.category) await this.assertCategory(body.category, 'category');

    // Sent chips first (the set the member built), then the text's chips; a chip appears once and
    // one past its cap goes back to the text by name, as extractChips does (D-TC-61).
    const known = dictionaryChips(dictionary);
    let dropped = 0;
    const sent: SearchChip[] = [];
    for (const ref of body.chips ?? []) {
      const chip = known.get(chipKey(ref));
      if (chip) sent.push(chip);
      else dropped += 1;
    }
    const chips: SearchChip[] = [];
    const overflow: string[] = [];
    for (const chip of [...sent, ...(extraction?.chips ?? [])]) {
      if (chips.some((c) => c.kind === chip.kind && c.slug === chip.slug)) continue;
      const sameKind = chips.filter((c) => c.kind === chip.kind).length;
      if (chips.length < SEARCH_CAPS.chips && sameKind < chipKindCap(chip.kind)) chips.push(chip);
      else overflow.push(phraseForm(chip.label));
    }
    const of = (kind: SearchChip['kind']) =>
      chips.filter((c) => c.kind === kind).map((c) => c.slug);
    const unique = <T extends string>(v: readonly T[]) => [...new Set(v)].sort();
    const filters: StudioFilters = {
      category: body.category ?? null,
      rooms: unique(of('room') as StudioFilters['rooms'][number][]),
      styles: unique(of('style')),
      trade: of('trade')[0] ?? null,
      localities: unique(of('area')),
      ...(await this.realOnly(actor, body.real_projects_only)),
    };
    // Tag chips join the text by name, in chip order, as Studio search does; while
    // `features.studio_facets` is on, material and colour chips filter instead (TC4.4, D-TC-69).
    const facets = await this.facets.resolve(chips);
    const facetKinds = facets.on ? ['material', 'colour_family'] : [];
    const tagNames = chips
      .filter((c) => !['room', 'style', 'trade', 'area', ...facetKinds].includes(c.kind))
      .map((c) => phraseForm(c.label));
    const residual = [extraction?.residual ?? '', ...overflow]
      .filter(Boolean)
      .join(' ')
      .slice(0, 100)
      .trim();
    const text = [residual, ...tagNames].filter(Boolean).join(' ').slice(0, 100).trim();

    const hash = inputHash({
      scope: 'studio_find',
      s: 'designs',
      f: filters,
      t: text,
      ...(facets.filter ? { x: facets.filter } : {}),
    });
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
    // Library designs carry no style, trade or area: any such chip leaves them out (D-TC-63).
    const library =
      filters.styles.length > 0 ||
      filters.trade ||
      (filters.localities ?? []).length > 0 ||
      filters.realOnly === true
        ? null
        : this.library.search(
            { category: filters.category, rooms: filters.rooms },
            text,
            facets.filter ? (file, column) => facetPredicate(facets.filter, file, column) : null,
          );
    const rows = await this.ideaSearch.read(cfg.statement_timeout_ms, async (tx) => {
      if (text) {
        await tx.execute(sql`SELECT set_config('pg_trgm.word_similarity_threshold', ${String(cfg.word_similarity_threshold)}, true),
                                    set_config('pg_trgm.similarity_threshold', ${String(cfg.similarity_threshold)}, true)`);
      }
      return (await tx.execute(
        studioFindQuery(filters, viewer, library, text, after, limit, facets.filter),
      )) as unknown as FindRow[];
    });
    const page = rows.slice(0, limit);
    const items = await this.shape(page, viewer);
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
      await this.db.db.transaction(async (tx) => {
        await this.events.write(tx, who, 'studio_search_results', {
          result_count: resultCount,
          chip_count: chips.length,
        });
        await this.ideaSearch.chipsUsed(tx, who, 'studio', chips);
      });
    }
    return {
      scope: 'designs',
      data: items,
      next_cursor: next,
      meta: {
        interpreted: chips,
        residual,
        result_count: resultCount,
        truncated: false,
        dropped_count: dropped,
      },
    };
  }

  /**
   * The people scope (D-TC-64): the residual text (chips taken out) goes to Discovery's own search,
   * which applies the public scope, blocks both ways and writes its own events. Under 2 characters
   * the answer is an empty page and Discovery is not called. Chips and category are ignored.
   */
  private async findPeople(
    actor: Actor | undefined,
    body: StudioFindBody,
  ): Promise<StudioFindPeople> {
    const residual = body.q
      ? extractChips(body.q, await this.ideaSearch.loadDictionary()).residual
      : '';
    if (residual.length < 2) return { scope: 'people', data: [], next_cursor: null };
    const list = (await this.discovery.search(actor, {
      q: residual,
      ...(body.cursor ? { cursor: body.cursor } : {}),
      ...(body.limit ? { limit: body.limit } : {}),
    })) as ProfessionalList;
    return { scope: 'people', data: list.data, next_cursor: list.next_cursor };
  }

  /** A page of mixed rows shaped by kind, exactly as the Studio feed shapes them. */
  private async shape(page: readonly MixedRow[], viewer: string | null): Promise<StudioFeedItem[]> {
    const ideaIds = page.filter((r) => r.kind === 'idea').map((r) => r.design_id);
    const libraryIds = page.filter((r) => r.kind === 'library').map((r) => r.design_id);
    const ideaRows =
      ideaIds.length > 0
        ? await this.readRows<StudioRow>(studioIdeaDesignsQuery(ideaIds, viewer))
        : [];
    const ideas = new Map(ideaRows.map((r) => [r.design_id, this.toDesign(r)]));
    const libraries: Map<string, LibraryDesign> = await this.library.designs(libraryIds);
    // A design that left between the two reads is dropped, never shown half-shaped.
    return page.flatMap((r): StudioFeedItem[] => {
      if (r.kind === 'idea') {
        const design = ideas.get(r.design_id);
        return design ? [{ kind: 'idea_design', design }] : [];
      }
      const design = libraries.get(r.design_id);
      return design ? [{ kind: 'library_design', design }] : [];
    });
  }

  /** `GET /studio/categories/:slug` (ST-04, D-TC-68): an active category with its rooms, or 404. */
  async categoryPage(slug: string): Promise<StudioCategoryPage> {
    await this.assertOn();
    const [row] = (await this.db.db.execute(studioCategoryPageQuery(slug))) as unknown as {
      id: string;
      slug: string;
      name: string;
      descriptor: string | null;
      rooms: StudioCategoryPage['rooms'];
    }[];
    if (!row) throw new ApiError('NOT_FOUND');
    return {
      id: row.id,
      slug: row.slug,
      name: row.name,
      descriptor: row.descriptor,
      rooms: row.rooms,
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
