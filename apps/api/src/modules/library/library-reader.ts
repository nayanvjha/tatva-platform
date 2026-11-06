import { Inject, Injectable } from '@nestjs/common';
import type { IdeaImage, LibraryDesign, RoomType } from '@tatva/contracts';
import type { DbHandle, schema } from '@tatva/db';
import { sql, type SQL } from 'drizzle-orm';
import { ENV, type Env } from '../../config/env';
import { DB } from '../../infra/infra.module';
import { publicImageVersion, servedVariant, type PublicVariant } from '../discovery/image-version';
import { labelFor } from './library-shared';

/**
 * The member side of the content library (TC3.3; D-TC-46 to D-TC-48): the only way any other module
 * reads library designs. Every read goes through the `library_designs_eligible` view (0031), the one
 * rule for what a member may see: a published asset and design, neither asset nor licence expired,
 * the licence allowing display and commercial use, attribution text present, the file clean and
 * approved, and an external file only while `features.licensed_content` is on. The Studio switch is
 * checked by the caller. A design also needs an active Studio category and a display derivative.
 * No external URL is ever read here: images are Tatva's own public addresses for the file.
 */

export interface LibraryReadFilters {
  category: string | null;
  rooms: readonly RoomType[];
}

/** The provenance of one library design, as `library_designs_eligible` exposes it (0031). */
export interface LibraryFacts {
  content_kind: 'editorial' | 'product_photo' | 'designer_concept' | 'ai_concept';
  channel: string;
  file_source_kind: 'user_upload' | 'ai_output' | 'licensed' | 'tatva_owned';
}

interface LibraryRow {
  design_id: string;
  title: string;
  summary: string | null;
  is_seed: boolean;
  published_at: string | Date;
  room_type: RoomType | null;
  content_kind: string;
  channel: string;
  source_name: string;
  attribution_text: string;
  attribution_url: string | null;
  attribution_required: boolean;
  file_source_kind: string;
  category_slug: string;
  category_name: string;
  file: { id: string; variants: schema.FileVariants; variants_meta: schema.FileVariantsMeta };
  file_updated_ms: string | number;
  placeholder_hash: string | null;
  width: number | null;
  height: number | null;
  dominant_colours: { hex: string; weight: number }[] | null;
}

/** The eligible designs in an active category with a display derivative (alias `le`). */
const ELIGIBLE = sql`
  library_designs_eligible le
  JOIN studio_categories lc ON lc.id = le.category_id AND lc.status = 'active'
  JOIN files lf ON lf.id = le.file_id AND lf.variants ? 'display'`;

@Injectable()
export class LibraryReader {
  constructor(
    @Inject(DB) private readonly db: DbHandle,
    @Inject(ENV) private readonly env: Env,
  ) {}

  /**
   * The eligible library designs matching the filters, as `(design_id, design_published_at)` rows
   * for the Studio feed's keyset. A room filter matches the asset's room; a design with no room
   * never matches one.
   */
  candidates(filters: LibraryReadFilters): SQL {
    const category = filters.category ? sql`AND lc.slug = ${filters.category}` : sql``;
    const rooms =
      filters.rooms.length > 0
        ? sql`AND le.room_type IN (${sql.join(
            filters.rooms.map((r) => sql`${r}::room_type`),
            sql`, `,
          )})`
        : sql``;
    return sql`
      SELECT le.design_id, le.published_at AS design_published_at
        FROM ${ELIGIBLE}
       WHERE TRUE ${category} ${rooms}`;
  }

  /**
   * Studio search over library designs (TC-4b, D-TC-63): `(design_id, design_published_at, score)`
   * rows for `POST /studio/find`. The category filter as `candidates`; a room matches the asset's
   * room or the design's one-room Studio category (D-TC-62); text by word similarity on the design's
   * search text (threshold set by the caller for the transaction), scored as idea designs are.
   */
  search(
    filters: LibraryReadFilters,
    text: string,
    facets: ((file: SQL, text: SQL) => SQL) | null = null,
  ): SQL {
    const category = filters.category ? sql`AND lc.slug = ${filters.category}` : sql``;
    const list = sql.join(
      filters.rooms.map((r) => sql`${r}`),
      sql`, `,
    );
    const rooms =
      filters.rooms.length > 0
        ? sql`AND (le.room_type::text IN (${list})
                   OR (cardinality(lc.room_types) = 1 AND lc.room_types[1]::text IN (${list})))`
        : sql``;
    const score =
      text.length > 0
        ? sql`round(word_similarity(${text}, ld.search_text)::numeric, 6)`
        : sql`0::numeric`;
    const match = text.length > 0 ? sql`AND ${text} <% ld.search_text` : sql``;
    return sql`
      SELECT le.design_id, le.published_at AS design_published_at, ${score} AS score
        FROM ${ELIGIBLE}
        JOIN studio_designs ld ON ld.id = le.design_id
       WHERE TRUE ${category} ${rooms} ${match}
             ${facets ? facets(sql.raw('le.file_id'), sql.raw('ld.search_text')) : sql``}`;
  }

