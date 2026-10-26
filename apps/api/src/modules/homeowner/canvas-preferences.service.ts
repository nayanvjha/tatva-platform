import { Inject, Injectable } from '@nestjs/common';
import type { CanvasPreferences, FeedScope, PutCanvasPreferences } from '@tatva/contracts';
import { type DbHandle, schema } from '@tatva/db';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { ApiError } from '../../common/errors/api-error';
import { DB } from '../../infra/infra.module';
import { SETTING } from '../settings/keys';
import { SettingsService } from '../settings/settings.service';

/** Prompt 08 section 5.1: at most 3 of each. */
export const MAX_PREFS = 3;

/**
 * MB-7 Ideas preferences (prompt 08 section 5.1; D-MB7-01, D-MB7-05): up to 3 styles and 3 rooms on
 * the homeowner's own `homeowner_profiles` row. They only ever narrow the homeowner's own feed; no
 * other member's data is read. `features.canvas_prefs` off answers 404 on both routes.
 */
@Injectable()
export class CanvasPreferencesService {
  constructor(
    @Inject(DB) private readonly db: DbHandle,
    private readonly settings: SettingsService,
  ) {}

  async enabled(): Promise<boolean> {
    const flag = await this.settings.get(
      SETTING.canvasPrefsFeatures.key,
      SETTING.canvasPrefsFeatures.schema,
    );
    return flag.enabled;
  }

  private async assertOn(): Promise<void> {
    if (!(await this.enabled())) throw new ApiError('NOT_FOUND');
  }

  async get(userId: string): Promise<CanvasPreferences> {
    await this.assertOn();
    return this.read(userId);
  }

  async put(userId: string, body: PutCanvasPreferences): Promise<CanvasPreferences> {
    await this.assertOn();
    const styleIds = [...new Set(body.style_ids)];
    const roomTypes = [...new Set(body.room_types)];
    if (styleIds.length > MAX_PREFS || roomTypes.length > MAX_PREFS) {
      throw new ApiError('PREFS_TOO_MANY', { max: MAX_PREFS });
    }
    if (styleIds.length > 0) {
      const active = await this.db.db
        .select({ id: schema.styles.id })
        .from(schema.styles)
        .where(and(inArray(schema.styles.id, styleIds), eq(schema.styles.status, 'active')));
      if (active.length !== styleIds.length) {
        throw new ApiError('VALIDATION_FAILED', {
          fields: [{ field: 'style_ids', rule: 'inactive_or_unknown' }],
        });
      }
    }
    await this.db.db
      .insert(schema.homeownerProfiles)
      .values({ userId, preferredStyleIds: styleIds, preferredRoomTypes: roomTypes })
      .onConflictDoUpdate({
        target: schema.homeownerProfiles.userId,
        set: {
          preferredStyleIds: styleIds,
          preferredRoomTypes: roomTypes,
          updatedAt: sql`now()`,
        },
      });
    return this.read(userId);
  }

  /**
   * The scope for the homeowner's own feed, or null when the switch is off or nothing is saved.
   * Styles that were retired after they were saved drop out here, so a stale choice never filters.
   */
  async scopeFor(userId: string): Promise<FeedScope | null> {
    if (!(await this.enabled())) return null;
    const prefs = await this.read(userId);
    if (prefs.style_ids.length > 0) {
      const active = await this.db.db
        .select({ id: schema.styles.id })
        .from(schema.styles)
        .where(and(inArray(schema.styles.id, prefs.style_ids), eq(schema.styles.status, 'active')));
      const ok = new Set(active.map((s) => s.id));
      prefs.style_ids = prefs.style_ids.filter((id) => ok.has(id));
    }
    if (prefs.style_ids.length === 0 && prefs.room_types.length === 0) return null;
    return {
      room_types: [...prefs.room_types].sort(),
      style_ids: [...prefs.style_ids].sort(),
    };
  }

  private async read(userId: string): Promise<CanvasPreferences> {
    const [row] = await this.db.db
      .select({
        styles: schema.homeownerProfiles.preferredStyleIds,
        rooms: schema.homeownerProfiles.preferredRoomTypes,
      })
      .from(schema.homeownerProfiles)
      .where(eq(schema.homeownerProfiles.userId, userId));
    return { style_ids: row?.styles ?? [], room_types: row?.rooms ?? [] };
  }
}
