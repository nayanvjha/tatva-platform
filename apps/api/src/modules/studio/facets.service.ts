import { Inject, Injectable } from '@nestjs/common';
import type { StudioFacets, StudioFacetsQuery } from '@tatva/contracts';
import type { SearchChip } from '@tatva/core';
import type { DbHandle } from '@tatva/db';
import { sql } from 'drizzle-orm';
import type { Actor } from '../../common/access/access.guard';
import { ApiError } from '../../common/errors/api-error';
import { DB } from '../../infra/infra.module';
import { LibraryReader } from '../library/library-reader';
import { SETTING } from '../settings/keys';
import { SettingsService } from '../settings/settings.service';
import { wordPattern, type FacetFilter } from './facets.query';
import { studioCategoryExistsQuery, studioEligibleFilesQuery } from './studio.query';

interface FacetTag {
  id: string;
  kind: 'material' | 'colour_family';
  slug: string;
  name: string;
  sort_order: number;
  synonyms: string[];
}

/**
 * Material and colour facets (Track C Part 4, TC4.4; D-TC-69), behind `features.studio_facets`
 * (off). Options and filters come only from tag rows a professional, staff or a confirmation wrote
 * (never `model_suggested`), plus, when their own settings allow, a material named in the
 * description (`material_words`, off until the founder's yes, TC4-Q1) and a colour family measured
 * from the photo by J-38 (`colour_derived`), each labelled by its basis.
 */
@Injectable()
export class FacetsService {
  constructor(
    @Inject(DB) private readonly db: DbHandle,
    private readonly settings: SettingsService,
    private readonly library: LibraryReader,
  ) {}

  async enabled(): Promise<boolean> {
    const flag = await this.settings.get(
      SETTING.studioFacetsFeature.key,
      SETTING.studioFacetsFeature.schema,
    );
    return flag.enabled;
  }

  /**
   * The facet filter for the chips of a find request: null while the switch is off (material and
   * colour chips then join the text, as before) or when no material or colour chip is present.
   */
  async resolve(
    chips: readonly SearchChip[],
  ): Promise<{ on: boolean; filter: FacetFilter | null }> {
    if (!(await this.enabled())) return { on: false, filter: null };
    const wanted = chips.filter((c) => c.kind === 'material' || c.kind === 'colour_family');
    if (wanted.length === 0) return { on: true, filter: null };
    const cfg = await this.settings.get(SETTING.studioFacets.key, SETTING.studioFacets.schema);
    const tags = await this.tags();
    const pick = (kind: FacetTag['kind']) =>
      tags.filter(
        (t) => t.kind === kind && wanted.some((c) => c.kind === kind && c.slug === t.slug),
      );
    const materials = pick('material');
    const colours = pick('colour_family');
    return {
      on: true,
      filter: {
        material:
          materials.length > 0
            ? {
                tagIds: materials.map((t) => t.id).sort(),
                words: cfg.material_words
                  ? [...new Set(materials.flatMap((t) => [t.name, ...t.synonyms]))].sort()
                  : [],
              }
            : null,
        colour:
          colours.length > 0
            ? {
                tagIds: colours.map((t) => t.id).sort(),
                minShare: cfg.colour_derived ? cfg.colour_min_share : null,
              }
            : null,
      },
    };
  }

  /** `GET /studio/facets?category=`: the options that exist among eligible designs; 404 while off. */
  async facets(actor: Actor | undefined, query: StudioFacetsQuery): Promise<StudioFacets> {
    const studio = await this.settings.get(
      SETTING.studioFeatures.key,
      SETTING.studioFeatures.schema,
    );
    if (!studio.enabled || !(await this.enabled())) throw new ApiError('NOT_FOUND');
    const category = query.category ?? null;
    if (category) {
      const found = (await this.db.db.execute(
        studioCategoryExistsQuery(category),
      )) as unknown as unknown[];
      if (found.length === 0) {
        throw new ApiError('VALIDATION_FAILED', {
          fields: [{ field: 'category', rule: 'unknown' }],
        });
      }
    }
    const cfg = await this.settings.get(SETTING.studioFacets.key, SETTING.studioFacets.schema);
    const viewer = actor?.kind === 'user' ? actor.userId : null;
    const tags = await this.tags();
    const materials = tags.filter((t) => t.kind === 'material');
    const ef = studioEligibleFilesQuery(category, viewer, this.library.files(category));
    const mentioned =
      cfg.material_words && materials.length > 0
        ? sql`UNION ALL
              SELECT w.id::text, 'mentioned' FROM (VALUES ${sql.join(
                materials.map((t) => sql`(${t.id}::uuid, ${wordPattern([t.name, ...t.synonyms])})`),
                sql`, `,
              )}) AS w(id, pattern)
               WHERE EXISTS (SELECT 1 FROM ef WHERE ef.text ~* w.pattern)`
        : sql``;
    const measured = cfg.colour_derived
      ? sql`UNION ALL
            SELECT DISTINCT fc.tag_id::text, 'measured' FROM file_colour_families fc
              JOIN ef ON ef.file_id = fc.file_id
             WHERE fc.share >= ${cfg.colour_min_share}`
      : sql``;
    const rows = (await this.db.db.execute(sql`
        WITH ef AS (${ef})
        SELECT DISTINCT ft.tag_id::text AS id, 'tagged' AS basis FROM file_tags ft
          JOIN ef ON ef.file_id = ft.file_id
         WHERE ft.source <> 'model_suggested'
        ${mentioned}
        ${measured}`)) as unknown as { id: string; basis: 'tagged' | 'mentioned' | 'measured' }[];
    // One option per tag; a confirmed tag wins over a mention or a measurement.
    const rank = { tagged: 0, mentioned: 1, measured: 1 } as const;
    const basis = new Map<string, 'tagged' | 'mentioned' | 'measured'>();
    for (const r of rows) {
      const seen = basis.get(r.id);
      if (!seen || rank[r.basis] < rank[seen]) basis.set(r.id, r.basis);
    }
    const groups: StudioFacets['groups'] = [];
    for (const [kind, tagKind] of [
      ['material', 'material'],
      ['colour', 'colour_family'],
    ] as const) {
      const options = tags
        .filter((t) => t.kind === tagKind && basis.has(t.id))
        .map((t) => ({ slug: t.slug, label: t.name, basis: basis.get(t.id)! }));
      if (options.length > 0) groups.push({ kind, options });
    }
    return { groups };
  }

  /** Active material and colour family tags with their synonyms, in their order. */
  private async tags(): Promise<FacetTag[]> {
    return (await this.db.db.execute(sql`
      SELECT t.id::text AS id, t.kind::text AS kind, t.slug::text AS slug, t.name, t.sort_order,
             coalesce((SELECT array_agg(s.term::text ORDER BY s.term) FROM tag_synonyms s
                        WHERE s.tag_id = t.id), '{}') AS synonyms
        FROM tags t
       WHERE t.status = 'active' AND t.kind IN ('material', 'colour_family')
       ORDER BY t.kind, t.sort_order, t.name`)) as unknown as FacetTag[];
  }
}