  /** The file and search text of every eligible design, optionally in one category (TC4.4 facets). */
  files(category: string | null): SQL {
    const where = category ? sql`AND lc.slug = ${category}` : sql``;
    return sql`
      SELECT le.file_id, ld.search_text AS text
        FROM ${ELIGIBLE}
        JOIN studio_designs ld ON ld.id = le.design_id
       WHERE TRUE ${where}`;
  }

  /** The eligible designs with these ids, by id (an id that is not eligible is simply absent). */
  async designs(ids: readonly string[]): Promise<Map<string, LibraryDesign>> {
    if (ids.length === 0) return new Map();
    const rows = await this.rows(
      sql`le.design_id IN (${sql.join(
        ids.map((id) => sql`${id}::uuid`),
        sql`, `,
      )})`,
    );
    return new Map(rows.map((r) => [r.design_id, this.toDesign(r)]));
  }

  /**
   * One eligible design with its stored colours and its category slug, or null. `facts` are the
   * provenance columns the detail's content kind is derived from (TC-5b, D-TC-76); they never
   * enter `LibraryDesign`, whose shape is frozen.
   */
  async one(id: string): Promise<{
    design: LibraryDesign;
    colours: { hex: string; weight: number }[];
    facts: LibraryFacts;
  } | null> {
    const [row] = await this.rows(sql`le.design_id = ${id}::uuid`);
    if (!row) return null;
    return {
      design: this.toDesign(row),
      colours: row.dominant_colours ?? [],
      facts: {
        content_kind: row.content_kind as LibraryFacts['content_kind'],
        channel: row.channel,
        file_source_kind: row.file_source_kind as LibraryFacts['file_source_kind'],
      },
    };
  }

  private async rows(where: SQL): Promise<LibraryRow[]> {
    return (await this.db.db.execute(sql`
      SELECT le.design_id, le.title, le.summary, le.is_seed, le.published_at,
             le.room_type::text AS room_type, le.content_kind, le.channel::text AS channel,
             le.source_name, le.attribution_text, le.attribution_url, le.attribution_required,
             le.file_source_kind, lc.slug::text AS category_slug, lc.name AS category_name,
             json_build_object('id', lf.id, 'variants', lf.variants, 'variants_meta', lf.variants_meta) AS file,
             (extract(epoch FROM lf.updated_at) * 1000)::bigint AS file_updated_ms,
             lf.placeholder_hash, lf.width, lf.height, ff.dominant_colours
        FROM ${ELIGIBLE}
        LEFT JOIN file_features ff ON ff.file_id = lf.id
       WHERE ${where}`)) as unknown as LibraryRow[];
  }

  private toDesign(r: LibraryRow): LibraryDesign {
    const published = r.published_at instanceof Date ? r.published_at : new Date(r.published_at);
    return {
      id: r.design_id,
      title: r.title,
      summary: r.summary,
      category: { slug: r.category_slug, name: r.category_name },
      is_seed: r.is_seed === true,
      published_at: published.toISOString(),
      label: labelFor(r.channel, r.content_kind, r.file_source_kind),
      source_name: r.source_name,
      attribution: {
        text: r.attribution_text,
        // A link only when the licence requires attribution and names one (D-TC-48).
        url: r.attribution_required ? r.attribution_url : null,
      },
      room: r.room_type,
      image: this.image(r),
    };
  }

  /** Versioned addresses on the immutable public route (MB-2), as the Ideas service builds them. */
  private image(r: LibraryRow): IdeaImage {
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
    return {
      file_id: file.id,
      display: url('display') ?? '',
      thumb: url('thumb'),
      w400: url('w400'),
      w800: url('w800'),
      width: meta?.w ?? r.width ?? null,
      height: meta?.h ?? r.height ?? null,
      placeholder_hash: r.placeholder_hash,
      alt: `${r.title}, from ${r.source_name}`,
    };
  }
}
