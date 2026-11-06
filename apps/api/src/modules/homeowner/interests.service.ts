import { Inject, Injectable } from '@nestjs/common';
import type { InterestAxisKey, InterestOption, Interests, PutInterests } from '@tatva/contracts';
import type { DbHandle } from '@tatva/db';
import { sql } from 'drizzle-orm';
import { ApiError } from '../../common/errors/api-error';
import { DB } from '../../infra/infra.module';
import type { FeedScopeWithInterests } from '../ideas/ideas.query';
import { SETTING } from '../settings/keys';
import { SettingsService } from '../settings/settings.service';
import { MAX_PREFS } from './canvas-preferences.service';

type TagAxis = 'material' | 'colour_family';

interface StoredInterests {
  room_types: Interests['room_types'];
  style_ids: string[];
  material_ids: string[];
  colour_family_ids: string[];
}

/**
 * ST-05 Interests (Track C Part 6a; D-TC-94 to D-TC-96). Rooms and styles are MB-7's own columns on
 * `homeowner_profiles` (unchanged, at most 3 each); materials and colour families are
 * `user_interests` rows with source `chosen` and weight 1, at most `limits.interests` each. Only the
 * member's own rows are read or written. 404 `COMMUNITY_DISABLED` while `features.community` is off.
 * A style or tag retired after it was chosen drops out on read with no error (the MB-7 rule).
 */
@Injectable()
export class InterestsService {
  constructor(
    @Inject(DB) private readonly db: DbHandle,
    private readonly settings: SettingsService,
  ) {}

  async enabled(): Promise<boolean> {
    const flag = await this.settings.get(
      SETTING.communityFeatures.key,
      SETTING.communityFeatures.schema,
    );
    return flag.enabled;
  }

  private async assertOn(): Promise<void> {
    if (!(await this.enabled())) throw new ApiError('COMMUNITY_DISABLED');
  }

  private limits() {
    return this.settings.get(SETTING.interestsLimits.key, SETTING.interestsLimits.schema);
  }

  async get(userId: string): Promise<Interests> {
    await this.assertOn();
    return this.view(userId);
  }

  async put(userId: string, body: PutInterests): Promise<Interests> {
    await this.assertOn();
    const limits = await this.limits();
    const next = {
      room_types: [...new Set(body.room_types)],
      style_ids: [...new Set(body.style_ids)],
      material_ids: [...new Set(body.material_ids)],
      colour_family_ids: [...new Set(body.colour_family_ids)],
    };
    const max: Record<InterestAxisKey, number> = {
      room_types: MAX_PREFS,
      style_ids: MAX_PREFS,
      material_ids: limits.materials,
      colour_family_ids: limits.colour_families,
    };
    for (const axis of Object.keys(max) as InterestAxisKey[]) {
      if (next[axis].length > max[axis]) {
        throw new ApiError('INTERESTS_TOO_MANY', { axis, max: max[axis] });
      }
    }
    await this.db.db.transaction(async (tx) => {
      const unknown = async (axis: InterestAxisKey, ids: string[], active: SQL) => {
        if (ids.length === 0) return;
        const rows = (await tx.execute(active)) as unknown as { id: string }[];
        const ok = new Set(rows.map((r) => r.id));
        const missing = ids.filter((id) => !ok.has(id));
        if (missing.length > 0) throw new ApiError('INTERESTS_UNKNOWN', { axis, ids: missing });
      };
      await unknown('style_ids', next.style_ids, activeStyles(next.style_ids));
      await unknown('material_ids', next.material_ids, activeTags('material', next.material_ids));
      await unknown(
        'colour_family_ids',
        next.colour_family_ids,
        activeTags('colour_family', next.colour_family_ids),
      );
      // MB-7's columns, written exactly as PUT /me/canvas-preferences writes them.
      await tx.execute(sql`
        INSERT INTO homeowner_profiles (user_id, preferred_style_ids, preferred_room_types)
        VALUES (${userId}, ${uuidArray(next.style_ids)}, ${roomArray(next.room_types)})
        ON CONFLICT (user_id) DO UPDATE
          SET preferred_style_ids = EXCLUDED.preferred_style_ids,
              preferred_room_types = EXCLUDED.preferred_room_types,
              updated_at = now()`);
      // The chosen set per axis is replaced; other sources (later phases) are never touched.
      await tx.execute(sql`
        DELETE FROM user_interests
         WHERE user_id = ${userId} AND source = 'chosen' AND axis IN ('material', 'colour_family')`);
      const rows = [
        ...next.material_ids.map(
          (key) => sql`(${userId}::uuid, 'material'::interest_axis, ${key})`,
        ),
        ...next.colour_family_ids.map(
          (key) => sql`(${userId}::uuid, 'colour_family'::interest_axis, ${key})`,
        ),
      ];
      if (rows.length > 0) {
        await tx.execute(sql`
          INSERT INTO user_interests (user_id, axis, key, weight, source)
          SELECT v.user_id, v.axis, v.key, 1, 'chosen'
            FROM (VALUES ${sql.join(rows, sql`, `)}) AS v (user_id, axis, key)`);
      }
    });
    return this.view(userId);
  }

