import { Inject, Injectable } from '@nestjs/common';
import type { Idea, IdeaDetail, IdeaImage, IdeaList, IdeasQuery } from '@tatva/contracts';
import type { DbHandle, schema } from '@tatva/db';
import type { Actor } from '../../common/access/access.guard';
import { decodeCursor, encodeCursor, inputHash } from '../../common/pagination/cursor';
import { ApiError } from '../../common/errors/api-error';
import { ENV, type Env } from '../../config/env';
import { DB } from '../../infra/infra.module';
import { colourFamilies } from '../boards/views';
import { familyName, hexToLab } from '../boards/palette';
import { publicImageVersion, servedVariant, type PublicVariant } from '../discovery/image-version';
import { SETTING } from '../settings/keys';
import { SettingsService } from '../settings/settings.service';
import {
  detailQuery,
  FEED_WORK_MEM,
  feedQuery,
  stylesActiveQuery,
  type FeedPosition,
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
    };
    // The cursor is bound to the normalised filter set: another filter set cannot reuse it.
    const hash = inputHash({ scope: 'ideas', ...filters });
    let after: FeedPosition | null = null;
    if (query.cursor) {
      const pos = decodeCursor(key, query.cursor, hash);
      const [isMain, proNewest, publishedAt] = pos.k;
      if (
        typeof isMain !== 'number' ||
        typeof proNewest !== 'string' ||
        typeof publishedAt !== 'string'
      ) {
        throw new ApiError('INVALID_CURSOR');
      }
      after = { isMain: isMain === 1, proNewest, publishedAt, id: pos.id };
    }
    const limit = query.limit ?? feed.page_size;
    const viewer = actor?.kind === 'user' ? actor.userId : null;
    const rows = await this.db.db.transaction(async (tx) => {
      await tx.execute(FEED_WORK_MEM);
      return (await tx.execute(feedQuery(filters, viewer, after, limit))) as unknown as IdeaRow[];
    });
    const page = rows.slice(0, limit);
    const last = page.at(-1);
    const next =
      rows.length > limit && last
        ? encodeCursor(
            key,
            { k: [last.is_main ? 1 : 0, last.pro_newest_k, last.published_k], id: last.idea_id },
            hash,
          )
        : null;
    const [active] = (await this.db.db.execute(stylesActiveQuery)) as unknown as {
      active: boolean;
    }[];
    const total = Number(rows[0]?.total ?? 0);
    const thin = !query.cursor && total < feed.thin_supply_min_per_room;
    return {
      data: page.map((r) => this.toIdea(r)),
      next_cursor: next,
      meta: { thin_supply: thin, styles_active: active?.active === true && !thin },
    };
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

  private toIdea(r: IdeaRow): Idea {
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