  /**
   * The feed scope for `prefs=2` (D-TC-94): rooms and styles as MB-7 reads them, plus the chosen
   * materials and colour families, all OR. Null while the switch is off or nothing is chosen.
   */
  async scopeFor(userId: string): Promise<FeedScopeWithInterests | null> {
    if (!(await this.enabled())) return null;
    const stored = await this.read(userId);
    const total =
      stored.room_types.length +
      stored.style_ids.length +
      stored.material_ids.length +
      stored.colour_family_ids.length;
    if (total === 0) return null;
    const facets = await this.settings.get(SETTING.studioFacets.key, SETTING.studioFacets.schema);
    const hasTags = stored.material_ids.length + stored.colour_family_ids.length > 0;
    return {
      room_types: [...stored.room_types].sort(),
      style_ids: [...stored.style_ids].sort(),
      interests: hasTags
        ? {
            material_ids: [...stored.material_ids].sort(),
            colour_family_ids: [...stored.colour_family_ids].sort(),
            colour_min_share: facets.colour_derived ? facets.colour_min_share : null,
          }
        : null,
    };
  }

  private async view(userId: string): Promise<Interests> {
    const [stored, limits, options] = await Promise.all([
      this.read(userId),
      this.limits(),
      this.options(),
    ]);
    return {
      ...stored,
      limits: {
        rooms: MAX_PREFS,
        styles: MAX_PREFS,
        materials: limits.materials,
        colour_families: limits.colour_families,
      },
      options,
    };
  }

  /** The member's stored choices with retired styles and tags left out. */
  private async read(userId: string): Promise<StoredInterests> {
    const [profile] = (await this.db.db.execute(sql`
      SELECT hp.preferred_room_types::text[] AS rooms,
             ARRAY(SELECT st.id FROM styles st
                    WHERE st.id = ANY (hp.preferred_style_ids) AND st.status = 'active'
                    ORDER BY array_position(hp.preferred_style_ids, st.id)) AS styles
        FROM homeowner_profiles hp WHERE hp.user_id = ${userId}`)) as unknown as {
      rooms: Interests['room_types'];
      styles: string[];
    }[];
    const tags = (await this.db.db.execute(sql`
      SELECT ui.axis::text AS axis, t.id
        FROM user_interests ui
        JOIN tags t ON t.id::text = ui.key AND t.kind::text = ui.axis::text
                   AND t.status = 'active' AND t.retired_in IS NULL
       WHERE ui.user_id = ${userId} AND ui.source = 'chosen'
         AND ui.axis IN ('material', 'colour_family')
       ORDER BY t.sort_order, t.name`)) as unknown as { axis: TagAxis; id: string }[];
    return {
      room_types: profile?.rooms ?? [],
      style_ids: profile?.styles ?? [],
      material_ids: tags.filter((t) => t.axis === 'material').map((t) => t.id),
      colour_family_ids: tags.filter((t) => t.axis === 'colour_family').map((t) => t.id),
    };
  }

  private async options(): Promise<Interests['options']> {
    const rows = (await this.db.db.execute(sql`
      SELECT t.kind::text AS kind, t.id, t.slug::text AS slug, t.name
        FROM tags t
       WHERE t.kind IN ('material', 'colour_family') AND t.status = 'active' AND t.retired_in IS NULL
       ORDER BY t.sort_order, t.name
       LIMIT 400`)) as unknown as (InterestOption & { kind: TagAxis })[];
    const pick = (kind: TagAxis) =>
      rows.filter((r) => r.kind === kind).map(({ id, slug, name }) => ({ id, slug, name }));
    return { materials: pick('material'), colour_families: pick('colour_family') };
  }
}

type SQL = ReturnType<typeof sql>;

const uuidArray = (ids: readonly string[]) =>
  ids.length === 0
    ? sql`'{}'::uuid[]`
    : sql`ARRAY[${sql.join(
        ids.map((id) => sql`${id}::uuid`),
        sql`, `,
      )}]::uuid[]`;

const roomArray = (rooms: readonly string[]) =>
  rooms.length === 0
    ? sql`'{}'::room_type[]`
    : sql`ARRAY[${sql.join(
        rooms.map((r) => sql`${r}::room_type`),
        sql`, `,
      )}]::room_type[]`;

function activeStyles(ids: readonly string[]): SQL {
  return sql`SELECT id FROM styles WHERE status = 'active' AND id IN (${sql.join(
    ids.map((id) => sql`${id}::uuid`),
    sql`, `,
  )})`;
}

function activeTags(kind: TagAxis, ids: readonly string[]): SQL {
  return sql`SELECT id FROM tags
              WHERE kind = ${kind}::tag_kind AND status = 'active' AND retired_in IS NULL
                AND id IN (${sql.join(
                  ids.map((id) => sql`${id}::uuid`),
                  sql`, `,
                )})`;
}
